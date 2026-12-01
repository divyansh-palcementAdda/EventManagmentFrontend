import checkinService from '../Api-Services/checkinService';
import {
  getAllPendingCheckins,
  getOrCreateDeviceId,
  markOperationConfirmed,
  setSyncMetadata,
  updateCachedPassCheckInState,
  updatePendingOperation,
} from './checkinDb.js';
import { isNetworkConnectivityError } from './offlineCheckinEngine.js';

const SYNC_BATCH_SIZE = 25;
const MAX_RETRY_ATTEMPTS = 8;

let activeSyncPromise = null;

function computeBackoffMs(retryCount) {
  const base = Math.min(300000, 2000 * Math.pow(2, Math.max(0, retryCount)));
  const jitter = Math.floor(Math.random() * 1500);
  return base + jitter;
}

/**
 * Synchronizes due PENDING check-in operations for the authenticated staff member in chronological batches.
 * Reentrant-safe: concurrent triggers share the active sync promise.
 */
export async function syncPendingCheckins({
  staffUserId,
  eventId = null,
  includeFailed = false,
  forceAllDue = false,
  onProgress = null,
} = {}) {
  if (!staffUserId) {
    return { skipped: true, reason: 'UNAUTHENTICATED', confirmed: 0, replayed: 0, conflicts: 0, failed: 0 };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { skipped: true, reason: 'OFFLINE', confirmed: 0, replayed: 0, conflicts: 0, failed: 0 };
  }
  if (activeSyncPromise) {
    return activeSyncPromise;
  }

  activeSyncPromise = (async () => {
    const now = Date.now();
    const allPending = await getAllPendingCheckins(staffUserId, eventId);
    const candidates = allPending.filter((op) => {
      if (op.syncStatus === 'PENDING') {
        return forceAllDue || !op.nextRetryAt || op.nextRetryAt <= now;
      }
      if (includeFailed && op.syncStatus === 'SYNC_FAILED') {
        return true;
      }
      return false;
    });

    if (candidates.length === 0) {
      return { skipped: false, totalProcessed: 0, confirmed: 0, replayed: 0, conflicts: 0, failed: 0 };
    }

    const deviceId = await getOrCreateDeviceId();

    // Group chronologically by eventId so each batch matches /checkin/sync contract
    const groupedByEvent = new Map();
    for (const op of candidates) {
      if (!groupedByEvent.has(op.eventId)) {
        groupedByEvent.set(op.eventId, []);
      }
      groupedByEvent.get(op.eventId).push(op);
    }

    let totalConfirmed = 0;
    let totalReplayed = 0;
    let totalConflicts = 0;
    let totalFailed = 0;

    for (const [evId, eventOps] of groupedByEvent.entries()) {
      for (let i = 0; i < eventOps.length; i += SYNC_BATCH_SIZE) {
        const chunk = eventOps.slice(i, i + SYNC_BATCH_SIZE);
        const opById = new Map(chunk.map((o) => [o.operationId, o]));

        const payloadOps = chunk.map((o) => ({
          operationId: o.operationId,
          idempotencyKey: o.idempotencyKey || o.operationId,
          passId: o.passId || null,
          rawToken: o.rawToken || o.passNumber,
          eventId: o.eventId,
          eventDayId: o.checkInDayId || null,
          goodiesProvided: Boolean(o.goodiesProvided),
          deviceId: o.deviceId || deviceId,
          scannedAt: o.scannedAt,
        }));

        try {
          const res = await checkinService.syncCheckinBatch(evId, deviceId, payloadOps);
          const batchData = res?.data || res;
          const results = batchData?.results || [];

          for (const result of results) {
            const op = opById.get(result.operationId) || opById.get(result.idempotencyKey);
            if (!op) continue;

            if (result.status === 'CONFIRMED' || result.status === 'REPLAYED') {
              await markOperationConfirmed(op, result.checkIn);
              if (result.checkIn?.eventDayId || op.checkInDayId) {
                await updateCachedPassCheckInState(
                  staffUserId,
                  op.eventId,
                  result.passId || op.passId,
                  result.checkIn?.eventDayId || op.checkInDayId,
                  Boolean(result.checkIn?.goodiesProvided ?? op.goodiesProvided)
                );
              }
              if (result.status === 'REPLAYED') totalReplayed++;
              else totalConfirmed++;
            } else if (
              result.status === 'CONFLICT_ALREADY_CHECKED_IN' ||
              result.status === 'CONFLICT_REVOKED' ||
              result.status === 'CONFLICT_NOT_ACTIVATED' ||
              result.status === 'CONFLICT_INVALID_DAY' ||
              result.status === 'CONFLICT_EVENT_MISMATCH' ||
              result.status === 'IDEMPOTENCY_MISMATCH'
            ) {
              totalConflicts++;
              await updatePendingOperation(op.operationId, {
                syncStatus: 'CONFLICT',
                conflictCode: result.errorCode || result.status,
                conflictReason: result.message || 'Server rejected offline check-in due to conflict.',
                existingCheckedInAt: result.existingCheckedInAt || null,
                existingCheckedInByName: result.existingCheckedInByName || null,
                existingGoodiesProvided: result.existingGoodiesProvided ?? null,
              });
            } else if (result.status === 'INVALID_PASS') {
              totalConflicts++;
              await updatePendingOperation(op.operationId, {
                syncStatus: 'INVALID',
                conflictCode: result.errorCode || 'INVALID_QR_TOKEN',
                conflictReason: result.message || 'Pass identifier is invalid on server.',
              });
            } else {
              // FAILED_RETRYABLE
              totalFailed++;
              const nextRetryCount = (op.retryCount || 0) + 1;
              const exhausted = nextRetryCount >= MAX_RETRY_ATTEMPTS;
              await updatePendingOperation(op.operationId, {
                syncStatus: exhausted ? 'SYNC_FAILED' : 'PENDING',
                retryCount: nextRetryCount,
                nextRetryAt: exhausted ? 0 : Date.now() + computeBackoffMs(nextRetryCount),
                lastError: result.message || 'Temporary server error during synchronization.',
              });
            }
          }
        } catch (err) {
          // Whole batch failed due to connectivity / 5xx / 401
          const isAuthError = err?.status === 401 || err?.status === 403 || err?.response?.status === 401 || err?.response?.status === 403;
          const isNetwork = isNetworkConnectivityError(err);

          for (const op of chunk) {
            totalFailed++;
            const nextRetryCount = (op.retryCount || 0) + 1;
            const exhausted = isAuthError || nextRetryCount >= MAX_RETRY_ATTEMPTS;
            await updatePendingOperation(op.operationId, {
              syncStatus: exhausted ? 'SYNC_FAILED' : 'PENDING',
              retryCount: nextRetryCount,
              nextRetryAt: exhausted ? 0 : Date.now() + computeBackoffMs(nextRetryCount),
              lastError: isAuthError
                ? 'Authentication required or expired. Please sign in and retry sync.'
                : isNetwork
                  ? 'Network unavailable while synchronizing; will retry automatically.'
                  : err?.message || 'Sync request failed.',
            });
          }
          if (isAuthError || isNetwork) {
            break;
          }
        }

        if (typeof onProgress === 'function') {
          onProgress({
            confirmed: totalConfirmed,
            replayed: totalReplayed,
            conflicts: totalConflicts,
            failed: totalFailed,
          });
        }
      }
    }

    if (totalConfirmed > 0 || totalReplayed > 0) {
      await setSyncMetadata(`last_sync_${staffUserId}`, new Date().toISOString());
    }

    return {
      skipped: false,
      totalProcessed: totalConfirmed + totalReplayed + totalConflicts + totalFailed,
      confirmed: totalConfirmed,
      replayed: totalReplayed,
      conflicts: totalConflicts,
      failed: totalFailed,
    };
  })().finally(() => {
    activeSyncPromise = null;
  });

  return activeSyncPromise;
}

export async function retryFailedOperationNow(operationId) {
  await updatePendingOperation(operationId, {
    syncStatus: 'PENDING',
    nextRetryAt: 0,
    lastError: null,
  });
}
