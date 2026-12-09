// API Endpoints Configuration
const API_ROUTES = {
  // Authentication Endpoints
  AUTH: {
    LOGIN: '/auth/login',
    REFRESH_TOKEN: '/auth/refresh',
    ME: '/auth/me',
    LOGOUT: '/auth/logout',
    CHANGE_PASSWORD: '/auth/change-password',
  },

  // User Management Endpoints
  USERS: {
    LIST: '/users',
    CREATE: '/users',
    VIEW: '/users/:id',
    UPDATE: '/users/:id',
    UPDATE_STATUS: '/users/:id/status',
    ROLES: '/users/:id/roles',
    REMOVE_ROLE: '/users/:id/roles/:roleId',
    PASSWORD: '/users/:id/password',
    DELETE: '/users/:id',
  },

  // Role Management Endpoints
  ROLES: {
    LIST: '/roles',
    ALL: '/roles/all',
    CREATE: '/roles',
    VIEW: '/roles/:id',
    UPDATE: '/roles/:id',
    DELETE: '/roles/:id',
    PERMISSIONS: '/roles/:id/permissions',
    REMOVE_PERMISSION: '/roles/:id/permissions/:permissionId',
    USERS: '/roles/:id/users',
  },

  // Permission Management Endpoints
  PERMISSIONS: {
    LIST: '/permissions',
    ALL: '/permissions/all',
    RESOURCES: '/permissions/resources',
    CREATE: '/permissions',
    VIEW: '/permissions/:id',
    UPDATE: '/permissions/:id',
  },

  // Attendee Management Endpoints
  ATTENDEES: {
    LIST: '/attendees',
    CREATE: '/attendees',
    VIEW: '/attendees/:id',
    UPDATE: '/attendees/:id',
    DELETE: '/attendees/:id',
    STATS: '/attendees/stats',
    EXPORT: '/attendees/export',
  },

  // Event Management Endpoints
  EVENTS: {
    LIST: '/events',
    CREATE: '/events',
    VIEW: '/events/:id',
    UPDATE: '/events/:id',
    UPDATE_STATUS: '/events/:id/status',
    DELETE: '/events/:id',
    DAYS: '/events/:id/days',
    DASHBOARD_STATS: '/events/dashboard-stats',
    GATEKEEPERS: '/events/:id/gatekeepers',
    ASSIGN_GATEKEEPER: '/events/:id/gatekeepers',
    REMOVE_GATEKEEPER: '/events/:id/gatekeepers/:userId',
    ELIGIBLE_GATEKEEPERS: '/events/:id/gatekeepers/eligible',
    CREATE_AND_ASSIGN_GATEKEEPER: '/events/:id/gatekeepers/create-and-assign',
  },

  // Pass Management Endpoints
  PASSES: {
    LIST_BY_EVENT: '/passes/event/:eventId',
    GENERATE: '/passes/generate',
    VALIDATE: '/passes/validate',
    ACTIVATE: '/passes/activate',
    AUTO_ACTIVATE: '/passes/auto-activate',
    VIEW: '/passes/:id',
    REVOKE: '/passes/:id/revoke',
    STATS: '/passes/event/:eventId/stats',
    EXPORT: '/passes/event/:eventId/export',
    TEMPLATE: '/passes/bulk-activation/template',
    BULK_PREVIEW: '/passes/event/:eventId/bulk-activation/preview',
    BULK_CONFIRM: '/passes/event/:eventId/bulk-activation/confirm',
    VALIDITY: '/passes/event/:eventId/validity',
    SINGLE_VALIDITY: '/passes/:id/validity',
  },

  // Check-in Management Endpoints
  CHECKIN: {
    SCAN: '/checkin',
    VERIFY: '/checkin/verify',
    CONFIRM: '/checkin/confirm',
    SYNC: '/checkin/sync',
    MANIFEST: '/checkin/events/:eventId/manifest',
    MANIFEST_STATUS: '/checkin/events/:eventId/manifest/status',
    GOODIES_REPORT: '/checkin/goodies/report',
  },

  // Pass Allotments Endpoints
  ALLOTMENTS: {
    SUMMARY: (eventId) => `/events/${eventId}/pass-allotments`,
    SEQUENCES: (eventId) => `/events/${eventId}/pass-allotments/sequences`,
    SEQUENCE_SUMMARY: (eventId) => `/events/${eventId}/pass-allotments/sequence-summary`,
    CREATE: (eventId) => `/events/${eventId}/pass-allotments`,
    ANALYTICS: (eventId) => `/events/${eventId}/pass-allotments/analytics`,
  },

  // Pass Categories
  PASS_CATEGORIES: {
    LIST: '/pass-categories',
    CREATE: '/pass-categories',
    VIEW: '/pass-categories/:id',
    UPDATE: '/pass-categories/:id',
    TOGGLE_ACTIVE: '/pass-categories/:id/toggle-active',
    AVAILABLE_FOR_EVENT: '/pass-categories/available-for-event/:eventId',
  },

  // Event Categories & Policies
  EVENT_CATEGORIES: {
    LIST: '/events/:eventId/categories',
    CONFIGURE: '/events/:eventId/categories',
    VIEW: '/events/:eventId/categories/:eventCategoryId',
    UPDATE_POLICY: '/events/:eventId/categories/:eventCategoryId',
    TOGGLE_ACTIVE: '/events/:eventId/categories/:eventCategoryId/toggle-active',
  },

  // Dynamic Form Builder
  FORM_BUILDER: {
    DRAFT: '/event-categories/:eventCategoryId/form/draft',
    DELETE_FIELD: '/event-categories/:eventCategoryId/form/fields/:fieldConfigId',
    PUBLISH: '/event-categories/:eventCategoryId/form/publish',
    PUBLISHED: '/event-categories/:eventCategoryId/form/published',
    HISTORY: '/event-categories/:eventCategoryId/form/history',
  },

  // Walk-in Admission
  WALKIN: {
    CATEGORIES: '/walkin/categories',
    ADMIT: '/walkin/admit',
  },

  // WhatsApp Integration (Botsense)
  WHATSAPP: {
    SETTINGS: '/whatsapp/settings',
    UPDATE_SETTINGS: '/whatsapp/settings',
    TEST_CONNECTION: '/whatsapp/test-connection',
    TEMPLATES: '/whatsapp/templates',
    LOGS: '/whatsapp/logs',
    OTP_STATUS: '/whatsapp/otp/status',
    OTP_SEND: '/whatsapp/otp/send',
    OTP_VERIFY: '/whatsapp/otp/verify',
    RETRY_FAILED: '/whatsapp/outbox/retry-failed',
    OUTBOX: '/whatsapp/outbox',
    MANUAL_RESEND: (id) => `/whatsapp/outbox/${id}/manual-resend`,
    RECONCILE: (id) => `/whatsapp/outbox/${id}/reconcile`,
    SEND_TEMPLATE: '/whatsapp/send-template',
    CERTIFICATES: '/whatsapp/certificates',
    CERTIFICATE_RESEND: (id) => `/whatsapp/certificates/${id}/resend`,
    CAMPAIGN_OVERVIEW: '/whatsapp/campaigns/overview',
    CAMPAIGN_TEMPLATES: '/whatsapp/campaigns/templates',
    CAMPAIGN_TEMPLATE_UPDATE: (id) => `/whatsapp/campaigns/templates/${id}`,
    CAMPAIGN_SCHEDULES: (eventId) => `/whatsapp/campaigns/events/${eventId}/schedules`,
    CAMPAIGN_SCHEDULE_EVALUATE: (eventId, scheduleId) => `/whatsapp/campaigns/events/${eventId}/schedules/${scheduleId}/evaluate`,
    CAMPAIGN_BULK_PREVIEW: '/whatsapp/campaigns/bulk/preview-recipients',
    CAMPAIGN_BULK_START: '/whatsapp/campaigns/bulk',
    CAMPAIGNS_LIST: '/whatsapp/campaigns',
    CAMPAIGN_RETRY_FAILED: (id) => `/whatsapp/campaigns/${id}/retry-failed`,
    CAMPAIGN_EXPORT: (id) => `/whatsapp/campaigns/${id}/export`,
    CAMPAIGN_DELIVERIES: '/whatsapp/campaigns/deliveries',
    CAMPAIGN_DELIVERY_RECONCILE: (id) => `/whatsapp/campaigns/deliveries/${id}/reconcile`,
    CAMPAIGN_MESSAGE_STATUS: (providerMessageId) => `/whatsapp/campaigns/messages/${encodeURIComponent(providerMessageId)}/status`,
    CAMPAIGN_TEMPLATE_TEST_PREVIEW: '/whatsapp/campaigns/template-test/preview',
    CAMPAIGN_TEMPLATE_TEST_SEND: '/whatsapp/campaigns/template-test/send',
    CAMPAIGN_AUDIT_LOGS: '/whatsapp/campaigns/audit-logs',
  },

  // Participation Certificates
  CERTIFICATES: {
    DOWNLOAD: (passId) => `/certificates/${passId}/download`,
  },
};

export default API_ROUTES;
