import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export interface AlertThresholds {
  early: number;
  returnToClinic: number;
  urgent: number;
}

export interface OperatingHours {
  weekdays: string;
  saturday: string;
  sunday: string;
}

export interface HolidayEntry {
  date: string;
  label: string;
}

// 1. organizations
export const organizations = pgTable(
  'organizations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    slug: text('slug').notNull().unique(),
    logoUrl: text('logo_url'),
    address: text('address').notNull().default(''),
    city: text('city').notNull().default('Pune'),
    state: text('state').notNull().default('Maharashtra'),
    phone: text('phone').notNull().default(''),
    email: text('email').notNull().default(''),
    operatingHours: jsonb('operating_hours')
      .$type<OperatingHours>()
      .notNull()
      .default({
        weekdays: '09:00 AM - 08:00 PM',
        saturday: '09:00 AM - 05:00 PM',
        sunday: 'Closed',
      }),
    tokenPrefix: text('token_prefix').notNull().default('QC'),
    averageConsultationMinutes: integer('average_consultation_minutes').notNull().default(10),
    alertThresholds: jsonb('alert_thresholds')
      .$type<AlertThresholds>()
      .notNull()
      .default({ early: 5, returnToClinic: 3, urgent: 1 }),
    allowPatientCancellation: boolean('allow_patient_cancellation').notNull().default(true),
    dataRetentionDays: integer('data_retention_days').notNull().default(90),
    holidays: jsonb('holidays').$type<HolidayEntry[]>().notNull().default([]),
    status: text('status').notNull().default('active'), // active | trial | suspended | inactive
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('idx_organizations_status').on(table.status)]
);

// 2. hospital_branches
export const hospitalBranches = pgTable(
  'hospital_branches',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    address: text('address').notNull().default(''),
    phone: text('phone').notNull().default(''),
    operatingHours: jsonb('operating_hours')
      .$type<OperatingHours>()
      .notNull()
      .default({
        weekdays: '09:00 AM - 08:00 PM',
        saturday: '09:00 AM - 05:00 PM',
        sunday: 'Closed',
      }),
    isPrimary: boolean('is_primary').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('idx_branches_org').on(table.organizationId)]
);

// 3. profiles (linked to Firebase Auth UID)
export const profiles = pgTable(
  'profiles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    firebaseUid: text('firebase_uid').notNull().unique(),
    email: text('email').notNull(),
    fullName: text('full_name').notNull(),
    phone: text('phone'),
    avatarUrl: text('avatar_url'),
    isSuperAdmin: boolean('is_super_admin').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('idx_profiles_email').on(table.email)]
);

// 4. organization_members
export const organizationMembers = pgTable(
  'organization_members',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => hospitalBranches.id, { onDelete: 'set null' }),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    role: text('role').notNull(), // hospital_admin | receptionist | doctor
    displayName: text('display_name').notNull(),
    email: text('email').notNull(),
    phone: text('phone'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_org_member_org_profile').on(table.organizationId, table.profileId),
    index('idx_org_members_org').on(table.organizationId),
  ]
);

// 5. departments
export const departments = pgTable(
  'departments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => hospitalBranches.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    floorOrWing: text('floor_or_wing').notNull().default('Ground Floor'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_dept_org_name').on(table.organizationId, table.name),
    index('idx_departments_org').on(table.organizationId),
  ]
);

// 6. doctors
export const doctors = pgTable(
  'doctors',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => hospitalBranches.id, { onDelete: 'set null' }),
    departmentId: uuid('department_id').references(() => departments.id, { onDelete: 'set null' }),
    profileId: uuid('profile_id').references(() => profiles.id, { onDelete: 'set null' }),
    fullName: text('full_name').notNull(),
    specialization: text('specialization').notNull(),
    qualification: text('qualification').notNull().default('MBBS, MD'),
    roomNumber: text('room_number').notNull().default('Cabin 1'),
    tokenPrefix: text('token_prefix').notNull().default('QC'),
    avgConsultationMinutes: integer('avg_consultation_minutes').notNull().default(10),
    availabilityStatus: text('availability_status').notNull().default('available'), // available | on_break | offline
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_doctors_org').on(table.organizationId),
    index('idx_doctors_dept').on(table.departmentId),
  ]
);

// 7. doctor_schedules
export const doctorSchedules = pgTable(
  'doctor_schedules',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    doctorId: uuid('doctor_id')
      .notNull()
      .references(() => doctors.id, { onDelete: 'cascade' }),
    dayOfWeek: integer('day_of_week').notNull(), // 0 = Sun ... 6 = Sat
    startTime: text('start_time').notNull(), // HH:mm
    endTime: text('end_time').notNull(), // HH:mm
    maxTokens: integer('max_tokens').notNull().default(60),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_doctor_schedule_day').on(table.doctorId, table.dayOfWeek),
    index('idx_doctor_schedules_org').on(table.organizationId),
  ]
);

// 8. queues (one independent queue per doctor)
export const queues = pgTable(
  'queues',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => hospitalBranches.id, { onDelete: 'set null' }),
    doctorId: uuid('doctor_id')
      .notNull()
      .unique()
      .references(() => doctors.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    status: text('status').notNull().default('active'), // active | paused | closed
    pauseReason: text('pause_reason'),
    lastTokenNumber: integer('last_token_number').notNull().default(0),
    activeDate: text('active_date').notNull(), // YYYY-MM-DD
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('idx_queues_org').on(table.organizationId)]
);

// 9. queue_sessions (daily operational session per queue)
export const queueSessions = pgTable(
  'queue_sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    queueId: uuid('queue_id')
      .notNull()
      .references(() => queues.id, { onDelete: 'cascade' }),
    doctorId: uuid('doctor_id')
      .notNull()
      .references(() => doctors.id, { onDelete: 'cascade' }),
    sessionDate: text('session_date').notNull(), // YYYY-MM-DD
    status: text('status').notNull().default('active'), // active | paused | ended
    startedAt: timestamp('started_at').defaultNow().notNull(),
    endedAt: timestamp('ended_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_queue_session_date').on(table.queueId, table.sessionDate),
    index('idx_queue_sessions_org').on(table.organizationId),
  ]
);

// 10. patients (minimum necessary data; strictly no diagnoses/clinical records; org-isolated)
export const patients = pgTable(
  'patients',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    fullName: text('full_name').notNull(),
    mobileNumber: text('mobile_number').notNull(),
    notificationPreference: text('notification_preference').notNull().default('whatsapp'), // whatsapp | sms | in_app
    communicationConsent: boolean('communication_consent').notNull().default(true),
    consentRecordedAt: timestamp('consent_recorded_at').defaultNow().notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_patient_org_mobile').on(table.organizationId, table.mobileNumber),
    index('idx_patients_org').on(table.organizationId),
  ]
);

// 11. queue_tokens
export const queueTokens = pgTable(
  'queue_tokens',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => hospitalBranches.id, { onDelete: 'set null' }),
    queueId: uuid('queue_id')
      .notNull()
      .references(() => queues.id, { onDelete: 'cascade' }),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => queueSessions.id, { onDelete: 'cascade' }),
    doctorId: uuid('doctor_id')
      .notNull()
      .references(() => doctors.id, { onDelete: 'cascade' }),
    departmentId: uuid('department_id').references(() => departments.id, { onDelete: 'set null' }),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => patients.id, { onDelete: 'cascade' }),
    tokenNumber: integer('token_number').notNull(),
    tokenCode: text('token_code').notNull(),
    trackingSecret: text('tracking_secret').notNull().unique(),
    consultationCategory: text('consultation_category').notNull().default('OPD Consultation'),
    isEmergency: boolean('is_emergency').notNull().default(false),
    priorityRank: integer('priority_rank').notNull().default(100), // lower = served earlier; emergency = 10
    isTemporarilyAway: boolean('is_temporarily_away').notNull().default(false),
    status: text('status').notNull().default('waiting'),
    // waiting | approaching | ready | called | in_consultation | completed | absent | recalled | cancelled | paused
    waitingPosition: integer('waiting_position').notNull().default(0),
    estimatedWaitMinutes: integer('estimated_wait_minutes').notNull().default(0),
    registeredByProfileId: uuid('registered_by_profile_id').references(() => profiles.id, {
      onDelete: 'set null',
    }),
    issuedAt: timestamp('issued_at').defaultNow().notNull(),
    calledAt: timestamp('called_at'),
    consultationStartedAt: timestamp('consultation_started_at'),
    completedAt: timestamp('completed_at'),
    absentAt: timestamp('absent_at'),
    cancelledAt: timestamp('cancelled_at'),
    notes: text('notes'), // strictly operational queue notes (e.g. "Step out for pharmacy"), never medical records
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_token_session_number').on(table.sessionId, table.tokenNumber),
    // Prevent two simultaneous active consultations for a single doctor
    uniqueIndex('uq_doctor_single_active_consultation')
      .on(table.doctorId)
      .where(sql`${table.status} = 'in_consultation'`),
    index('idx_tokens_org_status').on(table.organizationId, table.status),
    index('idx_tokens_queue_status').on(table.queueId, table.status),
    index('idx_tokens_issued_at').on(table.issuedAt),
  ]
);

// 12. consultations (records consultation timing for wait-time modeling)
export const consultations = pgTable(
  'consultations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    doctorId: uuid('doctor_id')
      .notNull()
      .references(() => doctors.id, { onDelete: 'cascade' }),
    tokenId: uuid('token_id')
      .notNull()
      .unique()
      .references(() => queueTokens.id, { onDelete: 'cascade' }),
    startedAt: timestamp('started_at').defaultNow().notNull(),
    endedAt: timestamp('ended_at'),
    durationSeconds: integer('duration_seconds'),
    status: text('status').notNull().default('in_progress'), // in_progress | completed | aborted
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_consultations_org_doctor').on(table.organizationId, table.doctorId),
  ]
);

// 13. notification_logs
export const notificationLogs = pgTable(
  'notification_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    tokenId: uuid('token_id')
      .notNull()
      .references(() => queueTokens.id, { onDelete: 'cascade' }),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => patients.id, { onDelete: 'cascade' }),
    channel: text('channel').notNull(), // whatsapp | sms | in_app
    eventType: text('event_type').notNull(),
    // token_generated | threshold_5 | threshold_3 | threshold_1 | token_called | queue_delayed | doctor_unavailable | queue_resumed | token_cancelled
    templateName: text('template_name').notNull(),
    messageBody: text('message_body').notNull(),
    deliveryMode: text('delivery_mode').notNull().default('simulated'), // provider | simulated
    deliveryStatus: text('delivery_status').notNull().default('queued'), // queued | sent | delivered | failed | simulated
    providerMessageId: text('provider_message_id'),
    retryCount: integer('retry_count').notNull().default(0),
    errorMessage: text('error_message'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_notifications_token').on(table.tokenId),
    index('idx_notifications_org').on(table.organizationId),
  ]
);

// 14. subscription_plans (configurable by Super Admin)
export const subscriptionPlans = pgTable('subscription_plans', {
  id: uuid('id').defaultRandom().primaryKey(),
  code: text('code').notNull().unique(), // basic | standard | pro | enterprise
  name: text('name').notNull(),
  targetAudience: text('target_audience').notNull(),
  priceInr: integer('price_inr').notNull(), // 0 for custom enterprise
  isCustomPricing: boolean('is_custom_pricing').notNull().default(false),
  maxDoctors: integer('max_doctors').notNull(),
  maxStaff: integer('max_staff').notNull(),
  features: jsonb('features').$type<string[]>().notNull().default([]),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 15. subscriptions
export const subscriptions = pgTable(
  'subscriptions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .unique()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    planCode: text('plan_code').notNull().default('standard'),
    status: text('status').notNull().default('trial'), // trial | active | past_due | cancelled
    monthlyPriceInr: integer('monthly_price_inr').notNull().default(999),
    trialEndsAt: timestamp('trial_ends_at'),
    currentPeriodStart: timestamp('current_period_start').defaultNow().notNull(),
    currentPeriodEnd: timestamp('current_period_end').notNull(),
    razorpaySubscriptionId: text('razorpay_subscription_id'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('idx_subscriptions_status').on(table.status)]
);

// 16. payments
export const payments = pgTable(
  'payments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    subscriptionId: uuid('subscription_id').references(() => subscriptions.id, {
      onDelete: 'set null',
    }),
    amountInr: integer('amount_inr').notNull(),
    currency: text('currency').notNull().default('INR'),
    status: text('status').notNull().default('captured'), // created | captured | failed | simulated
    provider: text('provider').notNull().default('razorpay'),
    razorpayOrderId: text('razorpay_order_id'),
    razorpayPaymentId: text('razorpay_payment_id'),
    invoiceNumber: text('invoice_number').notNull(),
    description: text('description').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('idx_payments_org').on(table.organizationId)]
);

// 17. audit_logs
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id').references(() => organizations.id, {
      onDelete: 'cascade',
    }),
    actorProfileId: uuid('actor_profile_id').references(() => profiles.id, {
      onDelete: 'set null',
    }),
    actorEmail: text('actor_email').notNull(),
    actorRole: text('actor_role').notNull(),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id'),
    details: jsonb('details').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_audit_logs_org').on(table.organizationId),
    index('idx_audit_logs_created').on(table.createdAt),
  ]
);

// 18. support_requests (Super Admin support management)
export const supportRequests = pgTable(
  'support_requests',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    submittedByProfileId: uuid('submitted_by_profile_id').references(() => profiles.id, {
      onDelete: 'set null',
    }),
    subject: text('subject').notNull(),
    message: text('message').notNull(),
    priority: text('priority').notNull().default('normal'), // normal | high
    status: text('status').notNull().default('open'), // open | in_progress | resolved
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('idx_support_requests_org').on(table.organizationId)]
);

// Relations
export const organizationsRelations = relations(organizations, ({ many, one }) => ({
  branches: many(hospitalBranches),
  members: many(organizationMembers),
  departments: many(departments),
  doctors: many(doctors),
  queues: many(queues),
  subscription: one(subscriptions, {
    fields: [organizations.id],
    references: [subscriptions.organizationId],
  }),
}));

export const doctorsRelations = relations(doctors, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [doctors.organizationId],
    references: [organizations.id],
  }),
  department: one(departments, {
    fields: [doctors.departmentId],
    references: [departments.id],
  }),
  schedules: many(doctorSchedules),
  queue: one(queues, {
    fields: [doctors.id],
    references: [queues.doctorId],
  }),
}));

export const queueTokensRelations = relations(queueTokens, ({ one, many }) => ({
  patient: one(patients, {
    fields: [queueTokens.patientId],
    references: [patients.id],
  }),
  doctor: one(doctors, {
    fields: [queueTokens.doctorId],
    references: [doctors.id],
  }),
  queue: one(queues, {
    fields: [queueTokens.queueId],
    references: [queues.id],
  }),
  notifications: many(notificationLogs),
}));
