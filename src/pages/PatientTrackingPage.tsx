import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  AlertCircle,
  Bell,
  CheckCircle2,
  Clock,
  MapPin,
  PauseCircle,
  Phone,
  RefreshCw,
} from 'lucide-react';
import { BrandMark } from '../components/Layout';
import { formatTimeIst } from '../components/StatusText';
import type { PublicTrackingData } from '../types';

function getHumanStatusMessage(data: PublicTrackingData): {
  headline: string;
  detail: string;
  tone: 'blue' | 'green' | 'amber' | 'red' | 'slate';
} {
  if (data.status === 'called') {
    return {
      headline: 'Your turn has arrived',
      detail: `Please proceed directly to ${data.doctor.roomNumber} (${data.doctor.fullName}).`,
      tone: 'green',
    };
  }
  if (data.status === 'in_consultation') {
    return {
      headline: 'Consultation in progress',
      detail: `Currently inside ${data.doctor.roomNumber} with ${data.doctor.fullName}.`,
      tone: 'blue',
    };
  }
  if (data.status === 'completed') {
    return {
      headline: 'Consultation completed',
      detail: 'Thank you for visiting. Your token is now closed.',
      tone: 'green',
    };
  }
  if (data.status === 'cancelled') {
    return {
      headline: 'Token cancelled',
      detail: 'This token has been cancelled. Contact reception if you need a new token.',
      tone: 'slate',
    };
  }
  if (data.status === 'absent') {
    return {
      headline: 'Marked absent',
      detail: 'Please check in at the reception desk to be recalled back into the queue.',
      tone: 'red',
    };
  }
  if (data.queue.status === 'paused' || data.status === 'paused') {
    return {
      headline: 'Queue temporarily paused',
      detail: data.queue.pauseReason || 'The doctor is taking a short break. Updates will resume shortly.',
      tone: 'amber',
    };
  }
  if (data.patientsAhead <= (data.hospital.alertThresholds?.urgent ?? 1)) {
    return {
      headline: 'You are next in line',
      detail: `Please be seated near ${data.doctor.roomNumber}. You will be called shortly.`,
      tone: 'green',
    };
  }
  if (data.patientsAhead <= (data.hospital.alertThresholds?.returnToClinic ?? 3)) {
    return {
      headline: 'Please return to the clinic',
      detail: `Only ${data.patientsAhead} patients ahead of you. Head back to the waiting room now.`,
      tone: 'amber',
    };
  }
  if (data.patientsAhead <= (data.hospital.alertThresholds?.early ?? 5)) {
    return {
      headline: 'Your turn is approaching',
      detail: `${data.patientsAhead} patients ahead. We will alert you when it is time to return.`,
      tone: 'blue',
    };
  }
  return {
    headline: 'You are safely in the queue',
    detail: 'Feel free to wait nearby or grab a coffee. This page updates automatically in real time.',
    tone: 'slate',
  };
}

export const PatientTrackingPage: React.FC = () => {
  const { trackingSecret } = useParams<{ trackingSecret: string }>();
  const [data, setData] = useState<PublicTrackingData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);

  const loadToken = useCallback(async () => {
    if (!trackingSecret) return;
    try {
      setError(null);
      const res = await fetch(`/api/public/track/${encodeURIComponent(trackingSecret)}`);
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error || 'Tracking token not found');
      }
      const json = (await res.json()) as PublicTrackingData;
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load queue tracker');
    } finally {
      setLoading(false);
    }
  }, [trackingSecret]);

  useEffect(() => {
    setLoading(true);
    loadToken();
  }, [loadToken]);

  // Real-time WebSocket updates scoped exclusively to this token's unguessable secret
  useEffect(() => {
    if (!trackingSecret) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      if (cancelled) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'subscribe:token', trackingSecret }));
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg?.type === 'token:updated' || msg?.type === 'notification:new') {
            loadToken();
          }
        } catch {
          // ignore
        }
      };

      ws.onclose = () => {
        if (!cancelled) {
          timer = setTimeout(connect, 4000);
        }
      };
    };

    connect();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      wsRef.current?.close();
    };
  }, [trackingSecret, loadToken]);

  const handleToggleAway = async () => {
    if (!trackingSecret) return;
    setBusyAction(true);
    try {
      const res = await fetch(`/api/public/track/${encodeURIComponent(trackingSecret)}/away`, {
        method: 'POST',
      });
      if (res.ok) {
        setData(await res.json());
      }
    } finally {
      setBusyAction(false);
    }
  };

  const handleCancelToken = async () => {
    if (!trackingSecret) return;
    setBusyAction(true);
    try {
      const res = await fetch(`/api/public/track/${encodeURIComponent(trackingSecret)}/cancel`, {
        method: 'POST',
      });
      if (res.ok) {
        setData(await res.json());
        setConfirmCancel(false);
      } else {
        const body = await res.json().catch(() => ({}));
        setError(body?.error || 'Could not cancel token');
      }
    } finally {
      setBusyAction(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
        <div className="w-full max-w-md space-y-4">
          <div className="h-44 bg-white border border-[#E8EDF3] rounded-2xl animate-pulse" />
          <div className="h-28 bg-white border border-[#E8EDF3] rounded-2xl animate-pulse" />
        </div>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
        <div className="bg-white border border-[#E8EDF3] rounded-2xl p-8 max-w-md w-full text-center space-y-3">
          <AlertCircle className="w-8 h-8 text-[#DC5454] mx-auto" />
          <h1 className="text-lg font-bold text-[#172033]">Tracking Link Unavailable</h1>
          <p className="text-sm text-[#64748B]">{error}</p>
        </div>
      </div>
    );
  }

  if (!data) return null;

  const statusInfo = getHumanStatusMessage(data);
  const isWaiting = ['waiting', 'approaching', 'ready', 'recalled', 'paused'].includes(data.status);

  // Progress bar percentage
  const totalSteps = Math.max(1, data.completedAheadCount + data.patientsAhead + 1);
  const progressPercent =
    data.status === 'completed' || data.status === 'in_consultation' || data.status === 'called'
      ? 100
      : Math.min(95, Math.max(12, Math.round(((totalSteps - data.patientsAhead) / totalSteps) * 100)));

  const toneBorder: Record<typeof statusInfo.tone, string> = {
    blue: 'border-[#2563EB]/30 bg-[#2563EB]/[0.05] text-[#1D4ED8]',
    green: 'border-[#16A36A]/35 bg-[#16A36A]/[0.06] text-[#15803D]',
    amber: 'border-[#E9A23B]/45 bg-[#E9A23B]/[0.08] text-[#92400E]',
    red: 'border-[#DC5454]/35 bg-[#DC5454]/[0.06] text-[#B91C1C]',
    slate: 'border-[#E8EDF3] bg-[#F8FAFC] text-[#172033]',
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#172033]">
      {/* Compact Sticky Hospital Header (<= 56px, well under 15% mobile sticky cap) */}
      <header className="sticky top-0 z-30 h-14 bg-white/95 backdrop-blur-sm border-b border-[#E8EDF3] px-4 sm:px-6">
        <div className="max-w-5xl mx-auto h-full flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <BrandMark size={24} />
            <span className="text-sm font-bold text-[#172033] truncate">{data.hospital.name}</span>
          </div>
          <button
            type="button"
            onClick={loadToken}
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center text-[#64748B] hover:text-[#172033] rounded-lg"
            aria-label="Refresh status"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
        <div className="grid lg:grid-cols-12 gap-6 items-start">
          {/* Primary Column: Token Card & Live Progress */}
          <div className="lg:col-span-7 space-y-5">
            {/* Hero Token Card */}
            <section className="bg-white border border-[#E8EDF3] rounded-2xl p-6 space-y-6">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-xs font-semibold text-[#64748B]">Your Token Number</p>
                  <p className="mt-1 text-5xl sm:text-6xl font-bold font-mono tabular-nums tracking-tight text-[#172033]">
                    {data.tokenCode}
                  </p>
                  <p className="mt-2 text-sm font-semibold text-[#172033]">
                    {data.doctor.fullName}
                  </p>
                  <p className="text-xs text-[#64748B]">
                    {data.doctor.specialization} · {data.doctor.roomNumber}
                  </p>
                </div>

                <div className="text-right">
                  <p className="text-[11px] font-medium text-[#64748B]">Currently Serving</p>
                  <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-[#2563EB]">
                    {data.currentlyServingToken || '—'}
                  </p>
                  <p className="text-[11px] text-[#64748B] mt-1">
                    Issued {formatTimeIst(data.issuedAt)}
                  </p>
                </div>
              </div>

              {/* Status Banner */}
              <div className={`p-4 rounded-xl border ${toneBorder[statusInfo.tone]}`}>
                <div className="flex items-start gap-3">
                  {data.queue.status === 'paused' ? (
                    <PauseCircle className="w-5 h-5 shrink-0 mt-0.5" />
                  ) : data.status === 'called' || data.status === 'completed' ? (
                    <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
                  ) : (
                    <Clock className="w-5 h-5 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <p className="text-sm font-bold">{statusInfo.headline}</p>
                    <p className="text-xs mt-0.5 opacity-90 leading-relaxed">{statusInfo.detail}</p>
                  </div>
                </div>
              </div>

              {/* Key Waiting Metrics */}
              <div className="grid grid-cols-2 gap-4 pt-1">
                <div className="p-4 bg-[#F8FAFC] rounded-xl border border-[#E8EDF3]">
                  <p className="text-xs text-[#64748B]">Patients Ahead</p>
                  <p className="mt-1 text-3xl font-bold font-mono tabular-nums text-[#172033]">
                    {isWaiting ? data.patientsAhead : 0}
                  </p>
                </div>
                <div className="p-4 bg-[#F8FAFC] rounded-xl border border-[#E8EDF3]">
                  <p className="text-xs text-[#64748B]">Estimated Wait</p>
                  <p className="mt-1 text-3xl font-bold font-mono tabular-nums text-[#172033]">
                    {isWaiting ? `${data.estimatedWaitMinutes}m` : '0m'}
                  </p>
                </div>
              </div>

              {/* Live Queue Progress Bar */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-[#64748B]">Queue Progress</span>
                  <span className="font-mono font-semibold text-[#172033] tabular-nums">
                    {progressPercent}%
                  </span>
                </div>
                <div className="w-full h-2.5 bg-[#E8EDF3] rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#2563EB] rounded-full transition-all duration-500"
                    style={{ width: `${progressPercent}%` }}
                  />
                </div>
                <p className="text-[11px] text-[#64748B] leading-relaxed">
                  Waiting times are live operational estimates based on{' '}
                  {data.estimateSource === 'historical'
                    ? 'recent consultation durations'
                    : 'average clinic consultation pace'}{' '}
                  and are not guaranteed appointment times.
                </p>
              </div>

              {/* Patient Actions */}
              {isWaiting && (
                <div className="pt-4 border-t border-[#E8EDF3] flex flex-col sm:flex-row gap-3">
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={handleToggleAway}
                    className="flex-1 min-h-[44px] px-4 py-2.5 text-xs font-semibold text-[#172033] bg-[#F8FAFC] hover:bg-[#F1F5F9] border border-[#E8EDF3] rounded-xl transition-colors"
                  >
                    {data.isTemporarilyAway
                      ? 'I Have Returned to Clinic'
                      : 'Stepping Out Temporarily'}
                  </button>

                  {data.hospital.allowPatientCancellation && !confirmCancel && (
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => setConfirmCancel(true)}
                      className="min-h-[44px] px-4 py-2.5 text-xs font-semibold text-[#DC5454] bg-white hover:bg-[#DC5454]/[0.05] border border-[#E8EDF3] rounded-xl transition-colors"
                    >
                      Cancel Token
                    </button>
                  )}
                </div>
              )}

              {confirmCancel && (
                <div className="p-4 rounded-xl border border-[#DC5454]/30 bg-[#DC5454]/[0.04] space-y-3">
                  <p className="text-xs font-medium text-[#172033]">
                    Are you sure you want to release token {data.tokenCode}? You will need a new
                    token from reception to rejoin.
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={handleCancelToken}
                      className="min-h-[40px] px-4 py-2 text-xs font-semibold text-white bg-[#DC5454] hover:bg-[#B91C1C] rounded-lg"
                    >
                      Yes, Cancel Token
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmCancel(false)}
                      className="min-h-[40px] px-4 py-2 text-xs font-medium text-[#64748B]"
                    >
                      Keep My Spot
                    </button>
                  </div>
                </div>
              )}
            </section>
          </div>

          {/* Secondary Column: Notification Timeline & Clinic Contact */}
          <div className="lg:col-span-5 space-y-5">
            {/* Notification Timeline */}
            <section className="bg-white border border-[#E8EDF3] rounded-2xl p-5 space-y-4">
              <div className="flex items-center gap-2">
                <Bell className="w-4 h-4 text-[#2563EB]" />
                <h2 className="text-sm font-semibold text-[#172033]">Notification Timeline</h2>
              </div>

              <div className="space-y-4">
                {data.notifications.length === 0 && (
                  <p className="text-xs text-[#64748B]">
                    Alerts will appear here as your turn gets closer.
                  </p>
                )}
                {data.notifications.map((n) => (
                  <div key={n.id} className="pb-4 border-b border-[#E8EDF3] last:border-b-0 last:pb-0">
                    <div className="flex items-center justify-between text-[11px] text-[#64748B]">
                      <span className="font-semibold text-[#172033] uppercase">{n.channel}</span>
                      <span className="font-mono tabular-nums">{formatTimeIst(n.createdAt)}</span>
                    </div>
                    <p className="mt-1 text-xs text-[#172033] leading-relaxed">{n.messageBody}</p>
                  </div>
                ))}
              </div>
            </section>

            {/* Clinic Location & Contact */}
            <section className="bg-white border border-[#E8EDF3] rounded-2xl p-5 space-y-3">
              <h2 className="text-sm font-semibold text-[#172033]">Clinic Details</h2>
              <div className="space-y-2.5 text-xs text-[#64748B]">
                <div className="flex items-start gap-2.5">
                  <MapPin className="w-4 h-4 text-[#2563EB] shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold text-[#172033]">
                      {data.hospital.name}
                      {data.hospital.branchName ? ` — ${data.hospital.branchName}` : ''}
                    </p>
                    <p className="mt-0.5 leading-relaxed">{data.hospital.address}</p>
                  </div>
                </div>

                {data.hospital.phone && (
                  <a
                    href={`tel:${data.hospital.phone.replace(/\s+/g, '')}`}
                    className="min-h-[44px] px-3.5 py-2 bg-[#F8FAFC] border border-[#E8EDF3] rounded-xl flex items-center justify-between text-[#172033] font-semibold hover:border-[#2563EB]"
                  >
                    <span className="flex items-center gap-2">
                      <Phone className="w-4 h-4 text-[#2563EB]" />
                      Call Reception
                    </span>
                    <span className="font-mono tabular-nums text-xs">{data.hospital.phone}</span>
                  </a>
                )}
              </div>
            </section>
          </div>
        </div>
      </main>
    </div>
  );
};
