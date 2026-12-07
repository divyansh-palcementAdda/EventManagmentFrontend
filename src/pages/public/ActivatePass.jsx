import React, { useState, useEffect, useRef } from 'react';
import { useParams, useSearchParams, useNavigate } from 'react-router-dom';
import formBackground from "../../assets/formBackground.png"
import toast from 'react-hot-toast';
import {
  Ticket,
  Calendar,
  MapPin,
  CheckCircle,
  AlertCircle,
  XCircle,
  Loader2,
  User,
  Mail,
  Phone,
  Building,
  Briefcase,
  Search,
  GraduationCap,
  BookOpen,
  School,
  Hash,
  CheckCircle2,
  Sparkles,
  ShieldCheck,
  MessageSquare,
  Send,
  Download,
} from 'lucide-react';
import passService from '../../Api-Services/passService';
import whatsappService from '../../Api-Services/whatsappService';
import { generatePassImageBlob, generatePassCanvas } from '../../utils/passImageGenerator';
import jsPDF from 'jspdf';

/**
 * Public Pass Activation States:
 * - INITIAL: Waiting for visitor to enter pass token manually
 * - LOADING: Validating token against the backend
 * - READY_FOR_ACTIVATION: Valid, unactivated pass ready for attendee details entry
 * - SUBMITTING: Activation transaction in progress
 * - ACTIVATION_SUCCESS: Pass confirmed and linked
 * - ALREADY_ACTIVATED: Pass is already activated (terminal view)
 * - REVOKED: Pass is revoked (terminal view)
 * - INVALID_PASS: Pass token invalid or not found
 * - ERROR: Server or validation error
 */
const PAGE_STATES = {
  INITIAL: 'INITIAL',
  LOADING: 'LOADING',
  READY_FOR_ACTIVATION: 'READY_FOR_ACTIVATION',
  SUBMITTING: 'SUBMITTING',
  ACTIVATION_SUCCESS: 'ACTIVATION_SUCCESS',
  ALREADY_ACTIVATED: 'ALREADY_ACTIVATED',
  REVOKED: 'REVOKED',
  INVALID_PASS: 'INVALID_PASS',
  ERROR: 'ERROR',
};

const parseRawInput = (input) => {
  if (!input) return '';
  const trimmed = input.trim();

  // 1. JSON QR format
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed);
      return parsed.passNumber || parsed.token || parsed.rawToken || parsed.passId || trimmed;
    } catch { }
  }

  // 2. Full URL QR format
  if (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.includes('/activate') ||
    trimmed.includes('/pass/')
  ) {
    try {
      const url = new URL(trimmed, window.location.origin);
      const queryPass =
        url.searchParams.get('passNumber') ||
        url.searchParams.get('token') ||
        url.searchParams.get('rawToken') ||
        url.searchParams.get('passId');
      if (queryPass) return queryPass;

      const parts = url.pathname.split('/').filter(Boolean);
      const actIdx = parts.indexOf('activate');
      if (actIdx !== -1 && parts[actIdx + 1]) {
        return decodeURIComponent(parts[actIdx + 1]);
      }
      const passIdx = parts.indexOf('pass');
      if (passIdx !== -1 && parts[passIdx + 1]) {
        return decodeURIComponent(parts[passIdx + 1]);
      }
    } catch { }
  }

  return trimmed;
};

const ActivatePass = () => {
  const { token: routeToken } = useParams();
  const [searchParams] = useSearchParams();
  const queryToken =
    searchParams.get('token') ||
    searchParams.get('passNumber') ||
    searchParams.get('passId') ||
    searchParams.get('rawToken');
  const navigate = useNavigate();

  const rawParamToken = routeToken || queryToken || '';
  const initialToken = parseRawInput(rawParamToken);

  // Explicit Page State
  const [pageState, setPageState] = useState(
    initialToken ? PAGE_STATES.LOADING : PAGE_STATES.INITIAL
  );

  const [inputToken, setInputToken] = useState(initialToken);
  const [passData, setPassData] = useState(null);
  const [statusNotice, setStatusNotice] = useState('');
  const [errorMessage, setErrorMessage] = useState(null);
  const [submitError, setSubmitError] = useState(null);
  const [activationResult, setActivationResult] = useState(null);
  const [isAutoActivated, setIsAutoActivated] = useState(false);
  const [passImagePreview, setPassImagePreview] = useState(null);
  const [isGeneratingImage, setIsGeneratingImage] = useState(false);
  const [isDownloadingPdf, setIsDownloadingPdf] = useState(false);

  // Guard to ensure auto-activation is only invoked once per scan
  const autoActivatedRef = useRef(false);

  // Dynamic answers dictionary
  const [dynamicAnswers, setDynamicAnswers] = useState({});

  // Standard Form State: preserves all entered values across errors
  const [formData, setFormData] = useState({
    fullName: '',
    email: '',
    mobileNumber: '',
    // Student fields
    college: '',
    course: '',
    yearSemester: '',
    studentId: '',
    // Other fields
    organization: '',
    designation: '',
  });

  const [formErrors, setFormErrors] = useState({});

  // WhatsApp OTP Verification States
  const [otpRequired, setOtpRequired] = useState(false);
  const [otpSent, setOtpSent] = useState(false);
  const [otpVerified, setOtpVerified] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [verificationToken, setVerificationToken] = useState(null);
  const [sendingOtp, setSendingOtp] = useState(false);
  const [verifyingOtp, setVerifyingOtp] = useState(false);
  const [otpTimer, setOtpTimer] = useState(0);

  useEffect(() => {
    let interval = null;
    if (otpTimer > 0) {
      interval = setInterval(() => setOtpTimer((t) => t - 1), 1000);
    }
    return () => clearInterval(interval);
  }, [otpTimer]);

  useEffect(() => {
    if (initialToken) {
      setInputToken(initialToken);
      validateScannedToken(initialToken);
    }
  }, [initialToken]);

  const validateScannedToken = async (rawTokenToValidate) => {
    const cleanToken = parseRawInput(rawTokenToValidate);
    if (!cleanToken) {
      setPageState(PAGE_STATES.INITIAL);
      return;
    }

    setPageState(PAGE_STATES.LOADING);
    setErrorMessage(null);
    setSubmitError(null);
    setFormErrors({});
    setPassData(null);
    setIsAutoActivated(false);
    setFormData({
      fullName: '',
      email: '',
      mobileNumber: '',
      college: '',
      course: '',
      yearSemester: '',
      studentId: '',
      organization: '',
      designation: '',
    });
    setDynamicAnswers({});

    try {
      const response = await passService.validatePass(cleanToken);
      const data = response?.data || response;
      setPassData(data);

      if (!data || !data.valid) {
        setPageState(PAGE_STATES.INVALID_PASS);
        setErrorMessage(data?.message || 'Pass token is invalid or does not exist.');
        return;
      }

      if (data.status === 'ACTIVATED') {
        setPageState(PAGE_STATES.ALREADY_ACTIVATED);
        setErrorMessage(data.message || 'This pass has already been activated and claimed.');
        return;
      }

      if (data.status === 'REVOKED') {
        setPageState(PAGE_STATES.REVOKED);
        setErrorMessage(data.message || 'This pass has been revoked by event administration.');
        return;
      }

      // Check walk-in policy
      if (data.activationMode === 'NO_QR_WALK_IN') {
        setPageState(PAGE_STATES.ERROR);
        setErrorMessage('This pass category is designated for on-site staff walk-in entry only.');
        return;
      }

      // Check scan auto-activate + no identity policy
      if (data.activationMode === 'SCAN_AUTO_ACTIVATE' && data.identityPolicy === 'NO_IDENTITY') {
        if (!autoActivatedRef.current) {
          autoActivatedRef.current = true;
          setPageState(PAGE_STATES.SUBMITTING);
          try {
            const autoRes = await passService.autoActivatePass({
              rawToken: cleanToken,
              eventId: data.eventId,
            });
            const autoData = autoRes.data || autoRes;
            setActivationResult(autoData);
            setIsAutoActivated(true);

            // Generate pass image and upload for WhatsApp template delivery
            try {
              const fullPass = { ...data, ...autoData };
              const blob = await generatePassImageBlob(fullPass, autoData);
              const dataUrl = URL.createObjectURL(blob);
              setPassImagePreview(dataUrl);
              if (autoData.id) {
                await passService.uploadPassImage(autoData.id, blob);
              }
            } catch (imgErr) {
              console.warn('Auto-activate pass image generation:', imgErr);
            }

            setPageState(PAGE_STATES.ACTIVATION_SUCCESS);
            toast.success('Pass auto-activated successfully!');
            return;
          } catch (autoErr) {
            console.error('Auto-activation error:', autoErr);
            setPageState(PAGE_STATES.ERROR);
            setErrorMessage(autoErr.message || 'Auto-activation failed');
            return;
          }
        }
      }

      // Check eligibility (handling both eligibleForActivation and isEligibleForActivation)
      const isEligible = Boolean(
        data.eligibleForActivation ??
        data.isEligibleForActivation ??
        (data.valid && data.status === 'NOT_ACTIVATED')
      );

      if (isEligible) {
        setPageState(PAGE_STATES.READY_FOR_ACTIVATION);
        setStatusNotice(data.message || 'Pass is valid and ready for activation.');
        if (data.eventId) {
          whatsappService.getOtpStatus(data.eventId)
            .then((res) => {
              const resData = res.data || res;
              setOtpRequired(Boolean(resData?.otpRequired));
            })
            .catch(() => setOtpRequired(false));
        }
      } else {
        setPageState(PAGE_STATES.ERROR);
        setErrorMessage(data.message || 'Pass is not eligible for activation.');
      }
    } catch (err) {
      console.error('Validation error:', err);
      const msg =
        err.message ||
        err.response?.data?.message ||
        'Unable to validate pass badge. Please ensure the QR code is correct.';
      setPageState(PAGE_STATES.INVALID_PASS);
      setErrorMessage(msg);
    }
  };

  const handleManualSearch = (e) => {
    e.preventDefault();
    const cleanToken = parseRawInput(inputToken);
    if (!cleanToken) {
      toast.error('Please enter a pass identifier or scan a valid QR code');
      return;
    }
    navigate(`/activate/${encodeURIComponent(cleanToken)}`);
    validateScannedToken(cleanToken);
  };

  const handleChange = (e) => {
    const { name, value } = e.target;
    if (name === 'mobileNumber') {
      let clean = value.replace(/\D/g, '');
      if (clean.length > 10 && clean.startsWith('91')) {
        clean = clean.slice(2);
      } else if (clean.length > 10 && clean.startsWith('0')) {
        clean = clean.slice(1);
      }
      clean = clean.slice(0, 10);
      setFormData((prev) => ({ ...prev, mobileNumber: clean ? `+91${clean}` : '' }));
    } else {
      setFormData((prev) => ({ ...prev, [name]: value }));
    }
    if (formErrors[name]) {
      setFormErrors((prev) => ({ ...prev, [name]: null }));
    }
    if (submitError) {
      setSubmitError(null);
    }
  };

  const isStudent =
    passData?.category === 'STUDENT' || passData?.categoryCode === 'STUDENT';
  const hasCustomSchema = Boolean(
    passData?.formSchema?.fields && passData.formSchema.fields.length > 0
  );

  const handleSendOtp = async () => {
    const mobile = formData.mobileNumber.trim();
    const cleanDigits = mobile.replace(/[^0-9]/g, '');
    if (!mobile || cleanDigits.length !== 12) {
      toast.error('Please enter a valid 10-digit mobile number first.');
      return;
    }
    setSendingOtp(true);
    try {
      const res = await whatsappService.sendOtp({
        mobileNumber: mobile,
        eventId: passData?.eventId,
        passNumber: passData?.passNumber || inputToken.trim(),
      });
      setOtpSent(true);
      setOtpTimer(60);
      toast.success('WhatsApp OTP code sent! Please check your WhatsApp.');
    } catch (err) {
      console.error('Failed to send WhatsApp OTP:', err);
      toast.error(err.message || 'Failed to dispatch WhatsApp OTP.');
    } finally {
      setSendingOtp(false);
    }
  };

  const handleVerifyOtp = async () => {
    if (!otpCode || otpCode.trim().length !== 6) {
      toast.error('Please enter the 6-digit verification code.');
      return;
    }
    setVerifyingOtp(true);
    try {
      const res = await whatsappService.verifyOtp({
        mobileNumber: formData.mobileNumber.trim(),
        eventId: passData?.eventId,
        otp: otpCode.trim(),
      });
      const data = res.data || res;
      setVerificationToken(data.verificationToken);
      setOtpVerified(true);
      toast.success('WhatsApp phone number verified successfully!');
    } catch (err) {
      console.error('Failed to verify OTP:', err);
      toast.error(err.message || 'Invalid or expired WhatsApp OTP code.');
    } finally {
      setVerifyingOtp(false);
    }
  };

  const handleDownloadPassPdf = async () => {
    if (!passData) return;
    setIsDownloadingPdf(true);
    try {
      const canvas = await generatePassCanvas(passData, passData);
      const imgData = canvas.toDataURL('image/jpeg', 0.95);
      const imgWidth = canvas.width;
      const imgHeight = canvas.height;
      const isLandscape = imgWidth > imgHeight;
      const pdf = new jsPDF({
        orientation: isLandscape ? 'landscape' : 'portrait',
        unit: 'px',
        format: [imgWidth, imgHeight],
      });
      pdf.addImage(imgData, 'JPEG', 0, 0, imgWidth, imgHeight);
      const passNum = passData.passNumber || 'Pass';
      pdf.save(`EventPass_${passNum}.pdf`);
      toast.success('Pass PDF downloaded successfully!');
    } catch (err) {
      console.error('Failed to generate pass PDF:', err);
      toast.error('Failed to generate Pass PDF. Please try again.');
    } finally {
      setIsDownloadingPdf(false);
    }
  };

  const validateForm = () => {
    const errors = {};
    if (!formData.fullName.trim()) {
      errors.fullName = 'Full Name is required';
    }
    if (!formData.email.trim()) {
      errors.email = 'Email address is required';
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email.trim())) {
      errors.email = 'Please enter a valid email address';
    }
    if (!formData.mobileNumber.trim()) {
      errors.mobileNumber = 'Mobile number is required';
    } else {
      const cleanDigits = formData.mobileNumber.replace(/[^0-9]/g, '');
      if (cleanDigits.length !== 12) {
        errors.mobileNumber = 'Please enter a valid 10-digit mobile number';
      }
    }

    if (hasCustomSchema) {
      passData.formSchema.fields.forEach((field) => {
        const key = (field.fieldKey || '').toLowerCase();
        // Skip standard identity fields already validated above
        if (['fullname', 'name', 'email', 'mobilenumber', 'phone', 'contactnumber'].includes(key)) {
          return;
        }
        if (field.required && field.visible !== false) {
          const val =
            dynamicAnswers[field.fieldKey] !== undefined &&
              dynamicAnswers[field.fieldKey] !== null &&
              dynamicAnswers[field.fieldKey] !== ''
              ? dynamicAnswers[field.fieldKey]
              : formData[field.fieldKey];
          if (val === undefined || val === null || val === '') {
            errors[field.fieldKey] = `${field.label} is required`;
          }
        }
      });
    } else if (isStudent) {
      if (!formData.college.trim()) {
        errors.college = 'College or institution name is required';
      }
      if (!formData.course.trim()) {
        errors.course = 'Course or program name is required';
      }
    }

    return errors;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    const errors = validateForm();
    if (Object.keys(errors).length > 0) {
      setFormErrors(errors);
      return;
    }

    if (otpRequired && !otpVerified) {
      toast.error('Please verify your mobile number via WhatsApp OTP before activating your pass.');
      return;
    }

    if (!passData?.eventId) {
      toast.error('Event details missing. Please refresh and try again.');
      return;
    }

    setPageState(PAGE_STATES.SUBMITTING);
    setSubmitError(null);

    try {
      const effectiveCollege = isStudent
        ? (formData.college?.trim() || dynamicAnswers['college'] || dynamicAnswers['attendeeCollege'] || '')
        : (dynamicAnswers['college'] || dynamicAnswers['attendeeCollege'] || '');
      const effectiveCourse = isStudent
        ? (formData.course?.trim() || dynamicAnswers['course'] || dynamicAnswers['attendeeCourse'] || '')
        : (dynamicAnswers['course'] || dynamicAnswers['attendeeCourse'] || '');
      const effectiveYearSemester = isStudent
        ? (formData.yearSemester?.trim() || dynamicAnswers['yearSemester'] || dynamicAnswers['attendeeYearSemester'] || '')
        : (dynamicAnswers['yearSemester'] || dynamicAnswers['attendeeYearSemester'] || '');
      const effectiveStudentId = isStudent
        ? (formData.studentId?.trim() || dynamicAnswers['studentId'] || dynamicAnswers['attendeeStudentId'] || '')
        : (dynamicAnswers['studentId'] || dynamicAnswers['attendeeStudentId'] || '');
      const effectiveOrganization = formData.organization?.trim() || dynamicAnswers['organization'] || (isStudent ? effectiveCollege : '');
      const effectiveDesignation = formData.designation?.trim() || dynamicAnswers['designation'] || (isStudent ? 'Student' : '');

      const mergedAnswers = {
        ...dynamicAnswers,
        ...(effectiveCollege ? { college: effectiveCollege } : {}),
        ...(effectiveCourse ? { course: effectiveCourse } : {}),
        ...(effectiveYearSemester ? { yearSemester: effectiveYearSemester } : {}),
        ...(effectiveStudentId ? { studentId: effectiveStudentId } : {}),
        ...(effectiveOrganization ? { organization: effectiveOrganization } : {}),
        ...(effectiveDesignation ? { designation: effectiveDesignation } : {}),
      };

      const payload = {
        rawToken: passData.passNumber || inputToken.trim(),
        eventId: passData.eventId,
        attendeeFullName: formData.fullName.trim(),
        attendeeEmail: formData.email.trim().toLowerCase(),
        attendeeMobileNumber: formData.mobileNumber.trim(),
        verificationToken: verificationToken || null,
        answers: Object.keys(mergedAnswers).length > 0 ? mergedAnswers : null,
        attendeeCollege: effectiveCollege || null,
        attendeeCourse: effectiveCourse || null,
        attendeeYearSemester: effectiveYearSemester || null,
        attendeeStudentId: effectiveStudentId || null,
        attendeeOrganization: effectiveOrganization || null,
        attendeeDesignation: effectiveDesignation || null,
      };

      const response = await passService.activatePass(payload);
      const resData = response.data || response;
      setActivationResult(resData);
      setPageState(PAGE_STATES.ACTIVATION_SUCCESS);
      toast.success('Your event pass has been successfully activated!');

      // Generate preview image and upload in the background without blocking activation UX
      setIsGeneratingImage(true);
      (async () => {
        try {
          const fullPassData = {
            ...passData,
            passNumber: resData.passNumber || passData.passNumber,
            sequenceNumber: resData.sequenceNumber || passData.sequenceNumber,
            category: resData.category || passData.category,
            categoryName: resData.categoryName || passData.categoryName,
          };
          const blob = await generatePassImageBlob(fullPassData, resData);
          const dataUrl = URL.createObjectURL(blob);
          setPassImagePreview(dataUrl);

          if (resData.id) {
            await passService.uploadPassImage(resData.id, blob);
          }
        } catch (imgErr) {
          console.warn('Pass image generation warning (non-blocking):', imgErr);
        } finally {
          setIsGeneratingImage(false);
        }
      })();
    } catch (err) {
      console.error('Activation failure:', err);
      // Return to READY_FOR_ACTIVATION so the form remains open and inputs are preserved
      setPageState(PAGE_STATES.READY_FOR_ACTIVATION);

      const errorMsg =
        err.response?.data?.message ||
        err.message ||
        'Failed to activate pass. It may already be activated or expired.';
      setSubmitError(errorMsg);
      toast.error(errorMsg);

      const fieldErrors =
        err.response?.data?.fieldErrors ||
        err.response?.data?.errors ||
        err.fieldErrors ||
        err.errors;

      if (fieldErrors && typeof fieldErrors === 'object') {
        setFormErrors(fieldErrors);
      }
    }
  };

  const formatDate = (iso) => {
    if (!iso) return '';
    try {
      return new Date(iso).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });
    } catch {
      return iso;
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 py-8 sm:py-12 px-4 flex flex-col justify-center items-center">
      <div className="w-full max-w-xl bg-white rounded-2xl shadow-xl border border-gray-100 overflow-hidden">
        {/* Header Banner */}
        <div className="p-6 sm:p-8 text-center relative text-white">
          <img
            src={formBackground}
            alt=""
            className="absolute inset-0 w-full h-full object-cover pointer-events-none"
          />
          <div className="absolute inset-0 bg-black/40" />
          <div className="relative z-10">
            <div className="w-14 h-14 bg-white/10 rounded-2xl flex items-center justify-center mx-auto mb-3 shadow-inner">
              {isAutoActivated ? (
                <Sparkles className="w-8 h-8 text-white" />
              ) : isStudent ? (
                <GraduationCap className="w-8 h-8 text-white" />
              ) : (
                <Ticket className="w-8 h-8 text-white" />
              )}
            </div>
            <h1 className="text-2xl font-bold tracking-tight">
              {isAutoActivated
                ? 'Pass Validated'
                : isStudent
                  ? 'Student Pass Registration'
                  : `${passData?.categoryName || 'Event'} Pass Activation`}
            </h1>
            <p className="text-purple-100/90 text-xs sm:text-sm mt-1 max-w-md mx-auto">
              {isAutoActivated
                ? 'Your event pass is active and ready for gate entry.'
                : isStudent
                  ? 'Complete your verified student registration to link your badge for official event entry.'
                  : 'Link your attendee profile to your official event badge to enable secure gate check-in.'}
            </p>
          </div>
        </div>

        <div className="">
          {/* INITIAL STATE: Manual Token Search */}
          {pageState === PAGE_STATES.INITIAL && (
            <div className="relative space-y-4 p-6 overflow-hidden">
              <img
                src={formBackground}
                alt=""
                className="absolute inset-0 w-full h-full object-cover pointer-events-none"
              />
              <div className="absolute inset-0 bg-black/40" />
              <div className="relative z-10">
                <div className="text-center space-y-1">
                  <h3 className="text-base font-semibold text-white">Scan or Enter Badge Code</h3>
                  <p className="text-xs text-purple-100/90 mb-2">
                    Scan the QR code on your printed physical badge, or enter the pass identifier below.
                  </p>
                </div>

                <form onSubmit={handleManualSearch} className="space-y-2">
                  <label className="text-xs font-semibold text-white block">
                    Pass Identifier or Token
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={inputToken}
                      onChange={(e) => setInputToken(e.target.value)}
                      placeholder="e.g. TEST123-EPXHJ38Y-0001"
                      className="flex-1 px-3.5 py-2.5 border border-white/30 bg-white/10 text-white placeholder-white/50 rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-amber-500 font-mono backdrop-blur-xs"
                    />
                    <button
                      type="submit"
                      className="px-5 py-2.5 bg-amber-800 hover:bg-amber-900 text-white text-xs font-bold rounded-xl shadow-md transition flex items-center gap-1.5"
                    >
                      <Search className="w-4 h-4" /> Verify
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}

          {/* LOADING STATE: Validating Spinner */}
          {pageState === PAGE_STATES.LOADING && (
            <div className="flex flex-col items-center justify-center py-12 text-gray-500 space-y-3">
              <Loader2 className="w-10 h-10 animate-spin text-purple-600" />
              <p className="text-sm font-semibold text-gray-700">Validating pass badge...</p>
              <p className="text-xs text-gray-400">Verifying credential status and event eligibility</p>
            </div>
          )}

          {/* ACTIVATION SUCCESS STATE */}
          {pageState === PAGE_STATES.ACTIVATION_SUCCESS && (
            <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-6 text-center space-y-4 animate-fade-in">
              <div className="w-16 h-16 bg-emerald-100 rounded-full flex items-center justify-center mx-auto text-emerald-600">
                <CheckCircle className="w-10 h-10" />
              </div>
              <div>
                <h2 className="text-2xl font-bold text-gray-900">
                  {isAutoActivated ? 'Pass Validated & Ready!' : 'Pass Activated!'}
                </h2>
                <p className="text-xs text-emerald-700 mt-1">Registration Confirmed</p>
              </div>

              {isAutoActivated ? (
                <p className="text-xs text-emerald-800 font-medium max-w-sm mx-auto">
                  This pass has been auto-activated for entry without personal registration. Present your badge at the gate.
                </p>
              ) : (
                <p className="text-xs text-gray-600 max-w-sm mx-auto">
                  This pass has been registered to <strong className="text-gray-900">{formData.fullName}</strong>. A confirmation has been recorded.
                </p>
              )}

              <div className="bg-white rounded-xl p-4 shadow-xs border border-emerald-100 text-left text-xs space-y-2 max-w-sm mx-auto">
                <div className="flex justify-between items-center border-b pb-1.5">
                  <span className="text-gray-500">Pass Number:</span>
                  <span className="font-mono font-bold text-purple-700 text-sm">
                    {passData?.passNumber || activationResult?.passNumber}
                  </span>
                </div>
                <div className="flex justify-between items-center border-b pb-1.5">
                  <span className="text-gray-500">Pass Category:</span>
                  <span
                    className={`font-semibold px-2 py-0.5 rounded text-[11px] ${isStudent
                      ? 'bg-purple-50 text-purple-700 border border-purple-200'
                      : 'bg-purple-50 text-purple-700 border border-purple-200'
                      }`}
                  >
                    {passData?.categoryCode || passData?.category || 'PASS'}
                  </span>
                </div>
                <div className="flex justify-between items-center border-b pb-1.5">
                  <span className="text-gray-500">Event:</span>
                  <span className="font-semibold text-gray-900">{passData?.eventName}</span>
                </div>
                {passData?.venue && (
                  <div className="flex justify-between items-center border-b pb-1.5">
                    <span className="text-gray-500">Venue:</span>
                    <span className="text-gray-700">{passData.venue}</span>
                  </div>
                )}
                {isStudent && formData.college && (
                  <div className="flex justify-between items-center border-b pb-1.5">
                    <span className="text-gray-500">College:</span>
                    <span className="text-gray-800 font-medium">{formData.college}</span>
                  </div>
                )}
                {passData?.validDays && passData.validDays.length > 0 && (
                  <div className="flex justify-between items-center">
                    <span className="text-gray-500">Valid Days:</span>
                    <span className="text-purple-600 font-semibold">
                      {passData.validDays.map((d) => d.label || `Day ${d.dayNumber}`).join(', ')}
                    </span>
                  </div>
                )}
              </div>

              {/* Pass Image Card Preview */}
              {passImagePreview && (
                <div className="space-y-3 pt-2 text-center max-w-sm mx-auto">
                  <div className="rounded-xl overflow-hidden shadow-md border border-gray-200">
                    <img
                      src={passImagePreview}
                      alt="Activated Event Pass"
                      className="w-full h-auto object-cover"
                    />
                  </div>
                  <div className="flex flex-col sm:flex-row items-center justify-center gap-2">
                    <a
                      href={passImagePreview}
                      download={`EventPass_${passData?.passNumber || activationResult?.passNumber || 'Pass'}.png`}
                      className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold rounded-xl shadow transition"
                    >
                      <Download className="w-4 h-4" /> Download Pass Image
                    </a>
                  </div>
                  <div className="flex items-center justify-center gap-1.5 text-[11px] font-semibold text-emerald-800 bg-emerald-100/70 py-1.5 px-3 rounded-lg border border-emerald-200">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span>Pass image queued for delivery via WhatsApp!</span>
                  </div>
                </div>
              )}

              <p className="text-[11px] text-gray-500 pt-2">
                Present this pass badge to the gatekeeper on event day for entry scan.
              </p>

              {/* <button
                type="button"
                onClick={() => {
                  setPageState(PAGE_STATES.INITIAL);
                  setPassData(null);
                  setInputToken('');
                  autoActivatedRef.current = false;
                  navigate('/activate');
                }}
                className="mt-3 px-4 py-2 bg-slate-100 hover:bg-slate-200 text-gray-700 text-xs font-semibold rounded-lg transition"
              >
                Activate Another Pass
              </button> */}
            </div>
          )}

          {/* ALREADY ACTIVATED TERMINAL STATE */}
          {pageState === PAGE_STATES.ALREADY_ACTIVATED && (
            <div className="relative  p-6 text-center space-y-4 overflow-hidden">
              <img
                src={formBackground}
                alt=""
                className="absolute inset-0 w-full h-full object-cover pointer-events-none"
              />
              <div className="absolute inset-0 bg-black/40" />
              <div className="relative z-10">
                <div className="w-14 h-14 bg-white/10 rounded-full flex items-center justify-center mx-auto text-white">
                  <CheckCircle2 className="w-8 h-8" />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-white mb-2">Pass Already Claimed</h3>
                  <p className="text-xs text-white/90 mt-1 mb-2">
                    {errorMessage || 'This badge has already been activated.'}
                  </p>
                </div>

                {passData && (
                  <div className="bg-white/50 backdrop-blur-xs rounded-xl p-4 border border-white/20 text-left text-xs space-y-2 max-w-sm mx-auto">
                    <div className="flex justify-between">
                      <span className="text-gray-600">Name:</span>
                      <span className="font-mono font-bold text-gray-900">{passData.attendeeName || passData.attendee?.fullName || '—'}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-600">Pass Number:</span>
                      <span className="font-mono font-bold text-gray-900">{passData.passNumber}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-600">Category:</span>
                      <span className="font-semibold text-gray-800">{passData.category}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-600">Event:</span>
                      <span className="font-medium text-gray-800">{passData.eventName}</span>
                    </div>
                  </div>
                )}

                <p className="text-xs text-white/90 max-w-sm mx-auto">
                  If you are the holder of this badge, you do not need to register again. Simply present this badge at the event entrance for entry.
                </p>

                <div>
                  <button
                    type="button"
                    onClick={() => {
                      setPageState(PAGE_STATES.INITIAL);
                      setPassData(null);
                      setInputToken('');
                      navigate('/activate');
                    }}
                    className="text-xs font-semibold text-white hover:text-purple-200 underline"
                  >
                    Scan or enter another pass
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* REVOKED TERMINAL STATE */}
          {pageState === PAGE_STATES.REVOKED && (
            <div className="bg-rose-50 border border-rose-200 rounded-2xl p-6 text-center space-y-4">
              <div className="w-14 h-14 bg-rose-100 rounded-full flex items-center justify-center mx-auto text-rose-600">
                <XCircle className="w-8 h-8" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-rose-950">Pass Revoked</h3>
                <p className="text-xs text-rose-700 mt-1">
                  {errorMessage || 'This pass has been revoked by event administration and cannot be activated.'}
                </p>
              </div>

              {passData && (
                <div className="bg-white rounded-xl p-4 border border-rose-100 text-left text-xs space-y-2 max-w-sm mx-auto">
                  <div className="flex justify-between">
                    <span className="text-gray-500">Pass Number:</span>
                    <span className="font-mono font-bold text-rose-900">{passData.passNumber}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-500">Event:</span>
                    <span className="font-medium text-gray-800">{passData.eventName}</span>
                  </div>
                </div>
              )}

              <p className="text-xs text-rose-800/80 max-w-sm mx-auto">
                This pass badge is no longer valid for entry. Please contact event support for assistance.
              </p>

              <button
                type="button"
                onClick={() => {
                  setPageState(PAGE_STATES.INITIAL);
                  setPassData(null);
                  setInputToken('');
                  navigate('/activate');
                }}
                className="text-xs font-semibold text-rose-600 hover:text-rose-800 underline"
              >
                Scan or enter another pass
              </button>
            </div>
          )}

          {/* INVALID PASS OR GENERAL ERROR TERMINAL STATE */}
          {(pageState === PAGE_STATES.INVALID_PASS || pageState === PAGE_STATES.ERROR) && (
            <div className="bg-rose-50 border border-rose-200 rounded-2xl p-6 text-center space-y-4">
              <div className="w-14 h-14 bg-rose-100 rounded-full flex items-center justify-center mx-auto text-rose-600">
                <AlertCircle className="w-8 h-8" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-rose-950">
                  {pageState === PAGE_STATES.INVALID_PASS ? 'Invalid Pass Badge' : 'Activation Notice'}
                </h3>
                <p className="text-xs text-rose-700 mt-1">
                  {errorMessage || 'The scanned pass code could not be resolved or is not eligible for activation.'}
                </p>
              </div>

              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setPageState(PAGE_STATES.INITIAL);
                    setPassData(null);
                    setInputToken('');
                    navigate('/activate');
                  }}
                  className="px-5 py-2.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-semibold shadow-md transition"
                >
                  Enter Another Code
                </button>
              </div>
            </div>
          )}

          {/* READY_FOR_ACTIVATION & SUBMITTING STATES: SHOW SUMMARY AND REGISTRATION FORM */}
          {(pageState === PAGE_STATES.READY_FOR_ACTIVATION ||
            pageState === PAGE_STATES.SUBMITTING) &&
            passData && (
              <div className="relative -m-6 sm:-m-8 p-6 sm:p-8 overflow-hidden rounded-b-2xl">
                {/* Background Image */}
                <img
                  src={formBackground}
                  alt="Form Background"
                  className="absolute inset-0 w-full h-full object-cover pointer-events-none"
                />

                <div className="relative z-10 space-y-6 animate-fade-in">
                  {/* 1. Pass Status Notice Card */}
                  <div
                    className={`border rounded-xl p-4 space-y-2 bg-white/85 backdrop-blur-xs shadow-sm ${isStudent
                      ? 'border-purple-200/60'
                      : 'border-purple-200/60'
                      }`}
                  >
                    <div className="flex items-center justify-between flex-wrap gap-1">
                      <div className="flex items-center gap-1.5">
                        <span
                          className="px-2 py-0.5 text-white text-[10px] font-black rounded-full uppercase tracking-wider bg-amber-900"
                        >
                          Eligible for Activation
                        </span>
                        <span
                          className="px-2 py-0.5 text-[10px] font-bold rounded border bg-amber-100 text-amber-900 border-amber-300"
                        >
                          {passData.categoryName || passData.categoryCode || passData.category || 'GENERAL'} CATEGORY
                        </span>
                      </div>
                      <span className="font-mono text-xs font-bold text-amber-900 bg-white px-2 py-0.5 rounded border border-amber-200">
                        {passData.passNumber}
                      </span>
                    </div>

                    <h3 className="text-base font-bold text-gray-900">{passData.eventName}</h3>

                    <p className="text-xs text-gray-600 font-medium">
                      {statusNotice || 'Pass is valid and ready for activation.'}
                    </p>

                    <div className="flex flex-wrap gap-3 text-xs text-gray-600 pt-1">
                      {passData.venue && (
                        <div className="flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5 text-amber-900" />
                          <span>{passData.venue}</span>
                        </div>
                      )}
                      {passData.startsAt && (
                        <div className="flex items-center gap-1">
                          <Calendar className="w-3.5 h-3.5 text-amber-900" />
                          <span>{formatDate(passData.startsAt)}</span>
                        </div>
                      )}
                    </div>

                    {passData.validDays && passData.validDays.length > 0 && (
                      <div className="pt-2 border-t border-gray-200/60 text-xs text-gray-600 flex items-center gap-1.5 flex-wrap">
                        <span className="font-medium">Valid Days:</span>
                        {passData.validDays.map((d) => (
                          <span
                            key={d.id}
                            className="bg-white border border-gray-200 text-gray-800 font-semibold px-1.5 py-0.5 rounded text-[10px]"
                          >
                            {d.label || `Day ${d.dayNumber}`}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* 2. Submission Error Notice (if any) */}
                  {submitError && (
                    <div className="bg-rose-50 border border-rose-300 rounded-xl p-3.5 text-xs text-rose-800 flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                      <div>
                        <strong className="block font-semibold">Activation Notice</strong>
                        <span>{submitError}</span>
                      </div>
                    </div>
                  )}

                  {/* 3. Category Registration Form */}
                  <form onSubmit={handleSubmit} className="space-y-4 bg-white/85 backdrop-blur-xs p-5 sm:p-6 rounded-2xl shadow-sm border border-gray-100">
                    {/* Full Name */}
                    <div>
                      <label className="text-xs font-semibold text-gray-700 block mb-1">
                        Full Name <span className="text-rose-500">*</span>
                      </label>
                      <div className="relative">
                        <User className="absolute left-3 top-2.5 w-4 h-4 text-gray-400" />
                        <input
                          type="text"
                          name="fullName"
                          value={formData.fullName}
                          onChange={handleChange}
                          disabled={pageState === PAGE_STATES.SUBMITTING}
                          placeholder={isStudent ? 'e.g. Rahul Sharma' : 'e.g. Alice Smith'}
                          className={`w-full pl-9 pr-3.5 py-2 border rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-2 ${formErrors.fullName
                            ? 'border-rose-400 focus:ring-rose-500 bg-rose-50/20'
                            : 'border-gray-300 focus:ring-amber-500'
                            }`}
                        />
                      </div>
                      {formErrors.fullName && (
                        <span className="text-[11px] text-rose-500 mt-1 block">
                          {formErrors.fullName}
                        </span>
                      )}
                    </div>

                    {/* Email & Mobile Number */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="text-xs font-semibold text-gray-700 block mb-1">
                          Email Address <span className="text-rose-500">*</span>
                        </label>
                        <div className="relative">
                          <Mail className="absolute left-3 top-2.5 w-4 h-4 text-gray-400" />
                          <input
                            type="email"
                            name="email"
                            value={formData.email}
                            onChange={handleChange}
                            disabled={pageState === PAGE_STATES.SUBMITTING}
                            placeholder="you@example.com"
                            className={`w-full pl-9 pr-3.5 py-2 border rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-2 ${formErrors.email
                              ? 'border-rose-400 focus:ring-rose-500 bg-rose-50/20'
                              : 'border-gray-300 focus:ring-amber-500'
                              }`}
                          />
                        </div>
                        {formErrors.email && (
                          <span className="text-[11px] text-rose-500 mt-1 block">
                            {formErrors.email}
                          </span>
                        )}
                      </div>

                      <div>
                        <label className="text-xs font-semibold text-gray-700 block mb-1">
                          Mobile Number <span className="text-rose-500">*</span>
                        </label>
                        <div
                          className={`flex items-center border rounded-xl overflow-hidden focus-within:ring-2 transition-all ${formErrors.mobileNumber
                            ? 'border-rose-400 focus-within:ring-rose-500 bg-rose-50/20'
                            : 'border-gray-300 focus-within:ring-purple-500 bg-white'
                            }`}
                        >
                          <div className="flex items-center gap-1 px-3 py-2 bg-gray-50 border-r border-gray-200 text-gray-700 select-none text-xs sm:text-sm font-semibold shrink-0">
                            <Phone className="w-3.5 h-3.5 text-gray-400" />
                            <span>+91</span>
                          </div>
                          <input
                            type="tel"
                            name="mobileNumber"
                            value={formData.mobileNumber ? formData.mobileNumber.replace(/^\+91/, '') : ''}
                            onChange={handleChange}
                            disabled={pageState === PAGE_STATES.SUBMITTING}
                            placeholder="9876543210"
                            maxLength={10}
                            className="w-full px-3 py-2 text-xs sm:text-sm bg-transparent focus:outline-none"
                          />
                        </div>
                        {formErrors.mobileNumber && (
                          <span className="text-[11px] text-rose-500 mt-1 block">
                            {formErrors.mobileNumber}
                          </span>
                        )}

                        {/* WhatsApp OTP Verification Widget */}
                        {otpRequired && (
                          <div className="mt-2.5">
                            {!otpSent && !otpVerified && (
                              <div className="p-3 bg-emerald-50/80 border border-emerald-200 rounded-xl flex items-center justify-between gap-3 text-xs">
                                <div className="flex items-center gap-2 text-emerald-900 font-medium">
                                  <MessageSquare className="w-4 h-4 text-emerald-600 shrink-0" />
                                  <span>WhatsApp phone verification required</span>
                                </div>
                                <button
                                  type="button"
                                  onClick={handleSendOtp}
                                  disabled={sendingOtp || !formData.mobileNumber.trim()}
                                  className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold transition shadow-xs disabled:opacity-50 flex items-center gap-1.5 shrink-0"
                                >
                                  {sendingOtp ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                                  <span>Send OTP</span>
                                </button>
                              </div>
                            )}

                            {otpSent && !otpVerified && (
                              <div className="p-3.5 bg-emerald-50/90 border border-emerald-300 rounded-xl space-y-2.5 text-xs">
                                <div className="flex items-center justify-between">
                                  <div className="flex items-center gap-1.5 font-bold text-emerald-900">
                                    <MessageSquare className="w-4 h-4 text-emerald-600" />
                                    <span>Enter WhatsApp Verification Code</span>
                                  </div>
                                  <span className="text-[10px] text-emerald-700 font-mono">10 min expiry</span>
                                </div>
                                <p className="text-[11px] text-emerald-700">
                                  6-digit verification code sent to <strong className="font-mono">{formData.mobileNumber}</strong>.
                                </p>
                                <div className="flex items-center gap-2 flex-wrap">
                                  <input
                                    type="text"
                                    maxLength={6}
                                    placeholder="000000"
                                    value={otpCode}
                                    onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                                    className="w-32 px-3 py-1.5 text-center font-mono font-bold tracking-widest text-base border border-emerald-300 rounded-lg bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                                  />
                                  <button
                                    type="button"
                                    onClick={handleVerifyOtp}
                                    disabled={verifyingOtp || otpCode.length !== 6}
                                    className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold transition shadow-xs disabled:opacity-50 flex items-center gap-1.5"
                                  >
                                    {verifyingOtp ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                                    <span>Verify</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={handleSendOtp}
                                    disabled={sendingOtp || otpTimer > 0}
                                    className="px-2.5 py-1.5 border border-emerald-200 text-emerald-800 hover:bg-emerald-100 rounded-lg font-semibold text-[11px] transition disabled:opacity-50 ml-auto"
                                  >
                                    {otpTimer > 0 ? `Resend (${otpTimer}s)` : 'Resend OTP'}
                                  </button>
                                </div>
                              </div>
                            )}

                            {otpVerified && (
                              <div className="p-2.5 bg-emerald-50 border border-emerald-300 rounded-xl flex items-center gap-2 text-xs text-emerald-800 font-bold">
                                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                                <span>WhatsApp Verified ({formData.mobileNumber})</span>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Custom Dynamic Form Fields (if published schema exists) */}
                    {hasCustomSchema ? (
                      <div className="space-y-4 pt-2 border-t border-gray-100">
                        <div className="text-xs font-bold text-gray-700 uppercase tracking-wider">
                          Additional Information
                        </div>
                        {passData.formSchema.fields
                          .filter((f) => {
                            if (f.visible === false) return false;
                            const key = (f.fieldKey || '').toLowerCase();
                            return !['fullname', 'name', 'email', 'mobilenumber', 'phone', 'contactnumber'].includes(key);
                          })
                          .map((field) => (
                            <div key={field.fieldKey} className="space-y-1">
                              <label className="text-xs font-semibold text-gray-700 block">
                                {field.label} {field.required && <span className="text-rose-500">*</span>}
                              </label>

                              {['TEXT', 'EMAIL', 'PHONE', 'NUMBER'].includes(field.fieldType) ? (
                                <input
                                  type={
                                    field.fieldType === 'NUMBER'
                                      ? 'number'
                                      : field.fieldType === 'EMAIL'
                                        ? 'email'
                                        : 'text'
                                  }
                                  placeholder={field.placeholder || ''}
                                  value={dynamicAnswers[field.fieldKey] || ''}
                                  onChange={(e) => {
                                    setDynamicAnswers({
                                      ...dynamicAnswers,
                                      [field.fieldKey]: e.target.value,
                                    });
                                    if (formErrors[field.fieldKey]) {
                                      setFormErrors({ ...formErrors, [field.fieldKey]: null });
                                    }
                                  }}
                                  disabled={pageState === PAGE_STATES.SUBMITTING}
                                  className={`w-full px-3.5 py-2 border rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-2 ${formErrors[field.fieldKey]
                                    ? 'border-rose-400 focus:ring-rose-500 bg-rose-50/20'
                                    : 'border-gray-300 focus:ring-amber-500'
                                    }`}
                                />
                              ) : field.fieldType === 'TEXTAREA' ? (
                                <textarea
                                  rows="3"
                                  placeholder={field.placeholder || ''}
                                  value={dynamicAnswers[field.fieldKey] || ''}
                                  onChange={(e) => {
                                    setDynamicAnswers({
                                      ...dynamicAnswers,
                                      [field.fieldKey]: e.target.value,
                                    });
                                    if (formErrors[field.fieldKey]) {
                                      setFormErrors({ ...formErrors, [field.fieldKey]: null });
                                    }
                                  }}
                                  disabled={pageState === PAGE_STATES.SUBMITTING}
                                  className={`w-full px-3.5 py-2 border rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-2 ${formErrors[field.fieldKey]
                                    ? 'border-rose-400 focus:ring-rose-500 bg-rose-50/20'
                                    : 'border-gray-300 focus:ring-amber-500'
                                    }`}
                                />
                              ) : field.fieldType === 'SELECT' ? (
                                <select
                                  value={dynamicAnswers[field.fieldKey] || ''}
                                  onChange={(e) => {
                                    setDynamicAnswers({
                                      ...dynamicAnswers,
                                      [field.fieldKey]: e.target.value,
                                    });
                                    if (formErrors[field.fieldKey]) {
                                      setFormErrors({ ...formErrors, [field.fieldKey]: null });
                                    }
                                  }}
                                  disabled={pageState === PAGE_STATES.SUBMITTING}
                                  className={`w-full px-3.5 py-2 border rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-2 ${formErrors[field.fieldKey]
                                    ? 'border-rose-400 focus:ring-rose-500 bg-rose-50/20'
                                    : 'border-gray-300 focus:ring-amber-500'
                                    }`}
                                >
                                  <option value="">{field.placeholder || '-- Select an option --'}</option>
                                  {field.options?.map((opt, oIdx) => (
                                    <option key={oIdx} value={opt}>
                                      {opt}
                                    </option>
                                  ))}
                                </select>
                              ) : field.fieldType === 'RADIO' ? (
                                <div className="space-y-1.5 pt-1">
                                  {field.options?.map((opt, oIdx) => (
                                    <label
                                      key={oIdx}
                                      className="flex items-center gap-2 text-xs text-gray-700 cursor-pointer"
                                    >
                                      <input
                                        type="radio"
                                        name={field.fieldKey}
                                        value={opt}
                                        checked={dynamicAnswers[field.fieldKey] === opt}
                                        onChange={(e) => {
                                          setDynamicAnswers({
                                            ...dynamicAnswers,
                                            [field.fieldKey]: e.target.value,
                                          });
                                          if (formErrors[field.fieldKey]) {
                                            setFormErrors({ ...formErrors, [field.fieldKey]: null });
                                          }
                                        }}
                                        className="text-amber-700 focus:ring-amber-500"
                                      />
                                      <span>{opt}</span>
                                    </label>
                                  ))}
                                </div>
                              ) : field.fieldType === 'CHECKBOX' ? (
                                <label className="flex items-center gap-2 text-xs text-gray-700 cursor-pointer pt-1">
                                  <input
                                    type="checkbox"
                                    checked={!!dynamicAnswers[field.fieldKey]}
                                    onChange={(e) => {
                                      setDynamicAnswers({
                                        ...dynamicAnswers,
                                        [field.fieldKey]: e.target.checked,
                                      });
                                      if (formErrors[field.fieldKey]) {
                                        setFormErrors({ ...formErrors, [field.fieldKey]: null });
                                      }
                                    }}
                                    className="rounded text-amber-700 focus:ring-amber-500"
                                  />
                                  <span>{field.placeholder || field.label}</span>
                                </label>
                              ) : null}

                              {field.helpText && (
                                <p className="text-[11px] text-gray-400">{field.helpText}</p>
                              )}

                              {formErrors[field.fieldKey] && (
                                <span className="text-[11px] text-rose-500 mt-1 block">
                                  {formErrors[field.fieldKey]}
                                </span>
                              )}
                            </div>
                          ))}
                      </div>
                    ) : isStudent ? (
                      <>
                        {/* Default Student: College & Course */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div>
                            <label className="text-xs font-semibold text-gray-700 block mb-1">
                              College / Institution <span className="text-rose-500">*</span>
                            </label>
                            <div className="relative">
                              <School className="absolute left-3 top-2.5 w-4 h-4 text-gray-400" />
                              <input
                                type="text"
                                name="college"
                                value={formData.college}
                                onChange={handleChange}
                                disabled={pageState === PAGE_STATES.SUBMITTING}
                                placeholder="e.g. Delhi University / MIT"
                                className={`w-full pl-9 pr-3.5 py-2 border rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-2 ${formErrors.college
                                  ? 'border-rose-400 focus:ring-rose-500 bg-rose-50/20'
                                  : 'border-gray-300 focus:ring-blue-500'
                                  }`}
                              />
                            </div>
                            {formErrors.college && (
                              <span className="text-[11px] text-rose-500 mt-1 block">
                                {formErrors.college}
                              </span>
                            )}
                          </div>

                          <div>
                            <label className="text-xs font-semibold text-gray-700 block mb-1">
                              Course / Program <span className="text-rose-500">*</span>
                            </label>
                            <div className="relative">
                              <BookOpen className="absolute left-3 top-2.5 w-4 h-4 text-gray-400" />
                              <input
                                type="text"
                                name="course"
                                value={formData.course}
                                onChange={handleChange}
                                disabled={pageState === PAGE_STATES.SUBMITTING}
                                placeholder="e.g. B.Tech Computer Science"
                                className={`w-full pl-9 pr-3.5 py-2 border rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-2 ${formErrors.course
                                  ? 'border-rose-400 focus:ring-rose-500 bg-rose-50/20'
                                  : 'border-gray-300 focus:ring-blue-500'
                                  }`}
                              />
                            </div>
                            {formErrors.course && (
                              <span className="text-[11px] text-rose-500 mt-1 block">
                                {formErrors.course}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Student Optional Fields: Year/Sem & Student ID */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div>
                            <label className="text-xs font-semibold text-gray-700 block mb-1">
                              Year / Semester <span className="text-gray-400 text-[10px] font-normal">(Optional)</span>
                            </label>
                            <input
                              type="text"
                              name="yearSemester"
                              value={formData.yearSemester}
                              onChange={handleChange}
                              disabled={pageState === PAGE_STATES.SUBMITTING}
                              placeholder="e.g. 3rd Year / 6th Sem"
                              className="w-full px-3.5 py-2 border border-gray-300 rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                            />
                          </div>

                          <div>
                            <label className="text-xs font-semibold text-gray-700 block mb-1">
                              Student ID / Roll No <span className="text-gray-400 text-[10px] font-normal">(Optional)</span>
                            </label>
                            <div className="relative">
                              <Hash className="absolute left-3 top-2.5 w-4 h-4 text-gray-400" />
                              <input
                                type="text"
                                name="studentId"
                                value={formData.studentId}
                                onChange={handleChange}
                                disabled={pageState === PAGE_STATES.SUBMITTING}
                                placeholder="e.g. CS2024-042"
                                className="w-full pl-9 pr-3.5 py-2 border border-gray-300 rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 font-mono"
                              />
                            </div>
                          </div>
                        </div>
                      </>
                    ) : (
                      <>
                        {/* Default OTHER Category: Organization & Designation */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div>
                            <label className="text-xs font-semibold text-gray-700 block mb-1">
                              Organization / Company <span className="text-gray-400 text-[10px] font-normal">(Optional)</span>
                            </label>
                            <div className="relative">
                              <Building className="absolute left-3 top-2.5 w-4 h-4 text-gray-400" />
                              <input
                                type="text"
                                name="organization"
                                value={formData.organization}
                                onChange={handleChange}
                                disabled={pageState === PAGE_STATES.SUBMITTING}
                                placeholder="e.g. Acme Innovations"
                                className="w-full pl-9 pr-3.5 py-2 border border-gray-300 rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-amber-500"
                              />
                            </div>
                          </div>

                          <div>
                            <label className="text-xs font-semibold text-gray-700 block mb-1">
                              Designation / Role <span className="text-gray-400 text-[10px] font-normal">(Optional)</span>
                            </label>
                            <div className="relative">
                              <Briefcase className="absolute left-3 top-2.5 w-4 h-4 text-gray-400" />
                              <input
                                type="text"
                                name="designation"
                                value={formData.designation}
                                onChange={handleChange}
                                disabled={pageState === PAGE_STATES.SUBMITTING}
                                placeholder="e.g. Senior Architect"
                                className="w-full pl-9 pr-3.5 py-2 border border-gray-300 rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-amber-500"
                              />
                            </div>
                          </div>
                        </div>
                      </>
                    )}

                    {/* Submission Button */}
                    <div className="pt-2">
                      <button
                        type="submit"
                        disabled={pageState === PAGE_STATES.SUBMITTING}
                        className="w-full py-3 sm:py-3.5 text-white rounded-xl font-bold text-sm sm:text-base shadow-md transition flex items-center justify-center gap-2 disabled:opacity-50 bg-amber-900 hover:bg-amber-950 focus:ring-2 focus:ring-amber-500"
                      >
                        {pageState === PAGE_STATES.SUBMITTING ? (
                          <>
                            <Loader2 className="w-5 h-5 animate-spin" />
                            <span>Activating My Pass...</span>
                          </>
                        ) : (
                          <>
                            {isStudent ? (
                              <GraduationCap className="w-5 h-5" />
                            ) : (
                              <Ticket className="w-5 h-5" />
                            )}
                            <span>Activate My Pass</span>
                          </>
                        )}
                      </button>
                    </div>

                    <p className="text-[11px] text-center text-gray-400">
                      By clicking Activate My Pass, this physical event badge will be permanently linked to your profile.
                    </p>
                  </form>
                </div>
              </div>
            )}
        </div>
      </div>
    </div>
  );
};

export default ActivatePass;
