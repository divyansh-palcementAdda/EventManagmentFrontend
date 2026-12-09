import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  QrCode,
  CheckCircle,
  XCircle,
  AlertTriangle,
  Loader2,
  User,
  Clock,
  RefreshCw,
  ArrowLeft,
  ShieldAlert,
  ShieldCheck,
  Building,
  Search,
  Camera,
  CameraOff,
  Check,
  HelpCircle,
  Lightbulb,
  ExternalLink,
  Gift,
  WifiOff,
  Zap,
} from 'lucide-react';
import { BrowserMultiFormatReader } from '@zxing/browser';
import toast from 'react-hot-toast';
import checkinService from '../Api-Services/checkinService';
import { usePermissions } from '../permissionContext/permissionContext.jsx';
import eventsService from '../Api-Services/eventsService';
import OfflineSyncMonitor from './checkin/OfflineSyncMonitor';
import {
  enqueuePendingCheckin,
  findLocalCheckInForPassDay,
  generateUuid,
  getAllPendingCheckins,
  getManifestHeader,
  getOfflineQueueStats,
  getOrCreateDeviceId,
  removePendingOperation,
  updateCachedPassCheckInState,
} from '../offline/checkinDb';
import {
  downloadOrRefreshManifest,
  isManifestFresh,
  isNetworkConnectivityError,
  parseQrPayload,
  queueCheckinOffline,
  verifyPassOffline,
} from '../offline/offlineCheckinEngine';
import { retryFailedOperationNow, syncPendingCheckins } from '../offline/syncEngine';

/**
 * Scanning State Machine:
 * IDLE             -> Camera active or waiting to scan
 * PROCESSING       -> Synchronously locked, verifying scanned pass (online or offline cache)
 * RESULT_DISPLAYED -> Verification result displayed (attendee card, pass status)
 * CHECKING_IN      -> Check-in request or offline queueing in progress
 * SUCCESS          -> Server-confirmed check-in approved & recorded (CHECKED_IN)
 * OFFLINE_QUEUED   -> Locally accepted & queued in IndexedDB (PENDING_SYNC)
 * ERROR            -> Verification or rejection error displayed
 */
const SCAN_STATES = {
  IDLE: 'IDLE',
  PROCESSING: 'PROCESSING',
  RESULT_DISPLAYED: 'RESULT_DISPLAYED',
  CHECKING_IN: 'CHECKING_IN',
  SUCCESS: 'SUCCESS',
  OFFLINE_QUEUED: 'OFFLINE_QUEUED',
  ERROR: 'ERROR',
};

const ERROR_CONFIGS = {
  EVENT_ACCESS_DENIED: {
    title: 'Event Access Denied',
    explanation: 'You do not have permission or an active gatekeeper assignment for this event.',
    action: 'Please select an event you are assigned to, or request a Super Admin to assign you as a gatekeeper.',
    severity: 'warning',
    color: 'amber',
  },
  PASS_EVENT_MISMATCH: {
    title: 'Pass Belongs to Different Event',
    explanation: 'This pass was generated for a different event than the one currently selected in the scanner.',
    action: 'Check the event name printed on the physical pass and choose that event from the dropdown selector.',
    severity: 'danger',
    color: 'rose',
  },
  PASS_NOT_ACTIVATED: {
    title: 'Pass Not Activated',
    explanation: 'The attendee has not completed registration or activated this pass yet.',
    action: 'Ask the attendee to scan the pass QR code with their mobile camera to complete registration.',
    severity: 'warning',
    color: 'amber',
  },
  PASS_ALREADY_CHECKED_IN: {
    title: 'Pass Already Checked In',
    explanation: 'This pass has already been checked in for this day or session. Duplicate entry is not permitted.',
    action: 'Check the check-in timestamp or verify attendee identity if re-entry assistance is needed.',
    severity: 'warning',
    color: 'orange',
  },
  PASS_REVOKED: {
    title: 'Pass Revoked',
    explanation: 'This pass has been cancelled or invalidated by event administration.',
    action: 'Entry cannot be granted. Direct the attendee to event support or customer helpdesk.',
    severity: 'danger',
    color: 'red',
  },
  PASS_NOT_VALID_FOR_DAY: {
    title: 'Not Valid for Today',
    explanation: 'This pass does not include entry permission for this specific day or session.',
    action: 'Review the permitted event days listed on the pass or switch the active check-in day if appropriate.',
    severity: 'warning',
    color: 'amber',
  },
  INVALID_QR_TOKEN: {
    title: 'Invalid Pass QR Code',
    explanation: 'The scanned code is not recognized as a valid EventPass credential.',
    action: 'Ensure the QR code is clearly lit and undamaged, or manually enter the pass identifier.',
    severity: 'danger',
    color: 'rose',
  },
  NO_EVENT_SELECTED: {
    title: 'No Event Selected',
    explanation: 'An active event must be chosen before scanning passes.',
    action: 'Select an event from the top event selector.',
    severity: 'info',
    color: 'blue',
  },
  OFFLINE_MANIFEST_MISSING: {
    title: 'Offline Cache Unavailable',
    explanation: 'Internet is offline and no cached event manifest exists on this device yet.',
    action: 'Connect briefly to the internet and tap "Cache" to download pass verification data for offline check-in.',
    severity: 'warning',
    color: 'amber',
  },
  OFFLINE_MANIFEST_STALE: {
    title: 'Offline Cache Expired',
    explanation: 'The locally cached event manifest is too old to authorize new offline check-ins safely.',
    action: 'Connect to the internet and refresh the event cache before continuing.',
    severity: 'warning',
    color: 'amber',
  },
  VERIFICATION_FAILED: {
    title: 'Verification Failed',
    explanation: 'The pass could not be verified against the server or offline cache.',
    action: 'Check network connectivity and scan the pass again.',
    severity: 'danger',
    color: 'rose',
  },
};

const getScanErrorDisplay = (code, rawMessage) => {
  const normalizedCode = (code || '').toUpperCase().trim();
  if (ERROR_CONFIGS[normalizedCode]) {
    return {
      code: normalizedCode,
      ...ERROR_CONFIGS[normalizedCode],
      rawMessage,
    };
  }

  const lowerMsg = (rawMessage || '').toLowerCase();
  if (lowerMsg.includes('not authorized') || lowerMsg.includes('access denied')) {
    return { code: 'EVENT_ACCESS_DENIED', ...ERROR_CONFIGS.EVENT_ACCESS_DENIED, rawMessage };
  }
  if (lowerMsg.includes('different event') || lowerMsg.includes('mismatch')) {
    return { code: 'PASS_EVENT_MISMATCH', ...ERROR_CONFIGS.PASS_EVENT_MISMATCH, rawMessage };
  }
  if (lowerMsg.includes('not activated')) {
    return { code: 'PASS_NOT_ACTIVATED', ...ERROR_CONFIGS.PASS_NOT_ACTIVATED, rawMessage };
  }
  if (lowerMsg.includes('already checked in')) {
    return { code: 'PASS_ALREADY_CHECKED_IN', ...ERROR_CONFIGS.PASS_ALREADY_CHECKED_IN, rawMessage };
  }
  if (lowerMsg.includes('revoked')) {
    return { code: 'PASS_REVOKED', ...ERROR_CONFIGS.PASS_REVOKED, rawMessage };
  }
  if (lowerMsg.includes('not valid for') || lowerMsg.includes('day')) {
    return { code: 'PASS_NOT_VALID_FOR_DAY', ...ERROR_CONFIGS.PASS_NOT_VALID_FOR_DAY, rawMessage };
  }

  return {
    code: normalizedCode || 'VERIFICATION_FAILED',
    title: 'Scan Notice',
    explanation: rawMessage || 'Pass verification could not be completed.',
    action: 'Please verify the pass details and try scanning again.',
    severity: 'danger',
    color: 'rose',
    rawMessage,
  };
};

const CheckinScan = ({ eventId: propEventId }) => {
  const { eventId: paramEventId } = useParams();
  const navigate = useNavigate();
  const { hasPermission } = usePermissions();
  const canScanCheckin = hasPermission('CHECKIN', 'SCAN');

  const staffUserId = sessionStorage.getItem('userId') || '';

  // Connectivity & Offline Sync State
  const [isOnline, setIsOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [manifestDownloading, setManifestDownloading] = useState(false);
  const [manifestInfo, setManifestInfo] = useState(null);
  const [queueStats, setQueueStats] = useState({
    pendingCount: 0,
    syncFailedCount: 0,
    conflictCount: 0,
    syncedCount: 0,
    lastSyncAt: null,
  });
  const [pendingItems, setPendingItems] = useState([]);

  // Events & Days selection
  const [events, setEvents] = useState([]);
  const [selectedEventId, setSelectedEventId] = useState(propEventId || paramEventId || '');
  const [eventDays, setEventDays] = useState([]);
  const [selectedDayId, setSelectedDayId] = useState('');
  const [eventSearch, setEventSearch] = useState('');

  // State Machine
  const [scanState, setScanState] = useState(SCAN_STATES.IDLE);
  const [verificationResult, setVerificationResult] = useState(null);
  const [checkInResult, setCheckInResult] = useState(null);
  const [offlineQueuedResult, setOfflineQueuedResult] = useState(null);
  const [errorMessage, setErrorMessage] = useState(null);
  const [errorCode, setErrorCode] = useState(null);

  const errorDisplay = useMemo(() => {
    if (!errorCode && !errorMessage) return null;
    return getScanErrorDisplay(errorCode, errorMessage);
  }, [errorCode, errorMessage]);

  const filteredEvents = useMemo(() => {
    if (!eventSearch.trim()) return events;
    const q = eventSearch.toLowerCase().trim();
    return events.filter(
      (ev) =>
        ev.name?.toLowerCase().includes(q) ||
        ev.eventCode?.toLowerCase().includes(q)
    );
  }, [events, eventSearch]);

  // Scanner UI & Camera
  const [isScanning, setIsScanning] = useState(false);
  const [cameraError, setCameraError] = useState(null);
  const [manualInput, setManualInput] = useState('');
  const [autoCheckIn, setAutoCheckIn] = useState(false);
  const [goodiesProvided, setGoodiesProvided] = useState(false);
  const [eventStats, setEventStats] = useState(null);

  // Synchronous Guards
  const isLockedRef = useRef(false);
  const scanStateRef = useRef(SCAN_STATES.IDLE);
  const lastScannedPayloadRef = useRef(null);
  const activeOperationKeyRef = useRef(null);
  const browserReaderRef = useRef(null);
  const controlsRef = useRef(null);
  const scannerSessionRef = useRef(0);
  const recentlyScannedCooldownRef = useRef({ token: null, until: 0 });
  const scanReadyAtRef = useRef(0);
  const videoRef = useRef(null);
  const abortControllerRef = useRef(null);

  const setMachineState = (newState) => {
    scanStateRef.current = newState;
    setScanState(newState);
  };

  // Refresh local IndexedDB queue counts and manifest metadata
  const refreshOfflineState = useCallback(async () => {
    if (!staffUserId) return;
    try {
      const [stats, items, header] = await Promise.all([
        getOfflineQueueStats(staffUserId, selectedEventId || null),
        getAllPendingCheckins(staffUserId, selectedEventId || null),
        selectedEventId ? getManifestHeader(staffUserId, selectedEventId) : Promise.resolve(null),
      ]);
      setQueueStats(stats);
      setPendingItems(items);
      if (header) {
        setManifestInfo({
          ...header,
          isFresh: isManifestFresh(header),
        });
      } else {
        setManifestInfo(null);
      }
    } catch (e) {
      console.warn('Unable to read IndexedDB offline state:', e);
    }
  }, [staffUserId, selectedEventId]);

  // Load Check-In & Goodies distribution stats for selected event/day
  const fetchEventStats = useCallback(async () => {
    if (!selectedEventId || !isOnline) {
      if (!selectedEventId) setEventStats(null);
      return;
    }
    try {
      const res = await checkinService.getCheckinStats(selectedEventId, selectedDayId || null);
      if (res && res.data) {
        setEventStats(res.data);
      }
    } catch {
      // Non-critical offline or transient error
    }
  }, [selectedEventId, selectedDayId, isOnline]);

  // Trigger synchronization of queued offline operations
  const handleSyncNow = useCallback(
    async ({ silent = false, includeFailed = true, forceAllDue = true } = {}) => {
      if (!staffUserId || !isOnline) return null;
      setIsSyncing(true);
      try {
        const result = await syncPendingCheckins({
          staffUserId,
          eventId: selectedEventId || null,
          includeFailed,
          forceAllDue,
        });
        await refreshOfflineState();
        if (result && !result.skipped) {
          if (result.confirmed > 0 || result.replayed > 0) {
            fetchEventStats();
            if (!silent) {
              toast.success(
                `Synced ${result.confirmed + result.replayed} check-in(s)` +
                  (result.conflicts > 0 ? ` · ${result.conflicts} conflict(s)` : '')
              );
            }
          } else if (result.conflicts > 0 && !silent) {
            toast.error(`${result.conflicts} offline check-in(s) had server conflicts. Review Queue Details.`);
          } else if (result.failed > 0 && !silent) {
            toast.error('Some operations could not sync yet and remain queued.');
          }
        }
        return result;
      } finally {
        setIsSyncing(false);
      }
    },
    [staffUserId, isOnline, selectedEventId, refreshOfflineState, fetchEventStats]
  );

  // Download or refresh event verification manifest into IndexedDB
  const handleDownloadManifest = useCallback(
    async ({ forceFull = false, silent = false } = {}) => {
      if (!staffUserId || !selectedEventId || !isOnline) return;
      setManifestDownloading(true);
      try {
        const res = await downloadOrRefreshManifest(staffUserId, selectedEventId, { forceFull });
        await refreshOfflineState();
        if (!silent && res?.updated) {
          toast.success(`Offline cache ready (${res.totalPasses} passes)`);
        }
      } catch (err) {
        if (!silent && !isNetworkConnectivityError(err)) {
          toast.error(err?.message || 'Failed to download offline event cache');
        }
      } finally {
        setManifestDownloading(false);
      }
    },
    [staffUserId, selectedEventId, isOnline, refreshOfflineState]
  );

  // Network connectivity listeners & auto-sync triggers
  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      toast.success('Connection restored — syncing offline check-ins...', { id: 'net-online' });
      handleSyncNow({ silent: false, includeFailed: false, forceAllDue: true });
    };
    const onOffline = () => {
      setIsOnline(false);
      toast('Connection lost — switched to Offline Mode', { icon: '📡', id: 'net-offline' });
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    const onSwMessage = (event) => {
      if (event?.data?.type === 'EVENTPASS_BACKGROUND_SYNC') {
        handleSyncNow({ silent: true, includeFailed: false, forceAllDue: true });
      }
    };
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', onSwMessage);
    }

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', onSwMessage);
      }
    };
  }, [handleSyncNow]);

  // Periodic background retry loop for exponential-backoff queued items
  useEffect(() => {
    if (!isOnline || !staffUserId) return;
    if (queueStats.pendingCount === 0) return;

    const timer = setInterval(() => {
      handleSyncNow({ silent: true, includeFailed: false, forceAllDue: false });
    }, 15000);
    return () => clearInterval(timer);
  }, [isOnline, staffUserId, queueStats.pendingCount, handleSyncNow]);

  // Initial sync & offline state hydration on mount
  useEffect(() => {
    refreshOfflineState();
    if (isOnline && staffUserId) {
      handleSyncNow({ silent: true, includeFailed: false, forceAllDue: true });
    }
  }, [staffUserId]);

  // Load events (online first, fallback to cached manifest if offline)
  useEffect(() => {
    const fetchEvents = async () => {
      try {
        const res = await eventsService.getEvents(0, 50);
        const list = res.data?.content || [];
        setEvents(list);
        if (!selectedEventId && list.length > 0) {
          setSelectedEventId(list[0].id);
        }
      } catch (err) {
        // Offline fallback: hydrate selected event from cached manifest if available
        if (selectedEventId && staffUserId) {
          const cached = await getManifestHeader(staffUserId, selectedEventId);
          if (cached) {
            setEvents([
              {
                id: cached.eventId,
                name: cached.eventName,
                eventCode: cached.eventCode,
                timezone: cached.timezone,
              },
            ]);
            setEventDays(cached.eventDays || []);
            if (cached.eventDays?.length > 0 && !selectedDayId) {
              const todayStr = new Date().toISOString().split('T')[0];
              const match = cached.eventDays.find((d) => d.eventDate === todayStr);
              setSelectedDayId(match ? match.id : cached.eventDays[0].id);
            }
          }
        }
        if (isNetworkConnectivityError(err)) {
          setIsOnline(false);
        }
      }
    };
    fetchEvents();
  }, [selectedEventId, staffUserId]);

  // When selected event changes, load event days + preload offline manifest + refresh queue state
  useEffect(() => {
    if (!selectedEventId) {
      setEventDays([]);
      setSelectedDayId('');
      refreshOfflineState();
      return;
    }

    const fetchDays = async () => {
      try {
        const res = await eventsService.getEventDays(selectedEventId);
        const days = res.data || [];
        setEventDays(days);

        if (days.length > 0) {
          const todayStr = new Date().toISOString().split('T')[0];
          const matchingDay = days.find((d) => d.eventDate === todayStr);
          setSelectedDayId(matchingDay ? matchingDay.id : days[0].id);
        } else {
          setSelectedDayId('');
        }
      } catch {
        // Fallback to cached manifest days when offline
        if (staffUserId) {
          const cached = await getManifestHeader(staffUserId, selectedEventId);
          if (cached?.eventDays?.length > 0) {
            setEventDays(cached.eventDays);
            const todayStr = new Date().toISOString().split('T')[0];
            const matchingDay = cached.eventDays.find((d) => d.eventDate === todayStr);
            setSelectedDayId(matchingDay ? matchingDay.id : cached.eventDays[0].id);
          }
        }
      }
    };

    fetchDays();
    refreshOfflineState();
    if (isOnline && staffUserId) {
      handleDownloadManifest({ forceFull: false, silent: true });
    }
  }, [selectedEventId, staffUserId, isOnline]);

  useEffect(() => {
    fetchEventStats();
  }, [fetchEventStats]);

  // Stop scanner safely
  const stopScanner = useCallback(() => {
    scannerSessionRef.current += 1;
    try {
      if (controlsRef.current) {
        controlsRef.current.stop();
        controlsRef.current = null;
      }
      if (videoRef.current && videoRef.current.srcObject) {
        const stream = videoRef.current.srcObject;
        if (stream.getTracks) {
          stream.getTracks().forEach((track) => track.stop());
        }
        videoRef.current.srcObject = null;
      }
    } catch (e) {
      console.warn('Error during scanner stop:', e);
    } finally {
      setIsScanning(false);
    }
  }, []);

  useEffect(() => {
    return () => {
      isLockedRef.current = true;
      stopScanner();
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    };
  }, [stopScanner]);

  // Offline verification helper
  const runOfflineVerification = async (normalizedToken) => {
    const offlineRes = await verifyPassOffline({
      staffUserId,
      eventId: selectedEventId,
      eventDayId: selectedDayId || null,
      rawToken: normalizedToken,
    });

    if (!offlineRes.ok) {
      setMachineState(SCAN_STATES.ERROR);
      setErrorCode(offlineRes.errorCode || 'VERIFICATION_FAILED');
      setErrorMessage(offlineRes.message);
      toast.error(offlineRes.message);
      return;
    }

    const data = offlineRes.verification;
    setVerificationResult(data);
    if (data?.goodiesAlreadyProvided) {
      setGoodiesProvided(false);
    }

    // Offline Fast Mode: only auto-queue if eligible and manifest is fresh (never faking server confirmation)
    if (autoCheckIn && data.eligibleForCheckIn) {
      await executeCheckIn(normalizedToken, data, true);
    } else {
      setMachineState(SCAN_STATES.RESULT_DISPLAYED);
      if (data.eligibleForCheckIn) {
        toast('Verified via Offline Cache', { icon: '📡' });
      } else {
        toast(data.message || 'Verification Notice', { icon: '⚠️' });
      }
    }
  };

  // Execute verification (Online-first with automatic fallback to Offline Cache ONLY on connectivity errors)
  const processPassVerification = async (rawDecodedText) => {
    if (!rawDecodedText) return;

    const normalizedToken = parseQrPayload(rawDecodedText);
    if (!normalizedToken) {
      setMachineState(SCAN_STATES.ERROR);
      setErrorCode('INVALID_QR_TOKEN');
      setErrorMessage('The scanned QR code is empty or not formatted correctly.');
      toast.error('Invalid QR code format');
      return;
    }

    if (!selectedEventId) {
      setMachineState(SCAN_STATES.ERROR);
      setErrorCode('NO_EVENT_SELECTED');
      setErrorMessage('Please select an event before scanning passes.');
      toast.error('Please select an event');
      return;
    }

    // Generate a fresh logical operation key for this scan
    activeOperationKeyRef.current = generateUuid();

    if (!isOnline) {
      await runOfflineVerification(normalizedToken);
      return;
    }

    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    abortControllerRef.current = new AbortController();

    try {
      const response = await checkinService.verifyPass(
        normalizedToken,
        selectedEventId,
        selectedDayId || null,
        null,
        abortControllerRef.current.signal
      );

      const data = response.data || response;

      // Also check if this pass already has an unsynced pending offline operation on this device
      if (staffUserId && data.passId) {
        const localDup = await findLocalCheckInForPassDay(
          staffUserId,
          selectedEventId,
          data.passId,
          data.eventDayId || selectedDayId || null
        );
        if (localDup?.source === 'PENDING') {
          setVerificationResult({
            ...data,
            eligibleForCheckIn: false,
            status: 'PENDING_SYNC',
            checkInStatus: 'PENDING_SYNC',
            alreadyCheckedIn: true,
            message: 'Already scanned offline on this device and waiting in the sync queue.',
          });
          setMachineState(SCAN_STATES.RESULT_DISPLAYED);
          toast('Pass already queued offline for sync', { icon: '⏳' });
          return;
        }
      }

      setVerificationResult(data);
      if (data?.goodiesAlreadyProvided) {
        setGoodiesProvided(false);
      }

      if (autoCheckIn && data.eligibleForCheckIn) {
        await executeCheckIn(normalizedToken, data, false);
      } else {
        setMachineState(SCAN_STATES.RESULT_DISPLAYED);
        if (data.eligibleForCheckIn) {
          toast.success(`Pass Verified: ${data.attendeeName || 'Attendee'}`);
        } else {
          toast(data.message || 'Verification Notice', { icon: '⚠️' });
        }
      }
    } catch (err) {
      if (err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') {
        return;
      }
      if (isNetworkConnectivityError(err)) {
        setIsOnline(false);
        await runOfflineVerification(normalizedToken);
        return;
      }

      setMachineState(SCAN_STATES.ERROR);
      const code = err.errorCode || err.response?.data?.errorCode || 'VERIFICATION_FAILED';
      const msg = err.message || err.response?.data?.message || 'Failed to verify pass.';
      setErrorCode(code);
      setErrorMessage(msg);
      toast.error(msg);
    }
  };

  // Perform final Check-In mutation (Idempotent online or durable IndexedDB offline queue)
  const executeCheckIn = async (passIdentifier = null, verifiedData = null, forceOffline = false) => {
    const rawTarget = passIdentifier || lastScannedPayloadRef.current || manualInput;
    const targetToken = parseQrPayload(rawTarget);
    if (!targetToken || !selectedEventId) return;

    const vData = verifiedData || verificationResult;
    const operationId = activeOperationKeyRef.current || generateUuid();
    activeOperationKeyRef.current = operationId;

    setMachineState(SCAN_STATES.CHECKING_IN);

    const shouldQueueOffline = forceOffline || !isOnline || Boolean(vData?.offline);

    const queueLocally = async (reasonNote = null) => {
      const effectiveGoodies = vData?.goodiesAlreadyProvided ? false : Boolean(goodiesProvided);
      const queued = await queueCheckinOffline({
        staffUserId,
        eventId: selectedEventId,
        checkInDayId: vData?.eventDayId || selectedDayId || null,
        dayNumber: vData?.dayNumber ?? 1,
        eventDayLabel: vData?.eventDayLabel || 'Active Day',
        passId: vData?.passId || targetToken,
        passNumber: vData?.passNumber || targetToken,
        rawToken: targetToken,
        category: vData?.category || null,
        goodiesProvided: effectiveGoodies,
      });

      setOfflineQueuedResult({
        ...queued.operation,
        duplicate: queued.duplicate,
        note: reasonNote,
      });
      setMachineState(SCAN_STATES.OFFLINE_QUEUED);
      await refreshOfflineState();

      if (queued.duplicate) {
        toast('Already queued offline for this pass/day', { icon: '⏳' });
      } else {
        toast('Saved Offline (Pending Sync)', { icon: '📡' });
      }
    };

    if (shouldQueueOffline) {
      await queueLocally();
      return;
    }

    try {
      const deviceId = await getOrCreateDeviceId();
      const effectiveGoodies = vData?.goodiesAlreadyProvided ? false : Boolean(goodiesProvided);
      const response = await checkinService.confirmCheckin({
        rawToken: targetToken,
        passId: vData?.passId || null,
        eventId: selectedEventId,
        eventDayId: selectedDayId || null,
        idempotencyKey: operationId,
        operationId,
        deviceId,
        requestId: operationId,
        goodiesProvided: effectiveGoodies,
      });

      const checkInData = response.data || response;
      setCheckInResult(checkInData);
      setMachineState(SCAN_STATES.SUCCESS);

      if (staffUserId && checkInData?.passId && (checkInData?.eventDayId || selectedDayId)) {
        await updateCachedPassCheckInState(
          staffUserId,
          selectedEventId,
          checkInData.passId,
          checkInData.eventDayId || selectedDayId,
          Boolean(checkInData.goodiesProvided)
        );
      }

      fetchEventStats();
      toast.success(
        checkInData?.replayed
          ? `Check-In Confirmed (Idempotent Replay): ${checkInData.attendeeName || 'Attendee'}`
          : `Check-In Approved: ${checkInData.attendeeName || 'Attendee'}`
      );
    } catch (err) {
      if (isNetworkConnectivityError(err) && vData?.passId) {
        setIsOnline(false);
        // Queue with the EXACT same operationId / idempotencyKey in case server already committed before response dropped
        await enqueueWithSameIdempotencyKey(operationId, targetToken, vData);
        return;
      }

      setMachineState(SCAN_STATES.ERROR);
      const code = err.errorCode || err.response?.data?.errorCode || 'CHECKIN_REJECTED';
      const msg = err.message || err.response?.data?.message || 'Check-in could not be completed.';
      setErrorCode(code);
      setErrorMessage(msg);
      toast.error(msg);
    }
  };

  // Preserves exact operationId / idempotencyKey when an online confirm request drops mid-flight
  const enqueueWithSameIdempotencyKey = async (operationId, targetToken, vData) => {
    const existing = await findLocalCheckInForPassDay(
      staffUserId,
      selectedEventId,
      vData.passId,
      vData.eventDayId || selectedDayId || null
    );
    if (existing) {
      setOfflineQueuedResult({ ...existing.record, duplicate: true });
      setMachineState(SCAN_STATES.OFFLINE_QUEUED);
      await refreshOfflineState();
      return;
    }

    const deviceId = await getOrCreateDeviceId();
    const nowIso = new Date().toISOString();
    const op = {
      operationId,
      idempotencyKey: operationId,
      passId: vData.passId,
      passNumber: vData.passNumber || targetToken,
      rawToken: targetToken,
      category: vData.category || null,
      eventId: selectedEventId,
      checkInDayId: vData.eventDayId || selectedDayId || null,
      dayNumber: vData.dayNumber ?? 1,
      eventDayLabel: vData.eventDayLabel || 'Active Day',
      goodiesProvided: vData?.goodiesAlreadyProvided ? false : Boolean(goodiesProvided),
      deviceId,
      staffUserId,
      scannedAt: nowIso,
      syncStatus: 'PENDING',
      retryCount: 0,
      nextRetryAt: 0,
      lastError: 'Network interrupted during confirmation; queued safely for idempotent retry.',
      conflictReason: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await enqueuePendingCheckin(op);
    if (op.checkInDayId) {
      await updateCachedPassCheckInState(staffUserId, selectedEventId, op.passId, op.checkInDayId, op.goodiesProvided);
    }
    setOfflineQueuedResult({
      ...op,
      note: 'Connection dropped during confirmation — saved locally with the same idempotency key for safe automatic sync.',
    });
    setMachineState(SCAN_STATES.OFFLINE_QUEUED);
    await refreshOfflineState();
    toast('Network interrupted — queued safely for auto-sync', { icon: '📡' });
  };

  // Start Camera Scanner
  const startScanner = async () => {
    setCameraError(null);
    setErrorMessage(null);
    setErrorCode(null);

    isLockedRef.current = false;
    activeOperationKeyRef.current = null;
    setMachineState(SCAN_STATES.IDLE);
    setVerificationResult(null);
    setCheckInResult(null);
    setOfflineQueuedResult(null);

    const isSecure =
      window.isSecureContext ||
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1';

    if (!isSecure) {
      setCameraError('Camera access requires HTTPS or localhost context.');
      return;
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError('Browser does not support camera access.');
      return;
    }

    try {
      stopScanner();
      const sessionId = ++scannerSessionRef.current;
      setIsScanning(true);

      browserReaderRef.current = new BrowserMultiFormatReader();

      const videoDevices = await BrowserMultiFormatReader.listVideoInputDevices();
      if (scannerSessionRef.current !== sessionId) return;

      if (!videoDevices || videoDevices.length === 0) {
        setCameraError('No camera found on this device.');
        setIsScanning(false);
        return;
      }

      if (!videoRef.current) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        if (scannerSessionRef.current !== sessionId) return;
      }

      if (!videoRef.current) {
        setCameraError('Camera preview element is not ready.');
        setIsScanning(false);
        return;
      }

      let selectedDeviceId = videoDevices[0].deviceId;
      const backCamera = videoDevices.find(
        (device) =>
          device.label.toLowerCase().includes('back') ||
          device.label.toLowerCase().includes('environment') ||
          device.label.toLowerCase().includes('rear')
      );
      if (backCamera) {
        selectedDeviceId = backCamera.deviceId;
      }

      scanReadyAtRef.current = Date.now() + 900;

      const controls = await browserReaderRef.current.decodeFromVideoDevice(
        selectedDeviceId,
        videoRef.current,
        (result) => {
          if (!result || !result.text) return;
          if (
            scannerSessionRef.current !== sessionId ||
            isLockedRef.current ||
            scanStateRef.current !== SCAN_STATES.IDLE ||
            Date.now() < scanReadyAtRef.current
          ) {
            return;
          }

          const rawText = result.text.trim();
          if (!rawText) return;

          const parsedToken = parseQrPayload(rawText);
          const cooldown = recentlyScannedCooldownRef.current;
          if (cooldown.token && parsedToken && cooldown.token === parsedToken && Date.now() < cooldown.until) {
            return;
          }

          isLockedRef.current = true;
          setMachineState(SCAN_STATES.PROCESSING);
          lastScannedPayloadRef.current = parsedToken;

          stopScanner();
          processPassVerification(rawText);
        }
      );

      if (scannerSessionRef.current !== sessionId) {
        controls?.stop();
        return;
      }
      controlsRef.current = controls;
    } catch (err) {
      console.error('Scanner init error:', err);
      setCameraError('Unable to access camera. Please verify permissions.');
      setIsScanning(false);
    }
  };

  // Reset scanner to scan next pass
  const handleResetScanner = () => {
    if (
      (scanStateRef.current === SCAN_STATES.SUCCESS ||
        scanStateRef.current === SCAN_STATES.OFFLINE_QUEUED) &&
      lastScannedPayloadRef.current
    ) {
      recentlyScannedCooldownRef.current = {
        token: lastScannedPayloadRef.current,
        until: Date.now() + 2500,
      };
    } else {
      recentlyScannedCooldownRef.current = { token: null, until: 0 };
    }

    isLockedRef.current = false;
    lastScannedPayloadRef.current = null;
    activeOperationKeyRef.current = null;
    setVerificationResult(null);
    setCheckInResult(null);
    setOfflineQueuedResult(null);
    setErrorMessage(null);
    setErrorCode(null);
    setManualInput('');
    setGoodiesProvided(false);
    setMachineState(SCAN_STATES.IDLE);
    startScanner();
  };

  const handleManualSubmit = (e) => {
    e.preventDefault();
    if (!manualInput.trim()) {
      toast.error('Please enter a pass identifier or token');
      return;
    }
    stopScanner();
    isLockedRef.current = true;
    setMachineState(SCAN_STATES.PROCESSING);
    lastScannedPayloadRef.current = parseQrPayload(manualInput.trim());
    processPassVerification(manualInput.trim());
  };

  const handleRetryOperation = async (operationId) => {
    await retryFailedOperationNow(operationId);
    await handleSyncNow({ silent: false, includeFailed: true, forceAllDue: true });
  };

  const handleDismissOperation = async (operationId) => {
    await removePendingOperation(operationId);
    await refreshOfflineState();
  };

  const selectedEvent = events.find((e) => e.id === selectedEventId);
  const selectedDayObj = eventDays.find((d) => d.id === selectedDayId);

  return (
    <div className="min-h-screen bg-[#080b12] text-white p-4 md:p-6 flex flex-col items-center">
      {/* Top Navbar */}
      <div className="w-full max-w-lg flex items-center justify-between mb-4">
        <button
          onClick={() => {
            stopScanner();
            navigate('/admin');
          }}
          className="flex items-center gap-2 text-sm text-gray-300 hover:text-white bg-[#131620] hover:bg-[#1a2030] border border-[#202738] px-3 py-1.5 rounded-lg transition"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Dashboard</span>
        </button>
        <div className="text-center">
          <h1 className="text-xl font-bold flex items-center justify-center gap-2">
            <QrCode className="w-6 h-6 text-purple-400" /> Gate Check-In
          </h1>
          <p className="text-xs text-gray-400">Offline-Ready Pass Verification</p>
        </div>
        <div className="w-16"></div>
      </div>

      <div className="w-full max-w-lg space-y-4">
        {/* Connectivity, Cache & Sync Monitoring Bar */}
        <OfflineSyncMonitor
          isOnline={isOnline}
          isSyncing={isSyncing}
          queueStats={queueStats}
          manifestInfo={manifestInfo}
          manifestDownloading={manifestDownloading}
          pendingItems={pendingItems}
          onSyncNow={() => handleSyncNow({ silent: false, includeFailed: true, forceAllDue: true })}
          onRefreshManifest={() => handleDownloadManifest({ forceFull: false, silent: false })}
          onRetryOperation={handleRetryOperation}
          onDismissOperation={handleDismissOperation}
          selectedEventName={selectedEvent?.name || manifestInfo?.eventName}
          selectedDayLabel={selectedDayObj ? `Day ${selectedDayObj.dayNumber}: ${selectedDayObj.label}` : ''}
        />

        {/* Controls: Event, Day & Fast Mode */}
        <div className="bg-[#0c101d] rounded-2xl p-4 border border-[#181f32] space-y-3">
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs text-gray-300 font-semibold block">Select Event</label>
              {events.length > 5 && (
                <span className="text-[10px] text-gray-400">
                  {filteredEvents.length} of {events.length} events
                </span>
              )}
            </div>

            {events.length > 5 && (
              <div className="relative mb-2">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
                <input
                  type="text"
                  placeholder="Filter events by name or code..."
                  value={eventSearch}
                  onChange={(e) => setEventSearch(e.target.value)}
                  className="w-full bg-[#080b15] text-white placeholder-gray-500 border border-[#1c2438] rounded-lg pl-8 pr-3 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-purple-500"
                />
              </div>
            )}

            <select
              value={selectedEventId}
              onChange={(e) => {
                setSelectedEventId(e.target.value);
                if (scanState !== SCAN_STATES.IDLE) {
                  handleResetScanner();
                }
              }}
              disabled={scanState === SCAN_STATES.PROCESSING || scanState === SCAN_STATES.CHECKING_IN}
              className="w-full bg-[#080b15] text-white border border-[#1c2438] rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-purple-500"
            >
              {filteredEvents.map((ev) => (
                <option key={ev.id} value={ev.id}>
                  {ev.name} ({ev.eventCode})
                </option>
              ))}
            </select>
          </div>

          {eventDays.length > 0 && (
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs text-gray-300 font-semibold block">
                  Active Check-In Day
                </label>
                {selectedEvent?.timezone && (
                  <span className="text-[10px] text-gray-400 font-mono">
                    TZ: {selectedEvent.timezone}
                  </span>
                )}
              </div>
              <select
                value={selectedDayId}
                onChange={(e) => setSelectedDayId(e.target.value)}
                disabled={scanState === SCAN_STATES.PROCESSING || scanState === SCAN_STATES.CHECKING_IN}
                className="w-full bg-[#080b15] text-white border border-[#1c2438] rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-purple-500"
              >
                {eventDays.map((d) => (
                  <option key={d.id} value={d.id}>
                    Day {d.dayNumber}: {d.label} ({d.eventDate})
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Fast Mode Toggle (supports Online Auto-Confirm & Offline Auto-Queue when manifest fresh) */}
          <div className="flex items-center justify-between pt-2 border-t border-[#181f32] text-xs">
            <div className="flex items-center gap-2 pr-2">
              <Zap className={`w-3.5 h-3.5 ${autoCheckIn ? 'text-purple-400' : 'text-gray-500'}`} />
              <div>
                <span className="text-gray-200 font-semibold block">Fast Mode</span>
                <span className="text-[10px] text-gray-400">
                  {isOnline
                    ? 'Auto-confirm valid passes upon scan'
                    : 'Auto-queue locally if offline cache is valid & fresh'}
                </span>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={autoCheckIn}
              onClick={() => setAutoCheckIn(!autoCheckIn)}
              className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                autoCheckIn ? 'bg-purple-600' : 'bg-[#1c2438]'
              }`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                  autoCheckIn ? 'translate-x-4' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          {/* Event Check-In & Goodies Live Statistics */}
          {eventStats && (
            <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[#181f32] text-center">
              <div className="bg-[#080b15] p-2 rounded-xl border border-[#1c2438]">
                <span className="text-[10px] text-gray-400 block font-medium">Server Checked In</span>
                <span className="text-sm font-bold text-white">{eventStats.totalCheckedIn}</span>
              </div>
              <div className="bg-[#080b15] p-2 rounded-xl border border-emerald-500/30">
                <span className="text-[10px] text-emerald-400 block font-medium">Goodies Provided</span>
                <span className="text-sm font-bold text-emerald-300">{eventStats.goodiesProvided}</span>
              </div>
              <div className="bg-[#080b15] p-2 rounded-xl border border-[#1c2438]">
                <span className="text-[10px] text-gray-400 block font-medium">No Goodies</span>
                <span className="text-sm font-bold text-gray-300">{eventStats.goodiesNotProvided}</span>
              </div>
            </div>
          )}
        </div>

        {/* CAMERA SCANNER VIEWPORT */}
        {scanState === SCAN_STATES.IDLE && (
          <div className="bg-[#0c101d] rounded-2xl p-4 border border-[#181f32] space-y-4">
            <div className="relative aspect-square max-w-sm mx-auto bg-[#04060a] rounded-xl overflow-hidden border-2 border-purple-500/50 flex items-center justify-center shadow-xl">
              <video
                ref={videoRef}
                className={`w-full h-full object-cover ${isScanning ? 'block' : 'hidden'}`}
                playsInline
                muted
              />

              {isScanning && (
                <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
                  <div className="w-56 h-56 border-2 border-dashed border-purple-400 rounded-2xl animate-pulse"></div>
                  <div className="absolute top-4 text-xs text-purple-300 font-mono tracking-wider bg-black/60 px-3 py-1 rounded-full">
                    {isOnline ? 'ALIGN PASS QR CODE' : 'OFFLINE SCAN · ALIGN QR'}
                  </div>
                </div>
              )}

              {!isScanning && (
                <div className="text-center p-6 space-y-3">
                  <Camera className="w-12 h-12 text-gray-500 mx-auto" />
                  <p className="text-sm text-gray-400">Camera scanner is inactive.</p>
                  <button
                    onClick={startScanner}
                    className="px-5 py-2.5 bg-purple-600 hover:bg-purple-700 text-white rounded-xl text-sm font-bold shadow-lg transition flex items-center gap-2 mx-auto"
                  >
                    <Camera className="w-4 h-4" /> Start Camera Scanner
                  </button>
                </div>
              )}
            </div>

            {cameraError && (
              <div className="bg-red-500/20 border border-red-500/40 text-red-200 text-xs p-3 rounded-xl flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 text-red-400" />
                <span>{cameraError}</span>
              </div>
            )}

            {isScanning && (
              <div className="text-center">
                <button
                  type="button"
                  onClick={stopScanner}
                  className="px-4 py-1.5 text-xs text-gray-300 hover:text-white bg-[#1c2638] hover:bg-[#25334a] border border-[#232f46] rounded-lg transition inline-flex items-center gap-1.5"
                >
                  <CameraOff className="w-3.5 h-3.5" /> Pause Scanner
                </button>
              </div>
            )}

            {/* Manual Entry Fallback */}
            <div className="pt-2 border-t border-[#181f32]">
              <p className="text-[11px] text-gray-400 mb-1.5">Or enter pass identifier manually:</p>
              <form onSubmit={handleManualSubmit} className="flex gap-2">
                <input
                  type="text"
                  placeholder="e.g. RCF26-A7K9P2XQ-0001"
                  value={manualInput}
                  onChange={(e) => setManualInput(e.target.value)}
                  className="flex-1 bg-[#080b15] text-white text-xs px-3 py-2 border border-[#1c2438] rounded-lg focus:outline-none focus:ring-1 focus:ring-purple-500"
                />
                <button
                  type="submit"
                  disabled={!canScanCheckin}
                  className="px-4 py-2 bg-[#1c2638] hover:bg-[#25334a] text-white text-xs font-semibold rounded-lg border border-[#232f46] transition flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Search className="w-3.5 h-3.5" /> Verify
                </button>
              </form>
            </div>
          </div>
        )}

        {/* PROCESSING SPINNER */}
        {scanState === SCAN_STATES.PROCESSING && (
          <div className="bg-[#0c101d] rounded-2xl p-8 border border-[#181f32] text-center space-y-4">
            <Loader2 className="w-12 h-12 text-purple-400 animate-spin mx-auto" />
            <h3 className="text-base font-bold text-white">Verifying Pass...</h3>
            <p className="text-xs text-gray-400 max-w-xs mx-auto">
              {isOnline
                ? 'Checking pass status, activation, and day validity.'
                : 'Resolving pass against local IndexedDB event cache.'}
            </p>
          </div>
        )}

        {/* CHECKING-IN SPINNER */}
        {scanState === SCAN_STATES.CHECKING_IN && (
          <div className="bg-[#0c101d] rounded-2xl p-8 border border-[#181f32] text-center space-y-4">
            <Loader2 className="w-12 h-12 text-emerald-400 animate-spin mx-auto" />
            <h3 className="text-base font-bold text-white">
              {isOnline ? 'Recording Check-In...' : 'Saving Offline Check-In...'}
            </h3>
            <p className="text-xs text-gray-400">
              {isOnline
                ? 'Committing idempotent check-in entry on the server.'
                : 'Persisting operation durably to IndexedDB queue.'}
            </p>
          </div>
        )}

        {/* RESULT DISPLAYED */}
        {scanState === SCAN_STATES.RESULT_DISPLAYED && verificationResult && (
          <div className="bg-[#0c101d] rounded-2xl border border-[#181f32] overflow-hidden shadow-2xl animate-fade-in">
            <div
              className={`p-4 text-center font-bold text-sm flex items-center justify-center gap-2 ${
                verificationResult.eligibleForCheckIn
                  ? verificationResult.offline
                    ? 'bg-amber-600 text-white'
                    : 'bg-emerald-600 text-white'
                  : verificationResult.status === 'PENDING_SYNC'
                    ? 'bg-amber-600 text-white'
                    : verificationResult.status === 'NOT_ACTIVATED'
                      ? 'bg-amber-600 text-white'
                      : verificationResult.status === 'ALREADY_CHECKED_IN'
                        ? 'bg-orange-600 text-white'
                        : 'bg-rose-600 text-white'
              }`}
            >
              {verificationResult.eligibleForCheckIn ? (
                verificationResult.offline ? (
                  <>
                    <WifiOff className="w-5 h-5" /> OFFLINE CACHE · READY TO QUEUE
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-5 h-5" /> PASS VERIFIED · READY FOR CHECK-IN
                  </>
                )
              ) : verificationResult.status === 'PENDING_SYNC' ? (
                <>
                  <Clock className="w-5 h-5" /> PENDING SYNC ON THIS DEVICE
                </>
              ) : verificationResult.status === 'NOT_ACTIVATED' ? (
                <>
                  <AlertTriangle className="w-5 h-5" /> PASS NOT ACTIVATED
                </>
              ) : verificationResult.status === 'ALREADY_CHECKED_IN' ? (
                <>
                  <Clock className="w-5 h-5" /> ALREADY CHECKED IN
                </>
              ) : (
                <>
                  <XCircle className="w-5 h-5" /> ENTRY REJECTED ({verificationResult.status})
                </>
              )}
            </div>

            <div className="p-5 space-y-4">
              <div className="bg-[#080b15] rounded-xl p-3 border border-[#1c2438] space-y-2">
                <div className="flex justify-between items-center text-xs">
                  <span className="text-gray-400">Pass Number:</span>
                  <span className="font-mono font-bold text-purple-300 text-sm">
                    {verificationResult.passNumber}
                  </span>
                </div>
                {verificationResult.category && (
                  <div className="flex justify-between items-center text-xs">
                    <span className="text-gray-400">Category:</span>
                    <span className="font-semibold text-gray-200">{verificationResult.category}</span>
                  </div>
                )}
                <div className="flex justify-between items-center text-xs">
                  <span className="text-gray-400">Event:</span>
                  <span className="font-semibold text-white">{verificationResult.eventName}</span>
                </div>
                <div className="flex justify-between items-center text-xs">
                  <span className="text-gray-400">Day / Session:</span>
                  <span className="text-gray-200">
                    Day {verificationResult.dayNumber}: {verificationResult.eventDayLabel}
                  </span>
                </div>
              </div>

              {verificationResult.attendeeName ? (
                <div className="bg-[#080b15] rounded-xl p-3.5 border border-[#1c2438] space-y-1.5">
                  <div className="flex items-center gap-2">
                    <User className="w-4 h-4 text-purple-400" />
                    <span className="font-bold text-base text-white">
                      {verificationResult.attendeeName}
                    </span>
                  </div>
                  {verificationResult.attendeeEmail && (
                    <div className="text-xs text-gray-300 pl-6">
                      {verificationResult.attendeeEmail}
                    </div>
                  )}
                  {verificationResult.attendeeOrganization && (
                    <div className="text-xs text-gray-400 pl-6 flex items-center gap-1">
                      <Building className="w-3 h-3" />
                      <span>{verificationResult.attendeeOrganization}</span>
                    </div>
                  )}
                </div>
              ) : (
                <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-3 text-amber-300 text-xs flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div>
                    <strong className="block font-semibold">Attendee Registration Required</strong>
                    <span>
                      This pass has not been activated yet. The attendee must scan the pass or visit
                      the activation portal before entry can be permitted.
                    </span>
                  </div>
                </div>
              )}

              {(verificationResult.status === 'ALREADY_CHECKED_IN' ||
                verificationResult.status === 'PENDING_SYNC') && (
                <div className="bg-[#080b15] rounded-xl p-3.5 border border-[#1c2438] space-y-2">
                  <div className="flex justify-between items-center text-xs">
                    <span className="text-gray-400">Check-In Status:</span>
                    <span
                      className={`font-semibold ${
                        verificationResult.status === 'PENDING_SYNC'
                          ? 'text-amber-300'
                          : 'text-emerald-400'
                      }`}
                    >
                      {verificationResult.status === 'PENDING_SYNC' ? 'PENDING_SYNC (Offline Queue)' : 'CHECKED_IN'}
                    </span>
                  </div>
                  <div className="flex justify-between items-center text-xs">
                    <span className="text-gray-400">Goodies Status:</span>
                    <span
                      className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                        verificationResult.goodiesProvided || verificationResult.goodiesAlreadyProvided
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                          : 'bg-gray-800 text-gray-400 border border-gray-700'
                      }`}
                    >
                      {verificationResult.goodiesProvided
                        ? 'Provided'
                        : verificationResult.goodiesAlreadyProvided
                          ? 'GOODIES ALREADY PROVIDED'
                          : 'Not Provided'}
                    </span>
                  </div>
                  {verificationResult.checkedInAt && (
                    <div className="flex justify-between items-center text-xs">
                      <span className="text-gray-400">Recorded Time:</span>
                      <span className="text-gray-300 font-mono">
                        {new Date(verificationResult.checkedInAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                  )}
                </div>
              )}

              <p className="text-xs text-center text-gray-300 px-2">
                {verificationResult.message}
              </p>

              {/* Goodies Provided Toggle / One-Time Event Guard */}
              {verificationResult.eligibleForCheckIn && (
                <div
                  className={`rounded-xl p-3.5 border flex items-center justify-between transition-all ${
                    verificationResult.goodiesAlreadyProvided
                      ? 'bg-amber-950/30 border-amber-500/40'
                      : 'bg-[#080b15] border-[#1c2438]'
                  }`}
                >
                  <div className="space-y-0.5 pr-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Gift
                        className={`w-4 h-4 shrink-0 ${
                          verificationResult.goodiesAlreadyProvided ? 'text-amber-400' : 'text-purple-400'
                        }`}
                      />
                      <span className="text-sm font-bold text-white">Goodies Provided</span>
                      {verificationResult.goodiesAlreadyProvided ? (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40">
                          GOODIES ALREADY PROVIDED
                        </span>
                      ) : goodiesProvided ? (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                          Provided
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-gray-800 text-gray-400 border border-gray-700">
                          Not Provided
                        </span>
                      )}
                    </div>
                    {verificationResult.goodiesAlreadyProvided ? (
                      <p className="text-[11px] text-amber-300/90">
                        Already issued for this event
                        {verificationResult.goodiesProvidedByName
                          ? ` by ${verificationResult.goodiesProvidedByName}`
                          : ''}
                        {verificationResult.goodiesProvidedAt
                          ? ` on ${new Date(verificationResult.goodiesProvidedAt).toLocaleString()}`
                          : ''}
                        . Entry check-in is still allowed.
                      </p>
                    ) : (
                      <p className="text-[11px] text-gray-400">
                        Record event kit / goodies distribution to this attendee (max 1 per event)
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    role="switch"
                    disabled={Boolean(verificationResult.goodiesAlreadyProvided)}
                    aria-checked={verificationResult.goodiesAlreadyProvided ? false : goodiesProvided}
                    onClick={() => {
                      if (!verificationResult.goodiesAlreadyProvided) {
                        setGoodiesProvided(!goodiesProvided);
                      }
                    }}
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-emerald-500/50 ${
                      verificationResult.goodiesAlreadyProvided
                        ? 'bg-gray-800 opacity-50 cursor-not-allowed'
                        : goodiesProvided
                          ? 'bg-emerald-600 cursor-pointer'
                          : 'bg-[#1c2438] cursor-pointer'
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-md transition-transform ${
                        !verificationResult.goodiesAlreadyProvided && goodiesProvided
                          ? 'translate-x-6'
                          : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>
              )}

              <div className="space-y-2 pt-2">
                {verificationResult.eligibleForCheckIn ? (
                  <button
                    type="button"
                    onClick={() => executeCheckIn(verificationResult.passNumber, verificationResult)}
                    className={`w-full py-3 text-white rounded-xl font-bold text-sm shadow-lg transition flex items-center justify-center gap-2 ${
                      verificationResult.offline
                        ? 'bg-amber-600 hover:bg-amber-700'
                        : 'bg-emerald-600 hover:bg-emerald-700'
                    }`}
                  >
                    <Check className="w-5 h-5" />
                    {verificationResult.offline ? 'Queue Offline Check-In' : 'Confirm Check-In'}
                  </button>
                ) : null}

                <button
                  type="button"
                  onClick={handleResetScanner}
                  className="w-full py-2.5 bg-[#1c2638] hover:bg-[#25334a] text-gray-200 rounded-xl font-semibold text-xs transition flex items-center justify-center gap-1.5 border border-[#232f46]"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Scan Next Pass
                </button>
              </div>
            </div>
          </div>
        )}

        {/* SERVER-CONFIRMED SUCCESS STATE (CHECKED_IN) */}
        {scanState === SCAN_STATES.SUCCESS && checkInResult && (
          <div className="bg-[#0c101d] rounded-2xl border border-emerald-500/50 p-6 text-center space-y-4 shadow-2xl animate-fade-in">
            <div className="w-16 h-16 bg-emerald-500/20 rounded-full flex items-center justify-center mx-auto text-emerald-400">
              <CheckCircle className="w-10 h-10" />
            </div>

            <div>
              <span className="inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/35 mb-2">
                CHECKED_IN · SERVER CONFIRMED
              </span>
              <h2 className="text-xl font-bold text-white">Check-In Approved!</h2>
              <p className="text-xs text-emerald-300 mt-1">
                {checkInResult.replayed
                  ? 'Confirmed via idempotent replay (zero duplicate recorded)'
                  : 'Check-In Entry Recorded on Server'}
              </p>
            </div>

            <div className="bg-[#080b15] rounded-xl p-4 text-left text-xs space-y-2.5 border border-[#1c2438]">
              <div className="flex justify-between items-center">
                <span className="text-gray-400">Attendee:</span>
                <strong className="text-white text-sm">{checkInResult.attendeeName}</strong>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-gray-400">Pass Number:</span>
                <span className="font-mono text-purple-300 font-bold">{checkInResult.passNumber}</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-gray-400">Event Session:</span>
                <span className="text-gray-200">
                  Day {checkInResult.dayNumber}: {checkInResult.eventDayLabel}
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-gray-400">Check-In Status:</span>
                <span className="inline-flex items-center gap-1 text-emerald-400 font-semibold">
                  <Check className="w-3.5 h-3.5" /> CHECKED_IN
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-gray-400">Goodies Status:</span>
                <span
                  className={`px-2.5 py-0.5 rounded text-[11px] font-bold ${
                    checkInResult.goodiesProvided
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                      : checkInResult.goodiesAlreadyProvided
                        ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                        : 'bg-gray-800 text-gray-400 border border-gray-700'
                  }`}
                >
                  {checkInResult.goodiesProvided
                    ? 'Provided'
                    : checkInResult.goodiesAlreadyProvided
                      ? 'GOODIES ALREADY PROVIDED'
                      : 'Not Provided'}
                </span>
              </div>
              {checkInResult.goodiesAlreadyProvided && !checkInResult.goodiesProvided && (
                <div className="p-2.5 rounded-lg bg-amber-950/30 border border-amber-500/30 text-[11px] text-amber-200">
                  Goodies already provided earlier
                  {checkInResult.goodiesProvidedByName ? ` by ${checkInResult.goodiesProvidedByName}` : ''}
                  {checkInResult.goodiesProvidedAt
                    ? ` (${new Date(checkInResult.goodiesProvidedAt).toLocaleString()})`
                    : ''}. Check-in recorded normally.
                </div>
              )}
              <div className="flex justify-between items-center">
                <span className="text-gray-400">Checked In By:</span>
                <span className="text-gray-200">{checkInResult.checkedInByName || 'Gatekeeper'}</span>
              </div>
            </div>

            <button
              type="button"
              onClick={handleResetScanner}
              className="w-full py-3 bg-purple-600 hover:bg-purple-700 text-white rounded-xl font-bold text-sm shadow-lg transition flex items-center justify-center gap-2"
            >
              <RefreshCw className="w-4 h-4" /> Scan Next Pass
            </button>
          </div>
        )}

        {/* OFFLINE QUEUED STATE (PENDING_SYNC — explicitly NOT server-confirmed) */}
        {scanState === SCAN_STATES.OFFLINE_QUEUED && offlineQueuedResult && (
          <div className="bg-[#0c101d] rounded-2xl border border-amber-500/50 p-6 text-center space-y-4 shadow-2xl animate-fade-in">
            <div className="w-16 h-16 bg-amber-500/20 rounded-full flex items-center justify-center mx-auto text-amber-400">
              <Clock className="w-10 h-10" />
            </div>

            <div>
              <span className="inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40 mb-2">
                PENDING_SYNC · SAVED OFFLINE
              </span>
              <h2 className="text-xl font-bold text-white">Queued for Synchronization</h2>
              <p className="text-xs text-amber-300 mt-1">
                {offlineQueuedResult.note ||
                  'Stored locally in IndexedDB. Will synchronize automatically when internet returns.'}
              </p>
            </div>

            <div className="bg-[#080b15] rounded-xl p-4 text-left text-xs space-y-2.5 border border-[#1c2438]">
              <div className="flex justify-between items-center">
                <span className="text-gray-400">Pass Number:</span>
                <span className="font-mono text-purple-300 font-bold">{offlineQueuedResult.passNumber}</span>
              </div>
              {offlineQueuedResult.category && (
                <div className="flex justify-between items-center">
                  <span className="text-gray-400">Category:</span>
                  <span className="text-gray-200">{offlineQueuedResult.category}</span>
                </div>
              )}
              <div className="flex justify-between items-center">
                <span className="text-gray-400">Event Session:</span>
                <span className="text-gray-200">
                  Day {offlineQueuedResult.dayNumber || 1}: {offlineQueuedResult.eventDayLabel || 'Active Day'}
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-gray-400">Sync Status:</span>
                <span className="inline-flex items-center gap-1 text-amber-300 font-semibold">
                  <Clock className="w-3.5 h-3.5" /> PENDING_SYNC
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-gray-400">Goodies Status:</span>
                <span
                  className={`px-2.5 py-0.5 rounded text-[11px] font-bold ${
                    offlineQueuedResult.goodiesProvided
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                      : 'bg-gray-800 text-gray-400 border border-gray-700'
                  }`}
                >
                  {offlineQueuedResult.goodiesProvided ? 'Provided' : 'Not Provided'}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={handleResetScanner}
              className="w-full py-3 bg-purple-600 hover:bg-purple-700 text-white rounded-xl font-bold text-sm shadow-lg transition flex items-center justify-center gap-2"
            >
              <RefreshCw className="w-4 h-4" /> Scan Next Pass
            </button>
          </div>
        )}

        {/* ERROR STATE */}
        {scanState === SCAN_STATES.ERROR && errorDisplay && (
          <div className="bg-[#0c101d] rounded-2xl border border-[#181f32] p-6 text-center space-y-4 shadow-2xl animate-fade-in">
            <div
              className={`w-16 h-16 rounded-full flex items-center justify-center mx-auto ${
                errorDisplay.severity === 'danger'
                  ? 'bg-rose-500/20 text-rose-400 border border-rose-500/30'
                  : errorDisplay.severity === 'warning'
                    ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
                    : 'bg-purple-500/20 text-purple-400 border border-purple-500/30'
              }`}
            >
              {errorDisplay.severity === 'danger' ? (
                <XCircle className="w-9 h-9" />
              ) : errorDisplay.severity === 'warning' ? (
                <AlertTriangle className="w-9 h-9" />
              ) : (
                <HelpCircle className="w-9 h-9" />
              )}
            </div>

            <div>
              <h2 className="text-lg font-bold text-white">{errorDisplay.title}</h2>
              <span className="inline-block mt-1 px-2.5 py-0.5 rounded-full text-[11px] font-mono font-semibold bg-[#080b15] border border-[#1c2438] text-purple-300">
                [{errorDisplay.code}]
              </span>
            </div>

            <div
              className={`rounded-xl p-3.5 text-xs text-left ${
                errorDisplay.severity === 'danger'
                  ? 'bg-rose-500/10 border border-rose-500/20 text-rose-200'
                  : errorDisplay.severity === 'warning'
                    ? 'bg-amber-500/10 border border-amber-500/20 text-amber-200'
                    : 'bg-purple-500/10 border border-purple-500/20 text-purple-200'
              }`}
            >
              <p className="leading-relaxed">{errorDisplay.explanation}</p>
            </div>

            <div className="bg-emerald-500/10 border border-emerald-500/20 rounded-xl p-3.5 text-left text-xs space-y-1">
              <div className="flex items-center gap-1.5 text-emerald-400 font-semibold text-xs">
                <Lightbulb className="w-4 h-4 shrink-0" />
                <span>Recommended Action</span>
              </div>
              <p className="text-gray-300 pl-5 leading-relaxed">{errorDisplay.action}</p>
            </div>

            {errorDisplay.code === 'PASS_NOT_ACTIVATED' && (
              <a
                href="/activate"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center justify-center gap-1.5 w-full py-2 bg-amber-600/30 hover:bg-amber-600/40 border border-amber-500/40 text-amber-200 rounded-xl text-xs font-semibold transition"
              >
                <span>Open Pass Activation Portal</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}

            <div className="pt-2 space-y-2">
              <button
                type="button"
                onClick={handleResetScanner}
                className="w-full py-2.5 bg-purple-600 hover:bg-purple-700 text-white rounded-xl font-semibold text-xs transition flex items-center justify-center gap-1.5 shadow-lg"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Try Again / Scan Next Pass
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default CheckinScan;
