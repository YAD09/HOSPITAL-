import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Pause, Play, UserX } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { TokenStatusText } from '../components/StatusText';
import type { LiveQueueInfo, LiveTokenItem } from '../types';

export const DoctorConsolePage: React.FC = () => {
  const { apiFetch, activeOrgId, subscribeOrgUpdates } = useAuth();
  const [queues, setQueues] = useState<LiveQueueInfo[]>([]);
  const [tokens, setTokens] = useState<LiveTokenItem[]>([]);
  const [selectedDoctorId, setSelectedDoctorId] = useState('');
  const [nowMs, setNowMs] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  const loadData = useCallback(async () => {
    if (!activeOrgId) return;
    try {
      const res = await apiFetch<{ queues: LiveQueueInfo[]; tokens: LiveTokenItem[] }>(
        '/api/queues/live?includeCompleted=true'
      );
      setQueues(res.queues);
      setTokens(res.tokens);
      if (!selectedDoctorId && res.queues.length > 0) {
        setSelectedDoctorId(res.queues[0].doctorId);
      }
    } catch (err) {
      setMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to load consultation queue',
      });
    }
  }, [apiFetch, activeOrgId, selectedDoctorId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    return subscribeOrgUpdates(() => {
      loadData();
    });
  }, [subscribeOrgUpdates, loadData]);

  // Live consultation elapsed clock
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const doctorQueue = useMemo(
    () => queues.find((q) => q.doctorId === selectedDoctorId) || queues[0] || null,
    [queues, selectedDoctorId]
  );

  const doctorTokens = useMemo(
    () => (doctorQueue ? tokens.filter((t) => t.doctorId === doctorQueue.doctorId) : []),
    [tokens, doctorQueue]
  );

  const currentPatient = useMemo(
    () =>
      doctorTokens.find((t) => t.status === 'in_consultation') ||
      doctorTokens.find((t) => t.status === 'called') ||
      null,
    [doctorTokens]
  );

  const waitingQueue = useMemo(
    () =>
      doctorTokens.filter((t) =>
        ['ready', 'approaching', 'waiting', 'recalled', 'paused'].includes(t.status)
      ),
    [doctorTokens]
  );

  const completedToday = useMemo(
    () => doctorTokens.filter((t) => t.status === 'completed').length,
    [doctorTokens]
  );

  const absentToday = useMemo(
    () => doctorTokens.filter((t) => t.status === 'absent').length,
    [doctorTokens]
  );

  const elapsedFormatted = useMemo(() => {
    if (!currentPatient?.consultationStartedAt) return '00:00';
    const diffSec = Math.max(
      0,
      Math.floor((nowMs - new Date(currentPatient.consultationStartedAt).getTime()) / 1000)
    );
    const m = Math.floor(diffSec / 60);
    const s = diffSec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }, [currentPatient, nowMs]);

  const performAction = async (fn: () => Promise<void>, successText: string) => {
    setBusy(true);
    setMessage(null);
    try {
      await fn();
      setMessage({ type: 'success', text: successText });
      await loadData();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Operation failed' });
    } finally {
      setBusy(false);
    }
  };

  const setAvailability = async (status: 'available' | 'on_break' | 'offline') => {
    if (!doctorQueue) return;
    await performAction(async () => {
      await apiFetch(`/api/doctors/${doctorQueue.doctorId}`, {
        method: 'PATCH',
        body: JSON.stringify({ availabilityStatus: status }),
      });
      if (status !== 'available' && doctorQueue.queueStatus !== 'paused') {
        await apiFetch(`/api/queues/${doctorQueue.doctorId}/pause`, {
          method: 'POST',
          body: JSON.stringify({
            paused: true,
            reason: status === 'on_break' ? 'Doctor is on a short break' : 'Doctor offline',
          }),
        });
      } else if (status === 'available' && doctorQueue.queueStatus === 'paused') {
        await apiFetch(`/api/queues/${doctorQueue.doctorId}/pause`, {
          method: 'POST',
          body: JSON.stringify({ paused: false }),
        });
      }
    }, `Availability updated to ${status.replace('_', ' ')}.`);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-[#172033]">Doctor Consultation Desk</h2>
          <p className="mt-1 text-sm text-[#64748B]">
            Distraction-free cabin control for calling, starting, and completing consultations.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            value={doctorQueue?.doctorId || ''}
            onChange={(e) => setSelectedDoctorId(e.target.value)}
            className="text-xs font-semibold text-[#172033] bg-white border border-[#E8EDF3] rounded-lg px-3 py-2 focus:outline-none focus:border-[#2563EB]"
          >
            {queues.map((q) => (
              <option key={q.doctorId} value={q.doctorId}>
                {q.doctorName} ({q.roomNumber})
              </option>
            ))}
          </select>

          {doctorQueue && (
            <div className="flex items-center gap-1 p-1 bg-white border border-[#E8EDF3] rounded-lg">
              {(
                [
                  { id: 'available', label: 'Available' },
                  { id: 'on_break', label: 'On Break' },
                  { id: 'offline', label: 'Offline' },
                ] as const
              ).map((st) => (
                <button
                  key={st.id}
                  type="button"
                  disabled={busy}
                  onClick={() => setAvailability(st.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    doctorQueue.availabilityStatus === st.id
                      ? 'bg-[#172033] text-white'
                      : 'text-[#64748B] hover:text-[#172033]'
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {message && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs ${
            message.type === 'error'
              ? 'bg-white border-[#DC5454]/35 text-[#B91C1C]'
              : 'bg-white border-[#16A36A]/35 text-[#15803D]'
          }`}
        >
          {message.text}
        </div>
      )}

      {/* Daily Doctor Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-[#E8EDF3] rounded-xl p-4">
          <p className="text-xs text-[#64748B]">Waiting in Queue</p>
          <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-[#172033]">
            {waitingQueue.length}
          </p>
        </div>
        <div className="bg-white border border-[#E8EDF3] rounded-xl p-4">
          <p className="text-xs text-[#64748B]">Completed Today</p>
          <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-[#16A36A]">
            {completedToday}
          </p>
        </div>
        <div className="bg-white border border-[#E8EDF3] rounded-xl p-4">
          <p className="text-xs text-[#64748B]">Absent Today</p>
          <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-[#DC5454]">
            {absentToday}
          </p>
        </div>
        <div className="bg-white border border-[#E8EDF3] rounded-xl p-4">
          <p className="text-xs text-[#64748B]">Avg Consultation Pace</p>
          <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-[#172033]">
            {doctorQueue?.avgConsultationMinutes ?? 10}m
          </p>
        </div>
      </div>

      {/* Focal Consultation Card + Next Up */}
      <div className="grid lg:grid-cols-12 gap-6 items-start">
        <section className="lg:col-span-7 bg-white border border-[#E8EDF3] rounded-xl p-6 space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold text-[#64748B]">Current Cabin Session</p>
              <p className="text-xs text-[#64748B] mt-0.5">
                {doctorQueue?.doctorName} · {doctorQueue?.roomNumber}
              </p>
            </div>
            {currentPatient?.status === 'in_consultation' && (
              <div className="text-right">
                <p className="text-[11px] text-[#64748B]">Elapsed Time</p>
                <p className="text-lg font-mono font-bold text-[#2563EB] tabular-nums">
                  {elapsedFormatted}
                </p>
              </div>
            )}
          </div>

          {!currentPatient ? (
            <div className="py-12 text-center border border-dashed border-[#E8EDF3] rounded-xl space-y-4">
              <div>
                <p className="text-base font-semibold text-[#172033]">Cabin is ready</p>
                <p className="text-xs text-[#64748B] mt-1">
                  {waitingQueue.length > 0
                    ? `Next in line: ${waitingQueue[0].tokenCode} (${waitingQueue[0].patient.fullName})`
                    : 'No patients waiting in your queue right now.'}
                </p>
              </div>

              {doctorQueue && waitingQueue.length > 0 && doctorQueue.queueStatus !== 'paused' && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    performAction(async () => {
                      await apiFetch(`/api/queues/${doctorQueue.doctorId}/call-next`, {
                        method: 'POST',
                      });
                    }, 'Called next patient into cabin.')
                  }
                  className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold rounded-xl transition-colors"
                >
                  <Play className="w-4 h-4" />
                  Call Next Patient ({waitingQueue[0].tokenCode})
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-6">
              <div className="p-5 bg-[#F8FAFC] border border-[#E8EDF3] rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2.5">
                    <span className="text-3xl font-bold font-mono tabular-nums text-[#172033]">
                      {currentPatient.tokenCode}
                    </span>
                    <TokenStatusText status={currentPatient.status} />
                  </div>
                  <p className="text-lg font-semibold text-[#172033] mt-1">
                    {currentPatient.patient.fullName}
                  </p>
                  <p className="text-xs text-[#64748B] mt-0.5">
                    {currentPatient.consultationCategory}
                    {currentPatient.isEmergency ? ' · Emergency Priority' : ''}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                {currentPatient.status === 'called' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      performAction(async () => {
                        await apiFetch(`/api/tokens/${currentPatient.id}/action`, {
                          method: 'POST',
                          body: JSON.stringify({ action: 'start_consultation' }),
                        });
                      }, `Consultation started for ${currentPatient.tokenCode}.`)
                    }
                    className="flex-1 min-h-[46px] inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold rounded-xl transition-colors"
                  >
                    <Play className="w-4 h-4" />
                    Start Consultation
                  </button>
                )}

                {currentPatient.status === 'in_consultation' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      performAction(async () => {
                        await apiFetch(`/api/tokens/${currentPatient.id}/action`, {
                          method: 'POST',
                          body: JSON.stringify({ action: 'complete' }),
                        });
                      }, `Completed consultation for ${currentPatient.tokenCode}.`)
                    }
                    className="flex-1 min-h-[46px] inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-[#16A36A] hover:bg-[#15803D] text-white text-sm font-semibold rounded-xl transition-colors"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    Complete Consultation
                  </button>
                )}

                {currentPatient.status === 'called' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      performAction(async () => {
                        await apiFetch(`/api/tokens/${currentPatient.id}/action`, {
                          method: 'POST',
                          body: JSON.stringify({ action: 'absent' }),
                        });
                      }, `Marked ${currentPatient.tokenCode} absent.`)
                    }
                    className="min-h-[46px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-[#DC5454] bg-white border border-[#E8EDF3] hover:border-[#DC5454] text-xs font-semibold rounded-xl transition-colors"
                  >
                    <UserX className="w-4 h-4" />
                    Mark Absent
                  </button>
                )}
              </div>
            </div>
          )}

          {doctorQueue && (
            <div className="pt-4 border-t border-[#E8EDF3] flex items-center justify-between">
              <span className="text-xs text-[#64748B]">
                Queue status:{' '}
                <strong className="text-[#172033]">
                  {doctorQueue.queueStatus === 'paused' ? 'Paused' : 'Active'}
                </strong>
              </span>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  performAction(
                    async () => {
                      await apiFetch(`/api/queues/${doctorQueue.doctorId}/pause`, {
                        method: 'POST',
                        body: JSON.stringify({
                          paused: doctorQueue.queueStatus !== 'paused',
                          reason: 'Doctor paused consultations temporarily',
                        }),
                      });
                    },
                    doctorQueue.queueStatus === 'paused'
                      ? 'Resumed consultations.'
                      : 'Paused consultations.'
                  )
                }
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#172033] hover:text-[#2563EB]"
              >
                {doctorQueue.queueStatus === 'paused' ? (
                  <>
                    <Play className="w-3.5 h-3.5" /> Resume Consultations
                  </>
                ) : (
                  <>
                    <Pause className="w-3.5 h-3.5" /> Pause Consultations
                  </>
                )}
              </button>
            </div>
          )}
        </section>

        {/* Upcoming Queue List */}
        <section className="lg:col-span-5 bg-white border border-[#E8EDF3] rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E8EDF3] flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[#172033]">Up Next</h3>
            <span className="text-xs font-mono tabular-nums text-[#64748B]">
              {waitingQueue.length} waiting
            </span>
          </div>
          <div className="divide-y divide-[#E8EDF3]">
            {waitingQueue.length === 0 && (
              <div className="p-8 text-center text-xs text-[#64748B]">
                No upcoming patients waiting in this queue.
              </div>
            )}
            {waitingQueue.map((item) => (
              <div key={item.id} className="px-5 py-3.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-bold text-[#172033] tabular-nums">
                      {item.tokenCode}
                    </span>
                    <span className="text-[13px] font-medium text-[#172033] truncate">
                      {item.patient.fullName}
                    </span>
                    {item.isEmergency && (
                      <span className="text-[11px] font-semibold text-[#DC5454]">Priority</span>
                    )}
                  </div>
                  <p className="text-[11px] text-[#64748B] mt-0.5">
                    {item.consultationCategory} · {item.isTemporarilyAway ? 'Away' : 'At clinic'}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <TokenStatusText status={item.status} />
                  <p className="text-[11px] font-mono tabular-nums text-[#64748B] mt-0.5">
                    #{item.waitingPosition} · ~{item.estimatedWaitMinutes}m
                  </p>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
};
