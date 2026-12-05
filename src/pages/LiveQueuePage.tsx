import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import {
  AlertTriangle,
  ArrowUpDown,
  Bell,
  Check,
  Copy,
  ExternalLink,
  Pause,
  Play,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  UserPlus,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { TokenStatusText, formatTimeIst } from '../components/StatusText';
import type { LiveQueueInfo, LiveTokenItem } from '../types';

interface LiveQueueResponse {
  queues: LiveQueueInfo[];
  tokens: LiveTokenItem[];
}

export const LiveQueuePage: React.FC = () => {
  const { apiFetch, activeOrgId, subscribeOrgUpdates } = useAuth();
  const navigate = useNavigate();

  const [queues, setQueues] = useState<LiveQueueInfo[]>([]);
  const [tokens, setTokens] = useState<LiveTokenItem[]>([]);
  const [selectedDoctorId, setSelectedDoctorId] = useState<string>('all');
  const [includeCompleted, setIncludeCompleted] = useState(false);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  // Modals
  const [shareToken, setShareToken] = useState<LiveTokenItem | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [reorderToken, setReorderToken] = useState<LiveTokenItem | null>(null);
  const [reorderDirection, setReorderDirection] = useState<'up' | 'down' | 'emergency'>('up');
  const [reorderReason, setReorderReason] = useState('');
  const [pauseModalDoctor, setPauseModalDoctor] = useState<LiveQueueInfo | null>(null);
  const [pauseReason, setPauseReason] = useState('Doctor on a 15-minute break');

  const fetchLive = useCallback(async () => {
    if (!activeOrgId) return;
    try {
      const qs = new URLSearchParams();
      if (selectedDoctorId !== 'all') qs.set('doctorId', selectedDoctorId);
      if (includeCompleted) qs.set('includeCompleted', 'true');
      const data = await apiFetch<LiveQueueResponse>(`/api/queues/live?${qs.toString()}`);
      setQueues(data.queues);
      setTokens(data.tokens);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to refresh live queue',
      });
    } finally {
      setLoading(false);
    }
  }, [apiFetch, activeOrgId, selectedDoctorId, includeCompleted]);

  useEffect(() => {
    setLoading(true);
    fetchLive();
  }, [fetchLive]);

  useEffect(() => {
    return subscribeOrgUpdates(() => {
      fetchLive();
    });
  }, [subscribeOrgUpdates, fetchLive]);

  const activeDoctorQueue = useMemo(() => {
    if (selectedDoctorId !== 'all') {
      return queues.find((q) => q.doctorId === selectedDoctorId) || null;
    }
    return queues[0] || null;
  }, [queues, selectedDoctorId]);

  const filteredTokens = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return tokens;
    return tokens.filter(
      (t) =>
        t.tokenCode.toLowerCase().includes(q) ||
        t.patient.fullName.toLowerCase().includes(q) ||
        t.patient.mobileNumber.includes(q) ||
        t.doctorName.toLowerCase().includes(q)
    );
  }, [tokens, search]);

  const runTokenAction = async (
    tokenId: string,
    action: 'call' | 'start_consultation' | 'complete' | 'absent' | 'recall' | 'cancel' | 'toggle_away',
    successMessage?: string
  ) => {
    setBusyId(tokenId);
    setBanner(null);
    try {
      await apiFetch(`/api/tokens/${tokenId}/action`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      if (successMessage) setBanner({ type: 'success', text: successMessage });
      await fetchLive();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Action failed',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleCallNext = async () => {
    if (!activeDoctorQueue) return;
    setBusyId('call-next');
    setBanner(null);
    try {
      const called = await apiFetch<{ tokenCode: string }>(
        `/api/queues/${activeDoctorQueue.doctorId}/call-next`,
        { method: 'POST' }
      );
      setBanner({
        type: 'success',
        text: `Called ${called.tokenCode} for ${activeDoctorQueue.doctorName}.`,
      });
      await fetchLive();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to call next patient',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handlePauseToggle = async (queue: LiveQueueInfo, shouldPause: boolean, reason?: string) => {
    setBusyId(`pause-${queue.doctorId}`);
    setBanner(null);
    try {
      await apiFetch(`/api/queues/${queue.doctorId}/pause`, {
        method: 'POST',
        body: JSON.stringify({ paused: shouldPause, reason }),
      });
      setPauseModalDoctor(null);
      setBanner({
        type: 'success',
        text: shouldPause
          ? `Paused ${queue.doctorName}'s queue and notified waiting patients.`
          : `Resumed ${queue.doctorName}'s queue.`,
      });
      await fetchLive();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to change queue state',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleResendAlert = async (token: LiveTokenItem) => {
    setBusyId(`notify-${token.id}`);
    setBanner(null);
    try {
      await apiFetch(`/api/tokens/${token.id}/notify`, { method: 'POST' });
      setBanner({
        type: 'success',
        text: `Dispatched queue update alert for ${token.tokenCode} (${token.patient.notificationPreference.toUpperCase()}).`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to send notification',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleSubmitReorder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reorderToken) return;
    setBusyId(`reorder-${reorderToken.id}`);
    setBanner(null);
    try {
      await apiFetch(`/api/tokens/${reorderToken.id}/reorder`, {
        method: 'POST',
        body: JSON.stringify({ direction: reorderDirection, reason: reorderReason.trim() }),
      });
      setBanner({
        type: 'success',
        text: `Updated queue priority for ${reorderToken.tokenCode} (logged to audit trail).`,
      });
      setReorderToken(null);
      setReorderReason('');
      await fetchLive();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Reorder failed',
      });
    } finally {
      setBusyId(null);
    }
  };

  const getTrackingUrl = (secret: string) => `${window.location.origin}/track/${secret}`;

  const copyTrackingUrl = async (secret: string) => {
    try {
      await navigator.clipboard.writeText(getTrackingUrl(secret));
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // ignore
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & primary action buttons */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-[#172033]">Live Queue</h2>
          <p className="mt-1 text-sm text-[#64748B]">
            Real-time token management for receptionists and compounders.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => navigate('/register')}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors whitespace-nowrap min-h-[38px]"
          >
            <UserPlus className="w-3.5 h-3.5" />
            Register Patient
          </button>

          {activeDoctorQueue && (
            <>
              <button
                type="button"
                disabled={busyId === 'call-next' || activeDoctorQueue.queueStatus === 'paused'}
                onClick={handleCallNext}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#172033] bg-white border border-[#E8EDF3] hover:border-[#2563EB] hover:text-[#2563EB] disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap min-h-[38px]"
              >
                <Play className="w-3.5 h-3.5" />
                Call Next ({activeDoctorQueue.doctorName.split(' ').slice(0, 2).join(' ')})
              </button>

              {activeDoctorQueue.queueStatus === 'paused' ? (
                <button
                  type="button"
                  onClick={() => handlePauseToggle(activeDoctorQueue, false)}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-[#16A36A] bg-white border border-[#16A36A]/35 hover:bg-[#16A36A]/[0.05] rounded-lg transition-colors whitespace-nowrap min-h-[38px]"
                >
                  <Play className="w-3.5 h-3.5" />
                  Resume Queue
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setPauseReason('Doctor on a 15-minute break');
                    setPauseModalDoctor(activeDoctorQueue);
                  }}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#B45309] bg-white border border-[#E8EDF3] hover:border-[#E9A23B] rounded-lg transition-colors whitespace-nowrap min-h-[38px]"
                >
                  <Pause className="w-3.5 h-3.5" />
                  Pause Queue
                </button>
              )}
            </>
          )}

          <button
            type="button"
            onClick={fetchLive}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#64748B] hover:text-[#172033] bg-white border border-[#E8EDF3] rounded-lg transition-colors whitespace-nowrap min-h-[38px]"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh Queue
          </button>
        </div>
      </div>

      {banner && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs flex items-center justify-between gap-3 ${
            banner.type === 'error'
              ? 'bg-white border-[#DC5454]/35 text-[#B91C1C]'
              : 'bg-white border-[#16A36A]/35 text-[#15803D]'
          }`}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="p-1 text-[#64748B] hover:text-[#172033]"
            aria-label="Dismiss message"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Doctor Filter Tabs + Search */}
      <div className="bg-white border border-[#E8EDF3] rounded-xl p-4 space-y-4">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSelectedDoctorId('all')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
              selectedDoctorId === 'all'
                ? 'bg-[#172033] text-white'
                : 'bg-[#F8FAFC] text-[#64748B] hover:text-[#172033]'
            }`}
          >
            All Doctors ({queues.length})
          </button>
          {queues.map((q) => (
            <button
              key={q.doctorId}
              type="button"
              onClick={() => setSelectedDoctorId(q.doctorId)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                selectedDoctorId === q.doctorId
                  ? 'bg-[#2563EB] text-white'
                  : 'bg-[#F8FAFC] text-[#64748B] hover:text-[#172033]'
              }`}
            >
              {q.doctorName}
              {q.queueStatus === 'paused' ? ' · Paused' : ''}
            </button>
          ))}
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-[#E8EDF3]">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search token, patient name, or mobile..."
              className="w-full pl-9 pr-3 py-2 text-xs bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB]"
            />
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-[#64748B] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeCompleted}
              onChange={(e) => setIncludeCompleted(e.target.checked)}
              className="rounded border-[#CBD5E1] text-[#2563EB] focus:ring-[#2563EB]"
            />
            Show completed &amp; cancelled tokens
          </label>
        </div>
      </div>

      {/* Live Queue Table */}
      <div className="bg-white border border-[#E8EDF3] rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E8EDF3] bg-[#F8FAFC] text-[11px] font-semibold text-[#64748B]">
                <th className="py-3 px-4">Token</th>
                <th className="py-3 px-4">Patient</th>
                <th className="py-3 px-4">Doctor</th>
                <th className="py-3 px-4 text-right">Waiting Position</th>
                <th className="py-3 px-4 text-right">Estimated Wait</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E8EDF3] text-sm">
              {loading && filteredTokens.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-xs text-[#64748B]">
                    Loading live queue...
                  </td>
                </tr>
              )}
              {!loading && filteredTokens.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-14 text-center">
                    <p className="text-sm font-medium text-[#172033]">No active tokens in queue</p>
                    <p className="text-xs text-[#64748B] mt-1">
                      Register a walk-in patient to generate their digital token.
                    </p>
                    <button
                      type="button"
                      onClick={() => navigate('/register')}
                      className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      Register Patient
                    </button>
                  </td>
                </tr>
              )}
              {filteredTokens.map((t) => {
                const isWaitingGroup = ['waiting', 'approaching', 'ready', 'recalled', 'paused'].includes(
                  t.status
                );
                const isBusy = busyId === t.id || busyId === `notify-${t.id}`;
                return (
                  <tr
                    key={t.id}
                    className={`transition-colors ${
                      t.status === 'in_consultation'
                        ? 'bg-[#2563EB]/[0.03]'
                        : 'hover:bg-[#F8FAFC]'
                    }`}
                  >
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-[#172033] text-[13.5px] tabular-nums">
                          {t.tokenCode}
                        </span>
                        {t.isEmergency && (
                          <span className="text-[11px] font-semibold text-[#DC5454]">
                            Emergency
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-[#64748B] font-mono tabular-nums mt-0.5">
                        {formatTimeIst(t.issuedAt)}
                      </p>
                    </td>

                    <td className="py-3.5 px-4">
                      <p className="font-semibold text-[#172033] text-[13.5px]">
                        {t.patient.fullName}
                      </p>
                      <div className="flex items-center gap-1.5 text-[11px] text-[#64748B] mt-0.5">
                        <span className="font-mono tabular-nums">{t.patient.mobileNumber}</span>
                        <span aria-hidden="true">·</span>
                        <span>{t.consultationCategory}</span>
                        {t.isTemporarilyAway && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-[#B45309] font-medium">Away</span>
                          </>
                        )}
                      </div>
                    </td>

                    <td className="py-3.5 px-4">
                      <p className="text-[13px] font-medium text-[#172033]">{t.doctorName}</p>
                      <p className="text-[11px] text-[#64748B]">
                        {t.departmentName} · {t.roomNumber}
                      </p>
                    </td>

                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-[13px] text-[#172033]">
                      {t.status === 'in_consultation'
                        ? 'Consulting'
                        : t.status === 'called'
                          ? 'Called'
                          : isWaitingGroup
                            ? `#${t.waitingPosition}`
                            : '—'}
                    </td>

                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-[13px] text-[#64748B]">
                      {isWaitingGroup ? `~${t.estimatedWaitMinutes} min` : '—'}
                    </td>

                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <TokenStatusText status={t.status} />
                    </td>

                    <td className="py-3.5 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        {t.status === 'called' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              runTokenAction(t.id, 'start_consultation', `Started consultation for ${t.tokenCode}`)
                            }
                            className="px-2.5 py-1.5 text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-md transition-colors"
                          >
                            Start
                          </button>
                        )}

                        {t.status === 'in_consultation' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              runTokenAction(t.id, 'complete', `Completed consultation for ${t.tokenCode}`)
                            }
                            className="px-2.5 py-1.5 text-xs font-semibold text-white bg-[#16A36A] hover:bg-[#15803D] rounded-md transition-colors"
                          >
                            Complete
                          </button>
                        )}

                        {isWaitingGroup && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => runTokenAction(t.id, 'call', `Called token ${t.tokenCode}`)}
                            className="px-2.5 py-1.5 text-xs font-medium text-[#2563EB] bg-[#2563EB]/[0.08] hover:bg-[#2563EB]/[0.14] rounded-md transition-colors"
                          >
                            Call
                          </button>
                        )}

                        {(t.status === 'called' || isWaitingGroup) && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => runTokenAction(t.id, 'absent', `Marked ${t.tokenCode} absent`)}
                            className="px-2 py-1.5 text-xs font-medium text-[#DC5454] hover:bg-[#DC5454]/[0.08] rounded-md transition-colors"
                            title="Mark Absent"
                          >
                            Absent
                          </button>
                        )}

                        {t.status === 'absent' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              runTokenAction(t.id, 'recall', `Recalled ${t.tokenCode} back into queue`)
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-[#2563EB] bg-[#2563EB]/[0.08] hover:bg-[#2563EB]/[0.14] rounded-md transition-colors"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Recall
                          </button>
                        )}

                        {isWaitingGroup && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => runTokenAction(t.id, 'toggle_away')}
                            className="px-2 py-1.5 text-xs text-[#64748B] hover:text-[#172033] hover:bg-[#F1F5F9] rounded-md transition-colors"
                            title="Toggle temporarily left waiting room"
                          >
                            {t.isTemporarilyAway ? 'Returned' : 'Away'}
                          </button>
                        )}

                        {isWaitingGroup && (
                          <button
                            type="button"
                            onClick={() => {
                              setReorderToken(t);
                              setReorderDirection('up');
                              setReorderReason('');
                            }}
                            className="p-1.5 text-[#64748B] hover:text-[#172033] hover:bg-[#F1F5F9] rounded-md transition-colors"
                            title="Reorder priority (audited)"
                          >
                            <ArrowUpDown className="w-3.5 h-3.5" />
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleResendAlert(t)}
                          className="p-1.5 text-[#64748B] hover:text-[#2563EB] hover:bg-[#F1F5F9] rounded-md transition-colors"
                          title="Send / Resend Patient Alert"
                        >
                          <Bell className="w-3.5 h-3.5" />
                        </button>

                        <button
                          type="button"
                          onClick={() => setShareToken(t)}
                          className="p-1.5 text-[#64748B] hover:text-[#172033] hover:bg-[#F1F5F9] rounded-md transition-colors"
                          title="Patient Tracking QR & Link"
                        >
                          <QrCode className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Share / QR Modal */}
      {shareToken && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#172033]/40">
          <div className="bg-white border border-[#E8EDF3] rounded-2xl max-w-md w-full p-6 space-y-5">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-xs font-medium text-[#64748B]">Patient Digital Token</p>
                <h3 className="text-xl font-bold text-[#172033] font-mono tabular-nums mt-0.5">
                  {shareToken.tokenCode} · {shareToken.patient.fullName}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShareToken(null)}
                className="p-1.5 text-[#64748B] hover:text-[#172033] rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex justify-center py-4 bg-[#F8FAFC] rounded-xl border border-[#E8EDF3]">
              <QRCodeSVG value={getTrackingUrl(shareToken.trackingSecret)} size={172} />
            </div>

            <div className="space-y-2">
              <p className="text-xs text-[#64748B]">
                Secure unguessable tracking link (no app download or login needed):
              </p>
              <div className="flex items-center gap-2">
                <input
                  readOnly
                  value={getTrackingUrl(shareToken.trackingSecret)}
                  className="flex-1 text-xs font-mono bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg px-3 py-2 text-[#172033]"
                />
                <button
                  type="button"
                  onClick={() => copyTrackingUrl(shareToken.trackingSecret)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#172033] bg-white border border-[#E8EDF3] hover:bg-[#F8FAFC] rounded-lg whitespace-nowrap"
                >
                  {copiedLink ? <Check className="w-3.5 h-3.5 text-[#16A36A]" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedLink ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <a
                href={`/track/${shareToken.trackingSecret}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg"
              >
                Open Tracker
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>
        </div>
      )}

      {/* Audited Reorder Modal */}
      {reorderToken && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#172033]/40">
          <form
            onSubmit={handleSubmitReorder}
            className="bg-white border border-[#E8EDF3] rounded-2xl max-w-md w-full p-6 space-y-4"
          >
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-bold text-[#172033]">
                  Adjust Queue Priority — {reorderToken.tokenCode}
                </h3>
                <p className="text-xs text-[#64748B] mt-0.5">
                  All manual queue overrides are permanently recorded in the audit log.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReorderToken(null)}
                className="p-1 text-[#64748B] hover:text-[#172033]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'up', label: 'Move Up' },
                  { id: 'down', label: 'Move Down' },
                  { id: 'emergency', label: 'Emergency' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setReorderDirection(opt.id)}
                  className={`py-2 px-3 rounded-lg text-xs font-semibold border transition-colors ${
                    reorderDirection === opt.id
                      ? opt.id === 'emergency'
                        ? 'bg-[#DC5454] text-white border-[#DC5454]'
                        : 'bg-[#2563EB] text-white border-[#2563EB]'
                      : 'bg-white text-[#172033] border-[#E8EDF3] hover:bg-[#F8FAFC]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {reorderDirection === 'emergency' && (
              <div className="p-3 rounded-lg bg-[#DC5454]/[0.06] border border-[#DC5454]/25 text-xs text-[#B91C1C] flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Hospital-authorized emergency workflow: elevates token ahead of routine queue
                  order.
                </span>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-[#172033] mb-1.5">
                Audit Reason (required)
              </label>
              <input
                required
                minLength={3}
                value={reorderReason}
                onChange={(e) => setReorderReason(e.target.value)}
                placeholder="e.g., Senior citizen assistance, acute triage authorization"
                className="w-full px-3 py-2 text-xs bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB]"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setReorderToken(null)}
                className="px-4 py-2 text-xs font-medium text-[#64748B] hover:text-[#172033]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={reorderReason.trim().length < 3}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 rounded-lg"
              >
                Apply Priority Change
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Pause Queue Modal */}
      {pauseModalDoctor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#172033]/40">
          <div className="bg-white border border-[#E8EDF3] rounded-2xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-bold text-[#172033]">
                  Pause {pauseModalDoctor.doctorName}&apos;s Queue
                </h3>
                <p className="text-xs text-[#64748B] mt-0.5">
                  Waiting patients will see this notice on their mobile tracking screen.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPauseModalDoctor(null)}
                className="p-1 text-[#64748B] hover:text-[#172033]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#172033] mb-1.5">
                Reason shown to patients
              </label>
              <input
                value={pauseReason}
                onChange={(e) => setPauseReason(e.target.value)}
                placeholder="e.g., Short break — resumes at 4:30 PM"
                className="w-full px-3 py-2 text-xs bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB]"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPauseModalDoctor(null)}
                className="px-4 py-2 text-xs font-medium text-[#64748B]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handlePauseToggle(pauseModalDoctor, true, pauseReason)}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#E9A23B] hover:bg-[#D97706] rounded-lg"
              >
                Pause &amp; Notify Patients
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
