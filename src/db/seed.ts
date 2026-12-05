import crypto from 'crypto';
import { eq, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  consultations,
  departments,
  doctors,
  doctorSchedules,
  hospitalBranches,
  notificationLogs,
  organizationMembers,
  organizations,
  patients,
  payments,
  profiles,
  queues,
  queueSessions,
  queueTokens,
  subscriptionPlans,
  subscriptions,
  supportRequests,
} from './schema.ts';

function getTodayDateString(): string {
  // IST date string (UTC+5:30)
  const now = new Date();
  const istMs = now.getTime() + 5.5 * 60 * 60 * 1000;
  return new Date(istMs).toISOString().slice(0, 10);
}

const DEFAULT_PLANS = [
  {
    code: 'basic',
    name: 'Basic',
    targetAudience: 'For solo clinics and single practitioners',
    priceInr: 499,
    isCustomPricing: false,
    maxDoctors: 1,
    maxStaff: 1,
    features: [
      '1 Doctor queue',
      '1 Receptionist / Compounder seat',
      'Real-time digital tokens',
      'Mobile patient tracking page',
      'In-app web alerts',
    ],
  },
  {
    code: 'standard',
    name: 'Standard',
    targetAudience: 'For growing polyclinics & family practices',
    priceInr: 999,
    isCustomPricing: false,
    maxDoctors: 3,
    maxStaff: 6,
    features: [
      'Up to 3 Doctor queues',
      'Multiple receptionists & staff',
      'WhatsApp & SMS notification integration',
      'Operational queue analytics & CSV export',
      'Configurable notification thresholds',
    ],
  },
  {
    code: 'pro',
    name: 'Pro',
    targetAudience: 'For multi-specialty hospitals & diagnostic centres',
    priceInr: 1999,
    isCustomPricing: false,
    maxDoctors: 10,
    maxStaff: 25,
    features: [
      'Up to 10 Doctor queues',
      'Multiple departments & hospital branches',
      'Emergency priority workflow & audit trail',
      'Advanced historical wait-time modeling',
      'Custom token formats & holiday schedules',
    ],
  },
  {
    code: 'enterprise',
    name: 'Enterprise',
    targetAudience: 'For hospital chains & regional networks',
    priceInr: 0,
    isCustomPricing: true,
    maxDoctors: 100,
    maxStaff: 250,
    features: [
      'Unlimited doctors & multi-branch rollups',
      'Dedicated WhatsApp Business onboarding',
      'Custom DPDPA retention & compliance SLA',
      'Priority phone & engineering support',
    ],
  },
];

let seedPromise: Promise<void> | null = null;

export async function ensureSeeded(): Promise<void> {
  if (!seedPromise) {
    seedPromise = runSeed().catch((err) => {
      seedPromise = null;
      throw err;
    });
  }
  return seedPromise;
}

async function runSeed(): Promise<void> {
  // 1. Ensure default subscription plans exist
  for (const plan of DEFAULT_PLANS) {
    await db
      .insert(subscriptionPlans)
      .values(plan)
      .onConflictDoNothing({ target: subscriptionPlans.code });
  }

  // 2. Check if any organizations exist; if already seeded, skip org creation
  const existingOrgs = await db.select({ id: organizations.id }).from(organizations).limit(1);
  if (existingOrgs.length > 0) {
    return;
  }

  const today = getTodayDateString();
  const nextMonth = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  const trialEnd = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);

  // Create Primary Hospital Organization: Sahyadri Multispecialty Clinic, Pune
  const [org1] = await db
    .insert(organizations)
    .values({
      name: 'Sahyadri Multispecialty Clinic',
      slug: 'sahyadri-pune',
      address: '42 Baner Road, Near Balewadi High Street, Pune, Maharashtra 411045',
      city: 'Pune',
      state: 'Maharashtra',
      phone: '+91 20 2729 4410',
      email: 'desk@sahyadriclinic.in',
      tokenPrefix: 'QC',
      averageConsultationMinutes: 10,
      alertThresholds: { early: 5, returnToClinic: 3, urgent: 1 },
      allowPatientCancellation: true,
      dataRetentionDays: 90,
      holidays: [
        { date: '2026-01-26', label: 'Republic Day' },
        { date: '2026-08-15', label: 'Independence Day' },
      ],
      status: 'active',
    })
    .returning();

  // Create Second Organization for Multi-Tenant Super Admin demonstration
  const [org2] = await db
    .insert(organizations)
    .values({
      name: 'Arogya Care Polyclinic',
      slug: 'arogya-indiranagar',
      address: '100 Feet Road, HAL 2nd Stage, Indiranagar, Bengaluru, Karnataka 560038',
      city: 'Bengaluru',
      state: 'Karnataka',
      phone: '+91 80 4123 8890',
      email: 'care@arogyapolyclinic.in',
      tokenPrefix: 'AC',
      averageConsultationMinutes: 12,
      alertThresholds: { early: 5, returnToClinic: 3, urgent: 1 },
      allowPatientCancellation: true,
      dataRetentionDays: 60,
      status: 'trial',
    })
    .returning();

  // Branches for Org 1
  const [branch1Main] = await db
    .insert(hospitalBranches)
    .values([
      {
        organizationId: org1.id,
        name: 'Baner Main Centre',
        address: '42 Baner Road, Near Balewadi High Street, Pune 411045',
        phone: '+91 20 2729 4410',
        isPrimary: true,
      },
      {
        organizationId: org1.id,
        name: 'Kothrud Wing',
        address: '18 Paud Road, Ideal Colony, Kothrud, Pune 411038',
        phone: '+91 20 2543 1180',
        isPrimary: false,
      },
    ])
    .returning();

  const [branch2Main] = await db
    .insert(hospitalBranches)
    .values({
      organizationId: org2.id,
      name: 'Indiranagar Main',
      address: '100 Feet Road, Indiranagar, Bengaluru 560038',
      phone: '+91 80 4123 8890',
      isPrimary: true,
    })
    .returning();

  // Subscriptions & Payments
  const [sub1] = await db
    .insert(subscriptions)
    .values({
      organizationId: org1.id,
      planCode: 'pro',
      status: 'active',
      monthlyPriceInr: 1999,
      currentPeriodStart: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000),
      currentPeriodEnd: nextMonth,
    })
    .returning();

  await db.insert(subscriptions).values({
    organizationId: org2.id,
    planCode: 'standard',
    status: 'trial',
    monthlyPriceInr: 999,
    trialEndsAt: trialEnd,
    currentPeriodStart: new Date(),
    currentPeriodEnd: trialEnd,
  });

  await db.insert(payments).values([
    {
      organizationId: org1.id,
      subscriptionId: sub1.id,
      amountInr: 1999,
      currency: 'INR',
      status: 'captured',
      provider: 'razorpay',
      razorpayOrderId: 'order_QC2026Nov001',
      razorpayPaymentId: 'pay_QC2026Nov001',
      invoiceNumber: 'INV-2026-1042',
      description: 'QueueCare Pro Plan — Monthly Renewal',
      createdAt: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000),
    },
    {
      organizationId: org1.id,
      subscriptionId: sub1.id,
      amountInr: 1999,
      currency: 'INR',
      status: 'captured',
      provider: 'razorpay',
      razorpayOrderId: 'order_QC2026Oct001',
      razorpayPaymentId: 'pay_QC2026Oct001',
      invoiceNumber: 'INV-2026-0988',
      description: 'QueueCare Pro Plan — Monthly Renewal',
      createdAt: new Date(Date.now() - 40 * 24 * 60 * 60 * 1000),
    },
  ]);

  // Departments for Org 1
  const insertedDepts = await db
    .insert(departments)
    .values([
      {
        organizationId: org1.id,
        branchId: branch1Main.id,
        name: 'General Medicine',
        description: 'Primary OPD consultations, preventive health, and acute care',
        floorOrWing: 'Ground Floor · Wing A',
      },
      {
        organizationId: org1.id,
        branchId: branch1Main.id,
        name: 'Pediatrics',
        description: 'Child health, immunization visits, and growth checkups',
        floorOrWing: 'First Floor · Wing B',
      },
      {
        organizationId: org1.id,
        branchId: branch1Main.id,
        name: 'Orthopedics',
        description: 'Joint care, fracture follow-ups, and sports injury OPD',
        floorOrWing: 'First Floor · Wing A',
      },
      {
        organizationId: org1.id,
        branchId: branch1Main.id,
        name: 'Cardiology',
        description: 'Cardiac OPD consultations and follow-up reviews',
        floorOrWing: 'Second Floor · Wing A',
      },
    ])
    .returning();

  const [deptGen, deptPed, deptOrtho, deptCardio] = insertedDepts;

  // Department for Org 2
  const [org2Dept] = await db
    .insert(departments)
    .values({
      organizationId: org2.id,
      branchId: branch2Main.id,
      name: 'Family Medicine',
      description: 'General practitioner consultations',
      floorOrWing: 'Ground Floor',
    })
    .returning();

  // Doctors for Org 1
  const insertedDoctors = await db
    .insert(doctors)
    .values([
      {
        organizationId: org1.id,
        branchId: branch1Main.id,
        departmentId: deptGen.id,
        fullName: 'Dr. Ananya Deshmukh',
        specialization: 'General Physician',
        qualification: 'MBBS, MD (Internal Medicine)',
        roomNumber: 'Cabin 101',
        tokenPrefix: 'QC',
        avgConsultationMinutes: 8,
        availabilityStatus: 'available',
      },
      {
        organizationId: org1.id,
        branchId: branch1Main.id,
        departmentId: deptPed.id,
        fullName: 'Dr. Rohan Kulkarni',
        specialization: 'Pediatrician',
        qualification: 'MBBS, DCH, DNB',
        roomNumber: 'Cabin 204',
        tokenPrefix: 'PD',
        avgConsultationMinutes: 10,
        availabilityStatus: 'available',
      },
      {
        organizationId: org1.id,
        branchId: branch1Main.id,
        departmentId: deptOrtho.id,
        fullName: 'Dr. Vikramaditya Joshi',
        specialization: 'Orthopedic Surgeon',
        qualification: 'MBBS, MS (Ortho)',
        roomNumber: 'Cabin 202',
        tokenPrefix: 'OR',
        avgConsultationMinutes: 12,
        availabilityStatus: 'available',
      },
      {
        organizationId: org1.id,
        branchId: branch1Main.id,
        departmentId: deptCardio.id,
        fullName: 'Dr. Meera Nair',
        specialization: 'Senior Cardiologist',
        qualification: 'MBBS, MD, DM (Cardiology)',
        roomNumber: 'Cabin 301',
        tokenPrefix: 'CD',
        avgConsultationMinutes: 15,
        availabilityStatus: 'on_break',
      },
    ])
    .returning();

  const [docAnanya, docRohan, docVikram, docMeera] = insertedDoctors;

  // Doctor for Org 2
  const [org2Doc] = await db
    .insert(doctors)
    .values({
      organizationId: org2.id,
      branchId: branch2Main.id,
      departmentId: org2Dept.id,
      fullName: 'Dr. Siddharth Rao',
      specialization: 'General Physician',
      qualification: 'MBBS, MD',
      roomNumber: 'Room 1',
      tokenPrefix: 'AC',
      avgConsultationMinutes: 10,
      availabilityStatus: 'available',
    })
    .returning();

  // Schedules for doctors (Mon-Sat)
  const scheduleValues = [];
  for (const doc of [...insertedDoctors, org2Doc]) {
    for (let day = 1; day <= 6; day++) {
      scheduleValues.push({
        organizationId: doc.organizationId,
        doctorId: doc.id,
        dayOfWeek: day,
        startTime: '09:30',
        endTime: day === 6 ? '14:30' : '19:30',
        maxTokens: 50,
      });
    }
  }
  await db.insert(doctorSchedules).values(scheduleValues);

  // Create independent queues + today's sessions
  const queueRows = await db
    .insert(queues)
    .values([
      {
        organizationId: org1.id,
        branchId: branch1Main.id,
        doctorId: docAnanya.id,
        name: 'General Medicine — Dr. Ananya Deshmukh',
        status: 'active',
        lastTokenNumber: 7,
        activeDate: today,
      },
      {
        organizationId: org1.id,
        branchId: branch1Main.id,
        doctorId: docRohan.id,
        name: 'Pediatrics — Dr. Rohan Kulkarni',
        status: 'active',
        lastTokenNumber: 4,
        activeDate: today,
      },
      {
        organizationId: org1.id,
        branchId: branch1Main.id,
        doctorId: docVikram.id,
        name: 'Orthopedics — Dr. Vikramaditya Joshi',
        status: 'active',
        lastTokenNumber: 2,
        activeDate: today,
      },
      {
        organizationId: org1.id,
        branchId: branch1Main.id,
        doctorId: docMeera.id,
        name: 'Cardiology — Dr. Meera Nair',
        status: 'paused',
        pauseReason: 'Short break — resumes in 15 mins',
        lastTokenNumber: 1,
        activeDate: today,
      },
      {
        organizationId: org2.id,
        branchId: branch2Main.id,
        doctorId: org2Doc.id,
        name: 'Family Medicine — Dr. Siddharth Rao',
        status: 'active',
        lastTokenNumber: 0,
        activeDate: today,
      },
    ])
    .returning();

  const [qAnanya, qRohan, qVikram, qMeera, qOrg2] = queueRows;

  const sessionRows = await db
    .insert(queueSessions)
    .values([
      {
        organizationId: org1.id,
        queueId: qAnanya.id,
        doctorId: docAnanya.id,
        sessionDate: today,
        status: 'active',
      },
      {
        organizationId: org1.id,
        queueId: qRohan.id,
        doctorId: docRohan.id,
        sessionDate: today,
        status: 'active',
      },
      {
        organizationId: org1.id,
        queueId: qVikram.id,
        doctorId: docVikram.id,
        sessionDate: today,
        status: 'active',
      },
      {
        organizationId: org1.id,
        queueId: qMeera.id,
        doctorId: docMeera.id,
        sessionDate: today,
        status: 'paused',
      },
      {
        organizationId: org2.id,
        queueId: qOrg2.id,
        doctorId: org2Doc.id,
        sessionDate: today,
        status: 'active',
      },
    ])
    .returning();

  const [sessAnanya, sessRohan, sessVikram, sessMeera] = sessionRows;

  // Seed realistic initial operational queue for Org 1 so the staff dashboard & public tracker are live immediately
  const seedPatientsData = [
    { fullName: 'Rajesh Sharma', mobileNumber: '+919822104501', pref: 'whatsapp' },
    { fullName: 'Sunita Patil', mobileNumber: '+919822104502', pref: 'whatsapp' },
    { fullName: 'Amitabh Kulkarni', mobileNumber: '+919822104503', pref: 'sms' },
    { fullName: 'Priya Gokhale', mobileNumber: '+919822104504', pref: 'whatsapp' },
    { fullName: 'Nikhil Deshpande', mobileNumber: '+919822104505', pref: 'whatsapp' },
    { fullName: 'Kavita Bhosale', mobileNumber: '+919822104506', pref: 'whatsapp' },
    { fullName: 'Suresh Iyer', mobileNumber: '+919822104507', pref: 'sms' },
    { fullName: 'Aarav Mehta', mobileNumber: '+919822104508', pref: 'whatsapp' },
    { fullName: 'Diya Sengupta', mobileNumber: '+919822104509', pref: 'whatsapp' },
    { fullName: 'Pranav Joshi', mobileNumber: '+919822104510', pref: 'whatsapp' },
    { fullName: 'Sneha Rao', mobileNumber: '+919822104511', pref: 'whatsapp' },
    { fullName: 'Manoj Chavan', mobileNumber: '+919822104512', pref: 'sms' },
    { fullName: 'Varsha Sawant', mobileNumber: '+919822104513', pref: 'whatsapp' },
    { fullName: 'Devendra Kale', mobileNumber: '+919822104514', pref: 'whatsapp' },
  ];

  const insertedPatients = await db
    .insert(patients)
    .values(
      seedPatientsData.map((p) => ({
        organizationId: org1.id,
        fullName: p.fullName,
        mobileNumber: p.mobileNumber,
        notificationPreference: p.pref,
        communicationConsent: true,
      }))
    )
    .returning();

  const now = Date.now();
  const min = 60 * 1000;

  // Dr. Ananya tokens: 2 completed, 1 in_consultation, 1 ready, 2 approaching, 1 waiting (total 7)
  const ananyaTokens = await db
    .insert(queueTokens)
    .values([
      {
        organizationId: org1.id,
        branchId: branch1Main.id,
        queueId: qAnanya.id,
        sessionId: sessAnanya.id,
        doctorId: docAnanya.id,
        departmentId: deptGen.id,
        patientId: insertedPatients[0].id,
        tokenNumber: 1,
        tokenCode: 'QC-001',
        trackingSecret: crypto.randomBytes(16).toString('hex'),
        consultationCategory: 'OPD Consultation',
        status: 'completed',
        waitingPosition: 0,
        estimatedWaitMinutes: 0,
        issuedAt: new Date(now - 55 * min),
        calledAt: new Date(now - 48 * min),
        consultationStartedAt: new Date(now - 47 * min),
        completedAt: new Date(now - 38 * min),
      },
      {
        organizationId: org1.id,
        branchId: branch1Main.id,
        queueId: qAnanya.id,
        sessionId: sessAnanya.id,
        doctorId: docAnanya.id,
        departmentId: deptGen.id,
        patientId: insertedPatients[1].id,
        tokenNumber: 2,
        tokenCode: 'QC-002',
        trackingSecret: crypto.randomBytes(16).toString('hex'),
        consultationCategory: 'Follow-up',
        status: 'completed',
        waitingPosition: 0,
        estimatedWaitMinutes: 0,
        issuedAt: new Date(now - 46 * min),
        calledAt: new Date(now - 36 * min),
        consultationStartedAt: new Date(now - 35 * min),
        completedAt: new Date(now - 26 * min),
      },
      {
        organizationId: org1.id,
        branchId: branch1Main.id,
        queueId: qAnanya.id,
        sessionId: sessAnanya.id,
        doctorId: docAnanya.id,
        departmentId: deptGen.id,
        patientId: insertedPatients[2].id,
        tokenNumber: 3,
        tokenCode: 'QC-003',
        trackingSecret: crypto.randomBytes(16).toString('hex'),
        consultationCategory: 'OPD Consultation',
        status: 'in_consultation',
        waitingPosition: 0,
        estimatedWaitMinutes: 0,
        issuedAt: new Date(now - 34 * min),
        calledAt: new Date(now - 9 * min),
        consultationStartedAt: new Date(now - 8 * min),
      },
      {
        organizationId: org1.id,
        branchId: branch1Main.id,
        queueId: qAnanya.id,
        sessionId: sessAnanya.id,
        doctorId: docAnanya.id,
        departmentId: deptGen.id,
        patientId: insertedPatients[3].id,
        tokenNumber: 4,
        tokenCode: 'QC-004',
        trackingSecret: 'demo-sahyadri-qc004',
        consultationCategory: 'OPD Consultation',
        status: 'ready',
        waitingPosition: 1,
        estimatedWaitMinutes: 8,
        issuedAt: new Date(now - 28 * min),
      },
      {
        organizationId: org1.id,
        branchId: branch1Main.id,
        queueId: qAnanya.id,
        sessionId: sessAnanya.id,
        doctorId: docAnanya.id,
        departmentId: deptGen.id,
        patientId: insertedPatients[4].id,
        tokenNumber: 5,
        tokenCode: 'QC-005',
        trackingSecret: crypto.randomBytes(16).toString('hex'),
        consultationCategory: 'Report Review',
        isTemporarilyAway: true,
        status: 'approaching',
        waitingPosition: 2,
        estimatedWaitMinutes: 16,
        issuedAt: new Date(now - 22 * min),
      },
      {
        organizationId: org1.id,
        branchId: branch1Main.id,
        queueId: qAnanya.id,
        sessionId: sessAnanya.id,
        doctorId: docAnanya.id,
        departmentId: deptGen.id,
        patientId: insertedPatients[5].id,
        tokenNumber: 6,
        tokenCode: 'QC-006',
        trackingSecret: crypto.randomBytes(16).toString('hex'),
        consultationCategory: 'OPD Consultation',
        isTemporarilyAway: true,
        status: 'approaching',
        waitingPosition: 3,
        estimatedWaitMinutes: 24,
        issuedAt: new Date(now - 16 * min),
      },
      {
        organizationId: org1.id,
        branchId: branch1Main.id,
        queueId: qAnanya.id,
        sessionId: sessAnanya.id,
        doctorId: docAnanya.id,
        departmentId: deptGen.id,
        patientId: insertedPatients[6].id,
        tokenNumber: 7,
        tokenCode: 'QC-007',
        trackingSecret: crypto.randomBytes(16).toString('hex'),
        consultationCategory: 'OPD Consultation',
        status: 'waiting',
        waitingPosition: 4,
        estimatedWaitMinutes: 32,
        issuedAt: new Date(now - 10 * min),
      },
    ])
    .returning();

  // Consultation records for historical wait-time modeling
  await db.insert(consultations).values([
    {
      organizationId: org1.id,
      doctorId: docAnanya.id,
      tokenId: ananyaTokens[0].id,
      startedAt: new Date(now - 47 * min),
      endedAt: new Date(now - 38 * min),
      durationSeconds: 540,
      status: 'completed',
    },
    {
      organizationId: org1.id,
      doctorId: docAnanya.id,
      tokenId: ananyaTokens[1].id,
      startedAt: new Date(now - 35 * min),
      endedAt: new Date(now - 26 * min),
      durationSeconds: 510,
      status: 'completed',
    },
    {
      organizationId: org1.id,
      doctorId: docAnanya.id,
      tokenId: ananyaTokens[2].id,
      startedAt: new Date(now - 8 * min),
      status: 'in_progress',
    },
  ]);

  // Notification logs for demo token QC-004 so patient tracking timeline looks rich and genuine
  await db.insert(notificationLogs).values([
    {
      organizationId: org1.id,
      tokenId: ananyaTokens[3].id,
      patientId: insertedPatients[3].id,
      channel: 'whatsapp',
      eventType: 'token_generated',
      templateName: 'queuecare_token_issued',
      messageBody:
        'Your token QC-004 for Dr. Ananya Deshmukh at Sahyadri Multispecialty Clinic is confirmed. Track live progress online.',
      deliveryMode: 'simulated',
      deliveryStatus: 'simulated',
      createdAt: new Date(now - 28 * min),
    },
    {
      organizationId: org1.id,
      tokenId: ananyaTokens[3].id,
      patientId: insertedPatients[3].id,
      channel: 'whatsapp',
      eventType: 'threshold_3',
      templateName: 'queuecare_return_clinic',
      messageBody:
        'Token QC-004: 3 patients ahead. Please begin returning to Sahyadri Multispecialty Clinic.',
      deliveryMode: 'simulated',
      deliveryStatus: 'simulated',
      createdAt: new Date(now - 18 * min),
    },
    {
      organizationId: org1.id,
      tokenId: ananyaTokens[3].id,
      patientId: insertedPatients[3].id,
      channel: 'whatsapp',
      eventType: 'threshold_1',
      templateName: 'queuecare_turn_next',
      messageBody:
        'Token QC-004: You are next in line for Cabin 101 (Dr. Ananya Deshmukh). Please wait near the consultation room.',
      deliveryMode: 'simulated',
      deliveryStatus: 'simulated',
      createdAt: new Date(now - 8 * min),
    },
  ]);

  // Dr. Rohan (Pediatrics) tokens
  await db.insert(queueTokens).values([
    {
      organizationId: org1.id,
      branchId: branch1Main.id,
      queueId: qRohan.id,
      sessionId: sessRohan.id,
      doctorId: docRohan.id,
      departmentId: deptPed.id,
      patientId: insertedPatients[7].id,
      tokenNumber: 1,
      tokenCode: 'PD-001',
      trackingSecret: crypto.randomBytes(16).toString('hex'),
      consultationCategory: 'Vaccination',
      status: 'completed',
      waitingPosition: 0,
      estimatedWaitMinutes: 0,
      issuedAt: new Date(now - 40 * min),
      completedAt: new Date(now - 22 * min),
    },
    {
      organizationId: org1.id,
      branchId: branch1Main.id,
      queueId: qRohan.id,
      sessionId: sessRohan.id,
      doctorId: docRohan.id,
      departmentId: deptPed.id,
      patientId: insertedPatients[8].id,
      tokenNumber: 2,
      tokenCode: 'PD-002',
      trackingSecret: crypto.randomBytes(16).toString('hex'),
      consultationCategory: 'OPD Consultation',
      status: 'in_consultation',
      waitingPosition: 0,
      estimatedWaitMinutes: 0,
      issuedAt: new Date(now - 30 * min),
      calledAt: new Date(now - 11 * min),
      consultationStartedAt: new Date(now - 10 * min),
    },
    {
      organizationId: org1.id,
      branchId: branch1Main.id,
      queueId: qRohan.id,
      sessionId: sessRohan.id,
      doctorId: docRohan.id,
      departmentId: deptPed.id,
      patientId: insertedPatients[9].id,
      tokenNumber: 3,
      tokenCode: 'PD-003',
      trackingSecret: crypto.randomBytes(16).toString('hex'),
      consultationCategory: 'OPD Consultation',
      status: 'ready',
      waitingPosition: 1,
      estimatedWaitMinutes: 10,
      issuedAt: new Date(now - 18 * min),
    },
    {
      organizationId: org1.id,
      branchId: branch1Main.id,
      queueId: qRohan.id,
      sessionId: sessRohan.id,
      doctorId: docRohan.id,
      departmentId: deptPed.id,
      patientId: insertedPatients[10].id,
      tokenNumber: 4,
      tokenCode: 'PD-004',
      trackingSecret: crypto.randomBytes(16).toString('hex'),
      consultationCategory: 'Follow-up',
      status: 'approaching',
      waitingPosition: 2,
      estimatedWaitMinutes: 20,
      issuedAt: new Date(now - 12 * min),
    },
  ]);

  // Dr. Vikram (Orthopedics) tokens
  await db.insert(queueTokens).values([
    {
      organizationId: org1.id,
      branchId: branch1Main.id,
      queueId: qVikram.id,
      sessionId: sessVikram.id,
      doctorId: docVikram.id,
      departmentId: deptOrtho.id,
      patientId: insertedPatients[11].id,
      tokenNumber: 1,
      tokenCode: 'OR-001',
      trackingSecret: crypto.randomBytes(16).toString('hex'),
      consultationCategory: 'Fracture Follow-up',
      status: 'called',
      waitingPosition: 0,
      estimatedWaitMinutes: 0,
      issuedAt: new Date(now - 20 * min),
      calledAt: new Date(now - 2 * min),
    },
    {
      organizationId: org1.id,
      branchId: branch1Main.id,
      queueId: qVikram.id,
      sessionId: sessVikram.id,
      doctorId: docVikram.id,
      departmentId: deptOrtho.id,
      patientId: insertedPatients[12].id,
      tokenNumber: 2,
      tokenCode: 'OR-002',
      trackingSecret: crypto.randomBytes(16).toString('hex'),
      consultationCategory: 'OPD Consultation',
      status: 'ready',
      waitingPosition: 1,
      estimatedWaitMinutes: 12,
      issuedAt: new Date(now - 14 * min),
    },
  ]);

  // Dr. Meera (Cardiology - paused queue)
  await db.insert(queueTokens).values([
    {
      organizationId: org1.id,
      branchId: branch1Main.id,
      queueId: qMeera.id,
      sessionId: sessMeera.id,
      doctorId: docMeera.id,
      departmentId: deptCardio.id,
      patientId: insertedPatients[13].id,
      tokenNumber: 1,
      tokenCode: 'CD-001',
      trackingSecret: crypto.randomBytes(16).toString('hex'),
      consultationCategory: 'Cardiac Review',
      status: 'paused',
      waitingPosition: 1,
      estimatedWaitMinutes: 15,
      issuedAt: new Date(now - 15 * min),
    },
  ]);

  // Seed a support request for Super Admin queue
  await db.insert(supportRequests).values([
    {
      organizationId: org2.id,
      subject: 'WhatsApp Business Template Approval Assistance',
      message:
        'Requesting verification of our clinic sender ID and Meta template approval for Arogya Care Polyclinic.',
      priority: 'normal',
      status: 'open',
    },
  ]);
}

export async function getOrCreateProfileAndMembership(
  firebaseUid: string,
  email: string,
  fullName: string,
  avatarUrl?: string
) {
  await ensureSeeded();

  const existingCountResult = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(profiles);
  const isFirstUser = (existingCountResult[0]?.count ?? 0) === 0;
  const shouldBeSuperAdmin =
    isFirstUser || email.toLowerCase() === 'deoreyash0911@gmail.com';

  const [profile] = await db
    .insert(profiles)
    .values({
      firebaseUid,
      email,
      fullName: fullName || email.split('@')[0],
      avatarUrl: avatarUrl || null,
      isSuperAdmin: shouldBeSuperAdmin,
    })
    .onConflictDoUpdate({
      target: profiles.firebaseUid,
      set: {
        email,
        fullName: fullName || email.split('@')[0],
        avatarUrl: avatarUrl || null,
        updatedAt: new Date(),
      },
    })
    .returning();

  // Ensure the signed-in user has at least one organization membership (link to default seeded clinic if none)
  const memberships = await db
    .select()
    .from(organizationMembers)
    .where(eq(organizationMembers.profileId, profile.id));

  if (memberships.length === 0) {
    const [defaultOrg] = await db
      .select()
      .from(organizations)
      .where(eq(organizations.slug, 'sahyadri-pune'))
      .limit(1);

    if (defaultOrg) {
      const [primaryBranch] = await db
        .select()
        .from(hospitalBranches)
        .where(eq(hospitalBranches.organizationId, defaultOrg.id))
        .limit(1);

      await db
        .insert(organizationMembers)
        .values({
          organizationId: defaultOrg.id,
          branchId: primaryBranch?.id ?? null,
          profileId: profile.id,
          role: 'hospital_admin',
          displayName: profile.fullName,
          email: profile.email,
        })
        .onConflictDoNothing();
    }
  }

  return profile;
}
