export type StaffRole = 'super_admin' | 'hospital_admin' | 'receptionist' | 'doctor';

export type TokenStatus =
  | 'waiting'
  | 'approaching'
  | 'ready'
  | 'called'
  | 'in_consultation'
  | 'completed'
  | 'absent'
  | 'recalled'
  | 'cancelled'
  | 'paused';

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

export interface OrganizationSummary {
  id: string;
  name: string;
  slug: string;
  city: string;
  status: string;
  role: StaffRole;
}

export interface OrganizationDetail {
  id: string;
  name: string;
  slug: string;
  logoUrl: string | null;
  address: string;
  city: string;
  state: string;
  phone: string;
  email: string;
  operatingHours: OperatingHours;
  tokenPrefix: string;
  averageConsultationMinutes: number;
  alertThresholds: AlertThresholds;
  allowPatientCancellation: boolean;
  dataRetentionDays: number;
  holidays: HolidayEntry[];
  status: string;
}

export interface HospitalBranch {
  id: string;
  organizationId: string;
  name: string;
  address: string;
  phone: string;
  isPrimary: boolean;
  isActive: boolean;
}

export interface SubscriptionRecord {
  id: string;
  organizationId: string;
  planCode: string;
  status: string;
  monthlyPriceInr: number;
  trialEndsAt: string | null;
  currentPeriodStart: string;
  currentPeriodEnd: string;
}

export interface SubscriptionPlan {
  id: string;
  code: string;
  name: string;
  targetAudience: string;
  priceInr: number;
  isCustomPricing: boolean;
  maxDoctors: number;
  maxStaff: number;
  features: string[];
  isActive: boolean;
}

export interface SessionData {
  profile: {
    firebaseUid: string;
    profileId: string;
    email: string;
    fullName: string;
    avatarUrl: string | null;
    isSuperAdmin: boolean;
  };
  organizations: OrganizationSummary[];
  activeOrganization: OrganizationDetail | null;
  activeRole: StaffRole;
  branches: HospitalBranch[];
  subscription: SubscriptionRecord | null;
  providers: {
    notifications: {
      whatsapp: { configured: boolean; mode: string };
      sms: { configured: boolean; mode: string };
      inApp: { configured: boolean; mode: string };
    };
    razorpay: { configured: boolean; mode: string };
  };
}

export interface LiveQueueInfo {
  queueId: string;
  sessionId: string;
  doctorId: string;
  doctorName: string;
  specialization: string;
  departmentId: string | null;
  departmentName: string;
  roomNumber: string;
  tokenPrefix: string;
  avgConsultationMinutes: number;
  availabilityStatus: string;
  queueStatus: string;
  pauseReason: string | null;
  lastTokenNumber: number;
}

export interface LiveTokenItem {
  id: string;
  tokenNumber: number;
  tokenCode: string;
  trackingSecret: string;
  status: TokenStatus;
  waitingPosition: number;
  estimatedWaitMinutes: number;
  consultationCategory: string;
  isEmergency: boolean;
  priorityRank: number;
  isTemporarilyAway: boolean;
  notes: string | null;
  issuedAt: string;
  calledAt: string | null;
  consultationStartedAt: string | null;
  completedAt: string | null;
  absentAt: string | null;
  doctorId: string;
  doctorName: string;
  roomNumber: string;
  departmentName: string;
  patient: {
    id: string;
    fullName: string;
    mobileNumber: string;
    notificationPreference: 'whatsapp' | 'sms' | 'in_app';
    communicationConsent: boolean;
  };
}

export interface PublicTrackingData {
  tokenCode: string;
  tokenNumber: number;
  status: TokenStatus;
  isEmergency: boolean;
  isTemporarilyAway: boolean;
  consultationCategory: string;
  waitingPosition: number;
  patientsAhead: number;
  estimatedWaitMinutes: number;
  minutesPerPatient: number;
  estimateSource: 'historical' | 'configured';
  issuedAt: string;
  calledAt: string | null;
  completedAt: string | null;
  currentlyServingToken: string | null;
  completedAheadCount: number;
  queue: {
    status: string;
    pauseReason: string | null;
  };
  doctor: {
    fullName: string;
    specialization: string;
    qualification: string;
    roomNumber: string;
    departmentName: string | null;
    availabilityStatus: string;
  };
  hospital: {
    name: string;
    logoUrl: string | null;
    address: string;
    branchName: string | null;
    city: string;
    phone: string;
    operatingHours: OperatingHours;
    allowPatientCancellation: boolean;
    alertThresholds: AlertThresholds;
  };
  notifications: Array<{
    id: string;
    channel: string;
    eventType: string;
    messageBody: string;
    deliveryMode: string;
    deliveryStatus: string;
    createdAt: string;
  }>;
}
