/**
 * Durable IndexedDB Storage for EventPass Offline-First Check-In.
 *
 * Object Stores:
 *  - event-manifests        : Cached event metadata, eventDays, version, expiry (key: `${staffUserId}::${eventId}`)
 *  - pass-verification-cache: Lightweight pass verification records without PII (key: `${staffUserId}::${eventId}::${passId}`)
 *  - pending-checkins       : Durable queue of offline check-ins & conflict/failed items (key: operationId)
 *  - synced-checkins        : Confirmed offline-to-server check-ins (key: operationId)
 *  - sync-metadata          : Device identity, active staff context, and sync summary metadata
 *
 * Security:
 *  - JWT tokens are NEVER stored in IndexedDB.
 *  - All cached event/pass data is strictly scoped to (staffUserId, eventId).
 *  - Auth-bound caches are cleared on logout or access revocation.
 */

const DB_NAME = 'eventpass_offline_checkin_db';
const DB_VERSION = 1;

export const STORES = {
  EVENT_MANIFESTS: 'event-manifests',
  PASS_CACHE: 'pass-verification-cache',
  PENDING_CHECKINS: 'pending-checkins',
  SYNCED_CHECKINS: 'synced-checkins',
  SYNC_METADATA: 'sync-metadata',
};

let dbPromise = null;

function openCheckinDb() {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB is not supported in this environment'));
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = event.target.result;

      if (!db.objectStoreNames.contains(STORES.EVENT_MANIFESTS)) {
        const manifests = db.createObjectStore(STORES.EVENT_MANIFESTS, { keyPath: 'manifestKey' });
        manifests.createIndex('by_staff', 'staffUserId', { unique: false });
        manifests.createIndex('by_event', 'eventId', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.PASS_CACHE)) {
        const passes = db.createObjectStore(STORES.PASS_CACHE, { keyPath: 'cacheKey' });
        passes.createIndex('by_staff_event', ['staffUserId', 'eventId'], { unique: false });
        passes.createIndex('by_pass_number', ['staffUserId', 'eventId', 'passNumberUpper'], { unique: false });
        passes.createIndex('by_unique_code', ['staffUserId', 'eventId', 'uniqueCodeUpper'], { unique: false });
        passes.createIndex('by_token_hash', ['staffUserId', 'eventId', 'tokenHash'], { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.PENDING_CHECKINS)) {
        const pending = db.createObjectStore(STORES.PENDING_CHECKINS, { keyPath: 'operationId' });
        pending.createIndex('by_staff_event', ['staffUserId', 'eventId'], { unique: false });
        pending.createIndex('by_sync_status', ['staffUserId', 'syncStatus'], { unique: false });
        pending.createIndex('by_pass_event_day', ['staffUserId', 'eventId', 'passId', 'checkInDayId'], { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.SYNCED_CHECKINS)) {
        const synced = db.createObjectStore(STORES.SYNCED_CHECKINS, { keyPath: 'operationId' });
        synced.createIndex('by_staff_event', ['staffUserId', 'eventId'], { unique: false });
        synced.createIndex('by_pass_event_day', ['staffUserId', 'eventId', 'passId', 'checkInDayId'], { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.SYNC_METADATA)) {
        db.createObjectStore(STORES.SYNC_METADATA, { keyPath: 'key' });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };

    request.onerror = () => {
      dbPromise = null;
      reject(request.error || new Error('Failed to open IndexedDB'));
    };
  });

  return dbPromise;
}

export function resetDbConnectionForTest() {
  if (dbPromise) {
    dbPromise.then((db) => db.close()).catch(() => {});
  }
  dbPromise = null;
}

function reqToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
}

export function generateUuid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export async function sha256Hex(input) {
  if (!input || typeof crypto === 'undefined' || !crypto.subtle) return null;
  try {
    const data = new TextEncoder().encode(input);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return null;
  }
}

export async function getOrCreateDeviceId() {
  try {
    const db = await openCheckinDb();
    const tx = db.transaction([STORES.SYNC_METADATA], 'readwrite');
    const store = tx.objectStore(STORES.SYNC_METADATA);
    const existing = await reqToPromise(store.get('device_id'));
    if (existing?.value) {
      await txDone(tx);
      return existing.value;
    }
    const newId = `dev-${generateUuid()}`;
    store.put({ key: 'device_id', value: newId, createdAt: Date.now() });
    await txDone(tx);
    return newId;
  } catch {
    return `dev-ephemeral-${generateUuid().slice(0, 8)}`;
  }
}

export async function setSyncMetadata(key, value) {
  const db = await openCheckinDb();
  const tx = db.transaction([STORES.SYNC_METADATA], 'readwrite');
  tx.objectStore(STORES.SYNC_METADATA).put({ key, value, updatedAt: Date.now() });
  await txDone(tx);
}

export async function getSyncMetadata(key) {
  const db = await openCheckinDb();
  const tx = db.transaction([STORES.SYNC_METADATA], 'readonly');
  const row = await reqToPromise(tx.objectStore(STORES.SYNC_METADATA).get(key));
  await txDone(tx);
  return row ? row.value : null;
}

export async function saveManifestHeader(staffUserId, manifest) {
  const db = await openCheckinDb();
  const tx = db.transaction([STORES.EVENT_MANIFESTS], 'readwrite');
  const store = tx.objectStore(STORES.EVENT_MANIFESTS);
  const manifestKey = `${staffUserId}::${manifest.eventId}`;
  store.put({
    manifestKey,
    staffUserId,
    eventId: manifest.eventId,
    eventCode: manifest.eventCode,
    eventName: manifest.eventName,
    eventStatus: manifest.eventStatus,
    checkInPolicy: manifest.checkInPolicy,
    timezone: manifest.timezone,
    venue: manifest.venue,
    eventDays: manifest.eventDays || [],
    manifestVersion: manifest.manifestVersion,
    generatedAt: manifest.generatedAt,
    expiresAt: manifest.expiresAt,
    maxOfflineAgeSeconds: manifest.maxOfflineAgeSeconds || 43200,
    totalPasses: manifest.totalPasses || 0,
    lastSyncedAt: new Date().toISOString(),
  });
  await txDone(tx);
}

export async function getManifestHeader(staffUserId, eventId) {
  if (!staffUserId || !eventId) return null;
  const db = await openCheckinDb();
  const tx = db.transaction([STORES.EVENT_MANIFESTS], 'readonly');
  const record = await reqToPromise(
    tx.objectStore(STORES.EVENT_MANIFESTS).get(`${staffUserId}::${eventId}`)
  );
  await txDone(tx);
  return record || null;
}

export async function clearEventPassCache(staffUserId, eventId) {
  const db = await openCheckinDb();
  const tx = db.transaction([STORES.PASS_CACHE], 'readwrite');
  const index = tx.objectStore(STORES.PASS_CACHE).index('by_staff_event');
  const keys = await reqToPromise(index.getAllKeys(IDBKeyRange.only([staffUserId, eventId])));
  const store = tx.objectStore(STORES.PASS_CACHE);
  for (const key of keys) {
    store.delete(key);
  }
  await txDone(tx);
}

export async function savePassCacheBatch(staffUserId, eventId, passes, manifestVersion, expiresAt) {
  if (!passes || passes.length === 0) return;
  const db = await openCheckinDb();
  const tx = db.transaction([STORES.PASS_CACHE], 'readwrite');
  const store = tx.objectStore(STORES.PASS_CACHE);
  const syncedAt = new Date().toISOString();

  for (const p of passes) {
    store.put({
      cacheKey: `${staffUserId}::${eventId}::${p.passId}`,
      staffUserId,
      eventId,
      passId: p.passId,
      passNumber: p.passNumber,
      passNumberUpper: (p.passNumber || '').toUpperCase(),
      uniqueCode: p.uniqueCode || null,
      uniqueCodeUpper: (p.uniqueCode || '').toUpperCase(),
      tokenHash: p.tokenHash || '',
      category: p.category || 'GENERAL',
      status: p.status || 'NOT_ACTIVATED',
      qrRequired: Boolean(p.qrRequired),
      validDayIds: p.validDayIds || [],
      checkedInDayIds: p.checkedInDayIds || [],
      goodiesProvidedDayIds: p.goodiesProvidedDayIds || [],
      goodiesAlreadyProvidedForAttendee: Boolean(p.goodiesAlreadyProvidedForAttendee),
      attendeeGoodiesProvidedAt: p.attendeeGoodiesProvidedAt || null,
      attendeeGoodiesProvidedByName: p.attendeeGoodiesProvidedByName || null,
      manifestVersion,
      syncedAt,
      expiresAt,
      updatedAt: p.updatedAt || syncedAt,
    });
  }
  await txDone(tx);
}

export async function lookupPassInCache(staffUserId, eventId, identifier) {
  if (!staffUserId || !eventId || !identifier) return null;
  const trimmed = identifier.trim();
  const upper = trimmed.toUpperCase();
  const hashed = await sha256Hex(trimmed);

  const db = await openCheckinDb();
  const tx = db.transaction([STORES.PASS_CACHE], 'readonly');
  const store = tx.objectStore(STORES.PASS_CACHE);

  // 1. By direct passId UUID
  const byDirectKey = await reqToPromise(store.get(`${staffUserId}::${eventId}::${trimmed}`));
  if (byDirectKey) {
    await txDone(tx);
    return byDirectKey;
  }

  // 2. By passNumber (case-insensitive)
  const byPassNo = await reqToPromise(
    store.index('by_pass_number').get(IDBKeyRange.only([staffUserId, eventId, upper]))
  );
  if (byPassNo) {
    await txDone(tx);
    return byPassNo;
  }

  // 3. By uniqueCode (case-insensitive)
  const byUniqueCode = await reqToPromise(
    store.index('by_unique_code').get(IDBKeyRange.only([staffUserId, eventId, upper]))
  );
  if (byUniqueCode) {
    await txDone(tx);
    return byUniqueCode;
  }

  // 4. By SHA-256 hash of raw token
  if (hashed) {
    const byHashedToken = await reqToPromise(
      store.index('by_token_hash').get(IDBKeyRange.only([staffUserId, eventId, hashed]))
    );
    if (byHashedToken) {
      await txDone(tx);
      return byHashedToken;
    }
  }

  // 5. By direct tokenHash
  const byRawHash = await reqToPromise(
    store.index('by_token_hash').get(IDBKeyRange.only([staffUserId, eventId, trimmed]))
  );
  await txDone(tx);
  return byRawHash || null;
}

export async function updateCachedPassCheckInState(staffUserId, eventId, passId, dayId, goodiesProvided) {
  if (!staffUserId || !eventId || !passId || !dayId) return;
  const db = await openCheckinDb();
  const tx = db.transaction([STORES.PASS_CACHE], 'readwrite');
  const store = tx.objectStore(STORES.PASS_CACHE);
  const key = `${staffUserId}::${eventId}::${passId}`;
  const existing = await reqToPromise(store.get(key));
  if (existing) {
    const checkedInDays = new Set(existing.checkedInDayIds || []);
    checkedInDays.add(dayId);
    existing.checkedInDayIds = Array.from(checkedInDays);
    if (goodiesProvided) {
      const goodiesDays = new Set(existing.goodiesProvidedDayIds || []);
      goodiesDays.add(dayId);
      existing.goodiesProvidedDayIds = Array.from(goodiesDays);
      existing.goodiesAlreadyProvidedForAttendee = true;
    }
    store.put(existing);
  }
  await txDone(tx);
}

export async function findLocalCheckInForPassDay(staffUserId, eventId, passId, checkInDayId) {
  if (!staffUserId || !eventId || !passId) return null;
  const db = await openCheckinDb();
  const tx = db.transaction([STORES.PENDING_CHECKINS, STORES.SYNCED_CHECKINS], 'readonly');

  const pendingMatches = await reqToPromise(
    tx.objectStore(STORES.PENDING_CHECKINS)
      .index('by_staff_event')
      .getAll(IDBKeyRange.only([staffUserId, eventId]))
  );
  const matchingPending = (pendingMatches || []).find(
    (item) =>
      item.passId === passId &&
      (!checkInDayId || !item.checkInDayId || item.checkInDayId === checkInDayId) &&
      (item.syncStatus === 'PENDING' || item.syncStatus === 'SYNC_FAILED' || item.syncStatus === 'CONFLICT')
  );
  if (matchingPending) {
    await txDone(tx);
    return { source: 'PENDING', record: matchingPending };
  }

  const syncedMatches = await reqToPromise(
    tx.objectStore(STORES.SYNCED_CHECKINS)
      .index('by_staff_event')
      .getAll(IDBKeyRange.only([staffUserId, eventId]))
  );
  const matchingSynced = (syncedMatches || []).find(
    (item) =>
      item.passId === passId &&
      (!checkInDayId || !item.checkInDayId || item.checkInDayId === checkInDayId)
  );
  await txDone(tx);
  return matchingSynced ? { source: 'SYNCED', record: matchingSynced } : null;
}

export async function enqueuePendingCheckin(operation) {
  const db = await openCheckinDb();
  const tx = db.transaction([STORES.PENDING_CHECKINS], 'readwrite');
  tx.objectStore(STORES.PENDING_CHECKINS).put(operation);
  await txDone(tx);
  return operation;
}

export async function getAllPendingCheckins(staffUserId, eventId = null) {
  if (!staffUserId) return [];
  const db = await openCheckinDb();
  const tx = db.transaction([STORES.PENDING_CHECKINS], 'readonly');
  const store = tx.objectStore(STORES.PENDING_CHECKINS);

  let items = [];
  if (eventId) {
    items = await reqToPromise(store.index('by_staff_event').getAll(IDBKeyRange.only([staffUserId, eventId])));
  } else {
    const all = await reqToPromise(store.getAll());
    items = (all || []).filter((item) => item.staffUserId === staffUserId);
  }
  await txDone(tx);
  return (items || []).sort((a, b) => (a.scannedAt || '').localeCompare(b.scannedAt || ''));
}

export async function getAllSyncedCheckins(staffUserId, eventId = null) {
  if (!staffUserId) return [];
  const db = await openCheckinDb();
  const tx = db.transaction([STORES.SYNCED_CHECKINS], 'readonly');
  const store = tx.objectStore(STORES.SYNCED_CHECKINS);

  let items = [];
  if (eventId) {
    items = await reqToPromise(store.index('by_staff_event').getAll(IDBKeyRange.only([staffUserId, eventId])));
  } else {
    const all = await reqToPromise(store.getAll());
    items = (all || []).filter((item) => item.staffUserId === staffUserId);
  }
  await txDone(tx);
  return items || [];
}

export async function markOperationConfirmed(operation, serverCheckIn) {
  const db = await openCheckinDb();
  const tx = db.transaction([STORES.PENDING_CHECKINS, STORES.SYNCED_CHECKINS], 'readwrite');
  tx.objectStore(STORES.PENDING_CHECKINS).delete(operation.operationId);
  tx.objectStore(STORES.SYNCED_CHECKINS).put({
    operationId: operation.operationId,
    idempotencyKey: operation.idempotencyKey,
    staffUserId: operation.staffUserId,
    eventId: operation.eventId,
    passId: serverCheckIn?.passId || operation.passId,
    passNumber: serverCheckIn?.passNumber || operation.passNumber,
    checkInDayId: serverCheckIn?.eventDayId || operation.checkInDayId,
    checkInId: serverCheckIn?.checkInId || null,
    goodiesProvided: Boolean(serverCheckIn?.goodiesProvided ?? operation.goodiesProvided),
    checkedInAt: serverCheckIn?.checkedInAt || new Date().toISOString(),
    scannedAt: operation.scannedAt,
    syncedAt: new Date().toISOString(),
    replayed: Boolean(serverCheckIn?.replayed),
    syncStatus: 'CONFIRMED',
  });
  await txDone(tx);
}

export async function updatePendingOperation(operationId, patch) {
  const db = await openCheckinDb();
  const tx = db.transaction([STORES.PENDING_CHECKINS], 'readwrite');
  const store = tx.objectStore(STORES.PENDING_CHECKINS);
  const existing = await reqToPromise(store.get(operationId));
  if (existing) {
    store.put({
      ...existing,
      ...patch,
      updatedAt: new Date().toISOString(),
    });
  }
  await txDone(tx);
}

export async function removePendingOperation(operationId) {
  const db = await openCheckinDb();
  const tx = db.transaction([STORES.PENDING_CHECKINS], 'readwrite');
  tx.objectStore(STORES.PENDING_CHECKINS).delete(operationId);
  await txDone(tx);
}

export async function getOfflineQueueStats(staffUserId, eventId = null) {
  if (!staffUserId) {
    return { pendingCount: 0, syncFailedCount: 0, conflictCount: 0, syncedCount: 0, lastSyncAt: null };
  }
  const [pendingAll, syncedAll, lastSyncAt] = await Promise.all([
    getAllPendingCheckins(staffUserId, eventId),
    getAllSyncedCheckins(staffUserId, eventId),
    getSyncMetadata(`last_sync_${staffUserId}`),
  ]);

  let pendingCount = 0;
  let syncFailedCount = 0;
  let conflictCount = 0;

  for (const op of pendingAll) {
    if (op.syncStatus === 'PENDING') pendingCount++;
    else if (op.syncStatus === 'SYNC_FAILED') syncFailedCount++;
    else if (op.syncStatus === 'CONFLICT' || op.syncStatus === 'INVALID') conflictCount++;
  }

  return {
    pendingCount,
    syncFailedCount,
    conflictCount,
    syncedCount: syncedAll.length,
    lastSyncAt,
  };
}

/**
 * Security cleanup: Clears cached event manifests and pass verification caches
 * when a staff member logs out or loses authorization.
 */
export async function clearAuthBoundOfflineCaches(staffUserId = null) {
  try {
    const db = await openCheckinDb();
    const tx = db.transaction([STORES.EVENT_MANIFESTS, STORES.PASS_CACHE, STORES.SYNC_METADATA], 'readwrite');

    if (staffUserId) {
      const mIndex = tx.objectStore(STORES.EVENT_MANIFESTS).index('by_staff');
      const mKeys = await reqToPromise(mIndex.getAllKeys(IDBKeyRange.only(staffUserId)));
      for (const k of mKeys) tx.objectStore(STORES.EVENT_MANIFESTS).delete(k);

      const pKeys = await reqToPromise(tx.objectStore(STORES.PASS_CACHE).getAllKeys());
      for (const k of pKeys) {
        if (typeof k === 'string' && k.startsWith(`${staffUserId}::`)) {
          tx.objectStore(STORES.PASS_CACHE).delete(k);
        }
      }
      tx.objectStore(STORES.SYNC_METADATA).delete('active_staff_context');
    } else {
      tx.objectStore(STORES.EVENT_MANIFESTS).clear();
      tx.objectStore(STORES.PASS_CACHE).clear();
      tx.objectStore(STORES.SYNC_METADATA).delete('active_staff_context');
    }

    await txDone(tx);
  } catch (err) {
    console.warn('Failed to clear auth-bound offline caches:', err);
  }
}
