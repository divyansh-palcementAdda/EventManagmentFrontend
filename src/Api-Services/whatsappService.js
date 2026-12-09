import axiosInstance from '../axiosInstance/axios.jsx';
import API_ROUTES from '../All-Api-Routes/apiroutes.js';

export const whatsappService = {
  // Get master settings, independent feature toggles, and template mappings
  getSettings: async () => {
    try {
      const response = await axiosInstance.get(API_ROUTES.WHATSAPP.SETTINGS);
      return response.data;
    } catch (error) {
      throw error.response?.data || error;
    }
  },

  // Update master settings and independent feature toggles
  updateSettings: async (settingsData) => {
    try {
      const response = await axiosInstance.put(API_ROUTES.WHATSAPP.UPDATE_SETTINGS, settingsData);
      return response.data;
    } catch (error) {
      throw error.response?.data || error;
    }
  },

  // Test Botsense API connection & retrieve connected WhatsApp numbers
  testConnection: async () => {
    try {
      const response = await axiosInstance.post(API_ROUTES.WHATSAPP.TEST_CONNECTION);
      return response.data;
    } catch (error) {
      throw error.response?.data || error;
    }
  },

  // Retrieve approved templates from Botsense for admin mapping
  getTemplates: async () => {
    try {
      const response = await axiosInstance.get(API_ROUTES.WHATSAPP.TEMPLATES);
      return response.data;
    } catch (error) {
      throw error.response?.data || error;
    }
  },

  // List and filter outbound WhatsApp message logs
  getLogs: async (params = {}) => {
    try {
      const response = await axiosInstance.get(API_ROUTES.WHATSAPP.LOGS, { params });
      return response.data;
    } catch (error) {
      throw error.response?.data || error;
    }
  },

  // Public OTP status check for event
  getOtpStatus: async (eventId = null) => {
    try {
      const params = eventId ? { eventId } : {};
      const response = await axiosInstance.get(API_ROUTES.WHATSAPP.OTP_STATUS, { params });
      return response.data;
    } catch (error) {
      throw error.response?.data || error;
    }
  },

  // Public send OTP to attendee's WhatsApp number
  sendOtp: async (data) => {
    try {
      const response = await axiosInstance.post(API_ROUTES.WHATSAPP.OTP_SEND, data);
      return response.data;
    } catch (error) {
      throw error.response?.data || error;
    }
  },

  // Public verify OTP and retrieve verificationToken
  verifyOtp: async (data) => {
    try {
      const response = await axiosInstance.post(API_ROUTES.WHATSAPP.OTP_VERIFY, data);
      return response.data;
    } catch (error) {
      throw error.response?.data || error;
    }
  },

  // Safely re-queue failed outbox messages for delivery
  retryFailedMessages: async () => {
    try {
      const response = await axiosInstance.post(API_ROUTES.WHATSAPP.RETRY_FAILED);
      return response.data;
    } catch (error) {
      throw error.response?.data || error;
    }
  },

  // List WhatsApp outbox items with state, attempts, timeout status
  getOutbox: async (params = {}) => {
    try {
      const response = await axiosInstance.get(API_ROUTES.WHATSAPP.OUTBOX, { params });
      return response.data;
    } catch (error) {
      throw error.response?.data || error;
    }
  },

  // Manually resend an ambiguous or failed outbox message (requires operator confirmation)
  manualResend: async (outboxId) => {
    try {
      const response = await axiosInstance.post(API_ROUTES.WHATSAPP.MANUAL_RESEND(outboxId));
      return response.data;
    } catch (error) {
      throw error.response?.data || error;
    }
  },

  // Trigger reconciliation check for an outbox message
  reconcileOutbox: async (outboxId) => {
    try {
      const response = await axiosInstance.post(API_ROUTES.WHATSAPP.RECONCILE(outboxId));
      return response.data;
    } catch (error) {
      throw error.response?.data || error;
    }
  },

  // Directly send or resend an approved WhatsApp template via Botsense API
  sendTemplateMessage: async (payload) => {
    try {
      const response = await axiosInstance.post(API_ROUTES.WHATSAPP.SEND_TEMPLATE, payload);
      return response.data;
    } catch (error) {
      throw error.response?.data || error;
    }
  },

  // List 1-hour delayed participation certificate delivery jobs
  getCertificateJobs: async (params = {}) => {
    try {
      const response = await axiosInstance.get(API_ROUTES.WHATSAPP.CERTIFICATES, { params });
      return response.data;
    } catch (error) {
      throw error.response?.data || error;
    }
  },

  // Manually resend incomplete/failed participation certificate delivery channels
  resendCertificateJob: async (jobId, includeWhatsAppIfUnknown = false) => {
    try {
      const response = await axiosInstance.post(
        API_ROUTES.WHATSAPP.CERTIFICATE_RESEND(jobId),
        null,
        { params: { includeWhatsAppIfUnknown } }
      );
      return response.data;
    } catch (error) {
      throw error.response?.data || error;
    }
  },

  // Download generated participation certificate PDF (authenticated)
  downloadCertificatePdf: async (passId) => {
    try {
      const response = await axiosInstance.get(API_ROUTES.CERTIFICATES.DOWNLOAD(passId), {
        responseType: 'blob',
      });
      return response.data;
    } catch (error) {
      throw error.response?.data || error;
    }
  },

  // === CAMPAIGN SCHEDULER, BULK SENDER, TEMPLATE CONFIG & TESTING ===

  getCampaignOverview: async (eventId = null) => {
    try {
      const params = eventId ? { eventId } : {};
      const response = await axiosInstance.get(API_ROUTES.WHATSAPP.CAMPAIGN_OVERVIEW, { params });
      return response.data;
    } catch (error) {
      throw error.response?.data || error;
    }
  },

  getCampaignTemplates: async () => {
    try {
      const response = await axiosInstance.get(API_ROUTES.WHATSAPP.CAMPAIGN_TEMPLATES);
      return response.data;
    } catch (error) {
      throw error.response?.data || error;
    }
  },

  updateCampaignTemplateConfig: async (id, payload) => {
    try {
      const response = await axiosInstance.put(API_ROUTES.WHATSAPP.CAMPAIGN_TEMPLATE_UPDATE(id), payload);
      return response.data;
    } catch (error) {
      throw error.response?.data || error;
    }
  },

  getEventSchedules: async (eventId) => {
    try {
      const response = await axiosInstance.get(API_ROUTES.WHATSAPP.CAMPAIGN_SCHEDULES(eventId));
      return response.data;
    } catch (error) {
      throw error.response?.data || error;
    }
  },

  updateEventSchedule: async (eventId, payload) => {
    try {
      const response = await axiosInstance.put(API_ROUTES.WHATSAPP.CAMPAIGN_SCHEDULES(eventId), payload);
      return response.data;
    } catch (error) {
      throw error.response?.data || error;
    }
  },

  evaluateEventSchedule: async (eventId, scheduleId) => {
    try {
      const response = await axiosInstance.post(API_ROUTES.WHATSAPP.CAMPAIGN_SCHEDULE_EVALUATE(eventId, scheduleId));
      return response.data;
    } catch (error) {
      throw error.response?.data || error;
    }
  },

  previewBulkRecipients: async (filter, page = 0, size = 15) => {
    try {
      const response = await axiosInstance.post(API_ROUTES.WHATSAPP.CAMPAIGN_BULK_PREVIEW, filter, {
        params: { page, size },
      });
      return response.data;
    } catch (error) {
      throw error.response?.data || error;
    }
  },

  startBulkCampaign: async (payload) => {
    try {
      const response = await axiosInstance.post(API_ROUTES.WHATSAPP.CAMPAIGN_BULK_START, payload);
      return response.data;
    } catch (error) {
      throw error.response?.data || error;
    }
  },

  listCampaigns: async (params = {}) => {
    try {
      const response = await axiosInstance.get(API_ROUTES.WHATSAPP.CAMPAIGNS_LIST, { params });
      return response.data;
    } catch (error) {
      throw error.response?.data || error;
    }
  },

  retryFailedCampaign: async (campaignId) => {
    try {
      const response = await axiosInstance.post(API_ROUTES.WHATSAPP.CAMPAIGN_RETRY_FAILED(campaignId));
      return response.data;
    } catch (error) {
      throw error.response?.data || error;
    }
  },

  exportCampaignCsv: async (campaignId) => {
    try {
      const response = await axiosInstance.get(API_ROUTES.WHATSAPP.CAMPAIGN_EXPORT(campaignId), {
        responseType: 'blob',
      });
      return response.data;
    } catch (error) {
      throw error.response?.data || error;
    }
  },

  listCampaignDeliveries: async (params = {}) => {
    try {
      const response = await axiosInstance.get(API_ROUTES.WHATSAPP.CAMPAIGN_DELIVERIES, { params });
      return response.data;
    } catch (error) {
      throw error.response?.data || error;
    }
  },

  reconcileCampaignDelivery: async (deliveryId) => {
    try {
      const response = await axiosInstance.post(API_ROUTES.WHATSAPP.CAMPAIGN_DELIVERY_RECONCILE(deliveryId));
      return response.data;
    } catch (error) {
      throw error.response?.data || error;
    }
  },

  inspectProviderMessageStatus: async (providerMessageId) => {
    try {
      const response = await axiosInstance.get(API_ROUTES.WHATSAPP.CAMPAIGN_MESSAGE_STATUS(providerMessageId));
      return response.data;
    } catch (error) {
      throw error.response?.data || error;
    }
  },

  previewTemplateTest: async (payload) => {
    try {
      const response = await axiosInstance.post(API_ROUTES.WHATSAPP.CAMPAIGN_TEMPLATE_TEST_PREVIEW, payload);
      return response.data;
    } catch (error) {
      throw error.response?.data || error;
    }
  },

  sendTemplateTest: async (payload) => {
    try {
      const response = await axiosInstance.post(API_ROUTES.WHATSAPP.CAMPAIGN_TEMPLATE_TEST_SEND, payload);
      return response.data;
    } catch (error) {
      throw error.response?.data || error;
    }
  },

  getCampaignAuditLogs: async (params = {}) => {
    try {
      const response = await axiosInstance.get(API_ROUTES.WHATSAPP.CAMPAIGN_AUDIT_LOGS, { params });
      return response.data;
    } catch (error) {
      throw error.response?.data || error;
    }
  },
};

export default whatsappService;
