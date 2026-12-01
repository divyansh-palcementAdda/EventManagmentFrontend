import React, { useState } from 'react';
import {
  Wifi,
  WifiOff,
  RefreshCw,
  Database,
  AlertTriangle,
  CheckCircle2,
  Clock,
  X,
  RotateCcw,
  Trash2,
  ChevronRight,
  Gift,
} from 'lucide-react';

const OfflineSyncMonitor = ({
  isOnline,
  isSyncing,
  queueStats,
  manifestInfo,
  manifestDownloading,
  pendingItems = [],
  onSyncNow,
  onRefreshManifest,
  onRetryOperation,
  onDismissOperation,
  selectedEventName,
  selectedDayLabel,
}) => {
  const [queueModalOpen, setQueueModalOpen] = useState(false);

  const pendingCount = queueStats?.pendingCount ?? 0;
  const syncFailedCount = queueStats?.syncFailedCount ?? 0;
  const conflictCount = queueStats?.conflictCount ?? 0;
  const syncedCount = queueStats?.syncedCount ?? 0;
  const issueCount = syncFailedCount + conflictCount;

  return (
    <>
      <div className="bg-[#0c101d] rounded-2xl p-3.5 border border-[#181f32] space-y-2.5">
        {/* Top Connection & Sync Action Row */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {isOnline ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                <Wifi className="w-3.5 h-3.5 text-emerald-400" />
                Online
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/35 animate-pulse">
                <WifiOff className="w-3.5 h-3.5 text-amber-400" />
                Offline Mode
              </span>
            )}

            {manifestInfo ? (
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium border ${
                  manifestInfo.isFresh
                    ? 'bg-purple-500/10 text-purple-300 border-purple-500/25'
                    : 'bg-rose-500/15 text-rose-300 border-rose-500/35'
                }`}
                title={`Manifest ${manifestInfo.manifestVersion || ''} • Synced ${
                  manifestInfo.lastSyncedAt ? new Date(manifestInfo.lastSyncedAt).toLocaleTimeString() : 'N/A'
                }`}
              >
                <Database className="w-3 h-3" />
                {manifestInfo.isFresh
                  ? `Cache: ${manifestInfo.totalPasses ?? 0} passes`
                  : 'Cache Stale'}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium bg-gray-800/80 text-gray-400 border border-gray-700">
                <Database className="w-3 h-3" />
                No Cache
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {isOnline && (
              <button
                type="button"
                onClick={onRefreshManifest}
                disabled={manifestDownloading}
                title="Refresh offline pass cache for selected event"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-[#13192b] hover:bg-[#1b243c] text-gray-300 border border-[#232f46] transition disabled:opacity-50"
              >
                <Database className={`w-3 h-3 ${manifestDownloading ? 'animate-pulse text-purple-400' : ''}`} />
                <span>{manifestDownloading ? 'Caching...' : 'Cache'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={onSyncNow}
              disabled={!isOnline || isSyncing}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-purple-600/90 hover:bg-purple-600 text-white transition disabled:opacity-40"
            >
              <RefreshCw className={`w-3 h-3 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>{isSyncing ? 'Syncing...' : 'Sync Now'}</span>
            </button>
          </div>
        </div>

        {/* Counters Grid */}
        <div className="grid grid-cols-3 gap-2 text-center">
          <button
            type="button"
            onClick={() => setQueueModalOpen(true)}
            className={`p-1.5 rounded-xl border text-center transition ${
              pendingCount > 0
                ? 'bg-amber-500/10 border-amber-500/35 hover:bg-amber-500/15'
                : 'bg-[#080b15] border-[#1c2438] hover:border-[#2a3654]'
            }`}
          >
            <span className="text-[10px] text-amber-300/90 block font-medium">Pending Sync</span>
            <span className={`text-sm font-bold ${pendingCount > 0 ? 'text-amber-300' : 'text-gray-300'}`}>
              {pendingCount}
            </span>
          </button>

          <div className="bg-[#080b15] p-1.5 rounded-xl border border-emerald-500/25 text-center">
            <span className="text-[10px] text-emerald-400/90 block font-medium">Synced</span>
            <span className="text-sm font-bold text-emerald-300">{syncedCount}</span>
          </div>

          <button
            type="button"
            onClick={() => setQueueModalOpen(true)}
            className={`p-1.5 rounded-xl border text-center transition ${
              issueCount > 0
                ? 'bg-rose-500/15 border-rose-500/40 hover:bg-rose-500/20'
                : 'bg-[#080b15] border-[#1c2438] hover:border-[#2a3654]'
            }`}
          >
            <span className="text-[10px] text-rose-300/90 block font-medium">Conflicts / Failed</span>
            <span className={`text-sm font-bold ${issueCount > 0 ? 'text-rose-300' : 'text-gray-300'}`}>
              {issueCount}
            </span>
          </button>
        </div>

        {/* Last sync & queue inspector link */}
        <div className="flex items-center justify-between text-[10px] text-gray-400 pt-0.5 px-0.5">
          <span className="truncate">
            {queueStats?.lastSyncAt
              ? `Last Sync: ${new Date(queueStats.lastSyncAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`
              : 'Not synced yet this session'}
          </span>
          <button
            type="button"
            onClick={() => setQueueModalOpen(true)}
            className="inline-flex items-center gap-0.5 text-purple-300 hover:text-purple-200 font-semibold shrink-0"
          >
            <span>Queue Details ({pendingItems.length})</span>
            <ChevronRight className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Queue & Conflict Inspector Modal */}
      {queueModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#0c101d] border border-[#232f46] rounded-2xl w-full max-w-lg max-h-[82vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="p-4 border-b border-[#181f32] flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <Database className="w-4 h-4 text-purple-400" />
                  Offline Sync Queue &amp; Conflicts
                </h3>
                <p className="text-[11px] text-gray-400 mt-0.5 truncate max-w-xs">
                  {selectedEventName || 'Selected Event'} {selectedDayLabel ? `· ${selectedDayLabel}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setQueueModalOpen(false)}
                className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-[#1a2236]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto space-y-2.5 flex-1">
              {pendingItems.length === 0 ? (
                <div className="text-center py-8 space-y-2">
                  <CheckCircle2 className="w-10 h-10 text-emerald-400 mx-auto" />
                  <p className="text-sm font-semibold text-white">All Operations Synchronized</p>
                  <p className="text-xs text-gray-400">
                    There are no pending check-ins or conflicts waiting in this device&apos;s queue.
                  </p>
                </div>
              ) : (
                pendingItems.map((op) => {
                  const isConflict = op.syncStatus === 'CONFLICT' || op.syncStatus === 'INVALID';
                  const isFailed = op.syncStatus === 'SYNC_FAILED';
                  return (
                    <div
                      key={op.operationId}
                      className={`p-3 rounded-xl border text-xs space-y-1.5 ${
                        isConflict
                          ? 'bg-rose-500/10 border-rose-500/35'
                          : isFailed
                            ? 'bg-red-500/10 border-red-500/35'
                            : 'bg-amber-500/10 border-amber-500/30'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-bold text-white">{op.passNumber || op.passId}</span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            isConflict
                              ? 'bg-rose-500/20 text-rose-200 border border-rose-500/40'
                              : isFailed
                                ? 'bg-red-500/20 text-red-200 border border-red-500/40'
                                : 'bg-amber-500/20 text-amber-200 border border-amber-500/40'
                          }`}
                        >
                          {op.syncStatus}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-gray-300">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3 text-gray-400" />
                          {op.scannedAt ? new Date(op.scannedAt).toLocaleTimeString() : 'N/A'}
                        </span>
                        <span>{op.eventDayLabel || 'Active Day'}</span>
                        <span className="inline-flex items-center gap-1">
                          <Gift className="w-3 h-3 text-purple-300" />
                          {op.goodiesProvided ? 'Goodies: Yes' : 'Goodies: No'}
                        </span>
                      </div>

                      {(op.conflictReason || op.lastError) && (
                        <div className="text-[11px] text-rose-200 bg-black/25 rounded-lg p-2 flex items-start gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-rose-400" />
                          <div>
                            <p>{op.conflictReason || op.lastError}</p>
                            {op.existingCheckedInAt && (
                              <p className="text-[10px] text-gray-300 mt-0.5">
                                Existing server check-in: {new Date(op.existingCheckedInAt).toLocaleString()}
                                {op.existingCheckedInByName ? ` by ${op.existingCheckedInByName}` : ''}
                              </p>
                            )}
                          </div>
                        </div>
                      )}

                      <div className="flex items-center justify-end gap-2 pt-1">
                        {isFailed && (
                          <button
                            type="button"
                            onClick={() => onRetryOperation(op.operationId)}
                            disabled={!isOnline || isSyncing}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-purple-600 hover:bg-purple-700 text-white text-[11px] font-semibold disabled:opacity-40"
                          >
                            <RotateCcw className="w-3 h-3" /> Retry
                          </button>
                        )}
                        {(isConflict || isFailed) && (
                          <button
                            type="button"
                            onClick={() => onDismissOperation(op.operationId)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#1c2638] hover:bg-[#25334a] text-gray-200 text-[11px] font-semibold border border-[#2a3852]"
                          >
                            <Trash2 className="w-3 h-3" /> Dismiss
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="p-3.5 border-t border-[#181f32] flex items-center justify-between gap-2 bg-[#080b15]">
              <span className="text-[11px] text-gray-400">
                {pendingCount} pending · {syncedCount} synced · {issueCount} conflicts/failed
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onSyncNow}
                  disabled={!isOnline || isSyncing}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold disabled:opacity-40"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                  Sync Now
                </button>
                <button
                  type="button"
                  onClick={() => setQueueModalOpen(false)}
                  className="px-3 py-1.5 rounded-lg bg-[#1c2638] hover:bg-[#25334a] text-gray-200 text-xs font-semibold"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default OfflineSyncMonitor;
