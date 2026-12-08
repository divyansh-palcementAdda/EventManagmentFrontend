import axiosInstance from '../axiosInstance/axios.jsx';
import API_ROUTES from '../All-Api-Routes/apiroutes.js';

export const checkinService = {
  // Lightweight pass verification without mutating state
  verifyPass: async (rawToken, eventId, eventDayId = null, passId = null, signal = undefined) => {
    try {
      const payload = { eventId };
      if (rawToken) payload.rawToken = rawToken;
      if (passId) payload.passId = passId;
      if (eventDayId) payload.eventDayId = eventDayId;

      const response = await axiosInstance.post(API_ROUTES.CHECKIN.VERIFY, payload, { signal });
      return response.data;
    } catch (error) {
      if (error.name === 'CanceledError' || error.code === 'ERR_CANCELED') {
        throw error;
      }
      throw error.response?.data || error;
    }
  },

  // Idempotent check-in confirmation endpoint
  confirmCheckin: async ({
    rawToken,
    passId = null,
    eventId,
    eventDayId = null,
    idempotencyKey = null,
    deviceId = null,
    operationId = null,
    scannedAt = null,
    goodiesProvided = false,
    requestId = null,
  }) => {
    try {
      const payload = {
        eventId,
        goodiesProvided: Boolean(goodiesProvided),
      };
      if (rawToken) payload.rawToken = rawToken;
      if (passId) payload.passId = passId;
      if (eventDayId) payload.eventDayId = eventDayId;
      if (idempotencyKey) payload.idempotencyKey = idempotencyKey;
      if (deviceId) payload.deviceId = deviceId;
      if (operationId) payload.operationId = operationId;
      if (scannedAt) payload.scannedAt = scannedAt;
      if (requestId) payload.requestId = requestId;

      const headers = {};
      if (idempotencyKey) {
        headers['X-Idempotency-Key'] = idempotencyKey;
      }

      const response = await axiosInstance.post(API_ROUTES.CHECKIN.CONFIRM, payload, { headers });
      return response.data;
    } catch (error) {
      throw error.response?.data || error;
    }
  },

  // Legacy-compatible wrapper delegating to idempotent check-in
  scanCheckin: async (rawToken, eventId, eventDayId = null, requestId = null, goodiesProvided = false, idempotencyKey = null) => {
    return checkinService.confirmCheckin({
      rawToken,
      eventId,
      eventDayId,
      requestId,
      idempotencyKey: idempotencyKey || requestId,
      goodiesProvided,
    });
  },

  // Lightweight check to see whether cached event manifest is up to date
  getEventManifestStatus: async (eventId) => {
    try {
      const url = API_ROUTES.CHECKIN.MANIFEST_STATUS.replace(':eventId', eventId);
      const response = await axiosInstance.get(url);
      return response.data;
    } catch (error) {
      throw error.response?.data || error;
    }
  },

  // Paginated offline verification manifest download (supports incremental refresh via `since`)
  getEventManifest: async (eventId, { page = 0, size = 1000, since = null } = {}) => {
    try {
      const url = API_ROUTES.CHECKIN.MANIFEST.replace(':eventId', eventId);
      const params = { page, size };
      if (since) params.since = since;
      const response = await axiosInstance.get(url, { params });
      return response.data;
    } catch (error) {
      throw error.response?.data || error;
    }
  },

  // Batch synchronization of offline-queued check-in operations
  syncCheckinBatch: async (eventId, deviceId, operations) => {
    try {
      const response = await axiosInstance.post(API_ROUTES.CHECKIN.SYNC, {
        eventId,
        deviceId,
        operations,
      });
      return response.data;
    } catch (error) {
      throw error.response?.data || error;
    }
  },

  // Fetch check-in and goodies distribution statistics for an event
  getCheckinStats: async (eventId, eventDayId = null) => {
    try {
      const params = { eventId };
      if (eventDayId) params.eventDayId = eventDayId;
      const response = await axiosInstance.get(`${API_ROUTES.CHECKIN.SCAN}/stats`, { params });
      return response.data;
    } catch (error) {
      throw error.response?.data || error;
    }
  },

  // Authorized correction of goodies status for a specific check-in record
  updateGoodiesStatus: async (checkInId, goodiesProvided) => {
    try {
      const response = await axiosInstance.patch(`${API_ROUTES.CHECKIN.SCAN}/${checkInId}/goodies`, null, {
        params: { goodiesProvided },
      });
      return response.data;
    } catch (error) {
      throw error.response?.data || error;
    }
  },

  // Fetch deduplicated unique attendee goodies report for an event
  getGoodiesReport: async (eventId) => {
    try {
      const response = await axiosInstance.get(API_ROUTES.CHECKIN.GOODIES_REPORT, { params: { eventId } });
      return response.data;
    } catch (error) {
      throw error.response?.data || error;
    }
  },
};

export default checkinService;
