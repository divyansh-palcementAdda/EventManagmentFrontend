import checkinService from '../Api-Services/checkinService';
import {
  clearEventPassCache,
  enqueuePendingCheckin,
  findLocalCheckInForPassDay,
  generateUuid,
  getManifestHeader,
  getOrCreateDeviceId,
  lookupPassInCache,
  saveManifestHeader,
  savePassCacheBatch,
  setSyncMetadata,
  updateCachedPassCheckInState,
} from './checkinDb.js';

const DEFAULT_MANIFEST_MAX_AGE_MS = 12 * 60 * 60 * 1000; // 12 hours
const MANIFEST_PAGE_SIZE = 1000;

/**
 * Canonical QR payload extractor matching backend PassLookupUtil.
 */
export function parseQrPayload(raw) {
  if (!raw) return '';
  const trimmed = String(raw).trim();
  if (!trimmed) return '';

  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed);
      const val = parsed.passNumber || parsed.token || parsed.rawToken || parsed.passId;
      if (val) return String(val).trim();
    } catch {
      // Fall through to URL/plain handling
    }
  }

  if (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.includes('/activate') ||
    trimmed.includes('/pass/')
  ) {
    try {
      const base = typeof window !== 'undefined' ? window.location.origin : 'https://event.areyoureporting.com';
      const url = new URL(trimmed, base);
      const queryPass =
        url.searchParams.get('passNumber') ||
        url.searchParams.get('token') ||
        url.searchParams.get('rawToken') ||
        url.searchParams.get('passId');
      if (queryPass) return queryPass.trim();

      const parts = url.pathname.split('/').filter(Boolean);
      const actIdx = parts.indexOf('activate');
      if (actIdx !== -1 && parts[actIdx + 1]) {
        return decodeURIComponent(parts[actIdx + 1]).trim();
      }
      const passIdx = parts.indexOf('pass');
      if (passIdx !== -1 && parts[passIdx + 1]) {
        return decodeURIComponent(parts[passIdx + 1]).trim();
      }
    } catch {
      // Fall through
    }
  }

  return trimmed;
}

/**
 * Determines whether a network/Axios error represents an offline / unreachable condition
 * rather than an authoritative server business rejection (4xx/5xx).
 */
export function isNetworkConnectivityError(err) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  if (!err) return false;
  if (err.code === 'ERR_NETWORK' || err.code === 'ECONNABORTED' || err.code === 'ETIMEDOUT') {
    return true;
  }
  if (err.response) {
    // 502/503/504 gateway failures should fall back to offline queue
    const status = err.response.status;
    return status === 502 || status === 503 || status === 504;
  }
  // checkinService throws error.response?.data || error.
  // If error has an http status or domain errorCode, it came from the server.
  if (err.errorCode || err.status) {
    return false;
  }
  if (err.isAxiosError && !err.response) {
    return true;
  }
  const msg = String(err.message || '').toLowerCase();
  return (
    msg.includes('network error') ||
    msg.includes('failed to fetch') ||
    msg.includes('timeout') ||
    msg.includes('networkerror')
  );
}

export function isManifestFresh(manifestHeader, nowMs = Date.now()) {
  if (!manifestHeader) return false;
  if (manifestHeader.expiresAt) {
    const expMs = Date.parse(manifestHeader.expiresAt);
    if (!Number.isNaN(expMs) && nowMs > expMs) {
      return false;
    }
  }
  if (manifestHeader.lastSyncedAt) {
    const syncedMs = Date.parse(manifestHeader.lastSyncedAt);
    const maxAgeMs = (manifestHeader.maxOfflineAgeSeconds || 43200) * 1000 || DEFAULT_MANIFEST_MAX_AGE_MS;
    if (!Number.isNaN(syncedMs) && nowMs - syncedMs > maxAgeMs) {
      return false;
    }
  }
  return true;
}

/**
 * Downloads or incrementally refreshes the authorized offline manifest for an event
 * in manageable paginated chunks and persists it in IndexedDB.
 */
export async function downloadOrRefreshManifest(staffUserId, eventId, { forceFull = false, onProgress = null } = {}) {
  if (!staffUserId || !eventId) {
    throw new Error('Staff identity and event selection are required to cache manifest.');
  }

  const existingHeader = await getManifestHeader(staffUserId, eventId);
  const statusRes = await checkinService.getEventManifestStatus(eventId);
  const statusData = statusRes?.data || statusRes;

  if (
    !forceFull &&
    existingHeader &&
    isManifestFresh(existingHeader) &&
    statusData?.manifestVersion &&
    existingHeader.manifestVersion === statusData.manifestVersion
  ) {
    // Touch sync metadata without redundant pass downloads
    await saveManifestHeader(staffUserId, {
      ...existingHeader,
      manifestVersion: statusData.manifestVersion,
      generatedAt: statusData.serverTime || existingHeader.generatedAt,
      expiresAt: new Date(Date.now() + (existingHeader.maxOfflineAgeSeconds || 43200) * 1000).toISOString(),
    });
    return {
      updated: false,
      manifestVersion: existingHeader.manifestVersion,
      totalPasses: existingHeader.totalPasses,
    };
  }

  const useIncremental =
    !forceFull &&
    existingHeader &&
    existingHeader.lastSyncedAt &&
    isManifestFresh(existingHeader);
  const since = useIncremental ? existingHeader.generatedAt || existingHeader.lastSyncedAt : null;

  if (!useIncremental) {
    await clearEventPassCache(staffUserId, eventId);
  }

  let page = 0;
  let hasMore = true;
  let latestHeader = null;
  let downloadedPasses = 0;

  while (hasMore) {
    const res = await checkinService.getEventManifest(eventId, {
      page,
      size: MANIFEST_PAGE_SIZE,
      since,
    });
    const chunk = res?.data || res;
    latestHeader = chunk;

    const passes = chunk.passes || [];
    if (passes.length > 0) {
      await savePassCacheBatch(
        staffUserId,
        eventId,
        passes,
        chunk.manifestVersion,
        chunk.expiresAt
      );
      downloadedPasses += passes.length;
    }

    if (typeof onProgress === 'function') {
      onProgress({
        page,
        totalPages: chunk.totalPages || 1,
        downloadedPasses,
        totalPasses: chunk.totalPasses || downloadedPasses,
      });
    }

    hasMore = Boolean(chunk.hasMore);
    page += 1;
  }

  if (latestHeader) {
    await saveManifestHeader(staffUserId, {
      ...latestHeader,
      totalPasses: statusData?.totalPasses ?? latestHeader.totalPasses ?? downloadedPasses,
    });
    await setSyncMetadata('active_staff_context', {
      staffUserId,
      eventId,
      manifestVersion: latestHeader.manifestVersion,
      updatedAt: new Date().toISOString(),
    });
  }

  return {
    updated: true,
    incremental: Boolean(useIncremental),
    manifestVersion: latestHeader?.manifestVersion || statusData?.manifestVersion,
    totalPasses: statusData?.totalPasses ?? latestHeader?.totalPasses ?? downloadedPasses,
    downloadedPasses,
  };
}

/**
 * Verifies a scanned QR code or pass identifier locally using IndexedDB cache.
 * Never invents authorization if manifest is missing or expired.
 */
export async function verifyPassOffline({ staffUserId, eventId, eventDayId = null, rawToken }) {
  const identifier = parseQrPayload(rawToken);
  if (!identifier) {
    return {
      ok: false,
      errorCode: 'INVALID_QR_TOKEN',
      message: 'The scanned QR code is empty or invalid.',
    };
  }

  if (!staffUserId) {
    return {
      ok: false,
      errorCode: 'UNAUTHENTICATED',
      message: 'Staff authentication context missing. Please sign in again when online.',
    };
  }

  const manifest = await getManifestHeader(staffUserId, eventId);
  if (!manifest) {
    return {
      ok: false,
      errorCode: 'OFFLINE_MANIFEST_MISSING',
      message: 'No offline event manifest is cached for this event. Connect briefly to download event verification data.',
    };
  }

  if (!isManifestFresh(manifest)) {
    return {
      ok: false,
      errorCode: 'OFFLINE_MANIFEST_STALE',
      message: 'Cached offline event manifest has expired. Reconnect to refresh event data before checking in passes.',
    };
  }

  const cachedPass = await lookupPassInCache(staffUserId, eventId, identifier);
  if (!cachedPass) {
    return {
      ok: false,
      errorCode: 'INVALID_QR_TOKEN',
      message: 'Pass not found in the cached manifest for the selected event.',
    };
  }

  // Resolve active event day from cached manifest
  const days = manifest.eventDays || [];
  let activeDay = null;
  if (eventDayId) {
    activeDay = days.find((d) => d.id === eventDayId) || null;
    if (!activeDay) {
      return {
        ok: false,
        errorCode: 'PASS_NOT_VALID_FOR_DAY',
        message: 'Selected check-in day was not found in cached event configuration.',
      };
    }
  } else if (days.length > 0) {
    const todayStr = new Date().toISOString().split('T')[0];
    activeDay = days.find((d) => d.eventDate === todayStr) || days[0];
  }

  const resolvedDayId = activeDay?.id || eventDayId || null;
  const baseResponse = {
    offline: true,
    manifestVersion: manifest.manifestVersion,
    passId: cachedPass.passId,
    passNumber: cachedPass.passNumber,
    category: cachedPass.category,
    eventId: manifest.eventId,
    eventName: manifest.eventName,
    eventCode: manifest.eventCode,
    venue: manifest.venue,
    eventDayId: resolvedDayId,
    dayNumber: activeDay?.dayNumber ?? 1,
    activeCheckInDay: `DAY_${activeDay?.dayNumber ?? 1}`,
    eventDate: activeDay?.eventDate || null,
    eventDayLabel: activeDay?.label || 'Day 1',
    attendeeName: `Pass Holder (${cachedPass.category || 'PASS'})`,
  };

  if (cachedPass.status === 'REVOKED') {
    return {
      ok: true,
      verification: {
        ...baseResponse,
        valid: false,
        eligibleForCheckIn: false,
        status: 'REVOKED',
        checkInStatus: 'REVOKED',
        message: 'Pass has been revoked (from cached event snapshot).',
      },
    };
  }

  if (cachedPass.status === 'NOT_ACTIVATED') {
    return {
      ok: true,
      verification: {
        ...baseResponse,
        valid: true,
        eligibleForCheckIn: false,
        status: 'NOT_ACTIVATED',
        checkInStatus: 'NOT_ACTIVATED',
        message: 'Pass has not been activated yet (from cached event snapshot).',
      },
    };
  }

  // Multi-day validity check
  if (resolvedDayId && Array.isArray(cachedPass.validDayIds) && cachedPass.validDayIds.length > 0) {
    if (!cachedPass.validDayIds.includes(resolvedDayId)) {
      return {
        ok: true,
        verification: {
          ...baseResponse,
          valid: true,
          eligibleForCheckIn: false,
          status: 'NOT_VALID_TODAY',
          checkInStatus: 'NOT_CHECKED_IN',
          message: `Pass is not valid for ${baseResponse.eventDayLabel} (Day ${baseResponse.dayNumber}).`,
        },
      };
    }
  }

  // Check local pending or synced queue on this device first so PENDING_SYNC is never mislabeled CHECKED_IN
  const alreadyHasAnyGoodies =
    Boolean(cachedPass.goodiesAlreadyProvidedForAttendee) ||
    (Array.isArray(cachedPass.goodiesProvidedDayIds) && cachedPass.goodiesProvidedDayIds.length > 0);
  const localDup = await findLocalCheckInForPassDay(staffUserId, eventId, cachedPass.passId, resolvedDayId);
  if (localDup) {
    const isPending = localDup.source === 'PENDING';
    return {
      ok: true,
      verification: {
        ...baseResponse,
        valid: true,
        eligibleForCheckIn: false,
        status: isPending ? 'PENDING_SYNC' : 'ALREADY_CHECKED_IN',
        checkInStatus: isPending ? 'PENDING_SYNC' : 'CHECKED_IN',
        alreadyCheckedIn: true,
        goodiesProvided: Boolean(localDup.record.goodiesProvided),
        goodiesAlreadyProvided: alreadyHasAnyGoodies || Boolean(localDup.record.goodiesProvided),
        goodiesProvidedAt: cachedPass.attendeeGoodiesProvidedAt || null,
        goodiesProvidedByName: cachedPass.attendeeGoodiesProvidedByName || null,
        checkedInAt: localDup.record.checkedInAt || localDup.record.scannedAt,
        localOperation: localDup.record,
        message: isPending
          ? 'Already scanned offline on this device and queued for sync (PENDING_SYNC).'
          : 'Already checked in and synced with server on this device.',
      },
    };
  }

  // Check server-known check-in from manifest snapshot
  if (resolvedDayId && Array.isArray(cachedPass.checkedInDayIds) && cachedPass.checkedInDayIds.includes(resolvedDayId)) {
    const goodies = Array.isArray(cachedPass.goodiesProvidedDayIds) && cachedPass.goodiesProvidedDayIds.includes(resolvedDayId);
    return {
      ok: true,
      verification: {
        ...baseResponse,
        valid: true,
        eligibleForCheckIn: false,
        status: 'ALREADY_CHECKED_IN',
        checkInStatus: 'CHECKED_IN',
        alreadyCheckedIn: true,
        goodiesProvided: goodies,
        goodiesAlreadyProvided: alreadyHasAnyGoodies || goodies,
        goodiesProvidedAt: cachedPass.attendeeGoodiesProvidedAt || null,
        goodiesProvidedByName: cachedPass.attendeeGoodiesProvidedByName || null,
        message: `Pass is already checked in for ${baseResponse.eventDayLabel}.`,
      },
    };
  }

  return {
    ok: true,
    verification: {
      ...baseResponse,
      valid: true,
      eligibleForCheckIn: true,
      status: 'READY_FOR_CHECKIN',
      checkInStatus: 'NOT_CHECKED_IN',
      alreadyCheckedIn: false,
      goodiesProvided: false,
      goodiesAlreadyProvided: alreadyHasAnyGoodies,
      goodiesProvidedAt: cachedPass.attendeeGoodiesProvidedAt || null,
      goodiesProvidedByName: cachedPass.attendeeGoodiesProvidedByName || null,
      message: alreadyHasAnyGoodies
        ? 'Verified via offline cache — ready to queue check-in. Goodies already provided earlier in this event.'
        : 'Verified via offline cache — ready to queue check-in.',
    },
  };
}

/**
 * Queues a validated offline check-in operation durably in IndexedDB.
 * Reuses existing pending record if the same pass/event/day was already queued offline.
 */
export async function queueCheckinOffline({
  staffUserId,
  eventId,
  checkInDayId = null,
  dayNumber = 1,
  eventDayLabel = 'Day 1',
  passId,
  passNumber,
  rawToken,
  category = null,
  goodiesProvided = false,
}) {
  const existing = await findLocalCheckInForPassDay(staffUserId, eventId, passId, checkInDayId);
  if (existing) {
    return {
      duplicate: true,
      source: existing.source,
      operation: existing.record,
    };
  }

  const cached = await lookupPassInCache(staffUserId, eventId, passId);
  const alreadyHasGoodies =
    Boolean(cached?.goodiesAlreadyProvidedForAttendee) ||
    (Array.isArray(cached?.goodiesProvidedDayIds) && cached.goodiesProvidedDayIds.length > 0);
  const effectiveGoodies = alreadyHasGoodies ? false : Boolean(goodiesProvided);

  const operationId = generateUuid();
  const deviceId = await getOrCreateDeviceId();
  const nowIso = new Date().toISOString();

  const operation = {
    operationId,
    idempotencyKey: operationId,
    passId,
    passNumber,
    rawToken: rawToken || passNumber,
    category,
    eventId,
    checkInDayId,
    dayNumber,
    eventDayLabel,
    goodiesProvided: effectiveGoodies,
    deviceId,
    staffUserId,
    scannedAt: nowIso,
    syncStatus: 'PENDING',
    retryCount: 0,
    nextRetryAt: 0,
    lastError: null,
    conflictReason: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  await enqueuePendingCheckin(operation);
  if (checkInDayId) {
    await updateCachedPassCheckInState(staffUserId, eventId, passId, checkInDayId, effectiveGoodies);
  }

  // Progressive enhancement: ask browser Background Sync if available
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && 'SyncManager' in window) {
    try {
      const reg = await navigator.serviceWorker.ready;
      if (reg?.sync) {
        await reg.sync.register('eventpass-checkin-sync');
      }
    } catch {
      // Optional; foreground/online listeners remain primary
    }
  }

  return {
    duplicate: false,
    operation,
  };
}
