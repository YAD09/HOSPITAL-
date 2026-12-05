import express, { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { and, asc, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  auditLogs,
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
  queueTokens,
  subscriptionPlans,
  subscriptions,
  supportRequests,
} from '../db/schema.ts';
import { ensureSeeded } from '../db/seed.ts';
import {
  AuthRequest,
  requireAuth,
  requireSuperAdmin,
  requireTenantAccess,
} from '../middleware/auth.ts';
import {
  callNextPatientInQueue,
  getOrCreateActiveSession,
  getPublicPatientTrackingData,
  getTodayIstDate,
  registerPatientAndIssueToken,
  reorderTokenPriority,
  setQueuePauseState,
  transitionTokenStatus,
  writeAuditLog,
} from './queueEngine.ts';
import {
  dispatchPatientNotification,
  getNotificationProviderStatus,
  retryNotificationLog,
} from './notifications.ts';

const router = Router();

const publicLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 90,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please wait a moment and retry.' },
});

function escapeCsvCell(value: unknown): string {
  const str = String(value ?? '');
  // Mitigate CSV formula injection
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (safe.includes(',') || safe.includes('"') || safe.includes('\n')) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function getActor(req: AuthRequest) {
  return {
    profileId: req.auth?.profileId ?? null,
    email: req.auth?.email ?? 'system',
    role: req.tenant?.role ?? (req.auth?.isSuperAdmin ? 'super_admin' : 'staff'),
  };
}

// ============================================================================
// PUBLIC PATIENT TRACKING ROUTES (No login required; unguessable token secret)
// ============================================================================

router.get('/public/demo-token', publicLimiter, async (_req, res) => {
  try {
    await ensureSeeded();
    const [demo] = await db
      .select({
        trackingSecret: queueTokens.trackingSecret,
        tokenCode: queueTokens.tokenCode,
      })
      .from(queueTokens)
      .where(eq(queueTokens.trackingSecret, 'demo-sahyadri-qc004'))
      .limit(1);

    if (demo) {
      return res.json(demo);
    }

    const [fallback] = await db
      .select({
        trackingSecret: queueTokens.trackingSecret,
        tokenCode: queueTokens.tokenCode,
      })
      .from(queueTokens)
      .orderBy(desc(queueTokens.issuedAt))
      .limit(1);

    return res.json(fallback || { trackingSecret: null, tokenCode: null });
  } catch (err) {
    console.error('Demo token lookup failed:', err);
    return res.status(500).json({ error: 'Unable to load sample tracker' });
  }
});

router.get('/public/track/:trackingSecret', publicLimiter, async (req, res) => {
  try {
    await ensureSeeded();
    const secret = String(req.params.trackingSecret || '').trim();
    if (secret.length < 8 || secret.length > 128) {
      return res.status(400).json({ error: 'Invalid tracking link' });
    }
    const data = await getPublicPatientTrackingData(secret);
    if (!data) {
      return res.status(404).json({ error: 'Token not found or link has expired' });
    }
    return res.json(data);
  } catch (err) {
    console.error('Public tracking error:', err);
    return res.status(500).json({ error: 'Unable to fetch token status' });
  }
});

router.post('/public/track/:trackingSecret/cancel', publicLimiter, async (req, res) => {
  try {
    const secret = String(req.params.trackingSecret || '').trim();
    const [row] = await db
      .select({
        token: queueTokens,
        org: organizations,
      })
      .from(queueTokens)
      .innerJoin(organizations, eq(queueTokens.organizationId, organizations.id))
      .where(eq(queueTokens.trackingSecret, secret))
      .limit(1);

    if (!row) {
      return res.status(404).json({ error: 'Token not found' });
    }
    if (!row.org.allowPatientCancellation) {
      return res
        .status(403)
        .json({ error: 'Online cancellation is disabled by clinic policy. Please contact reception.' });
    }
    if (!['waiting', 'approaching', 'ready', 'paused', 'recalled'].includes(row.token.status)) {
      return res.status(400).json({ error: 'This token can no longer be cancelled.' });
    }

    await transitionTokenStatus(
      row.token.organizationId,
      row.token.id,
      'cancel',
      { profileId: null, email: 'patient-self-service', role: 'patient' },
      'Cancelled by patient via tracking link'
    );

    const updated = await getPublicPatientTrackingData(secret);
    return res.json(updated);
  } catch (err) {
    console.error('Patient cancel error:', err);
    return res.status(500).json({ error: 'Could not cancel token' });
  }
});

router.post('/public/track/:trackingSecret/away', publicLimiter, async (req, res) => {
  try {
    const secret = String(req.params.trackingSecret || '').trim();
    const [token] = await db
      .select()
      .from(queueTokens)
      .where(eq(queueTokens.trackingSecret, secret))
      .limit(1);

    if (!token) {
      return res.status(404).json({ error: 'Token not found' });
    }

    await transitionTokenStatus(
      token.organizationId,
      token.id,
      'toggle_away',
      { profileId: null, email: 'patient-self-service', role: 'patient' }
    );

    const updated = await getPublicPatientTrackingData(secret);
    return res.json(updated);
  } catch (err) {
    console.error('Patient away toggle error:', err);
    return res.status(500).json({ error: 'Could not update waiting status' });
  }
});

// ============================================================================
// AUTHENTICATED SESSION & ORGANIZATION BOOTSTRAP
// ============================================================================

router.get('/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const auth = req.auth!;
    const memberships = await db
      .select({
        membershipId: organizationMembers.id,
        organizationId: organizationMembers.organizationId,
        role: organizationMembers.role,
        branchId: organizationMembers.branchId,
        orgName: organizations.name,
        orgSlug: organizations.slug,
        orgCity: organizations.city,
        orgStatus: organizations.status,
      })
      .from(organizationMembers)
      .innerJoin(organizations, eq(organizationMembers.organizationId, organizations.id))
      .where(
        and(
          eq(organizationMembers.profileId, auth.profileId),
          eq(organizationMembers.isActive, true)
        )
      );

    let accessibleOrgs = memberships.map((m) => ({
      id: m.organizationId,
      name: m.orgName,
      slug: m.orgSlug,
      city: m.orgCity,
      status: m.orgStatus,
      role: auth.isSuperAdmin ? 'super_admin' : m.role,
    }));

    if (auth.isSuperAdmin) {
      const allOrgs = await db.select().from(organizations).orderBy(asc(organizations.name));
      accessibleOrgs = allOrgs.map((o) => ({
        id: o.id,
        name: o.name,
        slug: o.slug,
        city: o.city,
        status: o.status,
        role: 'super_admin',
      }));
    }

    const requestedOrgId = (req.headers['x-organization-id'] as string) || accessibleOrgs[0]?.id;
    const activeOrgMeta =
      accessibleOrgs.find((o) => o.id === requestedOrgId) || accessibleOrgs[0] || null;

    let activeOrganization = null;
    let branches: (typeof hospitalBranches.$inferSelect)[] = [];
    let subscription = null;

    if (activeOrgMeta) {
      [activeOrganization] = await db
        .select()
        .from(organizations)
        .where(eq(organizations.id, activeOrgMeta.id))
        .limit(1);

      branches = await db
        .select()
        .from(hospitalBranches)
        .where(eq(hospitalBranches.organizationId, activeOrgMeta.id))
        .orderBy(desc(hospitalBranches.isPrimary), asc(hospitalBranches.name));

      [subscription] = await db
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.organizationId, activeOrgMeta.id))
        .limit(1);
    }

    return res.json({
      profile: auth,
      organizations: accessibleOrgs,
      activeOrganization,
      activeRole: activeOrgMeta?.role ?? (auth.isSuperAdmin ? 'super_admin' : 'receptionist'),
      branches,
      subscription,
      providers: {
        notifications: getNotificationProviderStatus(),
        razorpay: {
          configured: Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET),
          mode: process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET ? 'live' : 'simulated',
        },
      },
    });
  } catch (err) {
    console.error('Failed to load user session:', err);
    return res.status(500).json({ error: 'Failed to load account session' });
  }
});

const createOrgSchema = z.object({
  name: z.string().min(2).max(120),
  city: z.string().min(2).max(60),
  state: z.string().min(2).max(60).optional(),
  address: z.string().max(250).optional(),
  phone: z.string().max(30).optional(),
  email: z.string().email().optional().or(z.literal('')),
  tokenPrefix: z.string().min(1).max(5).optional(),
  planCode: z.enum(['basic', 'standard', 'pro', 'enterprise']).optional(),
});

router.post('/organizations', requireAuth, async (req: AuthRequest, res) => {
  try {
    const parsed = createOrgSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid organization details', details: parsed.error.flatten() });
    }
    const data = parsed.data;
    const baseSlug = data.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40);
    const slug = `${baseSlug}-${Math.floor(100 + Math.random() * 900)}`;

    const [org] = await db
      .insert(organizations)
      .values({
        name: data.name.trim(),
        slug,
        city: data.city.trim(),
        state: data.state?.trim() || 'Maharashtra',
        address: data.address?.trim() || '',
        phone: data.phone?.trim() || '',
        email: data.email?.trim() || req.auth!.email,
        tokenPrefix: (data.tokenPrefix || 'QC').toUpperCase(),
        status: 'trial',
      })
      .returning();

    const [branch] = await db
      .insert(hospitalBranches)
      .values({
        organizationId: org.id,
        name: 'Main Centre',
        address: org.address,
        phone: org.phone,
        isPrimary: true,
      })
      .returning();

    await db.insert(organizationMembers).values({
      organizationId: org.id,
      branchId: branch.id,
      profileId: req.auth!.profileId,
      role: 'hospital_admin',
      displayName: req.auth!.fullName,
      email: req.auth!.email,
    });

    const planCode = data.planCode || 'standard';
    const [plan] = await db
      .select()
      .from(subscriptionPlans)
      .where(eq(subscriptionPlans.code, planCode))
      .limit(1);

    const trialEnd = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
    await db.insert(subscriptions).values({
      organizationId: org.id,
      planCode,
      status: 'trial',
      monthlyPriceInr: plan?.priceInr ?? 999,
      trialEndsAt: trialEnd,
      currentPeriodEnd: trialEnd,
    });

    await writeAuditLog(org.id, getActor(req), 'organization.create', 'organization', org.id, {
      name: org.name,
      planCode,
    });

    return res.status(201).json(org);
  } catch (err) {
    console.error('Create organization failed:', err);
    return res.status(500).json({ error: 'Failed to create hospital organization' });
  }
});

// ============================================================================
// OVERVIEW & LIVE QUEUE ENGINE ROUTES
// ============================================================================

router.get('/overview', requireAuth, requireTenantAccess(), async (req: AuthRequest, res) => {
  try {
    const orgId = req.tenant!.organizationId;
    const today = getTodayIstDate();
    const startOfDay = new Date(`${today}T00:00:00+05:30`);

    const todayTokens = await db
      .select({
        token: queueTokens,
        doctorName: doctors.fullName,
        doctorRoom: doctors.roomNumber,
        patientName: patients.fullName,
      })
      .from(queueTokens)
      .innerJoin(doctors, eq(queueTokens.doctorId, doctors.id))
      .innerJoin(patients, eq(queueTokens.patientId, patients.id))
      .where(and(eq(queueTokens.organizationId, orgId), gte(queueTokens.issuedAt, startOfDay)))
      .orderBy(desc(queueTokens.issuedAt));

    const orgDoctors = await db
      .select({
        doctor: doctors,
        queue: queues,
        departmentName: departments.name,
      })
      .from(doctors)
      .leftJoin(queues, eq(queues.doctorId, doctors.id))
      .leftJoin(departments, eq(doctors.departmentId, departments.id))
      .where(and(eq(doctors.organizationId, orgId), eq(doctors.isActive, true)))
      .orderBy(asc(doctors.fullName));

    const waitingStatuses = ['waiting', 'approaching', 'ready', 'recalled', 'paused'];
    const totalToday = todayTokens.length;
    const currentlyWaiting = todayTokens.filter((t) => waitingStatuses.includes(t.token.status)).length;
    const currentlyConsulting = todayTokens.filter((t) =>
      ['in_consultation', 'called'].includes(t.token.status)
    ).length;
    const completedToday = todayTokens.filter((t) => t.token.status === 'completed').length;
    const approachingCount = todayTokens.filter((t) =>
      ['approaching', 'ready'].includes(t.token.status)
    ).length;
    const absentToday = todayTokens.filter((t) => t.token.status === 'absent').length;

    const waitingItems = todayTokens.filter((t) => waitingStatuses.includes(t.token.status));
    const avgWaitMinutes =
      waitingItems.length > 0
        ? Math.round(
            waitingItems.reduce((sum, item) => sum + item.token.estimatedWaitMinutes, 0) /
              waitingItems.length
          )
        : 0;

    const activeDoctors = orgDoctors.filter(
      (d) => d.doctor.availabilityStatus === 'available' && d.queue?.status !== 'paused'
    ).length;

    const doctorSummaries = orgDoctors.map((d) => {
      const docTokens = todayTokens.filter((t) => t.token.doctorId === d.doctor.id);
      const serving =
        docTokens.find((t) => t.token.status === 'in_consultation') ||
        docTokens.find((t) => t.token.status === 'called') ||
        null;
      const waiting = docTokens.filter((t) => waitingStatuses.includes(t.token.status)).length;
      const completed = docTokens.filter((t) => t.token.status === 'completed').length;
      return {
        doctorId: d.doctor.id,
        fullName: d.doctor.fullName,
        specialization: d.doctor.specialization,
        departmentName: d.departmentName || 'General',
        roomNumber: d.doctor.roomNumber,
        availabilityStatus: d.doctor.availabilityStatus,
        queueStatus: d.queue?.status || 'active',
        pauseReason: d.queue?.pauseReason || null,
        currentlyServingToken: serving?.token.tokenCode || null,
        currentlyServingPatient: serving?.patientName || null,
        waitingCount: waiting,
        completedCount: completed,
        avgConsultationMinutes: d.doctor.avgConsultationMinutes,
      };
    });

    const approachingPatients = todayTokens
      .filter((t) => ['ready', 'approaching', 'called'].includes(t.token.status))
      .sort((a, b) => a.token.waitingPosition - b.token.waitingPosition)
      .slice(0, 8)
      .map((t) => ({
        id: t.token.id,
        tokenCode: t.token.tokenCode,
        patientName: t.patientName,
        doctorName: t.doctorName,
        doctorRoom: t.doctorRoom,
        status: t.token.status,
        waitingPosition: t.token.waitingPosition,
        estimatedWaitMinutes: t.token.estimatedWaitMinutes,
        isTemporarilyAway: t.token.isTemporarilyAway,
        isEmergency: t.token.isEmergency,
      }));

    return res.json({
      kpis: {
        totalToday,
        currentlyWaiting,
        currentlyConsulting,
        completedToday,
        avgWaitMinutes,
        activeDoctors,
        totalDoctors: orgDoctors.length,
        approachingCount,
        absentToday,
      },
      doctorSummaries,
      approachingPatients,
    });
  } catch (err) {
    console.error('Overview fetch failed:', err);
    return res.status(500).json({ error: 'Failed to load dashboard overview' });
  }
});

router.get('/queues/live', requireAuth, requireTenantAccess(), async (req: AuthRequest, res) => {
  try {
    const orgId = req.tenant!.organizationId;
    const doctorIdFilter = req.query.doctorId as string | undefined;
    const includeCompleted = req.query.includeCompleted === 'true';

    const orgDoctors = await db
      .select({
        doctor: doctors,
        queue: queues,
        departmentName: departments.name,
      })
      .from(doctors)
      .leftJoin(queues, eq(queues.doctorId, doctors.id))
      .leftJoin(departments, eq(doctors.departmentId, departments.id))
      .where(and(eq(doctors.organizationId, orgId), eq(doctors.isActive, true)))
      .orderBy(asc(doctors.fullName));

    // Ensure every active doctor has an active queue & today session
    const sessionIds: string[] = [];
    const queueDetails = [];

    for (const row of orgDoctors) {
      const { queue, session } = await getOrCreateActiveSession(orgId, row.doctor.id);
      sessionIds.push(session.id);
      queueDetails.push({
        queueId: queue.id,
        sessionId: session.id,
        doctorId: row.doctor.id,
        doctorName: row.doctor.fullName,
        specialization: row.doctor.specialization,
        departmentId: row.doctor.departmentId,
        departmentName: row.departmentName || 'General',
        roomNumber: row.doctor.roomNumber,
        tokenPrefix: row.doctor.tokenPrefix,
        avgConsultationMinutes: row.doctor.avgConsultationMinutes,
        availabilityStatus: row.doctor.availabilityStatus,
        queueStatus: queue.status,
        pauseReason: queue.pauseReason,
        lastTokenNumber: queue.lastTokenNumber,
      });
    }

    if (sessionIds.length === 0) {
      return res.json({ queues: [], tokens: [] });
    }

    const conditions = [
      eq(queueTokens.organizationId, orgId),
      inArray(queueTokens.sessionId, sessionIds),
    ];

    if (doctorIdFilter && doctorIdFilter !== 'all') {
      conditions.push(eq(queueTokens.doctorId, doctorIdFilter));
    }

    if (!includeCompleted) {
      conditions.push(
        inArray(queueTokens.status, [
          'in_consultation',
          'called',
          'ready',
          'approaching',
          'waiting',
          'recalled',
          'paused',
          'absent',
        ])
      );
    }

    const tokenRows = await db
      .select({
        token: queueTokens,
        patient: patients,
        doctor: doctors,
        departmentName: departments.name,
      })
      .from(queueTokens)
      .innerJoin(patients, eq(queueTokens.patientId, patients.id))
      .innerJoin(doctors, eq(queueTokens.doctorId, doctors.id))
      .leftJoin(departments, eq(queueTokens.departmentId, departments.id))
      .where(and(...conditions))
      .orderBy(asc(queueTokens.priorityRank), asc(queueTokens.tokenNumber));

    const tokens = tokenRows.map((r) => ({
      id: r.token.id,
      tokenNumber: r.token.tokenNumber,
      tokenCode: r.token.tokenCode,
      trackingSecret: r.token.trackingSecret,
      status: r.token.status,
      waitingPosition: r.token.waitingPosition,
      estimatedWaitMinutes: r.token.estimatedWaitMinutes,
      consultationCategory: r.token.consultationCategory,
      isEmergency: r.token.isEmergency,
      priorityRank: r.token.priorityRank,
      isTemporarilyAway: r.token.isTemporarilyAway,
      notes: r.token.notes,
      issuedAt: r.token.issuedAt,
      calledAt: r.token.calledAt,
      consultationStartedAt: r.token.consultationStartedAt,
      completedAt: r.token.completedAt,
      absentAt: r.token.absentAt,
      doctorId: r.doctor.id,
      doctorName: r.doctor.fullName,
      roomNumber: r.doctor.roomNumber,
      departmentName: r.departmentName || 'General',
      patient: {
        id: r.patient.id,
        fullName: r.patient.fullName,
        mobileNumber: r.patient.mobileNumber,
        notificationPreference: r.patient.notificationPreference,
        communicationConsent: r.patient.communicationConsent,
      },
    }));

    return res.json({ queues: queueDetails, tokens });
  } catch (err) {
    console.error('Live queue fetch failed:', err);
    return res.status(500).json({ error: 'Failed to load live queues' });
  }
});

const registerSchema = z.object({
  doctorId: z.string().uuid(),
  fullName: z.string().min(2).max(100),
  mobileNumber: z.string().min(8).max(20),
  consultationCategory: z.string().max(60).optional(),
  notificationPreference: z.enum(['whatsapp', 'sms', 'in_app']).optional(),
  communicationConsent: z.boolean().optional(),
  isEmergency: z.boolean().optional(),
  emergencyReason: z.string().max(200).optional(),
  isTemporarilyAway: z.boolean().optional(),
  notes: z.string().max(200).optional(),
  allowDuplicate: z.boolean().optional(),
});

router.post(
  '/queues/register',
  requireAuth,
  requireTenantAccess(['hospital_admin', 'receptionist', 'doctor']),
  async (req: AuthRequest, res) => {
    try {
      const parsed = registerSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Please check patient name, phone number, and doctor selection.' });
      }

      const result = await registerPatientAndIssueToken(
        {
          organizationId: req.tenant!.organizationId,
          ...parsed.data,
        },
        getActor(req)
      );

      return res.status(201).json(result);
    } catch (err: any) {
      const status = err?.statusCode || 500;
      return res.status(status).json({
        error: err?.message || 'Failed to register patient',
        existingTokenCode: err?.existingTokenCode,
      });
    }
  }
);

router.post(
  '/queues/:doctorId/call-next',
  requireAuth,
  requireTenantAccess(['hospital_admin', 'receptionist', 'doctor']),
  async (req: AuthRequest, res) => {
    try {
      const updated = await callNextPatientInQueue(
        req.tenant!.organizationId,
        req.params.doctorId,
        getActor(req)
      );
      return res.json(updated);
    } catch (err: any) {
      return res.status(err?.statusCode || 500).json({
        error: err?.message || 'Unable to call next patient',
      });
    }
  }
);

router.post(
  '/queues/:doctorId/pause',
  requireAuth,
  requireTenantAccess(['hospital_admin', 'receptionist', 'doctor']),
  async (req: AuthRequest, res) => {
    try {
      const paused = Boolean(req.body?.paused);
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.slice(0, 140) : undefined;
      const queue = await setQueuePauseState(
        req.tenant!.organizationId,
        req.params.doctorId,
        paused,
        reason,
        getActor(req)
      );
      return res.json(queue);
    } catch (err: any) {
      return res.status(err?.statusCode || 500).json({
        error: err?.message || 'Failed to update queue state',
      });
    }
  }
);

const tokenActionSchema = z.object({
  action: z.enum(['call', 'start_consultation', 'complete', 'absent', 'recall', 'cancel', 'toggle_away']),
  reason: z.string().max(200).optional(),
});

router.post(
  '/tokens/:tokenId/action',
  requireAuth,
  requireTenantAccess(['hospital_admin', 'receptionist', 'doctor']),
  async (req: AuthRequest, res) => {
    try {
      const parsed = tokenActionSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid token action' });
      }
      const updated = await transitionTokenStatus(
        req.tenant!.organizationId,
        req.params.tokenId,
        parsed.data.action,
        getActor(req),
        parsed.data.reason
      );
      return res.json(updated);
    } catch (err: any) {
      return res.status(err?.statusCode || 500).json({
        error: err?.message || 'Failed to update token status',
      });
    }
  }
);

const reorderSchema = z.object({
  direction: z.enum(['up', 'down', 'emergency']),
  reason: z.string().min(3).max(200),
});

router.post(
  '/tokens/:tokenId/reorder',
  requireAuth,
  requireTenantAccess(['hospital_admin', 'receptionist', 'doctor']),
  async (req: AuthRequest, res) => {
    try {
      const parsed = reorderSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'A brief reason (3+ chars) is required to audit queue reordering.' });
      }
      const updated = await reorderTokenPriority(
        req.tenant!.organizationId,
        req.params.tokenId,
        parsed.data.direction,
        parsed.data.reason,
        getActor(req)
      );
      return res.json(updated);
    } catch (err: any) {
      return res.status(err?.statusCode || 500).json({
        error: err?.message || 'Failed to reorder token',
      });
    }
  }
);

router.post(
  '/tokens/:tokenId/notify',
  requireAuth,
  requireTenantAccess(['hospital_admin', 'receptionist', 'doctor']),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.tenant!.organizationId;
      const [row] = await db
        .select({
          token: queueTokens,
          patient: patients,
          doctor: doctors,
          org: organizations,
        })
        .from(queueTokens)
        .innerJoin(patients, eq(queueTokens.patientId, patients.id))
        .innerJoin(doctors, eq(queueTokens.doctorId, doctors.id))
        .innerJoin(organizations, eq(queueTokens.organizationId, organizations.id))
        .where(and(eq(queueTokens.id, req.params.tokenId), eq(queueTokens.organizationId, orgId)))
        .limit(1);

      if (!row) {
        return res.status(404).json({ error: 'Token not found' });
      }

      const eventType =
        row.token.status === 'called'
          ? 'token_called'
          : row.token.waitingPosition <= 1
            ? 'threshold_1'
            : row.token.waitingPosition <= 3
              ? 'threshold_3'
              : 'token_generated';

      const log = await dispatchPatientNotification({
        organizationId: orgId,
        tokenId: row.token.id,
        trackingSecret: row.token.trackingSecret,
        patientId: row.patient.id,
        mobileNumber: row.patient.mobileNumber,
        preferredChannel: row.patient.notificationPreference,
        communicationConsent: row.patient.communicationConsent,
        eventType,
        tokenCode: row.token.tokenCode,
        doctorName: row.doctor.fullName,
        roomNumber: row.doctor.roomNumber,
        hospitalName: row.org.name,
        patientsAhead: row.token.waitingPosition,
        estimatedWaitMinutes: row.token.estimatedWaitMinutes,
        forceResend: true,
      });

      await writeAuditLog(orgId, getActor(req), 'notification.resend', 'queue_token', row.token.id, {
        tokenCode: row.token.tokenCode,
        channel: log?.channel,
      });

      return res.json(log);
    } catch (err) {
      console.error('Manual notification dispatch failed:', err);
      return res.status(500).json({ error: 'Failed to send notification' });
    }
  }
);

router.get('/notifications', requireAuth, requireTenantAccess(), async (req: AuthRequest, res) => {
  try {
    const orgId = req.tenant!.organizationId;
    const logs = await db
      .select({
        log: notificationLogs,
        tokenCode: queueTokens.tokenCode,
        patientName: patients.fullName,
      })
      .from(notificationLogs)
      .innerJoin(queueTokens, eq(notificationLogs.tokenId, queueTokens.id))
      .innerJoin(patients, eq(notificationLogs.patientId, patients.id))
      .where(eq(notificationLogs.organizationId, orgId))
      .orderBy(desc(notificationLogs.createdAt))
      .limit(60);

    return res.json({
      providerStatus: getNotificationProviderStatus(),
      logs: logs.map((r) => ({
        ...r.log,
        tokenCode: r.tokenCode,
        patientName: r.patientName,
      })),
    });
  } catch (err) {
    console.error('Notification logs fetch failed:', err);
    return res.status(500).json({ error: 'Failed to fetch notification logs' });
  }
});

router.post(
  '/notifications/:logId/retry',
  requireAuth,
  requireTenantAccess(['hospital_admin', 'receptionist']),
  async (req: AuthRequest, res) => {
    try {
      const updated = await retryNotificationLog(req.tenant!.organizationId, req.params.logId);
      if (!updated) return res.status(404).json({ error: 'Notification log not found' });
      return res.json(updated);
    } catch (err) {
      console.error('Retry notification failed:', err);
      return res.status(500).json({ error: 'Failed to retry notification' });
    }
  }
);

// ============================================================================
// DOCTORS, SCHEDULES, DEPARTMENTS & BRANCHES
// ============================================================================

router.get('/doctors', requireAuth, requireTenantAccess(), async (req: AuthRequest, res) => {
  try {
    const orgId = req.tenant!.organizationId;
    const rows = await db
      .select({
        doctor: doctors,
        departmentName: departments.name,
        branchName: hospitalBranches.name,
        queueStatus: queues.status,
      })
      .from(doctors)
      .leftJoin(departments, eq(doctors.departmentId, departments.id))
      .leftJoin(hospitalBranches, eq(doctors.branchId, hospitalBranches.id))
      .leftJoin(queues, eq(queues.doctorId, doctors.id))
      .where(eq(doctors.organizationId, orgId))
      .orderBy(asc(doctors.fullName));

    const schedules = await db
      .select()
      .from(doctorSchedules)
      .where(eq(doctorSchedules.organizationId, orgId))
      .orderBy(asc(doctorSchedules.dayOfWeek));

    const today = getTodayIstDate();
    const startOfDay = new Date(`${today}T00:00:00+05:30`);
    const todayCounts = await db
      .select({
        doctorId: queueTokens.doctorId,
        status: queueTokens.status,
        count: sql<number>`count(*)::int`,
      })
      .from(queueTokens)
      .where(and(eq(queueTokens.organizationId, orgId), gte(queueTokens.issuedAt, startOfDay)))
      .groupBy(queueTokens.doctorId, queueTokens.status);

    return res.json(
      rows.map((r) => {
        const stats = todayCounts.filter((c) => c.doctorId === r.doctor.id);
        const completedToday = stats.find((s) => s.status === 'completed')?.count ?? 0;
        const waitingToday = stats
          .filter((s) => ['waiting', 'approaching', 'ready', 'recalled', 'paused'].includes(s.status))
          .reduce((a, b) => a + b.count, 0);
        return {
          ...r.doctor,
          departmentName: r.departmentName || 'Unassigned',
          branchName: r.branchName || 'Main Centre',
          queueStatus: r.queueStatus || 'active',
          completedToday,
          waitingToday,
          schedules: schedules.filter((s) => s.doctorId === r.doctor.id),
        };
      })
    );
  } catch (err) {
    console.error('Doctors fetch failed:', err);
    return res.status(500).json({ error: 'Failed to load doctors' });
  }
});

const doctorSchema = z.object({
  fullName: z.string().min(2).max(100),
  specialization: z.string().min(2).max(80),
  qualification: z.string().max(100).optional(),
  departmentId: z.string().uuid().nullable().optional(),
  branchId: z.string().uuid().nullable().optional(),
  roomNumber: z.string().min(1).max(40).optional(),
  tokenPrefix: z.string().min(1).max(5).optional(),
  avgConsultationMinutes: z.number().int().min(3).max(90).optional(),
});

router.post(
  '/doctors',
  requireAuth,
  requireTenantAccess(['hospital_admin']),
  async (req: AuthRequest, res) => {
    try {
      const parsed = doctorSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid doctor fields' });
      }
      const orgId = req.tenant!.organizationId;

      // Enforce subscription doctor limit
      const [sub] = await db
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.organizationId, orgId))
        .limit(1);
      if (sub) {
        const [plan] = await db
          .select()
          .from(subscriptionPlans)
          .where(eq(subscriptionPlans.code, sub.planCode))
          .limit(1);
        const activeDocs = await db
          .select({ count: sql<number>`count(*)::int` })
          .from(doctors)
          .where(and(eq(doctors.organizationId, orgId), eq(doctors.isActive, true)));
        if (plan && (activeDocs[0]?.count ?? 0) >= plan.maxDoctors) {
          return res.status(403).json({
            error: `Your ${plan.name} plan allows up to ${plan.maxDoctors} active doctor(s). Upgrade your plan in Settings to add more doctors.`,
          });
        }
      }

      const [doc] = await db
        .insert(doctors)
        .values({
          organizationId: orgId,
          fullName: parsed.data.fullName.trim(),
          specialization: parsed.data.specialization.trim(),
          qualification: parsed.data.qualification?.trim() || 'MBBS, MD',
          departmentId: parsed.data.departmentId || null,
          branchId: parsed.data.branchId || null,
          roomNumber: parsed.data.roomNumber?.trim() || 'Cabin 1',
          tokenPrefix: (parsed.data.tokenPrefix || 'QC').toUpperCase(),
          avgConsultationMinutes: parsed.data.avgConsultationMinutes ?? 10,
        })
        .returning();

      await getOrCreateActiveSession(orgId, doc.id);

      // Create default Mon-Sat schedule
      const defaultSched = [1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
        organizationId: orgId,
        doctorId: doc.id,
        dayOfWeek,
        startTime: '09:30',
        endTime: dayOfWeek === 6 ? '14:30' : '18:30',
        maxTokens: 50,
      }));
      await db.insert(doctorSchedules).values(defaultSched).onConflictDoNothing();

      await writeAuditLog(orgId, getActor(req), 'doctor.create', 'doctor', doc.id, {
        fullName: doc.fullName,
      });

      return res.status(201).json(doc);
    } catch (err) {
      console.error('Create doctor failed:', err);
      return res.status(500).json({ error: 'Failed to add doctor' });
    }
  }
);

router.patch(
  '/doctors/:doctorId',
  requireAuth,
  requireTenantAccess(['hospital_admin', 'doctor']),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.tenant!.organizationId;
      const updates: Partial<typeof doctors.$inferInsert> = { updatedAt: new Date() };
      if (typeof req.body.fullName === 'string') updates.fullName = req.body.fullName.trim();
      if (typeof req.body.specialization === 'string') updates.specialization = req.body.specialization.trim();
      if (typeof req.body.qualification === 'string') updates.qualification = req.body.qualification.trim();
      if (typeof req.body.roomNumber === 'string') updates.roomNumber = req.body.roomNumber.trim();
      if (typeof req.body.tokenPrefix === 'string') updates.tokenPrefix = req.body.tokenPrefix.trim().toUpperCase();
      if (typeof req.body.avgConsultationMinutes === 'number') {
        updates.avgConsultationMinutes = Math.max(3, Math.min(90, Math.round(req.body.avgConsultationMinutes)));
      }
      if (['available', 'on_break', 'offline'].includes(req.body.availabilityStatus)) {
        updates.availabilityStatus = req.body.availabilityStatus;
      }
      if (typeof req.body.isActive === 'boolean' && req.tenant!.role !== 'doctor') {
        updates.isActive = req.body.isActive;
      }
      if (req.body.departmentId !== undefined) {
        updates.departmentId = req.body.departmentId || null;
      }

      const [updated] = await db
        .update(doctors)
        .set(updates)
        .where(and(eq(doctors.id, req.params.doctorId), eq(doctors.organizationId, orgId)))
        .returning();

      if (!updated) return res.status(404).json({ error: 'Doctor not found' });

      await writeAuditLog(orgId, getActor(req), 'doctor.update', 'doctor', updated.id, updates);
      return res.json(updated);
    } catch (err) {
      console.error('Update doctor failed:', err);
      return res.status(500).json({ error: 'Failed to update doctor' });
    }
  }
);

router.delete(
  '/doctors/:doctorId',
  requireAuth,
  requireTenantAccess(['hospital_admin']),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.tenant!.organizationId;
      const [removed] = await db
        .update(doctors)
        .set({ isActive: false, availabilityStatus: 'offline', updatedAt: new Date() })
        .where(and(eq(doctors.id, req.params.doctorId), eq(doctors.organizationId, orgId)))
        .returning();

      if (!removed) return res.status(404).json({ error: 'Doctor not found' });
      await writeAuditLog(orgId, getActor(req), 'doctor.deactivate', 'doctor', removed.id, {
        fullName: removed.fullName,
      });
      return res.json({ success: true });
    } catch (err) {
      console.error('Deactivate doctor failed:', err);
      return res.status(500).json({ error: 'Failed to remove doctor' });
    }
  }
);

router.put(
  '/doctors/:doctorId/schedules',
  requireAuth,
  requireTenantAccess(['hospital_admin', 'doctor']),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.tenant!.organizationId;
      const items = z
        .array(
          z.object({
            dayOfWeek: z.number().int().min(0).max(6),
            startTime: z.string().regex(/^\d{2}:\d{2}$/),
            endTime: z.string().regex(/^\d{2}:\d{2}$/),
            maxTokens: z.number().int().min(5).max(300).optional(),
            isActive: z.boolean(),
          })
        )
        .safeParse(req.body?.schedules);

      if (!items.success) {
        return res.status(400).json({ error: 'Invalid schedule entries' });
      }

      for (const s of items.data) {
        await db
          .insert(doctorSchedules)
          .values({
            organizationId: orgId,
            doctorId: req.params.doctorId,
            dayOfWeek: s.dayOfWeek,
            startTime: s.startTime,
            endTime: s.endTime,
            maxTokens: s.maxTokens ?? 50,
            isActive: s.isActive,
          })
          .onConflictDoUpdate({
            target: [doctorSchedules.doctorId, doctorSchedules.dayOfWeek],
            set: {
              startTime: s.startTime,
              endTime: s.endTime,
              maxTokens: s.maxTokens ?? 50,
              isActive: s.isActive,
              updatedAt: new Date(),
            },
          });
      }

      const fresh = await db
        .select()
        .from(doctorSchedules)
        .where(
          and(
            eq(doctorSchedules.doctorId, req.params.doctorId),
            eq(doctorSchedules.organizationId, orgId)
          )
        )
        .orderBy(asc(doctorSchedules.dayOfWeek));

      return res.json(fresh);
    } catch (err) {
      console.error('Schedule update failed:', err);
      return res.status(500).json({ error: 'Failed to save doctor schedule' });
    }
  }
);

router.get('/departments', requireAuth, requireTenantAccess(), async (req: AuthRequest, res) => {
  try {
    const orgId = req.tenant!.organizationId;
    const rows = await db
      .select()
      .from(departments)
      .where(eq(departments.organizationId, orgId))
      .orderBy(asc(departments.name));

    const docCounts = await db
      .select({
        departmentId: doctors.departmentId,
        count: sql<number>`count(*)::int`,
      })
      .from(doctors)
      .where(and(eq(doctors.organizationId, orgId), eq(doctors.isActive, true)))
      .groupBy(doctors.departmentId);

    return res.json(
      rows.map((d) => ({
        ...d,
        doctorCount: docCounts.find((c) => c.departmentId === d.id)?.count ?? 0,
      }))
    );
  } catch (err) {
    console.error('Departments fetch failed:', err);
    return res.status(500).json({ error: 'Failed to load departments' });
  }
});

router.post(
  '/departments',
  requireAuth,
  requireTenantAccess(['hospital_admin']),
  async (req: AuthRequest, res) => {
    try {
      const parsed = z
        .object({
          name: z.string().min(2).max(80),
          description: z.string().max(200).optional(),
          floorOrWing: z.string().max(80).optional(),
          branchId: z.string().uuid().nullable().optional(),
        })
        .safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: 'Invalid department details' });

      const [dept] = await db
        .insert(departments)
        .values({
          organizationId: req.tenant!.organizationId,
          name: parsed.data.name.trim(),
          description: parsed.data.description?.trim() || '',
          floorOrWing: parsed.data.floorOrWing?.trim() || 'Ground Floor',
          branchId: parsed.data.branchId || null,
        })
        .returning();

      await writeAuditLog(req.tenant!.organizationId, getActor(req), 'department.create', 'department', dept.id, {
        name: dept.name,
      });
      return res.status(201).json(dept);
    } catch (err: any) {
      if (err?.code === '23505') {
        return res.status(409).json({ error: 'A department with this name already exists.' });
      }
      console.error('Create department failed:', err);
      return res.status(500).json({ error: 'Failed to create department' });
    }
  }
);

router.delete(
  '/departments/:departmentId',
  requireAuth,
  requireTenantAccess(['hospital_admin']),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.tenant!.organizationId;
      await db
        .delete(departments)
        .where(and(eq(departments.id, req.params.departmentId), eq(departments.organizationId, orgId)));
      return res.json({ success: true });
    } catch (err) {
      console.error('Delete department failed:', err);
      return res.status(500).json({ error: 'Failed to delete department' });
    }
  }
);

router.post(
  '/branches',
  requireAuth,
  requireTenantAccess(['hospital_admin']),
  async (req: AuthRequest, res) => {
    try {
      const parsed = z
        .object({
          name: z.string().min(2).max(100),
          address: z.string().max(250).optional(),
          phone: z.string().max(30).optional(),
        })
        .safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: 'Invalid branch details' });

      const [branch] = await db
        .insert(hospitalBranches)
        .values({
          organizationId: req.tenant!.organizationId,
          name: parsed.data.name.trim(),
          address: parsed.data.address?.trim() || '',
          phone: parsed.data.phone?.trim() || '',
          isPrimary: false,
        })
        .returning();

      return res.status(201).json(branch);
    } catch (err) {
      console.error('Create branch failed:', err);
      return res.status(500).json({ error: 'Failed to add branch' });
    }
  }
);

// ============================================================================
// PATIENT VISIT HISTORY (Queue records only — no clinical diagnoses)
// ============================================================================

router.get('/patients/history', requireAuth, requireTenantAccess(), async (req: AuthRequest, res) => {
  try {
    const orgId = req.tenant!.organizationId;
    const search = String(req.query.search || '').trim().toLowerCase();
    const statusFilter = String(req.query.status || 'all');

    const rows = await db
      .select({
        token: queueTokens,
        patient: patients,
        doctorName: doctors.fullName,
        departmentName: departments.name,
      })
      .from(queueTokens)
      .innerJoin(patients, eq(queueTokens.patientId, patients.id))
      .innerJoin(doctors, eq(queueTokens.doctorId, doctors.id))
      .leftJoin(departments, eq(queueTokens.departmentId, departments.id))
      .where(eq(queueTokens.organizationId, orgId))
      .orderBy(desc(queueTokens.issuedAt))
      .limit(150);

    const filtered = rows
      .filter((r) => {
        if (statusFilter !== 'all' && r.token.status !== statusFilter) return false;
        if (!search) return true;
        return (
          r.patient.fullName.toLowerCase().includes(search) ||
          r.token.tokenCode.toLowerCase().includes(search) ||
          r.patient.mobileNumber.includes(search) ||
          r.doctorName.toLowerCase().includes(search)
        );
      })
      .map((r) => {
        const waitMs =
          r.token.consultationStartedAt && r.token.issuedAt
            ? Math.max(0, r.token.consultationStartedAt.getTime() - r.token.issuedAt.getTime())
            : null;
        const consultMs =
          r.token.completedAt && r.token.consultationStartedAt
            ? Math.max(0, r.token.completedAt.getTime() - r.token.consultationStartedAt.getTime())
            : null;

        return {
          id: r.token.id,
          tokenCode: r.token.tokenCode,
          trackingSecret: r.token.trackingSecret,
          patientName: r.patient.fullName,
          mobileMasked:
            r.patient.mobileNumber.length >= 4
              ? `••••••${r.patient.mobileNumber.slice(-4)}`
              : '••••',
          notificationPreference: r.patient.notificationPreference,
          communicationConsent: r.patient.communicationConsent,
          doctorName: r.doctorName,
          departmentName: r.departmentName || 'General',
          consultationCategory: r.token.consultationCategory,
          isEmergency: r.token.isEmergency,
          status: r.token.status,
          issuedAt: r.token.issuedAt,
          completedAt: r.token.completedAt,
          actualWaitMinutes: waitMs !== null ? Math.round(waitMs / 60000) : null,
          consultationMinutes: consultMs !== null ? Math.round(consultMs / 60000) : null,
        };
      });

    return res.json(filtered);
  } catch (err) {
    console.error('Patient history fetch failed:', err);
    return res.status(500).json({ error: 'Failed to load patient queue history' });
  }
});

// ============================================================================
// OPERATIONAL ANALYTICS & CSV EXPORT
// ============================================================================

async function computeAnalytics(orgId: string, days: number, doctorId?: string) {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const conditions = [eq(queueTokens.organizationId, orgId), gte(queueTokens.issuedAt, since)];
  if (doctorId && doctorId !== 'all') {
    conditions.push(eq(queueTokens.doctorId, doctorId));
  }

  const rows = await db
    .select({
      token: queueTokens,
      doctorName: doctors.fullName,
      departmentName: departments.name,
    })
    .from(queueTokens)
    .innerJoin(doctors, eq(queueTokens.doctorId, doctors.id))
    .leftJoin(departments, eq(queueTokens.departmentId, departments.id))
    .where(and(...conditions))
    .orderBy(asc(queueTokens.issuedAt));

  const consultRows = await db
    .select()
    .from(consultations)
    .where(and(eq(consultations.organizationId, orgId), gte(consultations.startedAt, since)));

  const totalRegistrations = rows.length;
  const completedCount = rows.filter((r) => r.token.status === 'completed').length;
  const cancelledCount = rows.filter((r) => r.token.status === 'cancelled').length;
  const absentCount = rows.filter((r) => r.token.status === 'absent').length;

  const validConsultDurations = consultRows
    .map((c) => c.durationSeconds ?? 0)
    .filter((s) => s > 0);
  const avgConsultationMinutes =
    validConsultDurations.length > 0
      ? Math.round(
          validConsultDurations.reduce((a, b) => a + b, 0) / validConsultDurations.length / 60
        )
      : 10;

  const waitSamples = rows
    .filter((r) => r.token.consultationStartedAt)
    .map((r) =>
      Math.max(
        0,
        Math.round(
          (r.token.consultationStartedAt!.getTime() - r.token.issuedAt.getTime()) / 60000
        )
      )
    );
  const avgWaitingMinutes =
    waitSamples.length > 0
      ? Math.round(waitSamples.reduce((a, b) => a + b, 0) / waitSamples.length)
      : 0;

  // Doctor-wise volume
  const byDoctorMap = new Map<
    string,
    { doctorName: string; total: number; completed: number; absent: number; cancelled: number }
  >();
  for (const r of rows) {
    const existing = byDoctorMap.get(r.token.doctorId) || {
      doctorName: r.doctorName,
      total: 0,
      completed: 0,
      absent: 0,
      cancelled: 0,
    };
    existing.total += 1;
    if (r.token.status === 'completed') existing.completed += 1;
    if (r.token.status === 'absent') existing.absent += 1;
    if (r.token.status === 'cancelled') existing.cancelled += 1;
    byDoctorMap.set(r.token.doctorId, existing);
  }

  // Peak visiting hours (IST 08:00 - 20:00)
  const hourBuckets = Array.from({ length: 13 }, (_, idx) => {
    const hour = idx + 8;
    return {
      hour: `${String(hour).padStart(2, '0')}:00`,
      registrations: 0,
    };
  });
  for (const r of rows) {
    const istDate = new Date(r.token.issuedAt.getTime() + 5.5 * 60 * 60 * 1000);
    const hr = istDate.getUTCHours();
    if (hr >= 8 && hr <= 20) {
      hourBuckets[hr - 8].registrations += 1;
    }
  }

  // Daily trend
  const trendMap = new Map<string, { date: string; total: number; completed: number; absent: number }>();
  for (let i = Math.min(days, 30) - 1; i >= 0; i--) {
    const d = new Date(Date.now() - i * 24 * 60 * 60 * 1000 + 5.5 * 60 * 60 * 1000);
    const key = d.toISOString().slice(0, 10);
    trendMap.set(key, { date: key, total: 0, completed: 0, absent: 0 });
  }
  for (const r of rows) {
    const d = new Date(r.token.issuedAt.getTime() + 5.5 * 60 * 60 * 1000);
    const key = d.toISOString().slice(0, 10);
    const entry = trendMap.get(key) || { date: key, total: 0, completed: 0, absent: 0 };
    entry.total += 1;
    if (r.token.status === 'completed') entry.completed += 1;
    if (r.token.status === 'absent') entry.absent += 1;
    trendMap.set(key, entry);
  }

  return {
    summary: {
      totalRegistrations,
      completedCount,
      cancelledCount,
      absentCount,
      avgConsultationMinutes,
      avgWaitingMinutes,
    },
    doctorVolume: Array.from(byDoctorMap.values()),
    peakHours: hourBuckets,
    dailyTrend: Array.from(trendMap.values()),
    rawRows: rows,
  };
}

router.get('/analytics', requireAuth, requireTenantAccess(), async (req: AuthRequest, res) => {
  try {
    const range = String(req.query.range || '7d');
    const days = range === 'today' ? 1 : range === '30d' ? 30 : 7;
    const doctorId = req.query.doctorId as string | undefined;
    const data = await computeAnalytics(req.tenant!.organizationId, days, doctorId);
    return res.json({
      summary: data.summary,
      doctorVolume: data.doctorVolume,
      peakHours: data.peakHours,
      dailyTrend: data.dailyTrend,
    });
  } catch (err) {
    console.error('Analytics fetch failed:', err);
    return res.status(500).json({ error: 'Failed to compute operational analytics' });
  }
});

router.get('/analytics/export.csv', requireAuth, requireTenantAccess(), async (req: AuthRequest, res) => {
  try {
    const range = String(req.query.range || '30d');
    const days = range === 'today' ? 1 : range === '7d' ? 7 : 30;
    const doctorId = req.query.doctorId as string | undefined;
    const data = await computeAnalytics(req.tenant!.organizationId, days, doctorId);

    const header = [
      'Token Code',
      'Doctor',
      'Department',
      'Category',
      'Emergency',
      'Status',
      'Issued At (UTC)',
      'Completed At (UTC)',
      'Estimated Wait (min)',
    ].join(',');

    const lines = data.rawRows.map((r) =>
      [
        r.token.tokenCode,
        r.doctorName,
        r.departmentName || 'General',
        r.token.consultationCategory,
        r.token.isEmergency ? 'Yes' : 'No',
        r.token.status,
        r.token.issuedAt.toISOString(),
        r.token.completedAt ? r.token.completedAt.toISOString() : '',
        r.token.estimatedWaitMinutes,
      ]
        .map(escapeCsvCell)
        .join(',')
    );

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="queuecare-analytics-${range}.csv"`);
    return res.send([header, ...lines].join('\n'));
  } catch (err) {
    console.error('CSV export failed:', err);
    return res.status(500).json({ error: 'Failed to export analytics CSV' });
  }
});

// ============================================================================
// STAFF MANAGEMENT & AUDIT LOGS
// ============================================================================

router.get('/staff', requireAuth, requireTenantAccess(), async (req: AuthRequest, res) => {
  try {
    const orgId = req.tenant!.organizationId;
    const members = await db
      .select({
        member: organizationMembers,
        branchName: hospitalBranches.name,
      })
      .from(organizationMembers)
      .leftJoin(hospitalBranches, eq(organizationMembers.branchId, hospitalBranches.id))
      .where(eq(organizationMembers.organizationId, orgId))
      .orderBy(asc(organizationMembers.displayName));

    return res.json(
      members.map((m) => ({
        ...m.member,
        branchName: m.branchName || 'All Branches',
      }))
    );
  } catch (err) {
    console.error('Staff fetch failed:', err);
    return res.status(500).json({ error: 'Failed to load staff accounts' });
  }
});

router.post(
  '/staff',
  requireAuth,
  requireTenantAccess(['hospital_admin']),
  async (req: AuthRequest, res) => {
    try {
      const parsed = z
        .object({
          displayName: z.string().min(2).max(100),
          email: z.string().email(),
          phone: z.string().max(30).optional(),
          role: z.enum(['hospital_admin', 'receptionist', 'doctor']),
          branchId: z.string().uuid().nullable().optional(),
        })
        .safeParse(req.body);

      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid staff member details' });
      }
      const orgId = req.tenant!.organizationId;
      const email = parsed.data.email.trim().toLowerCase();

      // Check existing profile by email or create invited placeholder profile
      let [profile] = await db
        .select()
        .from(profiles)
        .where(eq(profiles.email, email))
        .limit(1);

      if (!profile) {
        [profile] = await db
          .insert(profiles)
          .values({
            firebaseUid: `invited:${email}`,
            email,
            fullName: parsed.data.displayName.trim(),
            phone: parsed.data.phone?.trim() || null,
          })
          .returning();
      }

      const [member] = await db
        .insert(organizationMembers)
        .values({
          organizationId: orgId,
          branchId: parsed.data.branchId || null,
          profileId: profile.id,
          role: parsed.data.role,
          displayName: parsed.data.displayName.trim(),
          email,
          phone: parsed.data.phone?.trim() || null,
        })
        .onConflictDoUpdate({
          target: [organizationMembers.organizationId, organizationMembers.profileId],
          set: {
            role: parsed.data.role,
            displayName: parsed.data.displayName.trim(),
            phone: parsed.data.phone?.trim() || null,
            isActive: true,
            updatedAt: new Date(),
          },
        })
        .returning();

      await writeAuditLog(orgId, getActor(req), 'staff.upsert', 'organization_member', member.id, {
        email,
        role: member.role,
      });

      return res.status(201).json(member);
    } catch (err) {
      console.error('Add staff failed:', err);
      return res.status(500).json({ error: 'Failed to add staff member' });
    }
  }
);

router.patch(
  '/staff/:memberId',
  requireAuth,
  requireTenantAccess(['hospital_admin']),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.tenant!.organizationId;
      const updates: Partial<typeof organizationMembers.$inferInsert> = { updatedAt: new Date() };
      if (['hospital_admin', 'receptionist', 'doctor'].includes(req.body.role)) {
        updates.role = req.body.role;
      }
      if (typeof req.body.isActive === 'boolean') {
        updates.isActive = req.body.isActive;
      }
      const [updated] = await db
        .update(organizationMembers)
        .set(updates)
        .where(
          and(
            eq(organizationMembers.id, req.params.memberId),
            eq(organizationMembers.organizationId, orgId)
          )
        )
        .returning();

      if (!updated) return res.status(404).json({ error: 'Staff member not found' });
      await writeAuditLog(orgId, getActor(req), 'staff.update', 'organization_member', updated.id, updates);
      return res.json(updated);
    } catch (err) {
      console.error('Update staff failed:', err);
      return res.status(500).json({ error: 'Failed to update staff member' });
    }
  }
);

router.get('/audit-logs', requireAuth, requireTenantAccess(['hospital_admin']), async (req: AuthRequest, res) => {
  try {
    const logs = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.organizationId, req.tenant!.organizationId))
      .orderBy(desc(auditLogs.createdAt))
      .limit(80);
    return res.json(logs);
  } catch (err) {
    console.error('Audit log fetch failed:', err);
    return res.status(500).json({ error: 'Failed to load audit logs' });
  }
});

// ============================================================================
// HOSPITAL SETTINGS & SUBSCRIPTION / RAZORPAY BILLING
// ============================================================================

router.patch(
  '/settings',
  requireAuth,
  requireTenantAccess(['hospital_admin']),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.tenant!.organizationId;
      const schema = z.object({
        name: z.string().min(2).max(120).optional(),
        address: z.string().max(300).optional(),
        city: z.string().max(60).optional(),
        state: z.string().max(60).optional(),
        phone: z.string().max(30).optional(),
        email: z.string().email().optional().or(z.literal('')),
        tokenPrefix: z.string().min(1).max(5).optional(),
        averageConsultationMinutes: z.number().int().min(3).max(90).optional(),
        allowPatientCancellation: z.boolean().optional(),
        dataRetentionDays: z.number().int().min(7).max(730).optional(),
        operatingHours: z
          .object({
            weekdays: z.string(),
            saturday: z.string(),
            sunday: z.string(),
          })
          .optional(),
        alertThresholds: z
          .object({
            early: z.number().int().min(2).max(20),
            returnToClinic: z.number().int().min(1).max(15),
            urgent: z.number().int().min(1).max(5),
          })
          .optional(),
        holidays: z
          .array(z.object({ date: z.string(), label: z.string() }))
          .optional(),
      });

      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid settings payload' });
      }

      const d = parsed.data;
      const [updated] = await db
        .update(organizations)
        .set({
          ...(d.name !== undefined ? { name: d.name.trim() } : {}),
          ...(d.address !== undefined ? { address: d.address.trim() } : {}),
          ...(d.city !== undefined ? { city: d.city.trim() } : {}),
          ...(d.state !== undefined ? { state: d.state.trim() } : {}),
          ...(d.phone !== undefined ? { phone: d.phone.trim() } : {}),
          ...(d.email !== undefined ? { email: d.email.trim() } : {}),
          ...(d.tokenPrefix !== undefined ? { tokenPrefix: d.tokenPrefix.toUpperCase() } : {}),
          ...(d.averageConsultationMinutes !== undefined
            ? { averageConsultationMinutes: d.averageConsultationMinutes }
            : {}),
          ...(d.allowPatientCancellation !== undefined
            ? { allowPatientCancellation: d.allowPatientCancellation }
            : {}),
          ...(d.dataRetentionDays !== undefined ? { dataRetentionDays: d.dataRetentionDays } : {}),
          ...(d.operatingHours !== undefined ? { operatingHours: d.operatingHours } : {}),
          ...(d.alertThresholds !== undefined ? { alertThresholds: d.alertThresholds } : {}),
          ...(d.holidays !== undefined ? { holidays: d.holidays } : {}),
          updatedAt: new Date(),
        })
        .where(eq(organizations.id, orgId))
        .returning();

      await writeAuditLog(orgId, getActor(req), 'organization.settings_update', 'organization', orgId, d);
      return res.json(updated);
    } catch (err) {
      console.error('Update settings failed:', err);
      return res.status(500).json({ error: 'Failed to save hospital settings' });
    }
  }
);

router.get('/billing', requireAuth, requireTenantAccess(['hospital_admin']), async (req: AuthRequest, res) => {
  try {
    const orgId = req.tenant!.organizationId;
    const plans = await db
      .select()
      .from(subscriptionPlans)
      .where(eq(subscriptionPlans.isActive, true))
      .orderBy(asc(subscriptionPlans.maxDoctors));

    const [subscription] = await db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.organizationId, orgId))
      .limit(1);

    const history = await db
      .select()
      .from(payments)
      .where(eq(payments.organizationId, orgId))
      .orderBy(desc(payments.createdAt))
      .limit(30);

    return res.json({
      plans,
      subscription,
      payments: history,
      razorpay: {
        configured: Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET),
        mode: process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET ? 'live' : 'simulated',
      },
    });
  } catch (err) {
    console.error('Billing fetch failed:', err);
    return res.status(500).json({ error: 'Failed to load billing details' });
  }
});

router.post(
  '/billing/change-plan',
  requireAuth,
  requireTenantAccess(['hospital_admin']),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.tenant!.organizationId;
      const planCode = String(req.body?.planCode || '');
      const [plan] = await db
        .select()
        .from(subscriptionPlans)
        .where(eq(subscriptionPlans.code, planCode))
        .limit(1);

      if (!plan) {
        return res.status(404).json({ error: 'Selected plan not found' });
      }

      const now = new Date();
      const nextPeriod = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
      const isRazorpayConfigured = Boolean(
        process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET
      );

      let orderId = `order_sim_${Date.now()}`;
      if (isRazorpayConfigured && plan.priceInr > 0) {
        const authToken = Buffer.from(
          `${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`
        ).toString('base64');
        const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
          method: 'POST',
          headers: {
            Authorization: `Basic ${authToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            amount: plan.priceInr * 100,
            currency: 'INR',
            receipt: `qc_${orgId.slice(0, 8)}_${Date.now()}`,
          }),
        });
        if (rzpRes.ok) {
          const order = (await rzpRes.json()) as { id: string };
          orderId = order.id;
        }
      }

      const [updatedSub] = await db
        .insert(subscriptions)
        .values({
          organizationId: orgId,
          planCode: plan.code,
          status: 'active',
          monthlyPriceInr: plan.priceInr,
          currentPeriodStart: now,
          currentPeriodEnd: nextPeriod,
        })
        .onConflictDoUpdate({
          target: subscriptions.organizationId,
          set: {
            planCode: plan.code,
            status: 'active',
            monthlyPriceInr: plan.priceInr,
            currentPeriodStart: now,
            currentPeriodEnd: nextPeriod,
            updatedAt: now,
          },
        })
        .returning();

      await db
        .update(organizations)
        .set({ status: 'active', updatedAt: now })
        .where(eq(organizations.id, orgId));

      const invoiceNumber = `INV-${now.getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
      const [payment] = await db
        .insert(payments)
        .values({
          organizationId: orgId,
          subscriptionId: updatedSub.id,
          amountInr: plan.priceInr,
          currency: 'INR',
          status: isRazorpayConfigured ? 'created' : 'simulated',
          provider: 'razorpay',
          razorpayOrderId: orderId,
          razorpayPaymentId: isRazorpayConfigured ? null : `pay_sim_${Date.now()}`,
          invoiceNumber,
          description: `QueueCare ${plan.name} Plan (${isRazorpayConfigured ? 'Razorpay' : 'Development Simulation'})`,
        })
        .returning();

      await writeAuditLog(orgId, getActor(req), 'billing.change_plan', 'subscription', updatedSub.id, {
        planCode: plan.code,
        amountInr: plan.priceInr,
        mode: isRazorpayConfigured ? 'live' : 'simulated',
      });

      return res.json({ subscription: updatedSub, payment, mode: isRazorpayConfigured ? 'live' : 'simulated' });
    } catch (err) {
      console.error('Change plan failed:', err);
      return res.status(500).json({ error: 'Failed to update subscription plan' });
    }
  }
);

router.post('/support-requests', requireAuth, requireTenantAccess(), async (req: AuthRequest, res) => {
  try {
    const parsed = z
      .object({
        subject: z.string().min(4).max(140),
        message: z.string().min(10).max(1000),
        priority: z.enum(['normal', 'high']).optional(),
      })
      .safeParse(req.body);

    if (!parsed.success) return res.status(400).json({ error: 'Please provide a clear subject and message.' });

    const [ticket] = await db
      .insert(supportRequests)
      .values({
        organizationId: req.tenant!.organizationId,
        submittedByProfileId: req.auth!.profileId,
        subject: parsed.data.subject.trim(),
        message: parsed.data.message.trim(),
        priority: parsed.data.priority || 'normal',
      })
      .returning();

    return res.status(201).json(ticket);
  } catch (err) {
    console.error('Create support request failed:', err);
    return res.status(500).json({ error: 'Failed to submit support request' });
  }
});

// ============================================================================
// SUPER ADMIN PLATFORM CONSOLE
// ============================================================================

router.get('/super-admin/overview', requireAuth, requireSuperAdmin, async (_req, res) => {
  try {
    const startMs = Date.now();
    const allOrgs = await db
      .select({
        org: organizations,
        sub: subscriptions,
      })
      .from(organizations)
      .leftJoin(subscriptions, eq(subscriptions.organizationId, organizations.id))
      .orderBy(desc(organizations.createdAt));

    const dbLatencyMs = Date.now() - startMs;

    const plans = await db
      .select()
      .from(subscriptionPlans)
      .orderBy(asc(subscriptionPlans.maxDoctors));

    const doctorCounts = await db
      .select({
        organizationId: doctors.organizationId,
        count: sql<number>`count(*)::int`,
      })
      .from(doctors)
      .where(eq(doctors.isActive, true))
      .groupBy(doctors.organizationId);

    const tokenCounts = await db
      .select({
        organizationId: queueTokens.organizationId,
        count: sql<number>`count(*)::int`,
      })
      .from(queueTokens)
      .groupBy(queueTokens.organizationId);

    const totalRevenueRow = await db
      .select({
        totalInr: sql<number>`coalesce(sum(${payments.amountInr}), 0)::int`,
      })
      .from(payments)
      .where(inArray(payments.status, ['captured', 'simulated']));

    const mrrInr = allOrgs
      .filter((o) => o.org.status === 'active' && o.sub?.status === 'active')
      .reduce((sum, o) => sum + (o.sub?.monthlyPriceInr ?? 0), 0);

    const tickets = await db
      .select({
        ticket: supportRequests,
        orgName: organizations.name,
      })
      .from(supportRequests)
      .innerJoin(organizations, eq(supportRequests.organizationId, organizations.id))
      .orderBy(desc(supportRequests.createdAt))
      .limit(40);

    return res.json({
      metrics: {
        totalOrganizations: allOrgs.length,
        activeOrganizations: allOrgs.filter((o) => o.org.status === 'active').length,
        trialOrganizations: allOrgs.filter((o) => o.org.status === 'trial').length,
        mrrInr,
        totalCollectedInr: totalRevenueRow[0]?.totalInr ?? 0,
        totalTokensIssued: tokenCounts.reduce((a, b) => a + b.count, 0),
        openSupportTickets: tickets.filter((t) => t.ticket.status !== 'resolved').length,
      },
      health: {
        databaseOk: true,
        dbLatencyMs,
        providers: getNotificationProviderStatus(),
        razorpayConfigured: Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET),
      },
      organizations: allOrgs.map((row) => ({
        ...row.org,
        subscription: row.sub,
        doctorCount: doctorCounts.find((d) => d.organizationId === row.org.id)?.count ?? 0,
        tokenCount: tokenCounts.find((t) => t.organizationId === row.org.id)?.count ?? 0,
      })),
      plans,
      supportRequests: tickets.map((t) => ({
        ...t.ticket,
        organizationName: t.orgName,
      })),
    });
  } catch (err) {
    console.error('Super Admin overview failed:', err);
    return res.status(500).json({ error: 'Failed to load platform overview' });
  }
});

router.patch(
  '/super-admin/organizations/:orgId/status',
  requireAuth,
  requireSuperAdmin,
  async (req: AuthRequest, res) => {
    try {
      const status = String(req.body?.status || '');
      if (!['active', 'trial', 'suspended', 'inactive'].includes(status)) {
        return res.status(400).json({ error: 'Invalid organization status' });
      }
      const [updated] = await db
        .update(organizations)
        .set({ status, updatedAt: new Date() })
        .where(eq(organizations.id, req.params.orgId))
        .returning();

      if (!updated) return res.status(404).json({ error: 'Organization not found' });

      await writeAuditLog(updated.id, getActor(req), 'super_admin.org_status', 'organization', updated.id, {
        status,
      });

      return res.json(updated);
    } catch (err) {
      console.error('Org status update failed:', err);
      return res.status(500).json({ error: 'Failed to update organization status' });
    }
  }
);

router.patch(
  '/super-admin/plans/:planCode',
  requireAuth,
  requireSuperAdmin,
  async (req: AuthRequest, res) => {
    try {
      const parsed = z
        .object({
          priceInr: z.number().int().min(0).max(500000).optional(),
          maxDoctors: z.number().int().min(1).max(1000).optional(),
          maxStaff: z.number().int().min(1).max(2000).optional(),
        })
        .safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: 'Invalid plan parameters' });

      const [updated] = await db
        .update(subscriptionPlans)
        .set({
          ...(parsed.data.priceInr !== undefined ? { priceInr: parsed.data.priceInr } : {}),
          ...(parsed.data.maxDoctors !== undefined ? { maxDoctors: parsed.data.maxDoctors } : {}),
          ...(parsed.data.maxStaff !== undefined ? { maxStaff: parsed.data.maxStaff } : {}),
          updatedAt: new Date(),
        })
        .where(eq(subscriptionPlans.code, req.params.planCode))
        .returning();

      if (!updated) return res.status(404).json({ error: 'Plan not found' });
      await writeAuditLog(null, getActor(req), 'super_admin.plan_update', 'subscription_plan', updated.id, parsed.data);
      return res.json(updated);
    } catch (err) {
      console.error('Plan update failed:', err);
      return res.status(500).json({ error: 'Failed to update plan' });
    }
  }
);

router.patch(
  '/super-admin/support/:requestId',
  requireAuth,
  requireSuperAdmin,
  async (req: AuthRequest, res) => {
    try {
      const status = String(req.body?.status || '');
      if (!['open', 'in_progress', 'resolved'].includes(status)) {
        return res.status(400).json({ error: 'Invalid support ticket status' });
      }
      const [updated] = await db
        .update(supportRequests)
        .set({ status, updatedAt: new Date() })
        .where(eq(supportRequests.id, req.params.requestId))
        .returning();

      if (!updated) return res.status(404).json({ error: 'Support ticket not found' });
      return res.json(updated);
    } catch (err) {
      console.error('Support ticket update failed:', err);
      return res.status(500).json({ error: 'Failed to update support ticket' });
    }
  }
);

export default router;
