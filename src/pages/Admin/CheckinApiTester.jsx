import { useState, useEffect, useRef, useMemo } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  FlaskConical,
  Loader2,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Square,
  Timer,
  Trash2,
  XCircle,
} from 'lucide-react';
import toast from 'react-hot-toast';
import eventsService from '../../Api-Services/eventsService';
import passService from '../../Api-Services/passService';
import checkinService from '../../Api-Services/checkinService';

const TEST_STATUS = {
  IDLE: 'IDLE',
  LOADING_PASSES: 'LOADING_PASSES',
  RUNNING: 'RUNNING',
  WAITING_NEXT: 'WAITING_NEXT',
  STOPPING: 'STOPPING',
  STOPPED: 'STOPPED',
  COMPLETED: 'COMPLETED',
  ERROR: 'ERROR',
};

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Mask pass identifier so sensitive tokens or full pass numbers are not exposed in logs.
 */
const maskPassIdentifier = (value) => {
  if (!value || typeof value !== 'string') return 'N/A';
  const trimmed = value.trim();
  if (trimmed.length <= 6) {
    return `${trimmed.slice(0, 2)}****`;
  }
  return `${trimmed.slice(0, 4)}****${trimmed.slice(-4)}`;
};

/**
 * Format duration in milliseconds to a readable string (e.g., "1m 24s" or "12s").
 */
const formatDuration = (ms) => {
  if (!ms || ms < 0) return '0s';
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes > 0) {
    return `${minutes}m ${seconds}s`;
  }
  return `${seconds}s`;
};

const CheckinApiTester = () => {
  // Event selection & verification state (NEVER auto-selects any event)
  const [events, setEvents] = useState([]);
  const [loadingEvents, setLoadingEvents] = useState(false);
  const [testEventId, setTestEventId] = useState('');
  const [verifiedEvent, setVerifiedEvent] = useState(null);
  const [verifyingEvent, setVerifyingEvent] = useState(false);
  const [eventVerifyError, setEventVerifyError] = useState('');
  const [confirmNonTestNamedEvent, setConfirmNonTestNamedEvent] = useState(false);

  // Event days for the verified Test Event only
  const [eventDays, setEventDays] = useState([]);
  const [selectedDayId, setSelectedDayId] = useState('');

  // Configuration
  const [intervalSeconds, setIntervalSeconds] = useState('10');
  const [checkinCount, setCheckinCount] = useState('');

  // Testing runtime state
  const [status, setStatus] = useState(TEST_STATUS.IDLE);
  const [statusMessage, setStatusMessage] = useState('');
  const [eligiblePassCount, setEligiblePassCount] = useState(null);
  const [countdownSeconds, setCountdownSeconds] = useState(0);
  const [logs, setLogs] = useState([]);
  const [sessionStartTime, setSessionStartTime] = useState(null);
  const [sessionEndTime, setSessionEndTime] = useState(null);
  const [elapsedMs, setElapsedMs] = useState(0);

  // Refs for sequential execution, cancellation & cleanup
  const isMountedRef = useRef(true);
  const stopRequestedRef = useRef(false);
  const inFlightRef = useRef(false);
  const waitTimerRef = useRef(null);
  const countdownIntervalRef = useRef(null);
  const elapsedIntervalRef = useRef(null);

  const clearAllTimers = () => {
    if (waitTimerRef.current) {
      clearTimeout(waitTimerRef.current);
      waitTimerRef.current = null;
    }
    if (countdownIntervalRef.current) {
      clearInterval(countdownIntervalRef.current);
      countdownIntervalRef.current = null;
    }
    if (elapsedIntervalRef.current) {
      clearInterval(elapsedIntervalRef.current);
      elapsedIntervalRef.current = null;
    }
  };

  // Cleanup on unmount
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      stopRequestedRef.current = true;
      clearAllTimers();
    };
  }, []);

  // Load events list for the dropdown WITHOUT auto-selecting any event
  const fetchEventsList = async () => {
    setLoadingEvents(true);
    try {
      const res = await eventsService.getEvents(0, 100);
      const list = res?.data?.content || res?.content || [];
      if (isMountedRef.current) {
        setEvents(list);
      }
    } catch (err) {
      console.error('Failed to load events for dropdown:', err);
      toast.error('Failed to load events list');
    } finally {
      if (isMountedRef.current) {
        setLoadingEvents(false);
      }
    }
  };

  useEffect(() => {
    let active = true;
    eventsService
      .getEvents(0, 100)
      .then((res) => {
        if (!active) return;
        const list = res?.data?.content || res?.content || [];
        setEvents(list);
      })
      .catch((err) => {
        console.error('Failed to load events for dropdown:', err);
        if (active) toast.error('Failed to load events list');
      });
    return () => {
      active = false;
    };
  }, []);

  // Verify the configured Test Event ID against the backend
  const verifySelectedEvent = async (eventIdToVerify) => {
    const trimmedId = (eventIdToVerify || '').trim();
    setVerifiedEvent(null);
    setEventDays([]);
    setSelectedDayId('');
    setEventVerifyError('');
    setConfirmNonTestNamedEvent(false);

    if (!trimmedId) {
      return;
    }

    if (!UUID_REGEX.test(trimmedId)) {
      setEventVerifyError('Invalid Event ID format. Expected a valid UUID.');
      return;
    }

    setVerifyingEvent(true);
    try {
      const res = await eventsService.getEventById(trimmedId);
      const eventData = res?.data || res;
      if (!eventData || !eventData.id) {
        throw new Error('Event not found');
      }

      if (!isMountedRef.current) return;
      setVerifiedEvent(eventData);

      // Load event days for this Test Event only
      try {
        const daysRes = await eventsService.getEventDays(trimmedId);
        const days = daysRes?.data || daysRes || [];
        if (isMountedRef.current && Array.isArray(days)) {
          setEventDays(days);
          if (days.length > 0) {
            const todayStr = new Date().toISOString().split('T')[0];
            const matchingDay = days.find((d) => d.eventDate === todayStr);
            setSelectedDayId(matchingDay ? matchingDay.id : days[0].id);
          }
        }
      } catch {
        // Event days are optional; ignore if endpoint returns none
      }
    } catch (err) {
      if (!isMountedRef.current) return;
      setEventVerifyError(err?.message || 'Unable to verify Test Event ID.');
    } finally {
      if (isMountedRef.current) {
        setVerifyingEvent(false);
      }
    }
  };

  const handleEventIdChange = (newId) => {
    if (isTestingActive) return;
    setTestEventId(newId);
    setEligiblePassCount(null);
    setStatusMessage('');
    if (newId.trim() && UUID_REGEX.test(newId.trim())) {
      verifySelectedEvent(newId.trim());
    } else {
      setVerifiedEvent(null);
      setEventDays([]);
      setSelectedDayId('');
      setConfirmNonTestNamedEvent(false);
      setEventVerifyError(
        newId.trim() ? 'Invalid Event ID format. Expected a valid UUID.' : ''
      );
    }
  };

  const isEventNamedTest = useMemo(() => {
    if (!verifiedEvent?.name) return false;
    return verifiedEvent.name.toLowerCase().includes('test');
  }, [verifiedEvent]);

  const isTestingActive =
    status === TEST_STATUS.LOADING_PASSES ||
    status === TEST_STATUS.RUNNING ||
    status === TEST_STATUS.WAITING_NEXT ||
    status === TEST_STATUS.STOPPING;

  const canStartTesting =
    !isTestingActive &&
    Boolean(testEventId.trim()) &&
    UUID_REGEX.test(testEventId.trim()) &&
    Boolean(verifiedEvent) &&
    (isEventNamedTest || confirmNonTestNamedEvent);

  // Derived metrics from logs
  const metrics = useMemo(() => {
    const total = logs.length;
    const successCount = logs.filter((l) => l.success).length;
    const failedCount = total - successCount;
    if (total === 0) {
      return {
        total: 0,
        success: 0,
        failed: 0,
        avgMs: 0,
        fastestMs: 0,
        slowestMs: 0,
      };
    }
    const times = logs.map((l) => l.responseTimeMs);
    const sum = times.reduce((acc, t) => acc + t, 0);
    return {
      total,
      success: successCount,
      failed: failedCount,
      avgMs: Math.round(sum / total),
      fastestMs: Math.min(...times),
      slowestMs: Math.max(...times),
    };
  }, [logs]);

  // Wait helper that can be cancelled immediately by Stop Testing
  const waitWithCountdown = (seconds) => {
    return new Promise((resolve) => {
      if (stopRequestedRef.current || !isMountedRef.current) {
        resolve(false);
        return;
      }

      const waitMs = Math.max(0, seconds * 1000);
      if (waitMs === 0) {
        resolve(true);
        return;
      }

      if (waitMs >= 1000) {
        let remaining = Math.ceil(seconds);
        setCountdownSeconds(remaining);

        countdownIntervalRef.current = setInterval(() => {
          remaining -= 1;
          if (isMountedRef.current) {
            setCountdownSeconds(Math.max(0, remaining));
          }
          if (remaining <= 0 && countdownIntervalRef.current) {
            clearInterval(countdownIntervalRef.current);
            countdownIntervalRef.current = null;
          }
        }, 1000);
      } else {
        setCountdownSeconds(seconds);
      }

      waitTimerRef.current = setTimeout(() => {
        if (countdownIntervalRef.current) {
          clearInterval(countdownIntervalRef.current);
          countdownIntervalRef.current = null;
        }
        waitTimerRef.current = null;
        if (isMountedRef.current) {
          setCountdownSeconds(0);
        }
        resolve(!stopRequestedRef.current && isMountedRef.current);
      }, waitMs);
    });
  };

  const finalizeSession = (finalStatus, message) => {
    clearAllTimers();
    const end = Date.now();
    if (!isMountedRef.current) return;
    setSessionEndTime(end);
    setCountdownSeconds(0);
    setStatus(finalStatus);
    setStatusMessage(message);
  };

  const handleStartTesting = async () => {
    const targetEventId = testEventId.trim();

    if (!targetEventId || !UUID_REGEX.test(targetEventId)) {
      toast.error('Please select or enter a valid Test Event ID.');
      return;
    }

    if (!verifiedEvent || verifiedEvent.id !== targetEventId) {
      toast.error('Please verify the Test Event ID before starting.');
      return;
    }

    if (!isEventNamedTest && !confirmNonTestNamedEvent) {
      toast.error('Please confirm this is your dedicated Test Event.');
      return;
    }

    const safeInterval = Number(intervalSeconds);
    if (intervalSeconds === '' || isNaN(safeInterval) || safeInterval < 0) {
      toast.error('Interval must be 0 or greater (e.g., 10, 0.1, 0.0001).');
      return;
    }

    const trimmedCount = String(checkinCount).trim();
    let targetCount = null;
    if (trimmedCount !== '') {
      targetCount = parseInt(trimmedCount, 10);
      if (isNaN(targetCount) || targetCount < 1) {
        toast.error('Check-in count must be at least 1, or leave blank for all eligible passes.');
        return;
      }
    }

    // Reset session state
    clearAllTimers();
    stopRequestedRef.current = false;
    inFlightRef.current = false;
    setLogs([]);
    setStatusMessage('');
    setEligiblePassCount(null);

    const start = Date.now();
    setSessionStartTime(start);
    setSessionEndTime(null);
    setElapsedMs(0);

    elapsedIntervalRef.current = setInterval(() => {
      if (isMountedRef.current) {
        setElapsedMs(Date.now() - start);
      }
    }, 500);

    setStatus(TEST_STATUS.LOADING_PASSES);
    setStatusMessage(`Fetching eligible passes for Test Event (${verifiedEvent.name})...`);

    let eligiblePasses;
    try {
      // Fetch ONLY activated, not-yet-checked-in passes for the dedicated Test Event
      const params = {
        page: 0,
        size: targetCount ? Math.max(100, targetCount) : 100,
        status: 'ACTIVATED',
        checkInStatus: 'NOT_CHECKED_IN',
      };
      if (selectedDayId) {
        params.eventDayId = selectedDayId;
      }

      const res = await passService.getPassesByEvent(targetEventId, params);
      const content = res?.data?.content || res?.content || [];

      // Strict client-side isolation & eligibility filter
      const filteredPasses = content.filter((pass) => {
        const belongsToTestEvent = !pass.eventId || pass.eventId === targetEventId;
        const isActivated = pass.status === 'ACTIVATED';
        const hasToken = Boolean(pass.rawToken || pass.passNumber);
        return belongsToTestEvent && isActivated && hasToken;
      });

      eligiblePasses = targetCount ? filteredPasses.slice(0, targetCount) : filteredPasses;

      if (!isMountedRef.current) return;
      setEligiblePassCount(eligiblePasses.length);

      if (targetCount && filteredPasses.length < targetCount && filteredPasses.length > 0) {
        toast(
          `Only ${filteredPasses.length} eligible pass(es) found (requested ${targetCount}). Running ${filteredPasses.length}.`,
          { icon: 'ℹ️' }
        );
      }

      if (eligiblePasses.length === 0) {
        finalizeSession(
          TEST_STATUS.COMPLETED,
          'No eligible (activated, not checked-in) test passes found for this Test Event. Activate passes on the Test Event first.'
        );
        toast('No eligible test passes found for this Test Event.', { icon: '⚠️' });
        return;
      }
    } catch (err) {
      if (!isMountedRef.current) return;
      const errMsg = err?.message || 'Failed to fetch passes for Test Event.';
      finalizeSession(TEST_STATUS.ERROR, errMsg);
      toast.error(errMsg);
      return;
    }

    // Sequential Check-In Loop
    for (let i = 0; i < eligiblePasses.length; i += 1) {
      if (stopRequestedRef.current || !isMountedRef.current) {
        finalizeSession(TEST_STATUS.STOPPED, 'Testing stopped by user.');
        return;
      }

      const pass = eligiblePasses[i];
      const rawToken = pass.rawToken || pass.passNumber;
      const maskedPass = maskPassIdentifier(pass.passNumber || pass.rawToken);
      const requestNumber = i + 1;
      const requestId = `test_req_${Date.now()}_${requestNumber}`;
      const timestamp = new Date().toLocaleTimeString();

      setStatus(TEST_STATUS.RUNNING);
      setStatusMessage(
        `Sending request #${requestNumber} of ${eligiblePasses.length} (Pass: ${maskedPass})...`
      );

      inFlightRef.current = true;
      const t0 = performance.now();
      let logEntry;

      try {
        // Reuse existing checkinService.scanCheckin with ONLY the Test Event ID
        const response = await checkinService.scanCheckin(
          rawToken,
          targetEventId,
          selectedDayId || null,
          requestId,
          false
        );

        const durationMs = Math.round(performance.now() - t0);
        const isSuccess = response?.success !== false;

        logEntry = {
          id: requestId,
          requestNumber,
          passIdentifier: maskedPass,
          timestamp,
          httpStatus: isSuccess ? '200 OK' : 'FAILED',
          success: isSuccess,
          responseTimeMs: durationMs,
          message: response?.message || 'Check-in successful',
          errorDetails: isSuccess ? null : response?.error || 'Check-in rejected',
        };
      } catch (err) {
        const durationMs = Math.round(performance.now() - t0);
        const errStatus =
          err?.status || err?.httpStatus || err?.response?.status || err?.errorCode || 'ERROR';
        const errMsg = err?.message || err?.error || 'Check-in request failed';
        const errCode = err?.errorCode || err?.error || null;

        logEntry = {
          id: requestId,
          requestNumber,
          passIdentifier: maskedPass,
          timestamp,
          httpStatus: String(errStatus),
          success: false,
          responseTimeMs: durationMs,
          message: errMsg,
          errorDetails: errCode && errCode !== errMsg ? String(errCode) : errMsg,
        };
      } finally {
        inFlightRef.current = false;
      }

      if (!isMountedRef.current) return;
      setLogs((prev) => [logEntry, ...prev]);

      // If Stop Testing was clicked while this request was in-flight, stop now
      if (stopRequestedRef.current) {
        finalizeSession(TEST_STATUS.STOPPED, 'Testing stopped after in-flight request completed.');
        return;
      }

      // Wait interval AFTER the previous request completes before starting the next
      if (i < eligiblePasses.length - 1 && safeInterval > 0) {
        setStatus(TEST_STATUS.WAITING_NEXT);
        setStatusMessage(
          `Waiting ${safeInterval}s before request #${requestNumber + 1} of ${eligiblePasses.length}...`
        );

        const shouldContinue = await waitWithCountdown(safeInterval);
        if (!shouldContinue || stopRequestedRef.current || !isMountedRef.current) {
          finalizeSession(TEST_STATUS.STOPPED, 'Testing stopped by user.');
          return;
        }
      }
    }

    finalizeSession(
      TEST_STATUS.COMPLETED,
      `Completed all ${eligiblePasses.length} eligible test pass request(s).`
    );
    toast.success('Check-In API testing session completed.');
  };

  const handleStopTesting = () => {
    if (!isTestingActive) return;
    stopRequestedRef.current = true;
    clearAllTimers();

    if (inFlightRef.current) {
      setStatus(TEST_STATUS.STOPPING);
      setStatusMessage('Stopping... waiting for the current in-flight request to finish.');
    } else {
      finalizeSession(TEST_STATUS.STOPPED, 'Testing stopped by user.');
    }
  };

  const handleClearLogs = () => {
    if (isTestingActive) return;
    setLogs([]);
    setSessionStartTime(null);
    setSessionEndTime(null);
    setElapsedMs(0);
    setEligiblePassCount(null);
    setStatus(TEST_STATUS.IDLE);
    setStatusMessage('');
  };

  const getStatusBadge = () => {
    const styles = {
      [TEST_STATUS.IDLE]: 'bg-gray-100 text-gray-700 border-gray-200',
      [TEST_STATUS.LOADING_PASSES]: 'bg-blue-50 text-blue-700 border-blue-200',
      [TEST_STATUS.RUNNING]: 'bg-purple-50 text-purple-700 border-purple-200',
      [TEST_STATUS.WAITING_NEXT]: 'bg-amber-50 text-amber-700 border-amber-200',
      [TEST_STATUS.STOPPING]: 'bg-orange-50 text-orange-700 border-orange-200',
      [TEST_STATUS.STOPPED]: 'bg-gray-100 text-gray-800 border-gray-300',
      [TEST_STATUS.COMPLETED]: 'bg-green-50 text-green-700 border-green-200',
      [TEST_STATUS.ERROR]: 'bg-red-50 text-red-700 border-red-200',
    };
    return (
      <span
        className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border ${
          styles[status] || styles[TEST_STATUS.IDLE]
        }`}
      >
        {isTestingActive && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
        {status.replace('_', ' ')}
      </span>
    );
  };

  const totalSessionDurationMs =
    sessionStartTime && sessionEndTime ? sessionEndTime - sessionStartTime : elapsedMs;

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-white p-5 rounded-xl border border-gray-200 shadow-xs">
        <div className="flex items-start gap-3">
          <div className="p-2.5 bg-purple-50 text-purple-700 rounded-xl border border-purple-100 shrink-0">
            <FlaskConical className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-xl font-bold text-gray-900">Check-In API Testing Panel</h1>
              {getStatusBadge()}
            </div>
            <p className="text-sm text-gray-500 mt-1">
              Sequential, isolated Check-In API load &amp; latency tester for a dedicated Test Event only.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleClearLogs}
            disabled={isTestingActive || logs.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed transition"
          >
            <Trash2 className="w-4 h-4" />
            Clear Session
          </button>
        </div>
      </div>

      {/* Production Safety Banner */}
      <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex items-start gap-3">
        <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
        <div className="text-xs sm:text-sm text-amber-900">
          <p className="font-semibold">Production Safety Guard Active</p>
          <p className="text-amber-800 mt-0.5">
            No live event is ever auto-selected. Only passes belonging to the explicitly selected &amp; verified Test Event ID will be fetched and checked in.
          </p>
        </div>
      </div>

      {/* Configuration & Controls */}
      <div className="bg-white p-5 rounded-xl border border-gray-200 shadow-xs space-y-5">
        <h2 className="text-base font-semibold text-gray-900 flex items-center gap-2">
          <Activity className="w-4 h-4 text-purple-600" />
          Test Event Configuration
        </h2>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Event Dropdown with Event ID */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-xs font-semibold text-gray-700">
                Select Event (with Event ID)
              </label>
              <button
                type="button"
                onClick={fetchEventsList}
                disabled={loadingEvents || isTestingActive}
                className="inline-flex items-center gap-1 text-xs text-purple-600 hover:text-purple-700 disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${loadingEvents ? 'animate-spin' : ''}`} />
                Refresh Events
              </button>
            </div>
            <select
              value={events.some((e) => e.id === testEventId) ? testEventId : ''}
              onChange={(e) => handleEventIdChange(e.target.value)}
              disabled={isTestingActive || loadingEvents}
              className="w-full px-3 py-2.5 bg-white border border-gray-300 rounded-lg text-sm text-gray-800 focus:ring-2 focus:ring-purple-500 focus:border-purple-500 focus:outline-none disabled:bg-gray-100"
            >
              <option value="">-- Select your Test Event --</option>
              {events.map((ev) => (
                <option key={ev.id} value={ev.id}>
                  {ev.name} ({ev.id})
                </option>
              ))}
            </select>
          </div>

          {/* Manual / Verified Test Event ID Input */}
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1.5">
              Test Event ID (UUID) <span className="text-red-500">*</span>
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={testEventId}
                onChange={(e) => handleEventIdChange(e.target.value)}
                disabled={isTestingActive}
                placeholder="Paste or select Test Event UUID..."
                className="flex-1 px-3 py-2.5 bg-white border border-gray-300 rounded-lg text-sm font-mono text-gray-800 focus:ring-2 focus:ring-purple-500 focus:border-purple-500 focus:outline-none disabled:bg-gray-100"
              />
              <button
                type="button"
                onClick={() => verifySelectedEvent(testEventId)}
                disabled={isTestingActive || verifyingEvent || !testEventId.trim()}
                className="px-3.5 py-2.5 bg-gray-800 text-white text-xs font-semibold rounded-lg hover:bg-gray-900 disabled:opacity-50 disabled:cursor-not-allowed transition shrink-0"
              >
                {verifyingEvent ? 'Verifying...' : 'Verify'}
              </button>
            </div>
          </div>
        </div>

        {/* Event Verification Status */}
        {eventVerifyError && (
          <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 flex items-center gap-2">
            <XCircle className="w-4 h-4 shrink-0" />
            <span>{eventVerifyError}</span>
          </div>
        )}

        {verifiedEvent && (
          <div
            className={`p-3.5 rounded-lg border text-xs space-y-2 ${
              isEventNamedTest
                ? 'bg-green-50 border-green-200 text-green-900'
                : 'bg-amber-50 border-amber-300 text-amber-900'
            }`}
          >
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-2">
                {isEventNamedTest ? (
                  <ShieldCheck className="w-4 h-4 text-green-600 shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                )}
                <span className="font-semibold">
                  Verified Event: {verifiedEvent.name}
                </span>
                <span className="px-2 py-0.5 rounded bg-white/80 border border-current/20 font-mono text-[11px]">
                  {verifiedEvent.id}
                </span>
              </div>
              {verifiedEvent.status && (
                <span className="px-2 py-0.5 rounded bg-white/80 border border-current/20 font-semibold">
                  Status: {verifiedEvent.status}
                </span>
              )}
            </div>

            {!isEventNamedTest && (
              <label className="flex items-center gap-2 pt-1 cursor-pointer select-none font-medium text-amber-900">
                <input
                  type="checkbox"
                  checked={confirmNonTestNamedEvent}
                  onChange={(e) => setConfirmNonTestNamedEvent(e.target.checked)}
                  disabled={isTestingActive}
                  className="rounded border-amber-400 text-purple-600 focus:ring-purple-500"
                />
                <span>
                  This event&apos;s name does not contain &quot;test&quot;. I confirm this is my dedicated Test Event and NOT a live production event.
                </span>
              </label>
            )}
          </div>
        )}

        {/* Interval, Check-In Count, Optional Event Day & Start/Stop Controls */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-end pt-2 border-t border-gray-100">
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1.5">
              API Call Interval (seconds)
            </label>
            <div className="relative">
              <input
                type="number"
                min={0}
                max={300}
                step="any"
                value={intervalSeconds}
                onChange={(e) => setIntervalSeconds(e.target.value)}
                disabled={isTestingActive}
                placeholder="e.g. 10, 0.1, 0.0001"
                className="w-full px-3 py-2.5 bg-white border border-gray-300 rounded-lg text-sm text-gray-800 focus:ring-2 focus:ring-purple-500 focus:border-purple-500 focus:outline-none disabled:bg-gray-100"
              />
              <span className="absolute right-3 top-2.5 text-[11px] text-gray-400">
                sec (0.0001 = 0.1ms)
              </span>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1.5">
              Check-In Count (optional)
            </label>
            <input
              type="number"
              min={1}
              step={1}
              value={checkinCount}
              onChange={(e) => setCheckinCount(e.target.value)}
              disabled={isTestingActive}
              placeholder="All eligible passes"
              className="w-full px-3 py-2.5 bg-white border border-gray-300 rounded-lg text-sm text-gray-800 focus:ring-2 focus:ring-purple-500 focus:border-purple-500 focus:outline-none disabled:bg-gray-100"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1.5">
              Test Event Day (optional)
            </label>
            <select
              value={selectedDayId}
              onChange={(e) => setSelectedDayId(e.target.value)}
              disabled={isTestingActive || eventDays.length === 0}
              className="w-full px-3 py-2.5 bg-white border border-gray-300 rounded-lg text-sm text-gray-800 focus:ring-2 focus:ring-purple-500 focus:border-purple-500 focus:outline-none disabled:bg-gray-100"
            >
              {eventDays.length === 0 ? (
                <option value="">No event days / default</option>
              ) : (
                eventDays.map((day) => (
                  <option key={day.id} value={day.id}>
                    {day.dayName || `Day ${day.dayNumber || ''}`} ({day.eventDate || day.id})
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleStartTesting}
              disabled={!canStartTesting}
              className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-purple-600 text-white text-sm font-semibold rounded-lg hover:bg-purple-700 focus:ring-4 focus:ring-purple-200 disabled:opacity-50 disabled:cursor-not-allowed transition"
            >
              <Play className="w-4 h-4" />
              Start Testing
            </button>

            <button
              type="button"
              onClick={handleStopTesting}
              disabled={!isTestingActive || status === TEST_STATUS.STOPPING}
              className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-red-600 text-white text-sm font-semibold rounded-lg hover:bg-red-700 focus:ring-4 focus:ring-red-200 disabled:opacity-50 disabled:cursor-not-allowed transition"
            >
              <Square className="w-4 h-4" />
              Stop Testing
            </button>
          </div>
        </div>

        {/* Live Status Bar */}
        {(statusMessage || status === TEST_STATUS.WAITING_NEXT) && (
          <div className="flex items-center justify-between flex-wrap gap-2 px-3.5 py-2.5 rounded-lg bg-gray-50 border border-gray-200 text-xs text-gray-700">
            <div className="flex items-center gap-2">
              {isTestingActive ? (
                <Loader2 className="w-4 h-4 text-purple-600 animate-spin shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-gray-500 shrink-0" />
              )}
              <span className="font-medium">{statusMessage}</span>
            </div>
            {status === TEST_STATUS.WAITING_NEXT && countdownSeconds > 0 && (
              <span className="inline-flex items-center gap-1 font-mono font-semibold text-amber-700 bg-amber-50 px-2.5 py-0.5 rounded border border-amber-200">
                <Timer className="w-3.5 h-3.5" />
                Next call in {countdownSeconds}s
              </span>
            )}
          </div>
        )}
      </div>

      {/* Metrics & Test Report */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-3">
        <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-xs">
          <p className="text-xs font-medium text-gray-500">Total Calls</p>
          <p className="text-2xl font-bold text-gray-900 mt-1">{metrics.total}</p>
        </div>
        <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-xs">
          <p className="text-xs font-medium text-gray-500">Successful</p>
          <p className="text-2xl font-bold text-green-600 mt-1">{metrics.success}</p>
        </div>
        <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-xs">
          <p className="text-xs font-medium text-gray-500">Failed</p>
          <p className="text-2xl font-bold text-red-600 mt-1">{metrics.failed}</p>
        </div>
        <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-xs">
          <p className="text-xs font-medium text-gray-500">Avg Response</p>
          <p className="text-2xl font-bold text-purple-600 mt-1">{metrics.avgMs} ms</p>
        </div>
        <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-xs">
          <p className="text-xs font-medium text-gray-500">Fastest</p>
          <p className="text-2xl font-bold text-emerald-600 mt-1">{metrics.fastestMs} ms</p>
        </div>
        <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-xs">
          <p className="text-xs font-medium text-gray-500">Slowest</p>
          <p className="text-2xl font-bold text-amber-600 mt-1">{metrics.slowestMs} ms</p>
        </div>
        <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-xs col-span-2 sm:col-span-1">
          <p className="text-xs font-medium text-gray-500">Session Duration</p>
          <p className="text-2xl font-bold text-gray-800 mt-1 flex items-center gap-1.5">
            <Clock className="w-4 h-4 text-gray-400" />
            {formatDuration(totalSessionDurationMs)}
          </p>
        </div>
      </div>

      {/* Test Session Summary Report (shown after at least 1 attempt or completion) */}
      {(status === TEST_STATUS.COMPLETED || status === TEST_STATUS.STOPPED || logs.length > 0) && (
        <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-600">
            <span className="font-semibold text-gray-900 text-sm">Test Session Report</span>
            <div className="flex flex-wrap items-center gap-4">
              {eligiblePassCount !== null && (
                <span>
                  Eligible Passes Found: <strong className="text-gray-900">{eligiblePassCount}</strong>
                </span>
              )}
              <span>
                Attempted: <strong className="text-gray-900">{metrics.total}</strong>
              </span>
              <span>
                Success Rate:{' '}
                <strong className="text-green-700">
                  {metrics.total > 0 ? Math.round((metrics.success / metrics.total) * 100) : 0}%
                </strong>
              </span>
              <span>
                Total Duration: <strong className="text-gray-900">{formatDuration(totalSessionDurationMs)}</strong>
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Request/Response Log Table */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-xs overflow-hidden">
        <div className="px-5 py-3.5 border-b border-gray-200 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-gray-900">
            Request / Response Log ({logs.length})
          </h2>
          <span className="text-xs text-gray-500">
            Pass identifiers are masked; auth tokens and personal details are excluded.
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-gray-50 border-b border-gray-200 text-xs font-semibold text-gray-600">
                <th className="py-3 px-4">#</th>
                <th className="py-3 px-4">Pass ID (Masked)</th>
                <th className="py-3 px-4">Timestamp</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Result</th>
                <th className="py-3 px-4">Latency</th>
                <th className="py-3 px-4">Response Message</th>
                <th className="py-3 px-4">Error Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 text-xs">
              {logs.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-gray-400">
                    No API requests executed yet. Select &amp; verify a Test Event, then click &quot;Start Testing&quot;.
                  </td>
                </tr>
              ) : (
                logs.map((log) => (
                  <tr key={log.id} className="hover:bg-gray-50/70">
                    <td className="py-3 px-4 font-mono font-semibold text-gray-700">
                      #{log.requestNumber}
                    </td>
                    <td className="py-3 px-4 font-mono text-gray-800">{log.passIdentifier}</td>
                    <td className="py-3 px-4 text-gray-500 whitespace-nowrap">{log.timestamp}</td>
                    <td className="py-3 px-4 font-mono text-gray-700">{log.httpStatus}</td>
                    <td className="py-3 px-4">
                      {log.success ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-green-50 text-green-700 border border-green-200 font-semibold">
                          <CheckCircle2 className="w-3 h-3" />
                          Success
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200 font-semibold">
                          <XCircle className="w-3 h-3" />
                          Failed
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono font-semibold text-gray-800 whitespace-nowrap">
                      {log.responseTimeMs} ms
                    </td>
                    <td className="py-3 px-4 text-gray-700 max-w-xs truncate" title={log.message}>
                      {log.message}
                    </td>
                    <td
                      className="py-3 px-4 text-red-600 max-w-xs truncate"
                      title={log.errorDetails || ''}
                    >
                      {log.errorDetails || '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export default CheckinApiTester;
