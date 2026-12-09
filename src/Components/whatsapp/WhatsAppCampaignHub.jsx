import React, { useState, useEffect, useCallback } from 'react';
import {
  Calendar,
  Clock,
  CheckCircle,
  XCircle,
  AlertTriangle,
  RefreshCw,
  Send,
  Search,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  Download,
  Eye,
  Play,
  Users,
  Layers,
  Image as ImageIcon,
  ShieldAlert,
  FileText,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import axiosInstance from '../../axiosInstance/axios.jsx';
import whatsappService from '../../Api-Services/whatsappService';
import eventsService from '../../Api-Services/eventsService';
import categoryService from '../../Api-Services/categoryService';
import { usePermissions } from '../../permissionContext/permissionContext.jsx';

const API_BASE = (axiosInstance.defaults.baseURL || 'http://localhost:8080/api/v1').replace(/\/+$/, '');
const buildApiImgUrl = (path) => {
  if (!path) return '';
  if (/^https?:\/\//i.test(path)) return path;
  return API_BASE + path.replace(/^\/api\/v1/, '');
};

const CAMPAIGN_LABELS = {
  MIDNIGHT_PASS_REMINDER: 'Midnight Pass Reminder (12:00 AM)',
  ITINERARY: 'Event Itinerary (9:00 AM)',
  GATE_OPEN_REMINDER: '2:30 PM Soft Entry Reminder',
  BULK_CAMPAIGN: 'Bulk Campaign',
};

const STATUS_BADGE = {
  ACCEPTED: 'bg-sky-50 text-sky-700 border-sky-200',
  SENT: 'bg-sky-50 text-sky-700 border-sky-200',
  DELIVERED: 'bg-emerald-100 text-emerald-800 border-emerald-300',
  SCHEDULED: 'bg-blue-50 text-blue-700 border-blue-200',
  PENDING: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  PROCESSING: 'bg-sky-50 text-sky-700 border-sky-200',
  RETRY_WAIT: 'bg-amber-50 text-amber-700 border-amber-200',
  DEFERRED_TO_NEXT_ELIGIBLE_DAY: 'bg-orange-50 text-orange-700 border-orange-200',
  UNKNOWN: 'bg-yellow-50 text-yellow-800 border-yellow-300',
  FAILED_PERMANENTLY: 'bg-red-50 text-red-700 border-red-200',
  CANCELLED: 'bg-gray-100 text-gray-600 border-gray-200',
};

const generateUuid = () => {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
};

const WhatsAppCampaignHub = ({ activeTab }) => {
  const { hasPermission } = usePermissions();
  const canManage = hasPermission('WHATSAPP', 'MANAGE');
  const canSend = hasPermission('WHATSAPP', 'SEND') || canManage;
  const canRetry = hasPermission('WHATSAPP', 'RETRY') || canManage;

  const [events, setEvents] = useState([]);
  const [selectedEventId, setSelectedEventId] = useState('');
  const [eventDays, setEventDays] = useState([]);
  const [categories, setCategories] = useState([]);
  const [templates, setTemplates] = useState([]);

  // Overview state
  const [overview, setOverview] = useState(null);
  const [overviewLoading, setOverviewLoading] = useState(false);

  // Schedules state
  const [schedules, setSchedules] = useState([]);
  const [schedulesLoading, setSchedulesLoading] = useState(false);
  const [savingScheduleType, setSavingScheduleType] = useState(null);

  // Bulk Sender state
  const [bulkName, setBulkName] = useState('');
  const [bulkTemplateName, setBulkTemplateName] = useState('rcf_reminder_today');
  const [bulkLanguage, setBulkLanguage] = useState('en');
  const [bulkFilter, setBulkFilter] = useState({
    categoryCode: 'ALL',
    passStatus: 'ACTIVATED',
    eventDayId: '',
    exactDayIds: [],
    search: '',
    mobileNumber: '',
    requireConsentOrActive: true,
  });
  const [bulkMappings, setBulkMappings] = useState({});
  const [bulkHeaderUrl, setBulkHeaderUrl] = useState('');
  const [bulkConfirmed, setBulkConfirmed] = useState(false);
  const [bulkIdemKey, setBulkIdemKey] = useState(generateUuid);
  const [previewPage, setPreviewPage] = useState({ content: [], totalElements: 0, totalPages: 0, number: 0 });
  const [previewLoading, setPreviewLoading] = useState(false);
  const [submittingBulk, setSubmittingBulk] = useState(false);
  const [campaigns, setCampaigns] = useState([]);
  const [campaignsLoading, setCampaignsLoading] = useState(false);

  // Template Test state
  const [testMobile, setTestMobile] = useState('+91');
  const [testTemplateName, setTestTemplateName] = useState('rcf_reminder_today');
  const [testLanguage, setTestLanguage] = useState('en');
  const [testVariables, setTestVariables] = useState({});
  const [testHeaderSource, setTestHeaderSource] = useState('MIDNIGHT_REMINDER');
  const [testHeaderUrl, setTestHeaderUrl] = useState('');
  const [testSamplePassId, setTestSamplePassId] = useState('');
  const [testPreviewResult, setTestPreviewResult] = useState(null);
  const [testSendResult, setTestSendResult] = useState(null);
  const [testBusy, setTestBusy] = useState(false);
  const [lookupMsgId, setLookupMsgId] = useState('');
  const [lookupResult, setLookupResult] = useState(null);
  const [lookupBusy, setLookupBusy] = useState(false);

  // Delivery Logs & Failed Messages state
  const [deliveries, setDeliveries] = useState([]);
  const [delivPage, setDelivPage] = useState(0);
  const [delivTotalPages, setDelivTotalPages] = useState(0);
  const [delivTotalElements, setDelivTotalElements] = useState(0);
  const [delivLoading, setDelivLoading] = useState(false);
  const [delivFilters, setDelivFilters] = useState({
    campaignType: '',
    status: '',
    templateName: '',
    errorCode: '',
    search: '',
  });
  const [inspectedDelivery, setInspectedDelivery] = useState(null);

  const loadTemplates = useCallback(async () => {
    try {
      const res = await whatsappService.getCampaignTemplates();
      const list = res?.data || res || [];
      setTemplates(Array.isArray(list) ? list : []);
    } catch (e) {
      console.error('Failed loading campaign template metadata', e);
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const res = await eventsService.getEvents(0, 50);
        const list = res?.data?.content || res?.content || [];
        setEvents(list);
        if (list.length > 0 && !selectedEventId) {
          setSelectedEventId(list[0].id);
        }
      } catch (e) {
        console.error('Failed loading events', e);
      }
      await loadTemplates();
    })();
  }, [loadTemplates]);

  useEffect(() => {
    if (!selectedEventId) return;
    (async () => {
      try {
        const [daysRes, catRes] = await Promise.all([
          eventsService.getEventDays(selectedEventId),
          categoryService.getAvailableForEvent(selectedEventId).catch(() => []),
        ]);
        setEventDays(daysRes?.data || daysRes || []);
        setCategories(catRes?.data || catRes || []);
      } catch (e) {
        console.error('Failed loading event metadata', e);
      }
    })();
  }, [selectedEventId]);

  const fetchOverview = useCallback(async () => {
    setOverviewLoading(true);
    try {
      const res = await whatsappService.getCampaignOverview(selectedEventId || null);
      setOverview(res?.data || res);
    } catch (e) {
      toast.error(e?.message || 'Failed to load campaign overview');
    } finally {
      setOverviewLoading(false);
    }
  }, [selectedEventId]);

  const fetchSchedules = useCallback(async () => {
    if (!selectedEventId) return;
    setSchedulesLoading(true);
    try {
      const res = await whatsappService.getEventSchedules(selectedEventId);
      setSchedules(res?.data || res || []);
    } catch (e) {
      toast.error(e?.message || 'Failed to load event schedules');
    } finally {
      setSchedulesLoading(false);
    }
  }, [selectedEventId]);

  const fetchBulkPreview = useCallback(
    async (page = 0) => {
      if (!selectedEventId) return;
      setPreviewLoading(true);
      try {
        const payload = {
          eventId: selectedEventId,
          categoryCode: bulkFilter.categoryCode === 'ALL' ? null : bulkFilter.categoryCode,
          passStatus: bulkFilter.passStatus || null,
          eventDayId: bulkFilter.eventDayId || null,
          exactDayIds: bulkFilter.exactDayIds?.length ? bulkFilter.exactDayIds : null,
          search: bulkFilter.search || null,
          mobileNumber: bulkFilter.mobileNumber || null,
          requireConsentOrActive: bulkFilter.requireConsentOrActive,
        };
        const res = await whatsappService.previewBulkRecipients(payload, page, 12);
        const pageData = res?.data || res || {};
        setPreviewPage({
          content: pageData.content || [],
          totalElements: pageData.totalElements ?? pageData.page?.totalElements ?? 0,
          totalPages: pageData.totalPages ?? pageData.page?.totalPages ?? 0,
          number: page,
        });
      } catch (e) {
        toast.error(e?.message || 'Failed to preview recipients');
      } finally {
        setPreviewLoading(false);
      }
    },
    [selectedEventId, bulkFilter]
  );

  const fetchCampaignsList = useCallback(async () => {
    setCampaignsLoading(true);
    try {
      const res = await whatsappService.listCampaigns({
        eventId: selectedEventId || undefined,
        page: 0,
        size: 15,
      });
      const pageData = res?.data || res || {};
      setCampaigns(pageData.content || []);
    } catch (e) {
      console.error('Failed loading campaigns list', e);
    } finally {
      setCampaignsLoading(false);
    }
  }, [selectedEventId]);

  const fetchDeliveries = useCallback(
    async (page = 0) => {
      setDelivLoading(true);
      try {
        const params = { page, size: 15 };
        if (selectedEventId) params.eventId = selectedEventId;
        if (delivFilters.campaignType) params.campaignType = delivFilters.campaignType;
        if (delivFilters.status) params.status = delivFilters.status;
        if (delivFilters.templateName) params.templateName = delivFilters.templateName;
        if (delivFilters.errorCode) params.errorCode = delivFilters.errorCode;
        if (delivFilters.search) params.search = delivFilters.search;

        const res = await whatsappService.listCampaignDeliveries(params);
        const pageData = res?.data || res || {};
        setDeliveries(pageData.content || []);
        setDelivTotalPages(pageData.totalPages ?? pageData.page?.totalPages ?? 0);
        setDelivTotalElements(pageData.totalElements ?? pageData.page?.totalElements ?? 0);
        setDelivPage(page);
      } catch (e) {
        toast.error(e?.message || 'Failed loading delivery logs');
      } finally {
        setDelivLoading(false);
      }
    },
    [selectedEventId, delivFilters]
  );

  useEffect(() => {
    if (activeTab === 'overview') fetchOverview();
    if (activeTab === 'schedules') fetchSchedules();
    if (activeTab === 'templates') loadTemplates();
    if (activeTab === 'bulk') {
      fetchBulkPreview(0);
      fetchCampaignsList();
    }
    if (activeTab === 'deliveries') fetchDeliveries(0);
  }, [activeTab, selectedEventId, fetchOverview, fetchSchedules, loadTemplates, fetchBulkPreview, fetchCampaignsList, fetchDeliveries]);

  // Sync dynamic defaults when selected test template changes
  const selectedTestTemplate = templates.find((t) => t.templateName === testTemplateName) || templates[0];
  useEffect(() => {
    if (!selectedTestTemplate) return;
    setTestLanguage(selectedTestTemplate.language || 'en');
    setTestHeaderSource(selectedTestTemplate.artworkType || 'NONE');
    const defaults = {};
    (selectedTestTemplate.bodyParameters || []).forEach((p) => {
      defaults[p.key] = p.sampleValue || '';
    });
    setTestVariables(defaults);
  }, [selectedTestTemplate?.templateName]);

  const selectedBulkTemplate = templates.find((t) => t.templateName === bulkTemplateName) || templates[0];
  useEffect(() => {
    if (!selectedBulkTemplate) return;
    setBulkLanguage(selectedBulkTemplate.language || 'en');
    const defaults = {};
    (selectedBulkTemplate.bodyParameters || []).forEach((p) => {
      defaults[String(p.index)] = p.source || 'AUTO_ATTENDEE_NAME';
    });
    setBulkMappings(defaults);
  }, [selectedBulkTemplate?.templateName]);

  const handleSaveSchedule = async (sch) => {
    setSavingScheduleType(sch.campaignType);
    try {
      const res = await whatsappService.updateEventSchedule(selectedEventId, {
        campaignType: sch.campaignType,
        enabled: sch.enabled,
        scheduledTime: sch.scheduledTime,
        timezone: sch.timezone || 'Asia/Kolkata',
        templateName: sch.templateName,
        templateLanguage: sch.templateLanguage,
        maxAttempts: Number(sch.maxAttempts || 5),
        fallbackNextEligibleDay: Boolean(sch.fallbackNextEligibleDay),
        usePersonalizedImage: Boolean(sch.usePersonalizedImage),
      });
      const updated = res?.data || res;
      setSchedules((prev) => prev.map((item) => (item.campaignType === updated.campaignType ? updated : item)));
      toast.success(`${CAMPAIGN_LABELS[sch.campaignType] || sch.campaignType} saved`);
    } catch (e) {
      toast.error(e?.message || 'Schedule validation failed');
    } finally {
      setSavingScheduleType(null);
    }
  };

  const handleEvaluateSchedule = async (sch) => {
    try {
      const res = await whatsappService.evaluateEventSchedule(selectedEventId, sch.id);
      const count = res?.data?.newlyScheduledCount ?? 0;
      toast.success(`Schedule evaluated: ${count} new recipient(s) queued`);
      fetchSchedules();
    } catch (e) {
      toast.error(e?.message || 'Failed evaluating schedule');
    }
  };

  const handleToggleTemplateEnabled = async (tpl) => {
    try {
      const res = await whatsappService.updateCampaignTemplateConfig(tpl.id, { enabled: !tpl.enabled });
      const updated = res?.data || res;
      setTemplates((prev) => prev.map((t) => (t.id === tpl.id ? updated : t)));
      toast.success(`${tpl.templateName} ${updated.enabled ? 'enabled' : 'disabled'}`);
    } catch (e) {
      toast.error(e?.message || 'Failed updating template config');
    }
  };

  const handleStartBulkCampaign = async () => {
    if (!bulkName.trim()) {
      toast.error('Please enter a campaign name');
      return;
    }
    if (!bulkConfirmed) {
      toast.error('Please tick the confirmation checkbox before sending');
      return;
    }
    setSubmittingBulk(true);
    try {
      await whatsappService.startBulkCampaign({
        eventId: selectedEventId,
        name: bulkName.trim(),
        templateName: bulkTemplateName,
        templateLanguage: bulkLanguage,
        idempotencyKey: bulkIdemKey,
        filters: {
          eventId: selectedEventId,
          categoryCode: bulkFilter.categoryCode === 'ALL' ? null : bulkFilter.categoryCode,
          passStatus: bulkFilter.passStatus || null,
          eventDayId: bulkFilter.eventDayId || null,
          exactDayIds: bulkFilter.exactDayIds?.length ? bulkFilter.exactDayIds : null,
          search: bulkFilter.search || null,
          mobileNumber: bulkFilter.mobileNumber || null,
          requireConsentOrActive: bulkFilter.requireConsentOrActive,
        },
        variableMappings: bulkMappings,
        headerMediaUrl: bulkHeaderUrl || null,
        confirmed: true,
      });
      toast.success('Bulk campaign queued cleanly for asynchronous delivery');
      setBulkName('');
      setBulkConfirmed(false);
      setBulkIdemKey(generateUuid());
      fetchCampaignsList();
    } catch (e) {
      toast.error(e?.message || 'Failed starting bulk campaign');
    } finally {
      setSubmittingBulk(false);
    }
  };

  const handleRetryFailedBulk = async (campaignId) => {
    try {
      const res = await whatsappService.retryFailedCampaign(campaignId);
      const count = res?.data?.requeuedCount ?? 0;
      toast.success(`Re-queued ${count} failed recipient(s)`);
      fetchCampaignsList();
    } catch (e) {
      toast.error(e?.message || 'Failed retrying campaign');
    }
  };

  const handleExportCampaignCsv = async (campaignId) => {
    try {
      const blob = await whatsappService.exportCampaignCsv(campaignId);
      const url = window.URL.createObjectURL(new Blob([blob]));
      const a = document.createElement('a');
      a.href = url;
      a.download = `whatsapp-campaign-${campaignId}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (e) {
      toast.error('Failed exporting CSV');
    }
  };

  const handleTemplateTest = async (dryRun) => {
    setTestBusy(true);
    try {
      const payload = {
        recipientMobile: testMobile,
        templateName: testTemplateName,
        language: testLanguage,
        variables: testVariables,
        samplePassId: testSamplePassId || null,
        headerImageUrl: testHeaderUrl || null,
        headerMediaSource: testHeaderSource,
      };
      const res = dryRun
        ? await whatsappService.previewTemplateTest(payload)
        : await whatsappService.sendTemplateTest(payload);
      const data = res?.data || res;
      if (dryRun) {
        setTestPreviewResult(data);
        toast.success('Payload validated & preview ready');
      } else {
        setTestSendResult(data);
        setTestPreviewResult(data);
        if (data?.providerMessageId) {
          setLookupMsgId(data.providerMessageId);
          setLookupResult(null);
        }
        toast.success(
          data.status === 'ACCEPTED' || data.status === 'SENT'
            ? 'Accepted by Botsense API (pending WhatsApp delivery confirmation)'
            : `Test message ${data.status}`
        );
      }
    } catch (e) {
      toast.error(e?.message || 'Template test validation failed');
    } finally {
      setTestBusy(false);
    }
  };

  const handleInspectProviderStatus = async (overrideId) => {
    const targetId = (overrideId || lookupMsgId || '').trim();
    if (!targetId) {
      toast.error('Enter a provider message ID to inspect');
      return;
    }
    setLookupBusy(true);
    try {
      const res = await whatsappService.inspectProviderMessageStatus(targetId);
      const data = res?.data || res;
      setLookupResult(data);
      if (data?.deliveryState === 'FAILED') {
        toast.error(data.failureReason || 'Provider reported delivery failure');
      } else if (data?.deliveryState === 'DELIVERED') {
        toast.success('Provider confirmed DELIVERED');
      } else {
        toast.success(`Provider status: ${data?.providerStatus || data?.deliveryState || 'Checked'}`);
      }
    } catch (e) {
      toast.error(e?.message || 'Failed to inspect provider message status');
    } finally {
      setLookupBusy(false);
    }
  };

  const handleReconcileDelivery = async (deliveryId) => {
    try {
      const res = await whatsappService.reconcileCampaignDelivery(deliveryId);
      toast.success(`Reconciled: ${res?.data?.status || 'Done'}`);
      fetchDeliveries(delivPage);
    } catch (e) {
      toast.error(e?.message || 'Reconciliation failed');
    }
  };

  return (
    <div className="space-y-6">
      {/* Shared Event Scope Selector */}
      <div className="bg-white border border-gray-200/80 rounded-2xl p-4 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Calendar className="w-4 h-4 text-emerald-600" />
          <span className="text-xs font-bold text-gray-700">Event Scope:</span>
          <select
            value={selectedEventId}
            onChange={(e) => setSelectedEventId(e.target.value)}
            className="px-3 py-1.5 border border-gray-200 rounded-lg text-xs font-semibold bg-gray-50 focus:ring-2 focus:ring-emerald-500 focus:outline-none"
          >
            {events.map((ev) => (
              <option key={ev.id} value={ev.id}>
                {ev.name} ({ev.eventCode})
              </option>
            ))}
          </select>
        </div>
        <div className="text-[11px] text-gray-500">
          {eventDays.length > 0
            ? `Event Days: ${eventDays.map((d) => `Day ${d.dayNumber} (${d.eventDate})`).join(' • ')}`
            : 'No Event Days configured'}
        </div>
      </div>

      {/* TAB 1: CAMPAIGN OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
            {[
              { label: 'Eligible Total', val: overview?.totalDeliveries ?? 0, tone: 'bg-gray-50 text-gray-800 border-gray-200' },
              { label: 'Pending / Sched', val: overview?.totalPendingOrScheduled ?? 0, tone: 'bg-blue-50 text-blue-700 border-blue-200' },
              { label: 'Processing', val: overview?.totalProcessing ?? 0, tone: 'bg-sky-50 text-sky-700 border-sky-200' },
              { label: 'Sent', val: overview?.totalSent ?? 0, tone: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
              { label: 'Delivered', val: overview?.totalDelivered ?? 0, tone: 'bg-emerald-100 text-emerald-800 border-emerald-300' },
              { label: 'Deferred Next Day', val: overview?.totalDeferred ?? 0, tone: 'bg-orange-50 text-orange-700 border-orange-200' },
              { label: 'Failed / Unknown', val: (overview?.totalFailed ?? 0) + (overview?.totalUnknown ?? 0), tone: 'bg-red-50 text-red-700 border-red-200' },
            ].map((card) => (
              <div key={card.label} className={`rounded-xl border p-3.5 ${card.tone}`}>
                <div className="text-[10px] font-bold uppercase tracking-wider opacity-75">{card.label}</div>
                <div className="text-xl font-black mt-1">{overviewLoading ? '...' : card.val}</div>
              </div>
            ))}
          </div>

          <div className="bg-white border border-gray-200 rounded-2xl overflow-hidden shadow-xs">
            <div className="p-4 border-b border-gray-100 flex items-center justify-between">
              <h3 className="text-sm font-bold text-gray-900">Per-Campaign Type Breakdown</h3>
              <button
                type="button"
                onClick={fetchOverview}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-gray-50 border border-gray-200 rounded-lg hover:bg-gray-100"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${overviewLoading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-gray-50 text-[10px] uppercase text-gray-500 font-bold border-b border-gray-100">
                  <tr>
                    <th className="px-4 py-3">Campaign Type</th>
                    <th className="px-4 py-3">Template</th>
                    <th className="px-4 py-3">Eligible</th>
                    <th className="px-4 py-3">Pending</th>
                    <th className="px-4 py-3">Processing</th>
                    <th className="px-4 py-3">Sent</th>
                    <th className="px-4 py-3">Delivered</th>
                    <th className="px-4 py-3">Deferred</th>
                    <th className="px-4 py-3">Failed</th>
                    <th className="px-4 py-3">Unknown</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {(overview?.automatedCampaignStats || []).map((row) => (
                    <tr key={row.campaignType} className="hover:bg-gray-50/50">
                      <td className="px-4 py-3 font-bold text-gray-900">{CAMPAIGN_LABELS[row.campaignType] || row.campaignType}</td>
                      <td className="px-4 py-3 font-mono text-gray-600">{row.templateName}</td>
                      <td className="px-4 py-3 font-bold">{row.totalEligibleRecipients}</td>
                      <td className="px-4 py-3 text-blue-700">{row.pending}</td>
                      <td className="px-4 py-3 text-sky-700">{row.processing}</td>
                      <td className="px-4 py-3 text-emerald-700 font-semibold">{row.sent}</td>
                      <td className="px-4 py-3 text-emerald-800 font-semibold">{row.delivered}</td>
                      <td className="px-4 py-3 text-orange-700">{row.deferred}</td>
                      <td className="px-4 py-3 text-red-700 font-semibold">{row.failed}</td>
                      <td className="px-4 py-3 text-amber-700">{row.unknown}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: AUTOMATED SCHEDULES */}
      {activeTab === 'schedules' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {schedulesLoading ? (
            <div className="col-span-3 p-8 text-center text-xs text-gray-400">Loading event schedules...</div>
          ) : (
            schedules.map((sch) => (
              <div
                key={sch.campaignType}
                className={`bg-white border rounded-2xl p-5 shadow-xs space-y-4 ${
                  sch.enabled ? 'border-emerald-300 ring-1 ring-emerald-500/15' : 'border-gray-200'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-black text-gray-900">{CAMPAIGN_LABELS[sch.campaignType] || sch.campaignType}</h3>
                    <p className="text-[11px] font-mono text-gray-500 mt-0.5">{sch.templateName} ({sch.templateLanguage})</p>
                  </div>
                  <button
                    type="button"
                    disabled={!canManage}
                    onClick={() =>
                      setSchedules((prev) =>
                        prev.map((x) => (x.campaignType === sch.campaignType ? { ...x, enabled: !x.enabled } : x))
                      )
                    }
                    className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors ${
                      sch.enabled ? 'bg-emerald-600' : 'bg-gray-300'
                    }`}
                  >
                    <span
                      className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
                        sch.enabled ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="block text-[10px] font-bold text-gray-500 mb-1">Local Time</label>
                    <input
                      type="time"
                      value={(sch.scheduledTime || '09:00').slice(0, 5)}
                      onChange={(e) =>
                        setSchedules((prev) =>
                          prev.map((x) =>
                            x.campaignType === sch.campaignType ? { ...x, scheduledTime: e.target.value } : x
                          )
                        )
                      }
                      className="w-full px-2.5 py-1.5 border border-gray-200 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-gray-500 mb-1">Timezone</label>
                    <input
                      type="text"
                      value={sch.timezone || 'Asia/Kolkata'}
                      onChange={(e) =>
                        setSchedules((prev) =>
                          prev.map((x) => (x.campaignType === sch.campaignType ? { ...x, timezone: e.target.value } : x))
                        )
                      }
                      className="w-full px-2.5 py-1.5 border border-gray-200 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-gray-500 mb-1">Retry Limit / Day</label>
                    <input
                      type="number"
                      min={1}
                      max={10}
                      value={sch.maxAttempts ?? 5}
                      onChange={(e) =>
                        setSchedules((prev) =>
                          prev.map((x) =>
                            x.campaignType === sch.campaignType ? { ...x, maxAttempts: Number(e.target.value) } : x
                          )
                        )
                      }
                      className="w-full px-2.5 py-1.5 border border-gray-200 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-gray-500 mb-1">Template Name</label>
                    <select
                      value={sch.templateName}
                      onChange={(e) => {
                        const matched = templates.find((t) => t.templateName === e.target.value);
                        setSchedules((prev) =>
                          prev.map((x) =>
                            x.campaignType === sch.campaignType
                              ? { ...x, templateName: e.target.value, templateLanguage: matched?.language || x.templateLanguage }
                              : x
                          )
                        );
                      }}
                      className="w-full px-2 py-1.5 border border-gray-200 rounded-lg font-mono text-[11px]"
                    >
                      {templates.map((t) => (
                        <option key={t.templateName} value={t.templateName}>
                          {t.templateName}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="space-y-2 text-xs pt-2 border-t border-gray-100">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(sch.fallbackNextEligibleDay)}
                      onChange={(e) =>
                        setSchedules((prev) =>
                          prev.map((x) =>
                            x.campaignType === sch.campaignType
                              ? { ...x, fallbackNextEligibleDay: e.target.checked }
                              : x
                          )
                        )
                      }
                    />
                    <span className="text-gray-700 font-medium">Defer to next eligible day after 5 failures</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(sch.usePersonalizedImage)}
                      onChange={(e) =>
                        setSchedules((prev) =>
                          prev.map((x) =>
                            x.campaignType === sch.campaignType ? { ...x, usePersonalizedImage: e.target.checked } : x
                          )
                        )
                      }
                    />
                    <span className="text-gray-700 font-medium">Generate personalized pass artwork</span>
                  </label>
                </div>

                {sch.lastValidationError && (
                  <div className="p-2 bg-red-50 border border-red-200 rounded-lg text-[11px] text-red-700">
                    {sch.lastValidationError}
                  </div>
                )}

                <div className="text-[11px] text-gray-500 space-y-0.5 bg-gray-50 rounded-lg p-2.5 border border-gray-100">
                  <div>Next Run: <strong>{sch.nextExecutionAt ? new Date(sch.nextExecutionAt).toLocaleString() : '—'}</strong></div>
                  <div>Last Run: {sch.lastExecutedAt ? new Date(sch.lastExecutedAt).toLocaleString() : 'Never'}</div>
                  <div>Status: <span className="font-semibold text-gray-700">{sch.lastExecutionStatus || 'IDLE'}</span></div>
                </div>

                {canManage && (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={savingScheduleType === sch.campaignType}
                      onClick={() => handleSaveSchedule(sch)}
                      className="flex-1 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold"
                    >
                      {savingScheduleType === sch.campaignType ? 'Saving...' : 'Save Schedule'}
                    </button>
                    <button
                      type="button"
                      disabled={!sch.enabled}
                      onClick={() => handleEvaluateSchedule(sch)}
                      className="px-3 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-lg text-xs font-bold disabled:opacity-40"
                      title="Evaluate pass eligibility and queue jobs now"
                    >
                      <Play className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* TAB 3: TEMPLATE CONFIGURATION */}
      {activeTab === 'templates' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {templates.map((tpl) => (
            <div key={tpl.id} className="bg-white border border-gray-200 rounded-2xl overflow-hidden shadow-xs flex flex-col">
              {tpl.artworkPreviewUrl && (
                <div className="bg-gray-900/5 border-b border-gray-100 p-3 flex justify-center h-44">
                  <img
                    src={buildApiImgUrl(tpl.artworkPreviewUrl)}
                    alt={tpl.templateName}
                    className="max-h-full object-contain rounded-lg shadow-xs"
                  />
                </div>
              )}
              <div className="p-5 space-y-3 flex-1 flex flex-col justify-between">
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-[10px] font-black uppercase text-purple-700 bg-purple-50 border border-purple-200 px-2 py-0.5 rounded">
                        {tpl.templateKey}
                      </span>
                      <h3 className="font-mono font-bold text-sm text-gray-900 mt-1">{tpl.templateName}</h3>
                      <div className="flex flex-wrap gap-1.5 mt-1 text-[10px] font-semibold">
                        <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                          {tpl.liveStatus || tpl.approvalStatus}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-gray-100 text-gray-700">Lang: {tpl.language}</span>
                        <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-700">{tpl.category}</span>
                        <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700">
                          Header: {tpl.headerFormat} ({tpl.headerMediaBehavior})
                        </span>
                      </div>
                    </div>
                    {canManage && (
                      <button
                        type="button"
                        onClick={() => handleToggleTemplateEnabled(tpl)}
                        className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border ${
                          tpl.enabled
                            ? 'bg-emerald-600 text-white border-emerald-600'
                            : 'bg-gray-100 text-gray-600 border-gray-200'
                        }`}
                      >
                        {tpl.enabled ? 'Enabled' : 'Disabled'}
                      </button>
                    )}
                  </div>

                  <p className="text-xs text-gray-600 leading-relaxed">{tpl.purpose}</p>

                  <div>
                    <div className="text-[10px] font-bold uppercase text-gray-400 mb-1">Approved Body Variables (Fixed Order)</div>
                    <div className="space-y-1.5">
                      {(tpl.bodyParameters || []).map((p) => (
                        <div key={p.key} className="text-xs bg-gray-50 border border-gray-100 rounded-lg px-2.5 py-1.5 flex justify-between gap-2">
                          <span className="font-mono font-bold text-gray-800">{`{{${p.index}}}`} {p.label}</span>
                          <span className="text-[10px] font-mono text-purple-600">{p.source}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {tpl.mismatchNotes && (
                    <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-lg text-[11px] text-amber-800 space-y-1">
                      <div className="font-bold flex items-center gap-1">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> Provider Template Note
                      </div>
                      <p>{tpl.mismatchNotes}</p>
                    </div>
                  )}
                </div>

                {tpl.proposedTemplateUpdateJson && (
                  <details className="text-[11px] pt-2 border-t border-gray-100">
                    <summary className="cursor-pointer font-semibold text-indigo-700">
                      View Proposed Provider Template Update
                    </summary>
                    <pre className="mt-2 p-2 bg-gray-900 text-emerald-300 rounded-lg overflow-x-auto text-[10px]">
                      {tpl.proposedTemplateUpdateJson}
                    </pre>
                  </details>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* TAB 4: BULK WHATSAPP CAMPAIGNS */}
      {activeTab === 'bulk' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {/* Filter & Composer */}
            <div className="lg:col-span-2 bg-white border border-gray-200 rounded-2xl p-5 shadow-xs space-y-4">
              <div className="flex items-center justify-between border-b border-gray-100 pb-3">
                <div>
                  <h3 className="text-base font-black text-gray-900">Bulk WhatsApp Campaigns</h3>
                  <p className="text-xs text-gray-500">
                    Backend-filtered recipients dispatched asynchronously through the idempotent campaign outbox.
                  </p>
                </div>
                <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                  Matching Recipients: {previewPage.totalElements}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-bold text-gray-600 mb-1">Campaign Name</label>
                  <input
                    type="text"
                    placeholder="e.g. RCF Day 1 Delegate Reminder Blast"
                    value={bulkName}
                    onChange={(e) => setBulkName(e.target.value)}
                    className="w-full px-3 py-1.5 border border-gray-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-gray-600 mb-1">Approved Template</label>
                  <select
                    value={bulkTemplateName}
                    onChange={(e) => setBulkTemplateName(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-gray-200 rounded-lg font-mono"
                  >
                    {templates.map((t) => (
                      <option key={t.templateName} value={t.templateName}>
                        {t.templateName} ({t.language})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Recipient Filters */}
              <div className="p-3.5 bg-gray-50 rounded-xl border border-gray-200/80 grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
                <div>
                  <label className="block text-[10px] font-bold text-gray-500 mb-1">Category</label>
                  <select
                    value={bulkFilter.categoryCode}
                    onChange={(e) => setBulkFilter({ ...bulkFilter, categoryCode: e.target.value })}
                    className="w-full px-2.5 py-1.5 bg-white border border-gray-200 rounded-lg"
                  >
                    <option value="ALL">All Categories</option>
                    {categories.map((c) => {
                      const code = c.categoryCode || c.passCategory?.code || c.code || c.name;
                      return (
                        <option key={c.id || code} value={code}>
                          {c.categoryName || code}
                        </option>
                      );
                    })}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-gray-500 mb-1">Valid Day</label>
                  <select
                    value={bulkFilter.eventDayId}
                    onChange={(e) => setBulkFilter({ ...bulkFilter, eventDayId: e.target.value })}
                    className="w-full px-2.5 py-1.5 bg-white border border-gray-200 rounded-lg"
                  >
                    <option value="">Any Valid Day</option>
                    {eventDays.map((d) => (
                      <option key={d.id} value={d.id}>
                        Day {d.dayNumber} — {d.eventDate}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-gray-500 mb-1">Search Name / Pass / Mobile</label>
                  <input
                    type="text"
                    placeholder="Filter recipients..."
                    value={bulkFilter.search}
                    onChange={(e) => setBulkFilter({ ...bulkFilter, search: e.target.value })}
                    className="w-full px-2.5 py-1.5 bg-white border border-gray-200 rounded-lg"
                  />
                </div>
                <div className="flex items-end">
                  <button
                    type="button"
                    onClick={() => fetchBulkPreview(0)}
                    className="w-full py-1.5 bg-gray-900 hover:bg-black text-white rounded-lg font-bold"
                  >
                    Apply Filters
                  </button>
                </div>
              </div>

              {/* Dynamic Variable Mappings */}
              {selectedBulkTemplate && (
                <div className="space-y-2 text-xs">
                  <div className="text-[11px] font-bold text-gray-600">Variable Mappings ({selectedBulkTemplate.templateName})</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {(selectedBulkTemplate.bodyParameters || []).map((p) => (
                      <div key={p.key} className="bg-gray-50 border border-gray-200 rounded-lg p-2.5 space-y-1">
                        <div className="font-bold text-gray-700">{`{{${p.index}}}`} {p.label}</div>
                        <select
                          value={bulkMappings[String(p.index)] || p.source}
                          onChange={(e) => setBulkMappings({ ...bulkMappings, [String(p.index)]: e.target.value })}
                          className="w-full px-2 py-1 bg-white border border-gray-200 rounded text-[11px] font-mono"
                        >
                          <option value="AUTO_ATTENDEE_NAME">Auto: Attendee Full Name</option>
                          <option value="AUTO_PASS_NUMBER">Auto: Pass Number</option>
                          <option value="AUTO_ELIGIBLE_DATES">Auto: Eligible Dates</option>
                          <option value="AUTO_REMAINING_DAYS">Auto: Remaining Days</option>
                          <option value="AUTO_EVENT_NAME">Auto: Event Name</option>
                          <option value="AUTO_VENUE">Auto: Venue</option>
                        </select>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Confirmation & Launch */}
              <div className="pt-3 border-t border-gray-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <label className="flex items-center gap-2 text-xs text-gray-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={bulkConfirmed}
                    onChange={(e) => setBulkConfirmed(e.target.checked)}
                  />
                  <span>
                    I confirm dispatching <strong>{bulkTemplateName}</strong> ({bulkLanguage}) to{' '}
                    <strong>{previewPage.totalElements}</strong> eligible recipient(s).
                  </span>
                </label>

                {canSend && (
                  <button
                    type="button"
                    disabled={submittingBulk || !bulkConfirmed || previewPage.totalElements === 0}
                    onClick={handleStartBulkCampaign}
                    className="inline-flex items-center gap-2 px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {submittingBulk ? 'Queueing...' : 'Start Bulk Campaign'}
                  </button>
                )}
              </div>
            </div>

            {/* Artwork Preview + Recipient Sample */}
            <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-xs space-y-3">
              <div className="text-xs font-bold text-gray-700">Header Image & Template Preview</div>
              {selectedBulkTemplate?.artworkPreviewUrl && (
                <img
                  src={buildApiImgUrl(selectedBulkTemplate.artworkPreviewUrl)}
                  alt="Preview"
                  className="w-full max-h-56 object-contain rounded-xl border border-gray-100 bg-gray-50 p-2"
                />
              )}
              <div className="text-[11px] text-gray-500">
                Sample Params:{' '}
                <span className="font-mono text-gray-800">
                  {(selectedBulkTemplate?.bodyParameters || []).map((p) => `{{${p.index}}}=${p.sampleValue}`).join(' | ')}
                </span>
              </div>

              <div className="border-t border-gray-100 pt-3">
                <div className="text-[11px] font-bold text-gray-600 mb-2">Eligible Recipients Preview</div>
                <div className="max-h-52 overflow-y-auto divide-y divide-gray-100 text-xs">
                  {previewLoading ? (
                    <div className="py-4 text-center text-gray-400">Loading...</div>
                  ) : previewPage.content.length === 0 ? (
                    <div className="py-4 text-center text-gray-400">No matching eligible recipients</div>
                  ) : (
                    previewPage.content.map((r) => (
                      <div key={r.passId} className="py-2 flex items-center justify-between gap-2">
                        <div>
                          <div className="font-bold text-gray-900">{r.attendeeName}</div>
                          <div className="text-[10px] font-mono text-gray-500">
                            {r.passNumber} • {r.maskedMobile}
                          </div>
                        </div>
                        <span className="text-[10px] bg-purple-50 text-purple-700 px-2 py-0.5 rounded font-semibold">
                          {r.eligibleDatesText}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Bulk Campaign Runs Table */}
          <div className="bg-white border border-gray-200 rounded-2xl overflow-hidden shadow-xs">
            <div className="p-4 border-b border-gray-100 flex items-center justify-between">
              <h4 className="text-sm font-bold text-gray-900">Campaign Runs & Progress</h4>
              <button
                type="button"
                onClick={fetchCampaignsList}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs bg-gray-50 border border-gray-200 rounded-lg font-semibold"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${campaignsLoading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-gray-50 text-[10px] uppercase text-gray-500 font-bold border-b border-gray-100">
                  <tr>
                    <th className="px-4 py-3">Campaign</th>
                    <th className="px-4 py-3">Template</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Recipients</th>
                    <th className="px-4 py-3">Sent / Delivered</th>
                    <th className="px-4 py-3">Failed</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {campaigns.length === 0 ? (
                    <tr>
                      <td colSpan="7" className="px-4 py-6 text-center text-gray-400">
                        No bulk campaigns created yet.
                      </td>
                    </tr>
                  ) : (
                    campaigns.map((c) => (
                      <tr key={c.id} className="hover:bg-gray-50/50">
                        <td className="px-4 py-3">
                          <div className="font-bold text-gray-900">{c.name}</div>
                          <div className="text-[10px] text-gray-400">
                            {new Date(c.createdAt).toLocaleString()} • By {c.createdBy}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono">{c.templateName} ({c.templateLanguage})</td>
                        <td className="px-4 py-3">
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
                            {c.status}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-bold">{c.totalRecipients}</td>
                        <td className="px-4 py-3 text-emerald-700 font-semibold">
                          {c.sentCount} / {c.deliveredCount}
                        </td>
                        <td className="px-4 py-3 text-red-700 font-semibold">{c.failedCount}</td>
                        <td className="px-4 py-3 text-right space-x-2">
                          {canRetry && c.failedCount > 0 && (
                            <button
                              type="button"
                              onClick={() => handleRetryFailedBulk(c.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded text-[11px] font-bold"
                            >
                              <RotateCcw className="w-3 h-3" /> Retry Failed Only
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleExportCampaignCsv(c.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 bg-gray-50 hover:bg-gray-100 text-gray-700 border border-gray-200 rounded text-[11px] font-semibold"
                          >
                            <Download className="w-3 h-3" /> CSV
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: TEST WHATSAPP TEMPLATE */}
      {activeTab === 'test' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-xs space-y-4">
            <div>
              <h3 className="text-base font-black text-gray-900">Test WhatsApp Template</h3>
              <p className="text-xs text-gray-500">
                Dynamically validates and tests any configured approved template without activating passes, checking in attendees, or altering automated queues.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">Test Mobile (with country code)</label>
                <input
                  type="text"
                  value={testMobile}
                  onChange={(e) => setTestMobile(e.target.value)}
                  placeholder="+9198XXXXXXXX"
                  className="w-full px-3 py-1.5 border border-gray-200 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">Approved Template</label>
                <select
                  value={testTemplateName}
                  onChange={(e) => setTestTemplateName(e.target.value)}
                  className="w-full px-3 py-1.5 border border-gray-200 rounded-lg font-mono"
                >
                  {templates.map((t) => (
                    <option key={t.templateName} value={t.templateName}>
                      {t.templateName} ({t.language})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">Language</label>
                <input
                  type="text"
                  value={testLanguage}
                  onChange={(e) => setTestLanguage(e.target.value)}
                  className="w-full px-3 py-1.5 border border-gray-200 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">Header Artwork Source</label>
                <select
                  value={testHeaderSource}
                  onChange={(e) => setTestHeaderSource(e.target.value)}
                  className="w-full px-3 py-1.5 border border-gray-200 rounded-lg"
                >
                  <option value="MIDNIGHT_REMINDER">Midnight Reminder Artwork</option>
                  <option value="GATE_REMINDER">2:30 PM Entry Pass Artwork</option>
                  <option value="ITINERARY_STATIC">Festival Itinerary Guide</option>
                  <option value="NONE">None / Headerless</option>
                </select>
              </div>
            </div>

            {/* Dynamic Body Inputs generated from Template Metadata */}
            <div className="space-y-2.5 pt-2 border-t border-gray-100 text-xs">
              <div className="text-[11px] font-bold text-gray-600">Dynamic Template Variables</div>
              {(selectedTestTemplate?.bodyParameters || []).map((p) => (
                <div key={p.key}>
                  <label className="block text-[11px] font-semibold text-gray-700 mb-1">
                    {`{{${p.index}}}`} {p.label}
                  </label>
                  <input
                    type="text"
                    value={testVariables[p.key] ?? ''}
                    onChange={(e) => setTestVariables({ ...testVariables, [p.key]: e.target.value })}
                    placeholder={p.sampleValue}
                    className="w-full px-3 py-1.5 border border-gray-200 rounded-lg"
                  />
                </div>
              ))}
              <div>
                <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                  Optional Sample Pass UUID (read-only personalized QR preview)
                </label>
                <input
                  type="text"
                  value={testSamplePassId}
                  onChange={(e) => setTestSamplePassId(e.target.value)}
                  placeholder="Optional pass UUID..."
                  className="w-full px-3 py-1.5 border border-gray-200 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                  Optional Explicit Header Image URL (HTTPS)
                </label>
                <input
                  type="text"
                  value={testHeaderUrl}
                  onChange={(e) => setTestHeaderUrl(e.target.value)}
                  placeholder="Leave blank to use template artwork"
                  className="w-full px-3 py-1.5 border border-gray-200 rounded-lg"
                />
              </div>
            </div>

            {canSend && (
              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  disabled={testBusy}
                  onClick={() => handleTemplateTest(true)}
                  className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-800 rounded-lg text-xs font-bold"
                >
                  Preview Payload
                </button>
                <button
                  type="button"
                  disabled={testBusy}
                  onClick={() => handleTemplateTest(false)}
                  className="flex-1 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold inline-flex items-center justify-center gap-2"
                >
                  <Send className="w-3.5 h-3.5" />
                  {testBusy ? 'Sending...' : 'Send Test Message'}
                </button>
              </div>
            )}
          </div>

          <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-xs space-y-4">
            <div className="text-sm font-bold text-gray-900">Sanitized Payload & Provider Result</div>
            {testSendResult && (
              <div
                className={`p-3 rounded-xl border text-xs ${
                  testSendResult.success
                    ? 'bg-sky-50 border-sky-200 text-sky-900'
                    : 'bg-red-50 border-red-200 text-red-700'
                }`}
              >
                <div className="font-bold">
                  Status: {testSendResult.status === 'ACCEPTED' ? 'ACCEPTED (API submitted — pending handset delivery)' : testSendResult.status}
                  {testSendResult.providerMessageId ? ` • Msg ID: ${testSendResult.providerMessageId}` : ''}
                </div>
                {testSendResult.errorMessage && <div className="mt-1">{testSendResult.errorMessage}</div>}
              </div>
            )}

            <div className="p-3 bg-gray-50 border border-gray-200 rounded-xl space-y-2">
              <div className="text-[11px] font-bold text-gray-700">Inspect Botsense / Meta Delivery Status (No Resend)</div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={lookupMsgId}
                  onChange={(e) => setLookupMsgId(e.target.value)}
                  placeholder="Provider Message ID (e.g. 60830d4d-7082-4644-9b1a-9d1c391da4f7)"
                  className="flex-1 px-2.5 py-1.5 bg-white border border-gray-300 rounded-lg text-xs font-mono"
                />
                <button
                  type="button"
                  disabled={lookupBusy}
                  onClick={() => handleInspectProviderStatus()}
                  className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold shrink-0"
                >
                  {lookupBusy ? 'Checking...' : 'Check Status'}
                </button>
              </div>
              {lookupResult && (
                <div className="text-[11px] bg-white border border-gray-200 rounded-lg p-2.5 space-y-1 font-mono">
                  <div><strong>Delivery State:</strong> {lookupResult.deliveryState} {lookupResult.providerStatus ? `(provider: ${lookupResult.providerStatus})` : ''}</div>
                  {lookupResult.failureCode && <div className="text-red-700"><strong>Failure Code:</strong> {lookupResult.failureCode}</div>}
                  {lookupResult.failureReason && <div className="text-red-700"><strong>Failure Reason:</strong> {lookupResult.failureReason}</div>}
                  {lookupResult.lookupError && <div className="text-amber-700"><strong>Lookup Note:</strong> {lookupResult.lookupError}</div>}
                  {(lookupResult.localLogStatus || lookupResult.localDeliveryStatus) && (
                    <div className="text-gray-600"><strong>Local Log / Campaign:</strong> {lookupResult.localLogStatus || '—'} / {lookupResult.localDeliveryStatus || '—'}</div>
                  )}
                </div>
              )}
            </div>
            {testPreviewResult ? (
              <pre className="p-3 bg-gray-900 text-emerald-300 rounded-xl text-[11px] overflow-x-auto max-h-96">
                {JSON.stringify(testPreviewResult.sanitizedPayloadPreview, null, 2)}
              </pre>
            ) : (
              <div className="p-8 text-center text-xs text-gray-400 border border-dashed border-gray-200 rounded-xl">
                Click "Preview Payload" or "Send Test Message" to inspect the validated Botsense JSON payload (credentials redacted).
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 6: DELIVERY LOGS & FAILED MESSAGES */}
      {activeTab === 'deliveries' && (
        <div className="bg-white border border-gray-200 rounded-2xl shadow-xs overflow-hidden">
          <div className="p-4 border-b border-gray-100 flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-bold text-gray-900">Campaign Delivery Logs & Failure Inspector</h3>
            <button
              type="button"
              onClick={() => fetchDeliveries(0)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs bg-gray-50 border border-gray-200 rounded-lg font-semibold"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${delivLoading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>

          <div className="p-4 bg-gray-50/70 border-b border-gray-100 grid grid-cols-1 sm:grid-cols-5 gap-2.5 text-xs">
            <select
              value={delivFilters.campaignType}
              onChange={(e) => setDelivFilters({ ...delivFilters, campaignType: e.target.value })}
              className="px-2.5 py-1.5 bg-white border border-gray-200 rounded-lg"
            >
              <option value="">All Campaign Types</option>
              <option value="MIDNIGHT_PASS_REMINDER">Midnight Reminder</option>
              <option value="ITINERARY">Itinerary</option>
              <option value="GATE_OPEN_REMINDER">2:30 PM Gate Reminder</option>
              <option value="BULK_CAMPAIGN">Bulk Campaign</option>
            </select>
            <select
              value={delivFilters.status}
              onChange={(e) => setDelivFilters({ ...delivFilters, status: e.target.value })}
              className="px-2.5 py-1.5 bg-white border border-gray-200 rounded-lg"
            >
              <option value="">All Statuses</option>
              <option value="SCHEDULED">SCHEDULED</option>
              <option value="PENDING">PENDING</option>
              <option value="SENT">SENT</option>
              <option value="DELIVERED">DELIVERED</option>
              <option value="RETRY_WAIT">RETRY_WAIT</option>
              <option value="DEFERRED_TO_NEXT_ELIGIBLE_DAY">DEFERRED_TO_NEXT_ELIGIBLE_DAY</option>
              <option value="UNKNOWN">UNKNOWN</option>
              <option value="FAILED_PERMANENTLY">FAILED_PERMANENTLY</option>
            </select>
            <input
              type="text"
              placeholder="Error code (e.g. 132012)"
              value={delivFilters.errorCode}
              onChange={(e) => setDelivFilters({ ...delivFilters, errorCode: e.target.value })}
              className="px-2.5 py-1.5 bg-white border border-gray-200 rounded-lg"
            />
            <input
              type="text"
              placeholder="Search attendee or msg ID"
              value={delivFilters.search}
              onChange={(e) => setDelivFilters({ ...delivFilters, search: e.target.value })}
              className="px-2.5 py-1.5 bg-white border border-gray-200 rounded-lg"
            />
            <button
              type="button"
              onClick={() => fetchDeliveries(0)}
              className="px-3 py-1.5 bg-gray-900 text-white rounded-lg font-bold"
            >
              Filter ({delivTotalElements})
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-gray-50 text-[10px] uppercase text-gray-500 font-bold border-b border-gray-100">
                <tr>
                  <th className="px-4 py-3">Recipient</th>
                  <th className="px-4 py-3">Campaign / Template</th>
                  <th className="px-4 py-3">Target Date</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Attempts</th>
                  <th className="px-4 py-3">Error / Msg ID</th>
                  <th className="px-4 py-3 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {deliveries.length === 0 ? (
                  <tr>
                    <td colSpan="7" className="px-4 py-8 text-center text-gray-400">
                      No matching campaign deliveries found.
                    </td>
                  </tr>
                ) : (
                  deliveries.map((d) => (
                    <tr key={d.id} className="hover:bg-gray-50/50">
                      <td className="px-4 py-3">
                        <div className="font-bold text-gray-900">{d.recipientName || '—'}</div>
                        <div className="font-mono text-[10px] text-gray-500">{d.maskedMobile}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-gray-800">{d.campaignType}</div>
                        <div className="font-mono text-[10px] text-gray-500">{d.templateName}</div>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px]">{d.targetDate || 'Immediate'}</td>
                      <td className="px-4 py-3">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${STATUS_BADGE[d.status] || 'bg-gray-50 text-gray-700'}`}>
                          {d.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono">
                        Day: {d.dayAttemptCount}/{d.maxAttemptsPerDay} (Tot: {d.totalAttemptCount})
                      </td>
                      <td className="px-4 py-3 max-w-xs truncate">
                        {d.errorMessage ? (
                          <span className="text-red-700" title={d.errorMessage}>
                            [{d.errorCode || 'ERR'}] {d.errorMessage}
                          </span>
                        ) : (
                          <span className="font-mono text-gray-500">{d.providerMessageId || '—'}</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right space-x-2">
                        {d.status === 'UNKNOWN' && canRetry && (
                          <button
                            type="button"
                            onClick={() => handleReconcileDelivery(d.id)}
                            className="px-2 py-1 bg-yellow-50 border border-yellow-300 text-yellow-800 rounded text-[10px] font-bold"
                          >
                            Reconcile
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setInspectedDelivery(d)}
                          className="px-2 py-1 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded text-[10px] font-bold"
                        >
                          Inspect
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {delivTotalPages > 1 && (
            <div className="px-4 py-3 border-t border-gray-100 flex items-center justify-between text-xs text-gray-600">
              <span>Page {delivPage + 1} of {delivTotalPages}</span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={delivPage === 0}
                  onClick={() => fetchDeliveries(delivPage - 1)}
                  className="px-2.5 py-1 border rounded disabled:opacity-40"
                >
                  Prev
                </button>
                <button
                  type="button"
                  disabled={delivPage + 1 >= delivTotalPages}
                  onClick={() => fetchDeliveries(delivPage + 1)}
                  className="px-2.5 py-1 border rounded disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Inspect Delivery History Modal */}
      {inspectedDelivery && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <div className="bg-white rounded-2xl max-w-lg w-full shadow-2xl border border-gray-100 overflow-hidden max-h-[85vh] overflow-y-auto">
            <div className="p-4 border-b border-gray-100 flex items-center justify-between">
              <div>
                <h4 className="font-bold text-sm text-gray-900">Delivery Attempt & State Inspector</h4>
                <p className="text-[11px] font-mono text-gray-500">{inspectedDelivery.id}</p>
              </div>
              <button
                type="button"
                onClick={() => setInspectedDelivery(null)}
                className="p-1.5 rounded-lg hover:bg-gray-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <div><strong>Recipient:</strong> {inspectedDelivery.recipientName} ({inspectedDelivery.maskedMobile})</div>
              <div><strong>Template:</strong> {inspectedDelivery.templateName} ({inspectedDelivery.templateLanguage})</div>
              <div><strong>Status:</strong> {inspectedDelivery.status}</div>
              <div><strong>Next Fallback Date:</strong> {inspectedDelivery.nextFallbackDate || 'None'}</div>
              <div><strong>Reconciliation:</strong> {inspectedDelivery.reconciliationStatus || 'N/A'} (checks: {inspectedDelivery.reconciliationAttempts})</div>
              {inspectedDelivery.resolvedParamsJson && (
                <div>
                  <div className="font-bold text-gray-600 mb-1">Resolved Parameters:</div>
                  <pre className="p-2 bg-gray-900 text-emerald-300 rounded-lg text-[10px] overflow-x-auto">
                    {inspectedDelivery.resolvedParamsJson}
                  </pre>
                </div>
              )}
              {inspectedDelivery.attemptHistoryJson && (
                <div>
                  <div className="font-bold text-gray-600 mb-1">Attempt History:</div>
                  <pre className="p-2 bg-gray-900 text-amber-200 rounded-lg text-[10px] overflow-x-auto">
                    {JSON.stringify(JSON.parse(inspectedDelivery.attemptHistoryJson), null, 2)}
                  </pre>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default WhatsAppCampaignHub;
