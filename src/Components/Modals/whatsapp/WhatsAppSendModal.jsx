import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  X,
  MessageCircle,
  Send,
  Copy,
  Check,
  RefreshCw,
  RotateCcw,
  Loader2,
  Phone,
  Ticket,
  User,
  Sparkles,
  AlertCircle,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  Image as ImageIcon,
} from 'lucide-react';
import toast from 'react-hot-toast';
import useScrollLock from '../../../hooks/useScrollLock';
import whatsappService from '../../../Api-Services/whatsappService';
import attendeeService from '../../../Api-Services/attendeeService';
import passService from '../../../Api-Services/passService';
import { formatPassDisplayDate } from '../../emailPass/bulkDownloadpass';
import { usePermissions } from '../../../permissionContext/permissionContext.jsx';

/**
 * Normalize phone number digits for wa.me links.
 * Defaults 10-digit numbers (or 11-digit starting with 0) to India (+91),
 * while preserving numbers that already carry a country code.
 */
const normalizePhoneForWhatsApp = (rawPhone) => {
  if (!rawPhone) return '';
  let digits = String(rawPhone).replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 11 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }
  if (digits.length === 10) {
    digits = `91${digits}`;
  }
  return digits;
};

const getSearchTailDigits = (rawPhone) => {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  if (!digits) return '';
  return digits.length > 10 ? digits.slice(-10) : digits;
};

const MANUAL_MESSAGE_MODES = [
  { id: 'ACTIVATION_CONFIRMATION', label: 'Pass Activation' },
  { id: 'ACTIVATION_LINK', label: 'Activation Link' },
  { id: 'EVENT_REMINDER', label: 'Event Reminder' },
  { id: 'CUSTOM', label: 'Custom Message' },
];

const mergeRecipientInfo = (recipient, resolvedData, event) => {
  const base = recipient || {};
  const extra = resolvedData || {};
  const linkedPass = extra.linkedPass || base.linkedPass || {};

  const attendeeName =
    extra.fullName ||
    extra.name ||
    extra.attendeeName ||
    base.attendeeName ||
    base.fullName ||
    base.name ||
    '';
  const attendeeEmail =
    extra.email ||
    extra.attendeeEmail ||
    base.attendeeEmail ||
    base.email ||
    '';
  const mobileNumber =
    extra.mobileNumber ||
    extra.attendeeMobileNumber ||
    extra.phone ||
    extra.whatsappNumber ||
    linkedPass.attendeeMobileNumber ||
    base.mobileNumber ||
    base.attendeeMobileNumber ||
    base.phone ||
    base.whatsappNumber ||
    '';

  const passId = base.passId || extra.passId || linkedPass.id || null;
  const passNumber = extra.passNumber || linkedPass.passNumber || base.passNumber || '';
  const rawToken = extra.rawToken || linkedPass.rawToken || base.rawToken || passNumber || '';
  const passStatus = (
    extra.passStatus ||
    linkedPass.status ||
    base.passStatus ||
    base.status ||
    ''
  ).toUpperCase();
  const category =
    extra.passCategory ||
    extra.categoryName ||
    extra.category ||
    linkedPass.categoryName ||
    linkedPass.category ||
    base.passCategory ||
    base.categoryName ||
    base.category ||
    '';
  const sequenceNumber = extra.sequenceNumber ?? linkedPass.sequenceNumber ?? base.sequenceNumber ?? null;
  const validDays = extra.validDays || linkedPass.validDays || base.validDays || [];

  const eventId = event?.id || extra.eventId || extra.event?.id || base.eventId || null;
  const eventName = event?.name || extra.event?.name || extra.eventName || base.eventName || 'the Event';
  const eventVenue = event?.venue || extra.event?.venue || base.eventVenue || '';
  const eventObj =
    event ||
    extra.event ||
    (base.eventStartsAt ? { startsAt: base.eventStartsAt, endsAt: base.eventEndsAt } : null);

  return {
    attendeeId: base.attendeeId || extra.attendeeId || null,
    passId,
    eventId,
    attendeeName,
    attendeeEmail,
    mobileNumber,
    passNumber,
    rawToken,
    passStatus,
    category,
    sequenceNumber,
    validDays,
    eventName,
    eventVenue,
    eventObj,
  };
};

/**
 * Extract header type, body text, footer text, and placeholder indices {{1}}..{{N}}
 * from a BotsenseTemplateItem object returned by GET /whatsapp/templates.
 */
const parseBotsenseTemplate = (tpl) => {
  if (!tpl) {
    return {
      name: '',
      language: 'en',
      category: 'UTILITY',
      status: 'APPROVED',
      headerType: 'NONE',
      headerText: '',
      headerNeedsParam: false,
      bodyText: '',
      footerText: '',
      placeholderKeys: [],
      isNamedFormat: false,
      buttonUrlCount: 0,
    };
  }

  const components = Array.isArray(tpl.components) ? tpl.components : [];
  const headerComp = components.find((c) => String(c.type || '').toUpperCase() === 'HEADER');
  const bodyComp = components.find((c) => String(c.type || '').toUpperCase() === 'BODY');
  const footerComp = components.find((c) => String(c.type || '').toUpperCase() === 'FOOTER');
  const buttonsComp = components.find((c) => String(c.type || '').toUpperCase() === 'BUTTONS');

  let headerType = String(
    tpl.headerType ||
      tpl.header_type ||
      tpl.headerFormat ||
      tpl.header_format ||
      tpl.mediaType ||
      tpl.media_type ||
      headerComp?.format ||
      headerComp?.header_type ||
      headerComp?.headerType ||
      (tpl.header && typeof tpl.header === 'object' ? tpl.header.format || tpl.header.type : '') ||
      (headerComp?.example?.header_handle ? 'IMAGE' : '') ||
      'NONE'
  ).toUpperCase();
  if (headerType === 'MEDIA') {
    headerType = 'IMAGE';
  } else if (!['IMAGE', 'VIDEO', 'DOCUMENT', 'TEXT', 'NONE'].includes(headerType)) {
    headerType = 'NONE';
  }
  if (headerType === 'NONE') {
    const tt = String(tpl.templateType || tpl.template_type || tpl.type || '').toUpperCase();
    if (tt === 'IMAGE' || tt === 'MEDIA') headerType = 'IMAGE';
    else if (tt === 'DOCUMENT' || tt === 'VIDEO') headerType = tt;
  }
  if (headerType === 'NONE' && (tpl.name === 'rcf_activation_01' || tpl.name === 'rcf_activation_pass')) {
    headerType = 'IMAGE';
  }
  const headerText =
    (tpl.header && typeof tpl.header === 'object' ? tpl.header.text : tpl.header) ||
    tpl.header_text ||
    tpl.headerText ||
    headerComp?.text ||
    '';
  const headerNeedsParam = headerType === 'TEXT' && /\{\{\s*[a-zA-Z0-9_]+\s*\}\}/.test(headerText);
  const bodyText =
    (tpl.body && typeof tpl.body === 'object' ? tpl.body.text : tpl.body) ||
    tpl.body_text ||
    tpl.bodyText ||
    bodyComp?.text ||
    '';
  const footerText = tpl.footer || footerComp?.text || '';

  const seenKeys = new Set();
  let placeholderKeys = [];
  for (const m of bodyText.matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)) {
    const key = m[1];
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      placeholderKeys.push(key);
    }
  }
  if (placeholderKeys.length > 0 && placeholderKeys.every((k) => /^\d+$/.test(k))) {
    placeholderKeys = [...placeholderKeys].sort((a, b) => Number(a) - Number(b));
  }

  // Fallback for known templates if Botsense returned empty body metadata
  if (placeholderKeys.length === 0 && tpl.name === 'rcf_activation_01') {
    placeholderKeys.push('1');
  } else if (placeholderKeys.length === 0 && tpl.name === 'reminder_rcf') {
    placeholderKeys.push('1', '2', '3');
  }

  const isNamedFormat = placeholderKeys.some((k) => !/^\d+$/.test(k));

  const rawButtons = Array.isArray(tpl.buttons)
    ? tpl.buttons
    : Array.isArray(buttonsComp?.buttons)
    ? buttonsComp.buttons
    : [];
  const buttonUrlCount = rawButtons.filter(
    (b) => String(b?.type || '').toUpperCase() === 'URL' && String(b?.url || '').includes('{{')
  ).length;

  return {
    name: tpl.name || '',
    language: tpl.language || 'en',
    category: (tpl.category || 'UTILITY').toUpperCase(),
    status: (tpl.status || 'APPROVED').toUpperCase(),
    headerType,
    headerText,
    headerNeedsParam,
    bodyText,
    footerText,
    placeholderKeys,
    isNamedFormat,
    buttonUrlCount,
  };
};

const buildDefaultTemplateParams = (parsedTpl, data) => {
  const keys = parsedTpl.placeholderKeys || [];
  if (keys.length === 0) return [];

  const dateLabel =
    (data.validDays && data.validDays.length > 0) || data.eventObj
      ? formatPassDisplayDate(data.validDays, data.eventObj)
      : '14th – 16th November, 2026';

  if (parsedTpl.name === 'rcf_activation_01' && keys.length === 1 && keys[0] === '1') {
    return [dateLabel];
  }

  if (parsedTpl.name === 'reminder_rcf' && keys.length === 3) {
    let daysRemaining = '1';
    if (data.eventObj?.startsAt) {
      const diffMs = new Date(data.eventObj.startsAt).getTime() - Date.now();
      const diffDays = Math.max(0, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));
      daysRemaining = String(diffDays || 1);
    }
    return [daysRemaining, dateLabel, data.eventVenue || 'Official Venue'];
  }

  const defaultsPool = [
    data.attendeeName || 'Guest',
    data.passNumber || data.eventName || '',
    dateLabel,
    data.eventVenue || '',
    data.category || '',
  ];

  return keys.map((key, idx) => {
    const lower = String(key).toLowerCase();
    if (lower.includes('name') || lower.includes('attendee')) return data.attendeeName || 'Guest';
    if (lower.includes('pass') || lower.includes('code') || lower.includes('ticket')) return data.passNumber || '';
    if (lower.includes('date') || lower.includes('day')) return dateLabel;
    if (lower.includes('venue') || lower.includes('location')) return data.eventVenue || '';
    if (lower.includes('event')) return data.eventName || '';
    if (lower.includes('category')) return data.category || '';
    return defaultsPool[idx] ?? '';
  });
};

const renderBodyPreview = (bodyText, params, placeholderKeys = []) => {
  if (!bodyText) return '';
  return bodyText.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key) => {
    let idx = placeholderKeys.indexOf(key);
    if (idx === -1 && /^\d+$/.test(key)) {
      idx = parseInt(key, 10) - 1;
    }
    const val = idx >= 0 ? params[idx] : '';
    return val && val.trim() ? val : `{{${key}}}`;
  });
};

const buildManualPresetMessage = (mode, data) => {
  if (mode === 'CUSTOM') return '';

  const name = data.attendeeName || 'Guest';
  const eventName = data.eventName || 'the Event';
  const passNumber = data.passNumber;
  const seqStr = data.sequenceNumber ? `#${String(data.sequenceNumber).padStart(4, '0')}` : '';
  const categoryStr = data.category ? data.category.toUpperCase() : '';
  const dateLabel =
    (data.validDays && data.validDays.length > 0) || data.eventObj
      ? formatPassDisplayDate(data.validDays, data.eventObj)
      : '';
  const venueStr = data.eventVenue || '';
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const tokenForLink = data.rawToken || data.passNumber;
  const activationUrl = tokenForLink
    ? `${origin}/activate/${encodeURIComponent(tokenForLink)}`
    : `${origin}/activate`;

  if (mode === 'ACTIVATION_CONFIRMATION') {
    const lines = [
      `Hello *${name}*,`,
      '',
      `Your event pass for *${eventName}* is activated and ready!`,
      '',
    ];
    if (passNumber) lines.push(`*Pass Number:* ${passNumber}`);
    if (categoryStr) lines.push(`*Category:* ${categoryStr}`);
    if (seqStr) lines.push(`*Serial:* ${seqStr}`);
    if (dateLabel) lines.push(`*Valid Date(s):* ${dateLabel}`);
    if (venueStr) lines.push(`*Venue:* ${venueStr}`);
    if (tokenForLink) {
      lines.push('', `*Pass Link:* ${activationUrl}`);
    }
    lines.push('', 'Please keep your pass handy at the entry gate. See you there!');
    return lines.join('\n');
  }

  if (mode === 'ACTIVATION_LINK') {
    const lines = [
      `Hello *${name}*,`,
      '',
      `Please activate your entry pass for *${eventName}* using the link below:`,
      '',
    ];
    if (passNumber) lines.push(`*Pass Number:* ${passNumber}`);
    if (categoryStr) lines.push(`*Category:* ${categoryStr}`);
    lines.push(`*Activation Link:* ${activationUrl}`);
    if (dateLabel) lines.push(`*Event Date(s):* ${dateLabel}`);
    if (venueStr) lines.push(`*Venue:* ${venueStr}`);
    lines.push('', 'Complete your activation to receive your digital entry pass.');
    return lines.join('\n');
  }

  if (mode === 'EVENT_REMINDER') {
    const lines = [
      `Hello *${name}*,`,
      '',
      `Friendly reminder for *${eventName}*!`,
      '',
    ];
    if (dateLabel) lines.push(`*Date(s):* ${dateLabel}`);
    if (venueStr) lines.push(`*Venue:* ${venueStr}`);
    if (passNumber) lines.push(`*Your Pass:* ${passNumber}`);
    lines.push('', 'Please arrive on time and present your pass QR code at the check-in gate.');
    return lines.join('\n');
  }

  return '';
};

const FALLBACK_TEMPLATES = [
  {
    name: 'rcf_activation_01',
    language: 'en',
    category: 'UTILITY',
    status: 'APPROVED',
    headerType: 'IMAGE',
    body: 'Your event pass is activated! Valid for {{1}}.',
  },
  {
    name: 'reminder_rcf',
    language: 'en',
    category: 'UTILITY',
    status: 'APPROVED',
    headerType: 'NONE',
    body: 'Event reminder: {{1}} day(s) remaining! Starts {{2}} at {{3}}.',
  },
];

const WhatsAppSendModalContent = ({ onClose, recipient, event }) => {
  const { hasPermission } = usePermissions();
  const canCheckLogs =
    hasPermission('WHATSAPP', 'VIEW') ||
    hasPermission('WHATSAPP', 'MANAGE') ||
    hasPermission('WHATSAPP', 'SEND') ||
    hasPermission('WHATSAPP', 'RETRY');
  const canManualResend =
    hasPermission('WHATSAPP', 'SEND') ||
    hasPermission('WHATSAPP', 'RETRY') ||
    hasPermission('WHATSAPP', 'MANAGE');
  const canSendViaBotsense =
    hasPermission('WHATSAPP', 'SEND') ||
    hasPermission('WHATSAPP', 'MANAGE');

  const initialInfo = useMemo(() => mergeRecipientInfo(recipient, null, event), [recipient, event]);
  const initialManualMode =
    initialInfo.passStatus === 'NOT_ACTIVATED' ? 'ACTIVATION_LINK' : 'ACTIVATION_CONFIRMATION';

  const [dispatchChannel, setDispatchChannel] = useState(canSendViaBotsense ? 'BOTSENSE' : 'MANUAL');
  const [resolvedData, setResolvedData] = useState(null);
  const [detailsLoading, setDetailsLoading] = useState(false);

  const [phoneInput, setPhoneInput] = useState(() => initialInfo.mobileNumber);

  // Botsense API Template States
  const [templatesLoading, setTemplatesLoading] = useState(false);
  const [templates, setTemplates] = useState([]);
  const [selectedTemplateName, setSelectedTemplateName] = useState('rcf_activation_01');
  const [bodyParams, setBodyParams] = useState(() =>
    buildDefaultTemplateParams(parseBotsenseTemplate(FALLBACK_TEMPLATES[0]), initialInfo)
  );
  const [usePassImageHeader, setUsePassImageHeader] = useState(() => Boolean(initialInfo.passId));
  const [headerValue, setHeaderValue] = useState('');
  const [buttonParams, setButtonParams] = useState([]);
  const [botsenseSending, setBotsenseSending] = useState(false);
  const [botsenseError, setBotsenseError] = useState('');
  const [lastDispatchResult, setLastDispatchResult] = useState(null);

  // Manual WhatsApp Web States
  const [manualMode, setManualMode] = useState(initialManualMode);
  const [manualMessageText, setManualMessageText] = useState(() =>
    buildManualPresetMessage(initialManualMode, initialInfo)
  );
  const [copied, setCopied] = useState(false);
  const [sentCount, setSentCount] = useState(0);

  // Outbox Logs State
  const [logsLoading, setLogsLoading] = useState(false);
  const [matchingLogs, setMatchingLogs] = useState([]);
  const [resendingLogId, setResendingLogId] = useState(null);

  const hasEditedManualRef = useRef(false);
  const currentManualModeRef = useRef(initialManualMode);
  const hasEditedParamsRef = useRef(false);

  useScrollLock(true);

  const info = useMemo(
    () => mergeRecipientInfo(recipient, resolvedData, event),
    [recipient, resolvedData, event]
  );

  const availableTemplates = useMemo(() => {
    const source = templates.length > 0 ? templates : FALLBACK_TEMPLATES;
    // Prioritize APPROVED templates first
    return [...source].sort((a, b) => {
      const aApp = String(a.status || 'APPROVED').toUpperCase() === 'APPROVED' ? 0 : 1;
      const bApp = String(b.status || 'APPROVED').toUpperCase() === 'APPROVED' ? 0 : 1;
      return aApp - bApp;
    });
  }, [templates]);

  const activeTemplateObj = useMemo(() => {
    return (
      availableTemplates.find((t) => t.name === selectedTemplateName) ||
      availableTemplates[0] ||
      FALLBACK_TEMPLATES[0]
    );
  }, [availableTemplates, selectedTemplateName]);

  const parsedTemplate = useMemo(
    () => parseBotsenseTemplate(activeTemplateObj),
    [activeTemplateObj]
  );

  const fetchMatchingLogs = useCallback(
    async (phone) => {
      const tail = getSearchTailDigits(phone);
      if (!tail || tail.length < 6 || !canCheckLogs) {
        setMatchingLogs([]);
        return;
      }
      setLogsLoading(true);
      try {
        const res = await whatsappService.getLogs({
          search: tail,
          page: 0,
          size: 5,
          sortBy: 'createdAt',
          sortDir: 'desc',
        });
        const pageData = res?.data || res;
        const list = pageData?.content || (Array.isArray(pageData) ? pageData : []);
        setMatchingLogs(list);
      } catch {
        setMatchingLogs([]);
      } finally {
        setLogsLoading(false);
      }
    },
    [canCheckLogs]
  );

  // Load approved Botsense templates & default pass activation template setting
  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) setTemplatesLoading(true);
    });

    Promise.all([
      whatsappService.getTemplates().catch(() => null),
      whatsappService.getSettings().catch(() => null),
    ])
      .then(([tplRes, settingsRes]) => {
        if (!active) return;
        const rawList = tplRes?.data || tplRes || [];
        const list = Array.isArray(rawList) ? rawList : [];
        const settingsData = settingsRes?.data || settingsRes || null;

        if (list.length > 0) {
          setTemplates(list);
        }

        const preferredName =
          settingsData?.passActivationTemplateName ||
          list.find((t) => String(t.status || '').toUpperCase() === 'APPROVED' && t.category !== 'AUTHENTICATION')?.name ||
          'rcf_activation_01';

        const chosenTpl =
          list.find((t) => t.name === preferredName) ||
          FALLBACK_TEMPLATES.find((t) => t.name === preferredName) ||
          list[0] ||
          FALLBACK_TEMPLATES[0];

        if (chosenTpl) {
          setSelectedTemplateName(chosenTpl.name);
          const parsed = parseBotsenseTemplate(chosenTpl);
          if (!hasEditedParamsRef.current) {
            setBodyParams(buildDefaultTemplateParams(parsed, initialInfo));
            setUsePassImageHeader(parsed.headerType === 'IMAGE' && Boolean(initialInfo.passId));
            setButtonParams(new Array(parsed.buttonUrlCount).fill(''));
          }
        }
      })
      .finally(() => {
        if (active) setTemplatesLoading(false);
      });

    return () => {
      active = false;
    };
  }, [initialInfo]);

  // Fetch missing attendee/pass details and logs on open
  useEffect(() => {
    let active = true;

    const initialPhone = initialInfo.mobileNumber;
    if (initialPhone) {
      Promise.resolve().then(() => {
        if (active) fetchMatchingLogs(initialPhone);
      });
    }

    const needsAttendeeFetch =
      recipient?.attendeeId && (!initialPhone || !recipient?.passNumber);
    const needsPassFetch =
      !needsAttendeeFetch && recipient?.passId && !initialPhone;

    if (needsAttendeeFetch) {
      Promise.resolve().then(() => {
        if (active) setDetailsLoading(true);
      });
      attendeeService
        .getAttendeeById(recipient.attendeeId)
        .then((res) => {
          if (!active) return;
          const detail = res?.data || res;
          if (detail) {
            setResolvedData(detail);
            const merged = mergeRecipientInfo(recipient, detail, event);
            if (merged.mobileNumber && !initialPhone) {
              setPhoneInput(merged.mobileNumber);
              fetchMatchingLogs(merged.mobileNumber);
            }
            if (merged.passId && parsedTemplate.headerType === 'IMAGE') {
              setUsePassImageHeader(true);
            }
            if (!hasEditedManualRef.current && currentManualModeRef.current !== 'CUSTOM') {
              setManualMessageText(buildManualPresetMessage(currentManualModeRef.current, merged));
            }
          }
        })
        .catch(() => {})
        .finally(() => {
          if (active) setDetailsLoading(false);
        });
    } else if (needsPassFetch) {
      Promise.resolve().then(() => {
        if (active) setDetailsLoading(true);
      });
      passService
        .getPassById(recipient.passId)
        .then((res) => {
          if (!active) return;
          const detail = res?.data || res;
          if (detail) {
            setResolvedData(detail);
            const merged = mergeRecipientInfo(recipient, detail, event);
            if (merged.mobileNumber && !initialPhone) {
              setPhoneInput(merged.mobileNumber);
              fetchMatchingLogs(merged.mobileNumber);
            }
            if (!hasEditedManualRef.current && currentManualModeRef.current !== 'CUSTOM') {
              setManualMessageText(buildManualPresetMessage(currentManualModeRef.current, merged));
            }
          }
        })
        .catch(() => {})
        .finally(() => {
          if (active) setDetailsLoading(false);
        });
    }

    return () => {
      active = false;
    };
  }, [recipient, event, initialInfo.mobileNumber, fetchMatchingLogs, parsedTemplate.headerType]);

  const normalizedDigits = normalizePhoneForWhatsApp(phoneInput);
  const isPhoneValid = normalizedDigits.length >= 10 && normalizedDigits.length <= 15;

  const handleSelectTemplate = (tplName) => {
    setSelectedTemplateName(tplName);
    setBotsenseError('');
    hasEditedParamsRef.current = false;
    const found = availableTemplates.find((t) => t.name === tplName);
    const parsed = parseBotsenseTemplate(found);
    setBodyParams(buildDefaultTemplateParams(parsed, info));
    setUsePassImageHeader(parsed.headerType === 'IMAGE' && Boolean(info.passId));
    setHeaderValue('');
    setButtonParams(new Array(parsed.buttonUrlCount).fill(''));
  };

  const handleSendViaBotsense = async () => {
    if (!isPhoneValid) {
      toast.error('Please enter a valid 10-digit WhatsApp mobile number (or include country code).');
      return;
    }
    if (!parsedTemplate.name) {
      toast.error('Please select an approved WhatsApp template.');
      return;
    }
    if (parsedTemplate.headerType === 'IMAGE' && !usePassImageHeader && !headerValue.trim()) {
      toast.error('Please attach the pass image or provide a valid HTTPS image URL for this template.');
      return;
    }
    if ((parsedTemplate.headerType === 'VIDEO' || parsedTemplate.headerType === 'DOCUMENT') && !headerValue.trim()) {
      toast.error(`Please provide a valid HTTPS ${parsedTemplate.headerType.toLowerCase()} URL for this template.`);
      return;
    }

    setBotsenseSending(true);
    setBotsenseError('');
    try {
      const notifType =
        parsedTemplate.name.toLowerCase().includes('reminder')
          ? 'EVENT_REMINDER'
          : 'PASS_ACTIVATION';

      const payload = {
        recipientMobile: phoneInput.trim(),
        templateName: parsedTemplate.name,
        templateLanguage: parsedTemplate.language || 'en',
        attendeeId: info.attendeeId || null,
        passId: info.passId || null,
        eventId: info.eventId || null,
        notificationType: notifType,
        bodyParameters: bodyParams,
        usePassImageHeader: parsedTemplate.headerType === 'IMAGE' ? Boolean(usePassImageHeader && info.passId) : false,
        headerMediaType:
          parsedTemplate.headerType !== 'NONE' && !(parsedTemplate.headerType === 'IMAGE' && usePassImageHeader && info.passId)
            ? parsedTemplate.headerType
            : null,
        headerValue:
          !(parsedTemplate.headerType === 'IMAGE' && usePassImageHeader && info.passId) && headerValue.trim()
            ? headerValue.trim()
            : null,
        buttonParameters: buttonParams.filter((b) => b !== undefined && b !== null && b.trim() !== ''),
      };

      const res = await whatsappService.sendTemplateMessage(payload);
      const data = res?.data || res;
      setLastDispatchResult(data);
      setSentCount((prev) => prev + 1);
      toast.success(
        `Sent "${parsedTemplate.name}" via Botsense to +${normalizedDigits}${
          data?.providerMessageId ? ` (ID: ${data.providerMessageId})` : ''
        }`
      );
      fetchMatchingLogs(phoneInput);
    } catch (err) {
      console.error('Botsense template dispatch failed:', err);
      const errMsg =
        err?.message ||
        err?.data?.errorMessage ||
        'Failed to dispatch WhatsApp template via Botsense API.';
      setBotsenseError(errMsg);
      toast.error(errMsg);
      fetchMatchingLogs(phoneInput);
    } finally {
      setBotsenseSending(false);
    }
  };

  const handleManualModeChange = (modeId) => {
    currentManualModeRef.current = modeId;
    hasEditedManualRef.current = false;
    setManualMode(modeId);
    setManualMessageText(buildManualPresetMessage(modeId, info));
  };

  const handleSendManualWhatsApp = () => {
    if (!isPhoneValid) {
      toast.error('Please enter a valid 10-digit WhatsApp mobile number (or include country code).');
      return;
    }
    if (!manualMessageText.trim()) {
      toast.error('Please enter a WhatsApp message to send.');
      return;
    }

    const url = `https://wa.me/${normalizedDigits}?text=${encodeURIComponent(manualMessageText.trim())}`;
    const win = window.open(url, '_blank', 'noopener,noreferrer');
    if (!win) {
      toast.error('Pop-up blocked! Please allow pop-ups or copy the message below.');
      return;
    }

    setSentCount((prev) => prev + 1);
    toast.success(`Opened WhatsApp Web for +${normalizedDigits}`);
  };

  const handleBackendOutboxResend = async (logItem) => {
    if (!logItem?.id) return;
    setResendingLogId(logItem.id);
    try {
      const res = await whatsappService.manualResend(logItem.id);
      toast.success(res?.message || 'WhatsApp message re-queued in Botsense outbox!');
      fetchMatchingLogs(phoneInput);
    } catch (err) {
      console.error('Failed to resend via outbox:', err);
      toast.error(err?.message || 'Failed to resend message via backend outbox');
    } finally {
      setResendingLogId(null);
    }
  };

  const handleCopyMessage = async () => {
    if (!manualMessageText.trim()) return;
    try {
      await navigator.clipboard.writeText(manualMessageText);
      setCopied(true);
      toast.success('Message copied to clipboard');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('Failed to copy message');
    }
  };

  const latestLog = matchingLogs[0] || null;
  const resendableLog = matchingLogs.find(
    (l) => l.status === 'FAILED' || l.status === 'UNKNOWN' || l.status === 'MANUAL_REVIEW'
  );
  const liveTemplatePreview = renderBodyPreview(
    parsedTemplate.bodyText,
    bodyParams,
    parsedTemplate.placeholderKeys
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl border border-gray-100 overflow-hidden max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-emerald-100 flex items-center justify-between bg-gradient-to-r from-emerald-50 via-teal-50 to-emerald-50">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2.5 bg-emerald-600 text-white rounded-xl shadow-md shrink-0">
              <MessageCircle className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base sm:text-lg font-bold text-gray-900">
                  Send / Resend WhatsApp (Botsense)
                </h2>
                {latestLog && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                    Previously Sent/Logged
                  </span>
                )}
              </div>
              <p className="text-xs text-gray-500 truncate">
                {info.eventName}
                {info.passNumber ? ` • ${info.passNumber}` : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100 transition shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Dispatch Channel Tabs */}
        <div className="flex border-b border-gray-100 bg-gray-50 px-5 pt-2 gap-4">
          {canSendViaBotsense && (
            <button
              type="button"
              onClick={() => setDispatchChannel('BOTSENSE')}
              className={`pb-2.5 px-1 text-xs font-bold border-b-2 flex items-center gap-1.5 transition ${
                dispatchChannel === 'BOTSENSE'
                  ? 'border-emerald-600 text-emerald-700'
                  : 'border-transparent text-gray-500 hover:text-gray-800'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              Botsense Approved Template (API)
            </button>
          )}
          <button
            type="button"
            onClick={() => setDispatchChannel('MANUAL')}
            className={`pb-2.5 px-1 text-xs font-bold border-b-2 flex items-center gap-1.5 transition ${
              dispatchChannel === 'MANUAL'
                ? 'border-emerald-600 text-emerald-700'
                : 'border-transparent text-gray-500 hover:text-gray-800'
            }`}
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Custom Text (WhatsApp Web)
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto flex-1 space-y-4">
          {/* Recipient Summary Strip */}
          <div className="bg-gray-50 border border-gray-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-full bg-purple-100 text-purple-700 flex items-center justify-center shrink-0">
                <User className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-bold text-gray-900 truncate">
                  {info.attendeeName || 'Unclaimed Pass / Guest'}
                </div>
                <div className="text-[11px] text-gray-500 truncate">
                  {info.attendeeEmail || 'No email provided'}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {info.passNumber && (
                <span className="inline-flex items-center gap-1 font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-purple-50 text-purple-800 border border-purple-200">
                  <Ticket className="w-3 h-3" />
                  {info.passNumber}
                </span>
              )}
              {info.passStatus && (
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                    info.passStatus === 'ACTIVATED'
                      ? 'bg-emerald-100 text-emerald-800'
                      : info.passStatus === 'REVOKED'
                      ? 'bg-red-100 text-red-800'
                      : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {info.passStatus}
                </span>
              )}
            </div>
          </div>

          {/* WhatsApp Number Field */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-gray-700 flex items-center gap-1.5">
                <Phone className="w-3.5 h-3.5 text-emerald-600" />
                Recipient WhatsApp Number *
              </label>
              {detailsLoading && (
                <span className="inline-flex items-center gap-1 text-[11px] text-purple-600 font-medium">
                  <Loader2 className="w-3 h-3 animate-spin" /> Loading number...
                </span>
              )}
              {!detailsLoading && isPhoneValid && (
                <span className="text-[11px] font-mono text-emerald-700 font-semibold">
                  Target: +{normalizedDigits}
                </span>
              )}
            </div>
            <div className="flex gap-2">
              <input
                type="tel"
                value={phoneInput}
                onChange={(e) => setPhoneInput(e.target.value)}
                placeholder="Enter 10-digit number or with country code (e.g. 9876543210)"
                className="flex-1 px-3.5 py-2 text-sm font-medium text-gray-900 bg-white border border-gray-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 outline-none transition"
              />
              {canCheckLogs && (
                <button
                  type="button"
                  onClick={() => fetchMatchingLogs(phoneInput)}
                  disabled={logsLoading || !phoneInput.trim()}
                  className="px-3 py-2 bg-gray-50 hover:bg-gray-100 border border-gray-200 rounded-lg text-xs font-semibold text-gray-700 flex items-center gap-1.5 transition disabled:opacity-50"
                  title="Check WhatsApp delivery logs for this number"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${logsLoading ? 'animate-spin' : ''}`} />
                  <span className="hidden sm:inline">Check Log</span>
                </button>
              )}
            </div>
            <p className="text-[11px] text-gray-400">
              10-digit numbers automatically default to India (+91). Include country code for international numbers.
            </p>
          </div>

          {/* Backend WhatsApp Outbox / Log Banner */}
          {(logsLoading || latestLog) && (
            <div
              className={`p-3 rounded-xl border text-xs space-y-2 ${
                resendableLog
                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                  : 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
              }`}
            >
              {logsLoading ? (
                <div className="flex items-center gap-2 text-gray-600">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600" />
                  <span>Checking Botsense WhatsApp delivery logs...</span>
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5 font-bold">
                      {latestLog.status === 'SENT' || latestLog.status === 'DELIVERED' ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      ) : resendableLog ? (
                        <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                      ) : (
                        <Clock className="w-4 h-4 text-sky-600 shrink-0" />
                      )}
                      <span>
                        Last Dispatch: {latestLog.status}
                        {latestLog.templateName ? ` • ${latestLog.templateName}` : ''}
                      </span>
                    </div>
                    {latestLog.createdAt && (
                      <span className="text-[10px] font-mono text-gray-500">
                        {new Date(latestLog.createdAt).toLocaleString()}
                      </span>
                    )}
                  </div>

                  {latestLog.errorMessage && (
                    <p className="text-[11px] text-red-700 bg-red-50 border border-red-100 px-2 py-1 rounded">
                      {latestLog.errorMessage}
                    </p>
                  )}

                  {resendableLog && canManualResend && (
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <span className="text-[11px]">
                        Failed/ambiguous outbox item found — retry via outbox or resend template below.
                      </span>
                      <button
                        type="button"
                        onClick={() => handleBackendOutboxResend(resendableLog)}
                        disabled={resendingLogId === resendableLog.id}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-[11px] font-bold transition shadow-xs shrink-0 disabled:opacity-50"
                      >
                        {resendingLogId === resendableLog.id ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <RotateCcw className="w-3 h-3" />
                        )}
                        Retry Outbox
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* TAB 1: BOTSENSE APPROVED TEMPLATE DISPATCH */}
          {dispatchChannel === 'BOTSENSE' ? (
            <div className="space-y-4">
              {/* Template Selector */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-gray-700 flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5 text-purple-600" />
                    Approved Botsense Template *
                  </label>
                  <div className="flex items-center gap-2">
                    {templatesLoading && (
                      <span className="inline-flex items-center gap-1 text-[11px] text-emerald-600">
                        <Loader2 className="w-3 h-3 animate-spin" /> Syncing templates...
                      </span>
                    )}
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                      {parsedTemplate.status} • {parsedTemplate.category} • {parsedTemplate.language}
                    </span>
                  </div>
                </div>
                <select
                  value={selectedTemplateName}
                  onChange={(e) => handleSelectTemplate(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-xs sm:text-sm font-mono font-semibold text-gray-900 focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 outline-none"
                >
                  {availableTemplates.map((tpl) => (
                    <option key={tpl.id || tpl.name} value={tpl.name}>
                      {tpl.name} ({tpl.language || 'en'}) — {tpl.status || 'APPROVED'}
                    </option>
                  ))}
                </select>
              </div>

              {/* Header Configuration (when template uses IMAGE / DOCUMENT / parameterized TEXT header) */}
              {parsedTemplate.headerType !== 'NONE' && (parsedTemplate.headerType !== 'TEXT' || parsedTemplate.headerNeedsParam) && (
                <div className="p-3.5 bg-purple-50/50 border border-purple-200 rounded-xl space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-purple-900 flex items-center gap-1.5">
                      <ImageIcon className="w-3.5 h-3.5 text-purple-600" />
                      Template Header ({parsedTemplate.headerType})
                    </span>
                  </div>

                  {parsedTemplate.headerType === 'IMAGE' && info.passId && (
                    <label className="flex items-center gap-2 text-xs font-medium text-gray-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={usePassImageHeader}
                        onChange={(e) => setUsePassImageHeader(e.target.checked)}
                        className="rounded text-emerald-600 focus:ring-emerald-500 w-4 h-4"
                      />
                      <span>
                        Auto-attach Official WhatsApp Pass Image (with QR Code for{' '}
                        <strong className="font-mono">{info.passNumber || 'Pass'}</strong>)
                      </span>
                    </label>
                  )}

                  {!(parsedTemplate.headerType === 'IMAGE' && usePassImageHeader && info.passId) && (
                    <input
                      type="text"
                      value={headerValue}
                      onChange={(e) => setHeaderValue(e.target.value)}
                      placeholder={
                        parsedTemplate.headerType === 'TEXT'
                          ? 'Enter header text parameter'
                          : `Enter public HTTPS ${parsedTemplate.headerType.toLowerCase()} URL`
                      }
                      className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-xs focus:ring-2 focus:ring-emerald-500 outline-none"
                    />
                  )}
                </div>
              )}

              {/* Dynamic Body Parameters {{1}}, {{2}}, or named {{param}} */}
              {parsedTemplate.placeholderKeys.length > 0 && (
                <div className="space-y-2.5 p-3.5 bg-gray-50 border border-gray-200 rounded-xl">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-gray-700">Template Body Variables</span>
                    {parsedTemplate.isNamedFormat && (
                      <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-purple-100 text-purple-700">
                        Named Parameters
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {parsedTemplate.placeholderKeys.map((key, idx) => (
                      <div key={key} className="space-y-1">
                        <label className="text-[11px] font-semibold text-gray-600 block">
                          Variable {`{{${key}}}`}
                          {parsedTemplate.name === 'rcf_activation_01' && key === '1'
                            ? ' (Event / Eligibility Date)'
                            : ''}
                        </label>
                        <input
                          type="text"
                          value={bodyParams[idx] ?? ''}
                          onChange={(e) => {
                            hasEditedParamsRef.current = true;
                            const next = [...bodyParams];
                            next[idx] = e.target.value;
                            setBodyParams(next);
                          }}
                          placeholder={`Value for {{${key}}}`}
                          className="w-full px-3 py-1.5 bg-white border border-gray-300 rounded-lg text-xs font-medium text-gray-900 focus:ring-2 focus:ring-emerald-500 outline-none"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Dynamic Button Parameters if any */}
              {parsedTemplate.buttonUrlCount > 0 && (
                <div className="space-y-2 p-3.5 bg-gray-50 border border-gray-200 rounded-xl">
                  <div className="text-xs font-bold text-gray-700">Button URL Parameters</div>
                  {Array.from({ length: parsedTemplate.buttonUrlCount }).map((_, idx) => (
                    <input
                      key={idx}
                      type="text"
                      value={buttonParams[idx] ?? ''}
                      onChange={(e) => {
                        const next = [...buttonParams];
                        next[idx] = e.target.value;
                        setButtonParams(next);
                      }}
                      placeholder={`Dynamic button #${idx + 1} suffix/value`}
                      className="w-full px-3 py-1.5 bg-white border border-gray-300 rounded-lg text-xs bg-white focus:ring-2 focus:ring-emerald-500 outline-none"
                    />
                  ))}
                </div>
              )}

              {/* Live Template Preview */}
              {(liveTemplatePreview || parsedTemplate.headerText || parsedTemplate.footerText) && (
                <div className="p-3.5 bg-emerald-50/40 border border-emerald-200 rounded-xl space-y-1.5">
                  <div className="text-[11px] font-bold text-emerald-800 uppercase tracking-wider">
                    Live WhatsApp Template Preview
                  </div>
                  {parsedTemplate.headerType === 'IMAGE' && (
                    <div className="text-[11px] font-semibold text-purple-700 bg-purple-50 border border-purple-200 px-2.5 py-1 rounded inline-flex items-center gap-1.5">
                      <ImageIcon className="w-3.5 h-3.5" />
                      {usePassImageHeader && info.passId
                        ? `Header Image: Official Pass (${info.passNumber || info.passId})`
                        : headerValue.trim()
                        ? `Header Image: ${headerValue.trim()}`
                        : 'Header Image Required'}
                    </div>
                  )}
                  {parsedTemplate.headerText && (
                    <div className="text-xs font-bold text-gray-900">{parsedTemplate.headerText}</div>
                  )}
                  {liveTemplatePreview && (
                    <p className="text-xs text-gray-800 whitespace-pre-wrap leading-relaxed">
                      {liveTemplatePreview}
                    </p>
                  )}
                  {parsedTemplate.footerText && (
                    <div className="text-[11px] text-gray-500 pt-1">{parsedTemplate.footerText}</div>
                  )}
                </div>
              )}

              {/* Botsense Result / Error Banners */}
              {botsenseError && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold">Botsense Error: </span>
                    {botsenseError}
                  </div>
                </div>
              )}

              {lastDispatchResult?.success && (
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-800 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>
                      Dispatched via Botsense! Status: <strong>{lastDispatchResult.status}</strong>
                    </span>
                  </div>
                  {lastDispatchResult.providerMessageId && (
                    <span className="font-mono text-[10px] bg-white px-2 py-0.5 rounded border border-emerald-200">
                      {lastDispatchResult.providerMessageId}
                    </span>
                  )}
                </div>
              )}
            </div>
          ) : (
            /* TAB 2: MANUAL WHATSAPP WEB COMPOSER */
            <div className="space-y-4">
              <div className="space-y-2">
                <label className="text-xs font-bold text-gray-700 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-purple-600" />
                  Quick Message Preset
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {MANUAL_MESSAGE_MODES.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => handleManualModeChange(m.id)}
                      className={`px-2.5 py-2 rounded-lg text-xs font-bold border transition text-center ${
                        manualMode === m.id
                          ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                          : 'bg-white text-gray-700 border-gray-200 hover:bg-emerald-50 hover:border-emerald-300'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-gray-700">
                    WhatsApp Message (Editable)
                  </label>
                  <button
                    type="button"
                    onClick={handleCopyMessage}
                    disabled={!manualMessageText.trim()}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-gray-600 hover:text-emerald-700 disabled:opacity-40 transition"
                  >
                    {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    {copied ? 'Copied' : 'Copy text'}
                  </button>
                </div>
                <textarea
                  rows={6}
                  value={manualMessageText}
                  onChange={(e) => {
                    hasEditedManualRef.current = true;
                    setManualMessageText(e.target.value);
                  }}
                  placeholder="Write any custom WhatsApp message you want to send..."
                  className="w-full px-3.5 py-2.5 text-xs sm:text-sm text-gray-900 bg-white border border-gray-300 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 outline-none transition resize-y leading-relaxed"
                />
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-gray-100 bg-gray-50 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 border border-gray-300 bg-white hover:bg-gray-100 rounded-lg text-xs font-semibold text-gray-700 transition"
          >
            Close
          </button>

          {dispatchChannel === 'BOTSENSE' ? (
            <button
              type="button"
              onClick={handleSendViaBotsense}
              disabled={!isPhoneValid || !parsedTemplate.name || botsenseSending}
              className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold transition shadow-sm flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {botsenseSending ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Sending via Botsense...</span>
                </>
              ) : (
                <>
                  <Send className="w-3.5 h-3.5" />
                  <span>
                    {sentCount > 0 || latestLog
                      ? 'Resend Template via Botsense'
                      : 'Send Template via Botsense'}
                  </span>
                </>
              )}
            </button>
          ) : (
            <button
              type="button"
              onClick={handleSendManualWhatsApp}
              disabled={!isPhoneValid || !manualMessageText.trim()}
              className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold transition shadow-sm flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{sentCount > 0 ? 'Resend on WhatsApp Web' : 'Open WhatsApp Web'}</span>
              <ExternalLink className="w-3 h-3 opacity-80" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

const WhatsAppSendModal = ({ isOpen, onClose, recipient = null, event = null }) => {
  if (!isOpen || !recipient) return null;
  const instanceKey = `${recipient.attendeeId || ''}-${recipient.passId || ''}-${recipient.passNumber || ''}`;
  return (
    <WhatsAppSendModalContent
      key={instanceKey}
      onClose={onClose}
      recipient={recipient}
      event={event}
    />
  );
};

export default WhatsAppSendModal;
