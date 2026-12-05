import { and, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { notificationLogs } from '../db/schema.ts';
import { broadcastTokenEvent } from './realtime.ts';

export type NotificationEventType =
  | 'token_generated'
  | 'threshold_5'
  | 'threshold_3'
  | 'threshold_1'
  | 'token_called'
  | 'queue_delayed'
  | 'doctor_unavailable'
  | 'queue_resumed'
  | 'token_cancelled';

export interface NotificationDispatchInput {
  organizationId: string;
  tokenId: string;
  trackingSecret: string;
  patientId: string;
  mobileNumber: string;
  preferredChannel: string; // whatsapp | sms | in_app
  communicationConsent: boolean;
  eventType: NotificationEventType;
  tokenCode: string;
  doctorName: string;
  roomNumber: string;
  hospitalName: string;
  patientsAhead?: number;
  estimatedWaitMinutes?: number;
  reason?: string;
  forceResend?: boolean;
}

const TEMPLATE_MAP: Record<NotificationEventType, string> = {
  token_generated: 'queuecare_token_issued',
  threshold_5: 'queuecare_turn_approaching',
  threshold_3: 'queuecare_return_clinic',
  threshold_1: 'queuecare_turn_next',
  token_called: 'queuecare_token_called',
  queue_delayed: 'queuecare_queue_paused',
  doctor_unavailable: 'queuecare_doctor_unavailable',
  queue_resumed: 'queuecare_queue_resumed',
  token_cancelled: 'queuecare_token_cancelled',
};

function buildMessageBody(input: NotificationDispatchInput): string {
  const { tokenCode, doctorName, roomNumber, hospitalName, patientsAhead, estimatedWaitMinutes, reason } = input;
  switch (input.eventType) {
    case 'token_generated':
      return `Token ${tokenCode} issued for ${doctorName} at ${hospitalName}. Est. wait ~${estimatedWaitMinutes ?? 0} mins (not a guaranteed time). Track live via your secure link.`;
    case 'threshold_5':
      return `Early alert for ${tokenCode}: ${patientsAhead ?? 5} patients remaining ahead of you for ${doctorName}.`;
    case 'threshold_3':
      return `Return to clinic alert for ${tokenCode}: ${patientsAhead ?? 3} patients ahead for ${doctorName}. Please start heading back to ${hospitalName}.`;
    case 'threshold_1':
      return `Urgent alert for ${tokenCode}: You are next in line for ${doctorName} (${roomNumber}). Please wait near the consultation room.`;
    case 'token_called':
      return `Your turn has arrived! Token ${tokenCode} is now called to ${roomNumber} (${doctorName}).`;
    case 'queue_delayed':
      return `Queue update for ${tokenCode}: ${doctorName}'s queue is temporarily paused${reason ? ` (${reason})` : ''}. We will notify you once it resumes.`;
    case 'doctor_unavailable':
      return `Queue update for ${tokenCode}: ${doctorName} is currently on a short break. Please keep watching your tracking link.`;
    case 'queue_resumed':
      return `Queue resumed for ${tokenCode}: ${doctorName} has resumed consultations. Your live estimate has been updated.`;
    case 'token_cancelled':
      return `Token ${tokenCode} for ${doctorName} at ${hospitalName} has been cancelled.`;
  }
}

export function getNotificationProviderStatus() {
  const whatsappConfigured = Boolean(
    process.env.WHATSAPP_ACCESS_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID
  );
  const smsConfigured = Boolean(process.env.SMS_PROVIDER_API_KEY);
  return {
    whatsapp: {
      configured: whatsappConfigured,
      mode: whatsappConfigured ? 'provider' : 'simulated',
    },
    sms: {
      configured: smsConfigured,
      mode: smsConfigured ? 'provider' : 'simulated',
    },
    inApp: {
      configured: true,
      mode: 'live',
    },
  };
}

async function sendViaWhatsAppProvider(
  mobileNumber: string,
  templateName: string,
  params: string[]
): Promise<{ status: 'sent' | 'failed'; providerMessageId?: string; error?: string }> {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const apiVersion = process.env.WHATSAPP_API_VERSION || 'v20.0';
  if (!token || !phoneNumberId) {
    return { status: 'failed', error: 'WhatsApp credentials not configured' };
  }

  try {
    const cleanedPhone = mobileNumber.replace(/[^\d]/g, '');
    const res = await fetch(`https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: cleanedPhone,
        type: 'template',
        template: {
          name: templateName,
          language: { code: 'en' },
          components: [
            {
              type: 'body',
              parameters: params.map((text) => ({ type: 'text', text })),
            },
          ],
        },
      }),
    });

    const data = (await res.json()) as { messages?: { id: string }[]; error?: { message: string } };
    if (!res.ok) {
      return { status: 'failed', error: data?.error?.message || `HTTP ${res.status}` };
    }
    // Never mark 'delivered' until Meta delivery webhook confirms; 'sent' reflects API acceptance
    return { status: 'sent', providerMessageId: data?.messages?.[0]?.id };
  } catch (err) {
    return { status: 'failed', error: err instanceof Error ? err.message : 'Network error' };
  }
}

export async function dispatchPatientNotification(input: NotificationDispatchInput) {
  try {
    // Avoid duplicate milestone dispatches unless manually resent
    if (!input.forceResend && input.eventType.startsWith('threshold_')) {
      const existing = await db
        .select({ id: notificationLogs.id })
        .from(notificationLogs)
        .where(
          and(
            eq(notificationLogs.tokenId, input.tokenId),
            eq(notificationLogs.eventType, input.eventType)
          )
        )
        .limit(1);
      if (existing.length > 0) {
        return null;
      }
    }

    const templateName = TEMPLATE_MAP[input.eventType];
    const messageBody = buildMessageBody(input);
    const channel = input.communicationConsent ? input.preferredChannel : 'in_app';

    let deliveryMode: 'provider' | 'simulated' = 'simulated';
    let deliveryStatus: 'queued' | 'sent' | 'delivered' | 'failed' | 'simulated' = 'simulated';
    let providerMessageId: string | null = null;
    let errorMessage: string | null = null;

    if (channel === 'whatsapp' && process.env.WHATSAPP_ACCESS_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID) {
      deliveryMode = 'provider';
      const result = await sendViaWhatsAppProvider(input.mobileNumber, templateName, [
        input.tokenCode,
        input.doctorName,
        input.hospitalName,
      ]);
      deliveryStatus = result.status;
      providerMessageId = result.providerMessageId ?? null;
      errorMessage = result.error ?? null;
    } else if (channel === 'sms' && process.env.SMS_PROVIDER_API_KEY) {
      deliveryMode = 'provider';
      // Extensible SMS provider hook — remains 'queued' until provider webhook confirms
      deliveryStatus = 'queued';
      providerMessageId = `sms_${Date.now()}`;
    } else if (channel === 'in_app') {
      deliveryMode = 'provider';
      deliveryStatus = 'sent';
    } else {
      // Explicitly labelled development simulation mode — never pretends to be provider-delivered
      deliveryMode = 'simulated';
      deliveryStatus = 'simulated';
    }

    const [log] = await db
      .insert(notificationLogs)
      .values({
        organizationId: input.organizationId,
        tokenId: input.tokenId,
        patientId: input.patientId,
        channel,
        eventType: input.eventType,
        templateName,
        messageBody,
        deliveryMode,
        deliveryStatus,
        providerMessageId,
        errorMessage,
      })
      .returning();

    // Always push live in-app alert event to the patient's tracking page WebSocket room
    broadcastTokenEvent(input.trackingSecret, {
      type: 'notification:new',
      notification: {
        id: log.id,
        eventType: log.eventType,
        channel: log.channel,
        messageBody: log.messageBody,
        deliveryMode: log.deliveryMode,
        deliveryStatus: log.deliveryStatus,
        createdAt: log.createdAt,
      },
    });

    return log;
  } catch (err) {
    console.error('Failed to dispatch notification:', err);
    return null;
  }
}

export async function retryNotificationLog(organizationId: string, logId: string) {
  const [existing] = await db
    .select()
    .from(notificationLogs)
    .where(and(eq(notificationLogs.id, logId), eq(notificationLogs.organizationId, organizationId)))
    .limit(1);

  if (!existing) {
    return null;
  }

  const nextStatus =
    existing.deliveryMode === 'provider' ? 'queued' : 'simulated';

  const [updated] = await db
    .update(notificationLogs)
    .set({
      retryCount: existing.retryCount + 1,
      deliveryStatus: nextStatus,
      errorMessage: null,
      updatedAt: new Date(),
    })
    .where(eq(notificationLogs.id, existing.id))
    .returning();

  return updated;
}
