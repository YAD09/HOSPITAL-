import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Play, RefreshCw, UserPlus } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { TokenStatusText } from '../components/StatusText';
import type { TokenStatus } from '../types';

interface OverviewResponse {
  kpis: {
    totalToday: number;
    currentlyWaiting: number;
    currentlyConsulting: number;
    completedToday: number;
    avgWaitMinutes: number;
    activeDoctors: number;
    totalDoctors: number;
    approachingCount: number;
    absentToday: number;
  };
  doctorSummaries: Array<{
    doctorId: string;
    fullName: string;
    specialization: string;
    departmentName: string;
    roomNumber: string;
    availabilityStatus: string;
    queueStatus: string;
    pauseReason: string | null;
    currentlyServingToken: string | null;
    currentlyServingPatient: string | null;
    waitingCount: number;
    completedCount: number;
    avgConsultationMinutes: number;
  }>;
  approachingPatients: Array<{
    id: string;
    tokenCode: string;
    patientName: string;
    doctorName: string;
    doctorRoom: string;
    status: TokenStatus;
    waitingPosition: number;
    estimatedWaitMinutes: number;
    isTemporarilyAway: boolean;
    isEmergency: boolean;
  }>;
}

export const OverviewPage: React.FC = () => {
  const { apiFetch, activeOrgId, subscribeOrgUpdates } = useAuth();
  const navigate = useNavigate();
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [callingDocId, setCallingDocId] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    if (!activeOrgId) return;
    try {
      setError(null);
      const res = await apiFetch<OverviewResponse>('/api/overview');
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load dashboard overview');
    } finally {
      setLoading(false);
    }
  }, [apiFetch, activeOrgId]);

  useEffect(() => {
    setLoading(true);
    loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    return subscribeOrgUpdates(() => {
      loadOverview();
    });
  }, [subscribeOrgUpdates, loadOverview]);

  const handleQuickCallNext = async (doctorId: string) => {
    setCallingDocId(doctorId);
    setError(null);
    try {
      await apiFetch(`/api/queues/${doctorId}/call-next`, { method: 'POST' });
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to call next patient');
    } finally {
      setCallingDocId(null);
    }
  };

  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 bg-white border border-[#E8EDF3] rounded-xl animate-pulse" />
          ))}
        </div>
        <div className="h-72 bg-white border border-[#E8EDF3] rounded-xl animate-pulse" />
      </div>
    );
  }

  const kpis = data?.kpis;

  return (
    <div className="space-y-8">
      {/* Header row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-[#172033]">Today&apos;s Operations</h2>
          <p className="mt-1 text-sm text-[#64748B]">
            Real-time queue status across all active doctors and departments.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={loadOverview}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#172033] bg-white border border-[#E8EDF3] hover:bg-[#F8FAFC] rounded-lg transition-colors whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5 text-[#64748B]" />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => navigate('/live-queue')}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors whitespace-nowrap"
          >
            Open Live Queue
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl border border-[#DC5454]/30 bg-white text-xs text-[#B91C1C]">
          {error}
        </div>
      )}

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-[#E8EDF3] rounded-xl p-5">
          <p className="text-xs font-medium text-[#64748B]">Total Patients Today</p>
          <p className="mt-2 text-3xl font-bold text-[#172033] font-mono tabular-nums">
            {kpis?.totalToday ?? 0}
          </p>
          <p className="mt-1.5 text-xs text-[#64748B]">
            {kpis?.absentToday ?? 0} absent · {kpis?.approachingCount ?? 0} approaching
          </p>
        </div>

        <div className="bg-white border border-[#E8EDF3] rounded-xl p-5">
          <p className="text-xs font-medium text-[#64748B]">Currently Waiting</p>
          <p className="mt-2 text-3xl font-bold text-[#172033] font-mono tabular-nums">
            {kpis?.currentlyWaiting ?? 0}
          </p>
          <p className="mt-1.5 text-xs text-[#64748B]">
            Avg est. wait ~{kpis?.avgWaitMinutes ?? 0} mins
          </p>
        </div>

        <div className="bg-white border border-[#E8EDF3] rounded-xl p-5">
          <p className="text-xs font-medium text-[#64748B]">Currently Consulting</p>
          <p className="mt-2 text-3xl font-bold text-[#2563EB] font-mono tabular-nums">
            {kpis?.currentlyConsulting ?? 0}
          </p>
          <p className="mt-1.5 text-xs text-[#64748B]">
            {kpis?.activeDoctors ?? 0} of {kpis?.totalDoctors ?? 0} doctors active
          </p>
        </div>

        <div className="bg-white border border-[#E8EDF3] rounded-xl p-5">
          <p className="text-xs font-medium text-[#64748B]">Completed Consultations</p>
          <p className="mt-2 text-3xl font-bold text-[#16A36A] font-mono tabular-nums">
            {kpis?.completedToday ?? 0}
          </p>
          <p className="mt-1.5 text-xs text-[#64748B]">Completed in today&apos;s OPD</p>
        </div>
      </div>

      {/* Main 2-column operational split */}
      <div className="grid lg:grid-cols-12 gap-6 items-start">
        {/* Doctor Queue Status Table */}
        <section className="lg:col-span-8 bg-white border border-[#E8EDF3] rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E8EDF3] flex items-center justify-between gap-4">
            <div>
              <h3 className="text-sm font-semibold text-[#172033]">Doctor Queues</h3>
              <p className="text-xs text-[#64748B] mt-0.5">
                Independent queue progress per cabin
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/register')}
              className="text-xs font-semibold text-[#2563EB] hover:text-[#1D4ED8] inline-flex items-center gap-1 whitespace-nowrap"
            >
              <UserPlus className="w-3.5 h-3.5" />
              Issue Token
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E8EDF3] bg-[#F8FAFC] text-[11px] font-semibold text-[#64748B]">
                  <th className="py-3 px-5">Doctor</th>
                  <th className="py-3 px-4">Now Serving</th>
                  <th className="py-3 px-4 text-right">Waiting</th>
                  <th className="py-3 px-4 text-right">Completed</th>
                  <th className="py-3 px-4">Queue State</th>
                  <th className="py-3 px-5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E8EDF3] text-sm">
                {data?.doctorSummaries.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-10 px-5 text-center text-xs text-[#64748B]">
                      No active doctors configured yet. Add doctors in the Doctors section to start
                      queuing patients.
                    </td>
                  </tr>
                )}
                {data?.doctorSummaries.map((doc) => (
                  <tr key={doc.doctorId} className="hover:bg-[#F8FAFC] transition-colors">
                    <td className="py-3.5 px-5">
                      <p className="font-semibold text-[#172033] text-[13.5px]">{doc.fullName}</p>
                      <p className="text-xs text-[#64748B]">
                        {doc.departmentName} · {doc.roomNumber}
                      </p>
                    </td>
                    <td className="py-3.5 px-4">
                      {doc.currentlyServingToken ? (
                        <div>
                          <span className="font-mono font-semibold text-[#2563EB] text-[13px] tabular-nums">
                            {doc.currentlyServingToken}
                          </span>
                          <p className="text-xs text-[#64748B] truncate max-w-[140px]">
                            {doc.currentlyServingPatient}
                          </p>
                        </div>
                      ) : (
                        <span className="text-xs text-[#64748B]">Idle</span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums font-semibold text-[#172033]">
                      {doc.waitingCount}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-[#64748B]">
                      {doc.completedCount}
                    </td>
                    <td className="py-3.5 px-4">
                      {doc.queueStatus === 'paused' ? (
                        <div>
                          <span className="text-xs font-semibold text-[#B45309]">Paused</span>
                          {doc.pauseReason && (
                            <p className="text-[11px] text-[#64748B] truncate max-w-[130px]">
                              {doc.pauseReason}
                            </p>
                          )}
                        </div>
                      ) : (
                        <span className="text-xs font-medium text-[#16A36A]">Active</span>
                      )}
                    </td>
                    <td className="py-3.5 px-5 text-right">
                      <button
                        type="button"
                        disabled={
                          callingDocId === doc.doctorId ||
                          doc.waitingCount === 0 ||
                          doc.queueStatus === 'paused' ||
                          Boolean(doc.currentlyServingToken)
                        }
                        onClick={() => handleQuickCallNext(doc.doctorId)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#172033] bg-white border border-[#E8EDF3] hover:border-[#2563EB] hover:text-[#2563EB] disabled:opacity-40 disabled:hover:border-[#E8EDF3] disabled:hover:text-[#172033] rounded-lg transition-colors whitespace-nowrap"
                      >
                        <Play className="w-3 h-3" />
                        Call Next
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Approaching Their Turn */}
        <section className="lg:col-span-4 bg-white border border-[#E8EDF3] rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E8EDF3]">
            <h3 className="text-sm font-semibold text-[#172033]">Approaching Their Turn</h3>
            <p className="text-xs text-[#64748B] mt-0.5">
              Patients notified to return to waiting area
            </p>
          </div>
          <div className="divide-y divide-[#E8EDF3]">
            {(!data?.approachingPatients || data.approachingPatients.length === 0) && (
              <div className="p-8 text-center text-xs text-[#64748B]">
                No patients are currently in the approaching window.
              </div>
            )}
            {data?.approachingPatients.map((p) => (
              <div
                key={p.id}
                className="px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-[#F8FAFC] transition-colors"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-[#172033] tabular-nums">
                      {p.tokenCode}
                    </span>
                    <span className="text-xs font-medium text-[#172033] truncate">
                      {p.patientName}
                    </span>
                    {p.isEmergency && (
                      <span className="text-[11px] font-semibold text-[#DC5454]">Priority</span>
                    )}
                  </div>
                  <p className="text-[11px] text-[#64748B] mt-0.5 truncate">
                    {p.doctorName} · {p.isTemporarilyAway ? 'Temporarily away' : 'At clinic'}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <TokenStatusText status={p.status} />
                  <p className="text-[11px] text-[#64748B] font-mono tabular-nums mt-0.5">
                    {p.waitingPosition === 0 ? 'Now' : `~${p.estimatedWaitMinutes}m`}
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
