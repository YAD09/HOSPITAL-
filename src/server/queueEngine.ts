import crypto from 'crypto';
import { and, asc, desc, eq, inArray, isNotNull, ne } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  auditLogs,
  consultations,
  departments,
  doctors,
  hospitalBranches,
  notificationLogs,
  organizations,
  patients,
  queues,
  queueSessions,
  queueTokens,
} from '../db/schema.ts';
import { dispatchPatientNotification } from './notifications.ts';
import { broadcastOrgEvent, broadcastTokenEvent } from './realtime.ts';

export interface AuditActor {
  profileId: string | null;
  email: string;
  role: string;
}

export function getTodayIstDate(): string {
  const now = new Date();
  const istMs = now.getTime() + 5.5 * 60 * 60 * 1000;
  return new Date(istMs).toISOString().slice(0, 10);
}

export async function writeAuditLog(
  organizationId: string | null,
  actor: AuditActor,
  action: string,
  entityType: string,
  entityId: string | null,
  details: Record<string, unknown> = {}
) {
  try {
    await db.insert(auditLogs).values({
      organizationId,
      actorProfileId: actor.profileId,
      actorEmail: actor.email,
      actorRole: actor.role,
      action,
      entityType,
      entityId,
      details,
    });
  } catch (err) {
    console.error('Audit log write failed:', err);
  }
}

export async function computeEstimatedMinutesPerPatient(
  doctorId: string,
  configuredMinutes: number
): Promise<{ minutesPerPatient: number; source: 'historical' | 'configured' }> {
  try {
    const recent = await db
      .select({ durationSeconds: consultations.durationSeconds })
      .from(consultations)
      .where(
        and(
          eq(consultations.doctorId, doctorId),
          eq(consultations.status, 'completed'),
          isNotNull(consultations.durationSeconds)
        )
      )
      .orderBy(desc(consultations.endedAt))
      .limit(20);

    const validDurations = recent
      .map((r) => r.durationSeconds ?? 0)
      .filter((sec) => sec >= 60 && sec <= 3600);

    if (validDurations.length >= 5) {
      const avgSec = validDurations.reduce((a, b) => a + b, 0) / validDurations.length;
      return {
        minutesPerPatient: Math.max(3, Math.round(avgSec / 60)),
        source: 'historical',
      };
    }
  } catch (err) {
    console.error('Wait-time history calculation fallback:', err);
  }
  return { minutesPerPatient: Math.max(3, configuredMinutes || 10), source: 'configured' };
}

export async function getOrCreateActiveSession(
  organizationId: string,
  doctorId: string
) {
  const today = getTodayIstDate();

  let [queue] = await db
    .select()
    .from(queues)
    .where(and(eq(queues.doctorId, doctorId), eq(queues.organizationId, organizationId)))
    .limit(1);

  if (!queue) {
    const [doc] = await db
      .select()
      .from(doctors)
      .where(and(eq(doctors.id, doctorId), eq(doctors.organizationId, organizationId)))
      .limit(1);
    if (!doc) throw new Error('Doctor not found in organization');

    [queue] = await db
      .insert(queues)
      .values({
        organizationId,
        branchId: doc.branchId,
        doctorId: doc.id,
        name: `${doc.specialization} — ${doc.fullName}`,
        status: 'active',
        lastTokenNumber: 0,
        activeDate: today,
      })
      .returning();
  }

  // Daily token sequence reset when IST calendar date rolls over
  if (queue.activeDate !== today) {
    [queue] = await db
      .update(queues)
      .set({
        activeDate: today,
        lastTokenNumber: 0,
        updatedAt: new Date(),
      })
      .where(eq(queues.id, queue.id))
      .returning();
  }

  let [session] = await db
    .select()
    .from(queueSessions)
    .where(and(eq(queueSessions.queueId, queue.id), eq(queueSessions.sessionDate, today)))
    .limit(1);

  if (!session) {
    [session] = await db
      .insert(queueSessions)
      .values({
        organizationId,
        queueId: queue.id,
        doctorId,
        sessionDate: today,
        status: queue.status === 'paused' ? 'paused' : 'active',
      })
      .onConflictDoNothing()
      .returning();

    if (!session) {
      [session] = await db
        .select()
        .from(queueSessions)
        .where(and(eq(queueSessions.queueId, queue.id), eq(queueSessions.sessionDate, today)))
        .limit(1);
    }
  }

  return { queue, session };
}

const ACTIVE_WAITING_STATUSES = ['waiting', 'approaching', 'ready', 'recalled', 'paused'];

export async function recalculateQueueAndNotify(queueId: string, organizationId: string) {
  const [queue] = await db
    .select()
    .from(queues)
    .where(and(eq(queues.id, queueId), eq(queues.organizationId, organizationId)))
    .limit(1);
  if (!queue) return;

  const [org] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);
  const [doc] = await db
    .select()
    .from(doctors)
    .where(eq(doctors.id, queue.doctorId))
    .limit(1);

  if (!org || !doc) return;

  const { session } = await getOrCreateActiveSession(organizationId, doc.id);
  const { minutesPerPatient } = await computeEstimatedMinutesPerPatient(
    doc.id,
    doc.avgConsultationMinutes || org.averageConsultationMinutes
  );

  // Determine if someone is currently in consultation or called
  const activeTokens = await db
    .select({
      token: queueTokens,
      patient: patients,
    })
    .from(queueTokens)
    .innerJoin(patients, eq(queueTokens.patientId, patients.id))
    .where(
      and(
        eq(queueTokens.queueId, queue.id),
        eq(queueTokens.sessionId, session.id),
        inArray(queueTokens.status, [...ACTIVE_WAITING_STATUSES, 'called', 'in_consultation'])
      )
    )
    .orderBy(asc(queueTokens.priorityRank), asc(queueTokens.tokenNumber));

  const currentlyServing =
    activeTokens.find((t) => t.token.status === 'in_consultation') ||
    activeTokens.find((t) => t.token.status === 'called') ||
    null;

  const waitingList = activeTokens.filter((t) =>
    ACTIVE_WAITING_STATUSES.includes(t.token.status)
  );

  const thresholds = org.alertThresholds || { early: 5, returnToClinic: 3, urgent: 1 };
  const isPaused = queue.status === 'paused';
  const servingOffset = currentlyServing ? 1 : 0;

  for (let i = 0; i < waitingList.length; i++) {
    const item = waitingList[i];
    const patientsAhead = i + 1; // 1 = next in line
    const estWait = (i + servingOffset) * minutesPerPatient;

    let nextStatus = item.token.status;
    if (isPaused) {
      nextStatus = 'paused';
    } else if (item.token.status !== 'recalled') {
      if (patientsAhead <= thresholds.urgent) {
        nextStatus = 'ready';
      } else if (patientsAhead <= thresholds.early) {
        nextStatus = 'approaching';
      } else {
        nextStatus = 'waiting';
      }
    }

    if (
      item.token.waitingPosition !== patientsAhead ||
      item.token.estimatedWaitMinutes !== estWait ||
      item.token.status !== nextStatus
    ) {
      await db
        .update(queueTokens)
        .set({
          waitingPosition: patientsAhead,
          estimatedWaitMinutes: estWait,
          status: nextStatus,
          updatedAt: new Date(),
        })
        .where(eq(queueTokens.id, item.token.id));
    }

    // Dispatch configurable threshold notifications when queue is active
    if (!isPaused) {
      let eventToFire: 'threshold_5' | 'threshold_3' | 'threshold_1' | null = null;
      if (patientsAhead === thresholds.urgent) {
        eventToFire = 'threshold_1';
      } else if (patientsAhead === thresholds.returnToClinic) {
        eventToFire = 'threshold_3';
      } else if (patientsAhead === thresholds.early) {
        eventToFire = 'threshold_5';
      }

      if (eventToFire) {
        await dispatchPatientNotification({
          organizationId,
          tokenId: item.token.id,
          trackingSecret: item.token.trackingSecret,
          patientId: item.patient.id,
          mobileNumber: item.patient.mobileNumber,
          preferredChannel: item.patient.notificationPreference,
          communicationConsent: item.patient.communicationConsent,
          eventType: eventToFire,
          tokenCode: item.token.tokenCode,
          doctorName: doc.fullName,
          roomNumber: doc.roomNumber,
          hospitalName: org.name,
          patientsAhead,
          estimatedWaitMinutes: estWait,
        });
      }
    }

    // Broadcast live state to each waiting patient's tracking room
    broadcastTokenEvent(item.token.trackingSecret, {
      type: 'token:updated',
      tokenCode: item.token.tokenCode,
      status: nextStatus,
      waitingPosition: patientsAhead,
      estimatedWaitMinutes: estWait,
      currentlyServingToken: currentlyServing?.token.tokenCode ?? null,
      queueStatus: queue.status,
      pauseReason: queue.pauseReason,
    });
  }

  // Also push update to currently serving patient
  if (currentlyServing) {
    broadcastTokenEvent(currentlyServing.token.trackingSecret, {
      type: 'token:updated',
      tokenCode: currentlyServing.token.tokenCode,
      status: currentlyServing.token.status,
      waitingPosition: 0,
      estimatedWaitMinutes: 0,
      currentlyServingToken: currentlyServing.token.tokenCode,
      queueStatus: queue.status,
      pauseReason: queue.pauseReason,
    });
  }

  broadcastOrgEvent(organizationId, {
    type: 'queue:updated',
    queueId: queue.id,
    doctorId: doc.id,
  });
}

export interface RegisterPatientInput {
  organizationId: string;
  doctorId: string;
  fullName: string;
  mobileNumber: string;
  consultationCategory?: string;
  notificationPreference?: 'whatsapp' | 'sms' | 'in_app';
  communicationConsent?: boolean;
  isEmergency?: boolean;
  emergencyReason?: string;
  isTemporarilyAway?: boolean;
  notes?: string;
  allowDuplicate?: boolean;
}

export async function registerPatientAndIssueToken(
  input: RegisterPatientInput,
  actor: AuditActor
) {
  const normalizedPhone = input.mobileNumber.trim().replace(/\s+/g, '');

  const [org] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.id, input.organizationId))
    .limit(1);
  if (!org) throw new Error('Organization not found');

  const [doc] = await db
    .select()
    .from(doctors)
    .where(and(eq(doctors.id, input.doctorId), eq(doctors.organizationId, input.organizationId)))
    .limit(1);
  if (!doc) throw new Error('Doctor not found');

  const { queue, session } = await getOrCreateActiveSession(input.organizationId, doc.id);

  // Upsert patient isolated within organization
  const [patient] = await db
    .insert(patients)
    .values({
      organizationId: input.organizationId,
      fullName: input.fullName.trim(),
      mobileNumber: normalizedPhone,
      notificationPreference: input.notificationPreference || 'whatsapp',
      communicationConsent: input.communicationConsent ?? true,
      consentRecordedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [patients.organizationId, patients.mobileNumber],
      set: {
        fullName: input.fullName.trim(),
        notificationPreference: input.notificationPreference || 'whatsapp',
        communicationConsent: input.communicationConsent ?? true,
        updatedAt: new Date(),
      },
    })
    .returning();

  // Prevent accidental duplicate active token for same patient + doctor today
  if (!input.allowDuplicate) {
    const existingActive = await db
      .select({ id: queueTokens.id, tokenCode: queueTokens.tokenCode, status: queueTokens.status })
      .from(queueTokens)
      .where(
        and(
          eq(queueTokens.organizationId, input.organizationId),
          eq(queueTokens.sessionId, session.id),
          eq(queueTokens.patientId, patient.id),
          inArray(queueTokens.status, [
            'waiting',
            'approaching',
            'ready',
            'called',
            'in_consultation',
            'recalled',
            'paused',
          ])
        )
      )
      .limit(1);

    if (existingActive.length > 0) {
      const err = new Error(
        `This patient already has an active token (${existingActive[0].tokenCode}) in ${doc.fullName}'s queue.`
      ) as Error & { statusCode?: number; existingTokenCode?: string };
      err.statusCode = 409;
      err.existingTokenCode = existingActive[0].tokenCode;
      throw err;
    }
  }

  // Atomic transaction to allocate next sequential token number without race conditions
  const createdToken = await db.transaction(async (tx) => {
    const [lockedQueue] = await tx
      .select()
      .from(queues)
      .where(eq(queues.id, queue.id))
      .for('update');

    const nextNumber = (lockedQueue?.lastTokenNumber ?? 0) + 1;
    await tx
      .update(queues)
      .set({ lastTokenNumber: nextNumber, updatedAt: new Date() })
      .where(eq(queues.id, queue.id));

    const prefix = (doc.tokenPrefix || org.tokenPrefix || 'QC').toUpperCase();
    const tokenCode = `${prefix}-${String(nextNumber).padStart(3, '0')}`;
    const trackingSecret = crypto.randomBytes(16).toString('hex');
    const isEmergency = Boolean(input.isEmergency);

    const [tok] = await tx
      .insert(queueTokens)
      .values({
        organizationId: input.organizationId,
        branchId: doc.branchId,
        queueId: queue.id,
        sessionId: session.id,
        doctorId: doc.id,
        departmentId: doc.departmentId,
        patientId: patient.id,
        tokenNumber: nextNumber,
        tokenCode,
        trackingSecret,
        consultationCategory: input.consultationCategory || (isEmergency ? 'Emergency Priority' : 'OPD Consultation'),
        isEmergency,
        priorityRank: isEmergency ? 10 : 100,
        isTemporarilyAway: Boolean(input.isTemporarilyAway),
        status: queue.status === 'paused' ? 'paused' : 'waiting',
        registeredByProfileId: actor.profileId,
        notes: input.notes?.trim() || null,
      })
      .returning();

    return tok;
  });

  await recalculateQueueAndNotify(queue.id, input.organizationId);

  // Refresh calculated position & estimate
  const [freshToken] = await db
    .select()
    .from(queueTokens)
    .where(eq(queueTokens.id, createdToken.id))
    .limit(1);

  await dispatchPatientNotification({
    organizationId: input.organizationId,
    tokenId: freshToken.id,
    trackingSecret: freshToken.trackingSecret,
    patientId: patient.id,
    mobileNumber: patient.mobileNumber,
    preferredChannel: patient.notificationPreference,
    communicationConsent: patient.communicationConsent,
    eventType: 'token_generated',
    tokenCode: freshToken.tokenCode,
    doctorName: doc.fullName,
    roomNumber: doc.roomNumber,
    hospitalName: org.name,
    patientsAhead: freshToken.waitingPosition,
    estimatedWaitMinutes: freshToken.estimatedWaitMinutes,
  });

  await writeAuditLog(
    input.organizationId,
    actor,
    input.isEmergency ? 'token.register_emergency' : 'token.register',
    'queue_token',
    freshToken.id,
    {
      tokenCode: freshToken.tokenCode,
      doctorId: doc.id,
      isEmergency: Boolean(input.isEmergency),
      emergencyReason: input.emergencyReason || null,
    }
  );

  return { token: freshToken, patient, doctor: doc };
}

export async function callNextPatientInQueue(
  organizationId: string,
  doctorId: string,
  actor: AuditActor
) {
  const { queue, session } = await getOrCreateActiveSession(organizationId, doctorId);
  if (queue.status === 'paused') {
    const err = new Error('Queue is currently paused. Resume the queue before calling the next patient.') as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }

  // Prevent calling another if one is already actively called or in consultation
  const active = await db
    .select({ id: queueTokens.id, tokenCode: queueTokens.tokenCode, status: queueTokens.status })
    .from(queueTokens)
    .where(
      and(
        eq(queueTokens.queueId, queue.id),
        eq(queueTokens.sessionId, session.id),
        inArray(queueTokens.status, ['in_consultation', 'called'])
      )
    )
    .limit(1);

  if (active.length > 0) {
    const err = new Error(
      `Token ${active[0].tokenCode} is currently ${active[0].status.replace('_', ' ')}. Complete or mark absent before calling the next patient.`
    ) as Error & { statusCode?: number };
    err.statusCode = 409;
    throw err;
  }

  const [nextRow] = await db
    .select({ token: queueTokens, patient: patients })
    .from(queueTokens)
    .innerJoin(patients, eq(queueTokens.patientId, patients.id))
    .where(
      and(
        eq(queueTokens.queueId, queue.id),
        eq(queueTokens.sessionId, session.id),
        inArray(queueTokens.status, ['ready', 'approaching', 'waiting', 'recalled'])
      )
    )
    .orderBy(asc(queueTokens.priorityRank), asc(queueTokens.tokenNumber))
    .limit(1);

  if (!nextRow) {
    const err = new Error('No waiting patients in this doctor’s queue.') as Error & { statusCode?: number };
    err.statusCode = 404;
    throw err;
  }

  const [updated] = await db
    .update(queueTokens)
    .set({
      status: 'called',
      waitingPosition: 0,
      estimatedWaitMinutes: 0,
      calledAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(queueTokens.id, nextRow.token.id))
    .returning();

  const [org] = await db.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1);
  const [doc] = await db.select().from(doctors).where(eq(doctors.id, doctorId)).limit(1);

  if (org && doc) {
    await dispatchPatientNotification({
      organizationId,
      tokenId: updated.id,
      trackingSecret: updated.trackingSecret,
      patientId: nextRow.patient.id,
      mobileNumber: nextRow.patient.mobileNumber,
      preferredChannel: nextRow.patient.notificationPreference,
      communicationConsent: nextRow.patient.communicationConsent,
      eventType: 'token_called',
      tokenCode: updated.tokenCode,
      doctorName: doc.fullName,
      roomNumber: doc.roomNumber,
      hospitalName: org.name,
    });
  }

  await recalculateQueueAndNotify(queue.id, organizationId);
  await writeAuditLog(organizationId, actor, 'token.call_next', 'queue_token', updated.id, {
    tokenCode: updated.tokenCode,
    doctorId,
  });

  return updated;
}

export async function transitionTokenStatus(
  organizationId: string,
  tokenId: string,
  action: 'call' | 'start_consultation' | 'complete' | 'absent' | 'recall' | 'cancel' | 'toggle_away',
  actor: AuditActor,
  reason?: string
) {
  const [row] = await db
    .select({ token: queueTokens, patient: patients })
    .from(queueTokens)
    .innerJoin(patients, eq(queueTokens.patientId, patients.id))
    .where(and(eq(queueTokens.id, tokenId), eq(queueTokens.organizationId, organizationId)))
    .limit(1);

  if (!row) {
    const err = new Error('Token not found') as Error & { statusCode?: number };
    err.statusCode = 404;
    throw err;
  }

  const { token, patient } = row;
  const [org] = await db.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1);
  const [doc] = await db.select().from(doctors).where(eq(doctors.id, token.doctorId)).limit(1);
  const now = new Date();

  let updated = token;

  if (action === 'toggle_away') {
    [updated] = await db
      .update(queueTokens)
      .set({ isTemporarilyAway: !token.isTemporarilyAway, updatedAt: now })
      .where(eq(queueTokens.id, token.id))
      .returning();
  } else if (action === 'call') {
    const active = await db
      .select({ id: queueTokens.id, tokenCode: queueTokens.tokenCode })
      .from(queueTokens)
      .where(
        and(
          eq(queueTokens.doctorId, token.doctorId),
          ne(queueTokens.id, token.id),
          eq(queueTokens.status, 'in_consultation')
        )
      )
      .limit(1);
    if (active.length > 0) {
      const err = new Error(
        `Complete consultation for ${active[0].tokenCode} before calling another patient.`
      ) as Error & { statusCode?: number };
      err.statusCode = 409;
      throw err;
    }

    [updated] = await db
      .update(queueTokens)
      .set({
        status: 'called',
        waitingPosition: 0,
        estimatedWaitMinutes: 0,
        calledAt: now,
        updatedAt: now,
      })
      .where(eq(queueTokens.id, token.id))
      .returning();

    if (org && doc) {
      await dispatchPatientNotification({
        organizationId,
        tokenId: updated.id,
        trackingSecret: updated.trackingSecret,
        patientId: patient.id,
        mobileNumber: patient.mobileNumber,
        preferredChannel: patient.notificationPreference,
        communicationConsent: patient.communicationConsent,
        eventType: 'token_called',
        tokenCode: updated.tokenCode,
        doctorName: doc.fullName,
        roomNumber: doc.roomNumber,
        hospitalName: org.name,
        forceResend: true,
      });
    }
  } else if (action === 'start_consultation') {
    // Strictly prevent two simultaneous active consultations for one doctor
    const existingActive = await db
      .select({ id: queueTokens.id, tokenCode: queueTokens.tokenCode })
      .from(queueTokens)
      .where(
        and(
          eq(queueTokens.doctorId, token.doctorId),
          ne(queueTokens.id, token.id),
          eq(queueTokens.status, 'in_consultation')
        )
      )
      .limit(1);

    if (existingActive.length > 0) {
      const err = new Error(
        `Dr. ${doc?.fullName || 'Doctor'} already has ${existingActive[0].tokenCode} in consultation.`
      ) as Error & { statusCode?: number };
      err.statusCode = 409;
      throw err;
    }

    [updated] = await db
      .update(queueTokens)
      .set({
        status: 'in_consultation',
        waitingPosition: 0,
        estimatedWaitMinutes: 0,
        calledAt: token.calledAt ?? now,
        consultationStartedAt: now,
        isTemporarilyAway: false,
        updatedAt: now,
      })
      .where(eq(queueTokens.id, token.id))
      .returning();

    await db
      .insert(consultations)
      .values({
        organizationId,
        doctorId: token.doctorId,
        tokenId: token.id,
        startedAt: now,
        status: 'in_progress',
      })
      .onConflictDoUpdate({
        target: consultations.tokenId,
        set: { startedAt: now, status: 'in_progress', updatedAt: now },
      });
  } else if (action === 'complete') {
    const startedAt = token.consultationStartedAt ?? token.calledAt ?? now;
    const durationSeconds = Math.max(60, Math.round((now.getTime() - startedAt.getTime()) / 1000));

    [updated] = await db
      .update(queueTokens)
      .set({
        status: 'completed',
        waitingPosition: 0,
        estimatedWaitMinutes: 0,
        completedAt: now,
        updatedAt: now,
      })
      .where(eq(queueTokens.id, token.id))
      .returning();

    await db
      .insert(consultations)
      .values({
        organizationId,
        doctorId: token.doctorId,
        tokenId: token.id,
        startedAt,
        endedAt: now,
        durationSeconds,
        status: 'completed',
      })
      .onConflictDoUpdate({
        target: consultations.tokenId,
        set: { endedAt: now, durationSeconds, status: 'completed', updatedAt: now },
      });
  } else if (action === 'absent') {
    [updated] = await db
      .update(queueTokens)
      .set({
        status: 'absent',
        waitingPosition: 0,
        estimatedWaitMinutes: 0,
        absentAt: now,
        updatedAt: now,
      })
      .where(eq(queueTokens.id, token.id))
      .returning();
  } else if (action === 'recall') {
    [updated] = await db
      .update(queueTokens)
      .set({
        status: 'recalled',
        priorityRank: Math.min(token.priorityRank, 50), // Prioritized back into queue
        absentAt: null,
        updatedAt: now,
      })
      .where(eq(queueTokens.id, token.id))
      .returning();
  } else if (action === 'cancel') {
    [updated] = await db
      .update(queueTokens)
      .set({
        status: 'cancelled',
        waitingPosition: 0,
        estimatedWaitMinutes: 0,
        cancelledAt: now,
        updatedAt: now,
      })
      .where(eq(queueTokens.id, token.id))
      .returning();

    if (org && doc) {
      await dispatchPatientNotification({
        organizationId,
        tokenId: updated.id,
        trackingSecret: updated.trackingSecret,
        patientId: patient.id,
        mobileNumber: patient.mobileNumber,
        preferredChannel: patient.notificationPreference,
        communicationConsent: patient.communicationConsent,
        eventType: 'token_cancelled',
        tokenCode: updated.tokenCode,
        doctorName: doc.fullName,
        roomNumber: doc.roomNumber,
        hospitalName: org.name,
      });
    }
  }

  await recalculateQueueAndNotify(token.queueId, organizationId);

  broadcastTokenEvent(updated.trackingSecret, {
    type: 'token:updated',
    tokenCode: updated.tokenCode,
    status: updated.status,
    waitingPosition: updated.waitingPosition,
    estimatedWaitMinutes: updated.estimatedWaitMinutes,
  });

  await writeAuditLog(organizationId, actor, `token.${action}`, 'queue_token', token.id, {
    tokenCode: token.tokenCode,
    previousStatus: token.status,
    newStatus: updated.status,
    reason: reason || null,
  });

  return updated;
}

export async function reorderTokenPriority(
  organizationId: string,
  tokenId: string,
  direction: 'up' | 'down' | 'emergency',
  reason: string,
  actor: AuditActor
) {
  const [token] = await db
    .select()
    .from(queueTokens)
    .where(and(eq(queueTokens.id, tokenId), eq(queueTokens.organizationId, organizationId)))
    .limit(1);

  if (!token) {
    const err = new Error('Token not found') as Error & { statusCode?: number };
    err.statusCode = 404;
    throw err;
  }

  let newRank = token.priorityRank;
  let isEmergency = token.isEmergency;

  if (direction === 'emergency') {
    newRank = 5;
    isEmergency = true;
  } else if (direction === 'up') {
    newRank = Math.max(15, token.priorityRank - 20);
  } else {
    newRank = Math.min(200, token.priorityRank + 20);
  }

  const [updated] = await db
    .update(queueTokens)
    .set({
      priorityRank: newRank,
      isEmergency,
      updatedAt: new Date(),
    })
    .where(eq(queueTokens.id, token.id))
    .returning();

  await recalculateQueueAndNotify(token.queueId, organizationId);
  await writeAuditLog(organizationId, actor, 'token.reorder', 'queue_token', token.id, {
    tokenCode: token.tokenCode,
    direction,
    previousRank: token.priorityRank,
    newRank,
    reason,
  });

  return updated;
}

export async function setQueuePauseState(
  organizationId: string,
  doctorId: string,
  paused: boolean,
  pauseReason: string | undefined,
  actor: AuditActor
) {
  const { queue, session } = await getOrCreateActiveSession(organizationId, doctorId);
  const nextStatus = paused ? 'paused' : 'active';

  const [updatedQueue] = await db
    .update(queues)
    .set({
      status: nextStatus,
      pauseReason: paused ? pauseReason || 'Doctor is on a short break' : null,
      updatedAt: new Date(),
    })
    .where(eq(queues.id, queue.id))
    .returning();

  await db
    .update(queueSessions)
    .set({ status: nextStatus, updatedAt: new Date() })
    .where(eq(queueSessions.id, session.id));

  await db
    .update(doctors)
    .set({
      availabilityStatus: paused ? 'on_break' : 'available',
      updatedAt: new Date(),
    })
    .where(eq(doctors.id, doctorId));

  await recalculateQueueAndNotify(queue.id, organizationId);

  // Notify waiting patients of pause or resume
  const [org] = await db.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1);
  const [doc] = await db.select().from(doctors).where(eq(doctors.id, doctorId)).limit(1);

  if (org && doc) {
    const waitingTokens = await db
      .select({ token: queueTokens, patient: patients })
      .from(queueTokens)
      .innerJoin(patients, eq(queueTokens.patientId, patients.id))
      .where(
        and(
          eq(queueTokens.queueId, queue.id),
          eq(queueTokens.sessionId, session.id),
          inArray(queueTokens.status, ['waiting', 'approaching', 'ready', 'recalled', 'paused'])
        )
      );

    for (const item of waitingTokens) {
      await dispatchPatientNotification({
        organizationId,
        tokenId: item.token.id,
        trackingSecret: item.token.trackingSecret,
        patientId: item.patient.id,
        mobileNumber: item.patient.mobileNumber,
        preferredChannel: item.patient.notificationPreference,
        communicationConsent: item.patient.communicationConsent,
        eventType: paused ? 'queue_delayed' : 'queue_resumed',
        tokenCode: item.token.tokenCode,
        doctorName: doc.fullName,
        roomNumber: doc.roomNumber,
        hospitalName: org.name,
        reason: pauseReason,
      });
    }
  }

  await writeAuditLog(
    organizationId,
    actor,
    paused ? 'queue.pause' : 'queue.resume',
    'queue',
    queue.id,
    { doctorId, pauseReason: pauseReason || null }
  );

  return updatedQueue;
}

export async function getPublicPatientTrackingData(trackingSecret: string) {
  const [row] = await db
    .select({
      token: queueTokens,
      doctor: doctors,
      org: organizations,
      queue: queues,
      dept: departments,
      branch: hospitalBranches,
    })
    .from(queueTokens)
    .innerJoin(doctors, eq(queueTokens.doctorId, doctors.id))
    .innerJoin(organizations, eq(queueTokens.organizationId, organizations.id))
    .innerJoin(queues, eq(queueTokens.queueId, queues.id))
    .leftJoin(departments, eq(queueTokens.departmentId, departments.id))
    .leftJoin(hospitalBranches, eq(queueTokens.branchId, hospitalBranches.id))
    .where(eq(queueTokens.trackingSecret, trackingSecret))
    .limit(1);

  if (!row) return null;

  // Fetch ONLY currently serving token code (never any other patient's name or phone!)
  const servingRows = await db
    .select({ tokenCode: queueTokens.tokenCode, status: queueTokens.status })
    .from(queueTokens)
    .where(
      and(
        eq(queueTokens.queueId, row.queue.id),
        eq(queueTokens.sessionId, row.token.sessionId),
        inArray(queueTokens.status, ['in_consultation', 'called'])
      )
    )
    .limit(2);

  const currentlyServing =
    servingRows.find((r) => r.status === 'in_consultation') || servingRows[0] || null;

  // Total active tokens in this queue session for progress indicator
  const sessionTokens = await db
    .select({ status: queueTokens.status, tokenNumber: queueTokens.tokenNumber })
    .from(queueTokens)
    .where(
      and(
        eq(queueTokens.queueId, row.queue.id),
        eq(queueTokens.sessionId, row.token.sessionId)
      )
    );

  const totalBeforeCompleted = sessionTokens.filter(
    (t) => t.status === 'completed' && t.tokenNumber < row.token.tokenNumber
  ).length;

  const { minutesPerPatient, source: estimateSource } = await computeEstimatedMinutesPerPatient(
    row.doctor.id,
    row.doctor.avgConsultationMinutes || row.org.averageConsultationMinutes
  );

  // Patient's own notification timeline only
  const timeline = await db
    .select({
      id: notificationLogs.id,
      channel: notificationLogs.channel,
      eventType: notificationLogs.eventType,
      messageBody: notificationLogs.messageBody,
      deliveryMode: notificationLogs.deliveryMode,
      deliveryStatus: notificationLogs.deliveryStatus,
      createdAt: notificationLogs.createdAt,
    })
    .from(notificationLogs)
    .where(eq(notificationLogs.tokenId, row.token.id))
    .orderBy(desc(notificationLogs.createdAt))
    .limit(20);

  return {
    tokenCode: row.token.tokenCode,
    tokenNumber: row.token.tokenNumber,
    status: row.token.status,
    isEmergency: row.token.isEmergency,
    isTemporarilyAway: row.token.isTemporarilyAway,
    consultationCategory: row.token.consultationCategory,
    waitingPosition: row.token.waitingPosition,
    patientsAhead: Math.max(0, row.token.waitingPosition),
    estimatedWaitMinutes: row.token.estimatedWaitMinutes,
    minutesPerPatient,
    estimateSource,
    issuedAt: row.token.issuedAt,
    calledAt: row.token.calledAt,
    completedAt: row.token.completedAt,
    currentlyServingToken: currentlyServing?.tokenCode ?? null,
    completedAheadCount: totalBeforeCompleted,
    queue: {
      status: row.queue.status,
      pauseReason: row.queue.pauseReason,
    },
    doctor: {
      fullName: row.doctor.fullName,
      specialization: row.doctor.specialization,
      qualification: row.doctor.qualification,
      roomNumber: row.doctor.roomNumber,
      departmentName: row.dept?.name ?? null,
      availabilityStatus: row.doctor.availabilityStatus,
    },
    hospital: {
      name: row.org.name,
      logoUrl: row.org.logoUrl,
      address: row.branch?.address || row.org.address,
      branchName: row.branch?.name || null,
      city: row.org.city,
      phone: row.branch?.phone || row.org.phone,
      operatingHours: row.branch?.operatingHours || row.org.operatingHours,
      allowPatientCancellation: row.org.allowPatientCancellation,
      alertThresholds: row.org.alertThresholds,
    },
    notifications: timeline,
  };
}
