import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// 1. Minimal in-memory IndexedDB + browser global shim that persists across simulated page reloads
const backingStores = new Map();

function getDbBacking(name) {
  if (!backingStores.has(name)) {
    backingStores.set(name, new Map());
  }
  return backingStores.get(name);
}

function makeReq(executor) {
  const req = { result: undefined, error: null, onsuccess: null, onerror: null, onupgradeneeded: null };
  queueMicrotask(() => {
    try {
      req.result = executor(req);
      if (typeof req.onsuccess === 'function') req.onsuccess({ target: req });
    } catch (err) {
      req.error = err;
      if (typeof req.onerror === 'function') req.onerror({ target: req });
    }
  });
  return req;
}

function makeRangeCheck(query) {
  if (query && query.__idbOnly !== undefined) {
    const target = JSON.stringify(query.__idbOnly);
    return (val) => JSON.stringify(val) === target;
  }
  if (query !== undefined && query !== null) {
    const target = JSON.stringify(query);
    return (val) => JSON.stringify(val) === target;
  }
  return () => true;
}

function extractKeyPath(record, keyPath) {
  if (Array.isArray(keyPath)) {
    return keyPath.map((k) => record?.[k]);
  }
  return record?.[keyPath];
}

globalThis.IDBKeyRange = {
  only(val) {
    return { __idbOnly: val };
  },
};

globalThis.indexedDB = {
  open(name) {
    const stores = getDbBacking(name);
    const req = { result: null, error: null, onsuccess: null, onerror: null, onupgradeneeded: null };

    const db = {
      onversionchange: null,
      close() {},
      objectStoreNames: {
        contains(storeName) {
          return stores.has(storeName);
        },
      },
      createObjectStore(storeName, opts = {}) {
        const meta = { keyPath: opts.keyPath, indexes: new Map(), records: new Map() };
        stores.set(storeName, meta);
        return {
          createIndex(indexName, keyPath) {
            meta.indexes.set(indexName, keyPath);
          },
        };
      },
      transaction(storeNames, _mode) {
        const tx = { oncomplete: null, onerror: null, onabort: null, _completed: false };
        let pendingOps = 0;
        let idleTimer = null;
        const completeIfIdle = () => {
          if (idleTimer) clearTimeout(idleTimer);
          idleTimer = setTimeout(() => {
            idleTimer = null;
            if (pendingOps === 0 && !tx._completed) {
              tx._completed = true;
              if (typeof tx.oncomplete === 'function') {
                tx.oncomplete();
              }
            }
          }, 0);
        };

        const makeStoreApi = (storeName) => {
          const meta = stores.get(storeName);
          const wrapOp = (fn) => {
            pendingOps++;
            return makeReq(() => {
              try {
                return fn();
              } finally {
                pendingOps--;
                completeIfIdle();
              }
            });
          };
          return {
            put(record) {
              return wrapOp(() => {
                const key = extractKeyPath(record, meta.keyPath);
                meta.records.set(String(key), structuredClone(record));
                return key;
              });
            },
            delete(key) {
              return wrapOp(() => {
                meta.records.delete(String(key));
              });
            },
            clear() {
              return wrapOp(() => {
                meta.records.clear();
              });
            },
            get(key) {
              return wrapOp(() => {
                const v = meta.records.get(String(key));
                return v ? structuredClone(v) : undefined;
              });
            },
            getAll() {
              return wrapOp(() => Array.from(meta.records.values()).map((v) => structuredClone(v)));
            },
            getAllKeys() {
              return wrapOp(() => Array.from(meta.records.keys()));
            },
            index(indexName) {
              const idxKeyPath = meta.indexes.get(indexName);
              return {
                get(query) {
                  return wrapOp(() => {
                    const match = makeRangeCheck(query);
                    for (const rec of meta.records.values()) {
                      if (match(extractKeyPath(rec, idxKeyPath))) return structuredClone(rec);
                    }
                    return undefined;
                  });
                },
                getAll(query) {
                  return wrapOp(() => {
                    const match = makeRangeCheck(query);
                    const out = [];
                    for (const rec of meta.records.values()) {
                      if (match(extractKeyPath(rec, idxKeyPath))) out.push(structuredClone(rec));
                    }
                    return out;
                  });
                },
                getAllKeys(query) {
                  return wrapOp(() => {
                    const match = makeRangeCheck(query);
                    const out = [];
                    for (const [k, rec] of meta.records.entries()) {
                      if (match(extractKeyPath(rec, idxKeyPath))) out.push(k);
                    }
                    return out;
                  });
                },
              };
            },
          };
        };

        completeIfIdle();
        return {
          ...tx,
          set oncomplete(fn) {
            tx.oncomplete = fn;
            if (tx._completed && typeof fn === 'function') {
              queueMicrotask(fn);
            }
          },
          get oncomplete() {
            return tx.oncomplete;
          },
          objectStore(name) {
            return makeStoreApi(name);
          },
        };
      },
    };

    queueMicrotask(() => {
      req.result = db;
      if (stores.size === 0 && typeof req.onupgradeneeded === 'function') {
        req.onupgradeneeded({ target: req });
      }
      if (typeof req.onsuccess === 'function') {
        req.onsuccess({ target: req });
      }
    });
    return req;
  },
};

// Mock checkinService cleanly so syncEngine & offlineCheckinEngine can be tested end-to-end
const mockApiState = {
  online: true,
  manifestResponse: null,
  manifestStatus: null,
  syncHandler: null,
  syncCalls: [],
};

globalThis.__MOCK_CHECKIN_SERVICE__ = {
  async getEventManifestStatus() {
    if (!mockApiState.online) throw { code: 'ERR_NETWORK', message: 'Network Error' };
    return { data: mockApiState.manifestStatus };
  },
  async getEventManifest() {
    if (!mockApiState.online) throw { code: 'ERR_NETWORK', message: 'Network Error' };
    return { data: mockApiState.manifestResponse };
  },
  async syncCheckinBatch(eventId, deviceId, operations) {
    if (!mockApiState.online) throw { code: 'ERR_NETWORK', message: 'Network Error' };
    mockApiState.syncCalls.push({ eventId, deviceId, operations });
    return { data: mockApiState.syncHandler(eventId, deviceId, operations) };
  },
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.includes('Api-Services/checkinService')) {
      return { shortCircuit: true, url: 'mock://checkinService' };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === 'mock://checkinService') {
      return {
        shortCircuit: true,
        format: 'module',
        source: 'export default globalThis.__MOCK_CHECKIN_SERVICE__;',
      };
    }
    return nextLoad(url, context);
  },
});

const dbMod = await import('../checkinDb.js');
const engineMod = await import('../offlineCheckinEngine.js');
const syncMod = await import('../syncEngine.js');

const STAFF_ID = 'staff-uuid-001';
const EVENT_ID = 'event-uuid-001';
const DAY1_ID = 'day-uuid-001';
const DAY2_ID = 'day-uuid-002';

test('Offline-first IndexedDB lifecycle: manifest download, offline QR lookup, duplicate prevention, refresh persistence, and auto-sync', async () => {
  backingStores.clear();
  dbMod.resetDbConnectionForTest();
  mockApiState.online = true;
  mockApiState.syncCalls = [];

  const rawSecretToken = 'SECRET_RAW_TOKEN_999';
  const rawTokenHash = await dbMod.sha256Hex(rawSecretToken);

  mockApiState.manifestStatus = {
    eventId: EVENT_ID,
    manifestVersion: 'v1-abc123',
    totalPasses: 3,
  };

  mockApiState.manifestResponse = {
    manifestVersion: 'v1-abc123',
    generatedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    maxOfflineAgeSeconds: 43200,
    eventId: EVENT_ID,
    eventCode: 'RCF26',
    eventName: 'Renaissance Coffee Festival',
    eventStatus: 'ACTIVE',
    checkInPolicy: 'MULTI_DAY',
    timezone: 'UTC',
    venue: 'RU Indore',
    eventDays: [
      { id: DAY1_ID, dayNumber: 1, eventDate: new Date().toISOString().split('T')[0], label: 'Day 1' },
      { id: DAY2_ID, dayNumber: 2, eventDate: '2026-12-05', label: 'Day 2' },
    ],
    page: 0,
    size: 1000,
    totalPasses: 3,
    totalPages: 1,
    hasMore: false,
    incremental: false,
    passes: [
      {
        passId: 'pass-1',
        passNumber: 'RCF26-AAAA1111-0001',
        uniqueCode: 'AAAA1111',
        tokenHash: rawTokenHash,
        category: 'STUDENT',
        status: 'ACTIVATED',
        qrRequired: true,
        validDayIds: [DAY1_ID],
        checkedInDayIds: [],
        goodiesProvidedDayIds: [],
      },
      {
        passId: 'pass-2',
        passNumber: 'RCF26-BBBB2222-0002',
        uniqueCode: 'BBBB2222',
        tokenHash: '',
        category: 'VIP',
        status: 'REVOKED',
        qrRequired: false,
        validDayIds: [DAY1_ID],
        checkedInDayIds: [],
        goodiesProvidedDayIds: [],
      },
      {
        passId: 'pass-3',
        passNumber: 'RCF26-CCCC3333-0003',
        uniqueCode: 'CCCC3333',
        tokenHash: '',
        category: 'STUDENT',
        status: 'ACTIVATED',
        qrRequired: true,
        validDayIds: [DAY1_ID],
        checkedInDayIds: [],
        goodiesProvidedDayIds: [],
      },
    ],
  };

  // 1. Download manifest into IndexedDB
  const dl = await engineMod.downloadOrRefreshManifest(STAFF_ID, EVENT_ID);
  assert.equal(dl.updated, true);
  assert.equal(dl.manifestVersion, 'v1-abc123');

  // 2. Switch offline and verify pass via canonical QR URL
  mockApiState.online = false;
  const v1 = await engineMod.verifyPassOffline({
    staffUserId: STAFF_ID,
    eventId: EVENT_ID,
    eventDayId: DAY1_ID,
    rawToken: 'https://event.areyoureporting.com/activate/RCF26-AAAA1111-0001',
  });
  assert.equal(v1.ok, true);
  assert.equal(v1.verification.eligibleForCheckIn, true);
  assert.equal(v1.verification.passId, 'pass-1');

  // Verify SHA-256 rawToken lookup works offline too
  const vBySecret = await engineMod.verifyPassOffline({
    staffUserId: STAFF_ID,
    eventId: EVENT_ID,
    eventDayId: DAY1_ID,
    rawToken: rawSecretToken,
  });
  assert.equal(vBySecret.ok, true);
  assert.equal(vBySecret.verification.passId, 'pass-1');

  // Verify revoked pass is rejected offline
  const vRevoked = await engineMod.verifyPassOffline({
    staffUserId: STAFF_ID,
    eventId: EVENT_ID,
    eventDayId: DAY1_ID,
    rawToken: 'RCF26-BBBB2222-0002',
  });
  assert.equal(vRevoked.verification.eligibleForCheckIn, false);
  assert.equal(vRevoked.verification.status, 'REVOKED');

  // 3. Queue offline check-in with Goodies Provided = true
  const q1 = await engineMod.queueCheckinOffline({
    staffUserId: STAFF_ID,
    eventId: EVENT_ID,
    checkInDayId: DAY1_ID,
    passId: 'pass-1',
    passNumber: 'RCF26-AAAA1111-0001',
    goodiesProvided: true,
  });
  assert.equal(q1.duplicate, false);
  assert.equal(q1.operation.syncStatus, 'PENDING');
  assert.equal(q1.operation.goodiesProvided, true);

  // 4. Scenario A: Scanning same pass again offline does NOT create another pending item
  const v1Dup = await engineMod.verifyPassOffline({
    staffUserId: STAFF_ID,
    eventId: EVENT_ID,
    eventDayId: DAY1_ID,
    rawToken: 'RCF26-AAAA1111-0001',
  });
  assert.equal(v1Dup.verification.eligibleForCheckIn, false);
  assert.equal(v1Dup.verification.status, 'PENDING_SYNC');

  const q1Dup = await engineMod.queueCheckinOffline({
    staffUserId: STAFF_ID,
    eventId: EVENT_ID,
    checkInDayId: DAY1_ID,
    passId: 'pass-1',
    passNumber: 'RCF26-AAAA1111-0001',
    goodiesProvided: true,
  });
  assert.equal(q1Dup.duplicate, true);

  // Queue second pass offline
  await engineMod.queueCheckinOffline({
    staffUserId: STAFF_ID,
    eventId: EVENT_ID,
    checkInDayId: DAY1_ID,
    passId: 'pass-3',
    passNumber: 'RCF26-CCCC3333-0003',
    goodiesProvided: false,
  });

  // 5. Simulate browser refresh / restart: reset IDB connection and verify pending operations persist
  dbMod.resetDbConnectionForTest();
  const statsAfterReload = await dbMod.getOfflineQueueStats(STAFF_ID, EVENT_ID);
  assert.equal(statsAfterReload.pendingCount, 2);
  assert.equal(statsAfterReload.syncedCount, 0);

  // 6. Simulate connectivity returning with transient failure first (remains queued with retry backoff)
  mockApiState.online = true;
  mockApiState.syncHandler = () => {
    throw { code: 'ERR_NETWORK', message: 'Temporary 503' };
  };
  const failedSync = await syncMod.syncPendingCheckins({ staffUserId: STAFF_ID, eventId: EVENT_ID, forceAllDue: true });
  assert.equal(failedSync.failed, 2);
  const stillPending = await dbMod.getAllPendingCheckins(STAFF_ID, EVENT_ID);
  assert.equal(stillPending.length, 2);
  assert.equal(stillPending[0].retryCount, 1);
  assert.ok(stillPending[0].nextRetryAt > Date.now());

  // 7. Next sync succeeds for pass-1 (CONFIRMED) and reports CONFLICT_REVOKED for pass-3
  mockApiState.syncHandler = (_evId, _devId, ops) => ({
    results: ops.map((op) =>
      op.passId === 'pass-1'
        ? {
            operationId: op.operationId,
            idempotencyKey: op.idempotencyKey,
            passId: op.passId,
            eventDayId: op.eventDayId,
            status: 'CONFIRMED',
            checkIn: {
              checkInId: 'ci-server-1',
              passId: 'pass-1',
              passNumber: 'RCF26-AAAA1111-0001',
              eventDayId: DAY1_ID,
              goodiesProvided: op.goodiesProvided,
              checkedInAt: new Date().toISOString(),
            },
          }
        : {
            operationId: op.operationId,
            idempotencyKey: op.idempotencyKey,
            passId: op.passId,
            eventDayId: op.eventDayId,
            status: 'CONFLICT_REVOKED',
            errorCode: 'PASS_REVOKED',
            message: 'Pass was revoked on server after manifest download.',
          }
    ),
  });

  const okSync = await syncMod.syncPendingCheckins({ staffUserId: STAFF_ID, eventId: EVENT_ID, forceAllDue: true });
  assert.equal(okSync.confirmed, 1);
  assert.equal(okSync.conflicts, 1);

  const finalStats = await dbMod.getOfflineQueueStats(STAFF_ID, EVENT_ID);
  assert.equal(finalStats.pendingCount, 0);
  assert.equal(finalStats.syncedCount, 1);
  assert.equal(finalStats.conflictCount, 1);

  // Repeated sync does not re-send already-synced or conflicted records
  const prevCalls = mockApiState.syncCalls.length;
  const repeatSync = await syncMod.syncPendingCheckins({ staffUserId: STAFF_ID, eventId: EVENT_ID, forceAllDue: true });
  assert.equal(repeatSync.totalProcessed, 0);
  assert.equal(mockApiState.syncCalls.length, prevCalls);

  // 8. Stale manifest rejection check
  await dbMod.saveManifestHeader(STAFF_ID, {
    ...mockApiState.manifestResponse,
    expiresAt: new Date(Date.now() - 60_000).toISOString(),
  });
  const staleCheck = await engineMod.verifyPassOffline({
    staffUserId: STAFF_ID,
    eventId: EVENT_ID,
    eventDayId: DAY1_ID,
    rawToken: 'RCF26-AAAA1111-0001',
  });
  assert.equal(staleCheck.ok, false);
  assert.equal(staleCheck.errorCode, 'OFFLINE_MANIFEST_STALE');

  // 9. Logout clears auth-bound manifest and pass cache
  await dbMod.clearAuthBoundOfflineCaches(STAFF_ID);
  const clearedManifest = await dbMod.getManifestHeader(STAFF_ID, EVENT_ID);
  assert.equal(clearedManifest, null);
});
