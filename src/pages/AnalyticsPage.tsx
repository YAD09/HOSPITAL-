import React, { useCallback, useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { auth } from '../lib/firebase';

interface AnalyticsPayload {
  summary: {
    totalRegistrations: number;
    completedCount: number;
    cancelledCount: number;
    absentCount: number;
    avgConsultationMinutes: number;
    avgWaitingMinutes: number;
  };
  doctorVolume: Array<{
    doctorName: string;
    total: number;
    completed: number;
    absent: number;
    cancelled: number;
  }>;
  peakHours: Array<{ hour: string; registrations: number }>;
  dailyTrend: Array<{ date: string; total: number; completed: number; absent: number }>;
}

export const AnalyticsPage: React.FC = () => {
  const { apiFetch, activeOrgId } = useAuth();
  const [range, setRange] = useState<'today' | '7d' | '30d'>('7d');
  const [data, setData] = useState<AnalyticsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  const loadAnalytics = useCallback(async () => {
    if (!activeOrgId) return;
    setLoading(true);
    try {
      const res = await apiFetch<AnalyticsPayload>(`/api/analytics?range=${range}`);
      setData(res);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, [apiFetch, activeOrgId, range]);

  useEffect(() => {
    loadAnalytics();
  }, [loadAnalytics]);

  const handleExportCsv = async () => {
    if (!activeOrgId || !auth.currentUser) return;
    setExporting(true);
    try {
      const idToken = await auth.currentUser.getIdToken();
      const res = await fetch(`/api/analytics/export.csv?range=${range}`, {
        headers: {
          Authorization: `Bearer ${idToken}`,
          'X-Organization-Id': activeOrgId,
        },
      });
      if (!res.ok) return;
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `queuecare-operational-analytics-${range}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } finally {
      setExporting(false);
    }
  };

  const s = data?.summary;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-[#172033]">
            Operational Queue Analytics
          </h2>
          <p className="mt-1 text-sm text-[#64748B]">
            Queue flow, waiting times, and OPD registration volume. Metrics reflect operational
            throughput only, not clinical outcomes.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <div className="flex items-center gap-1 p-1 bg-white border border-[#E8EDF3] rounded-lg">
            {(
              [
                { id: 'today', label: 'Today' },
                { id: '7d', label: '7 Days' },
                { id: '30d', label: '30 Days' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setRange(opt.id)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  range === opt.id
                    ? 'bg-[#172033] text-white'
                    : 'text-[#64748B] hover:text-[#172033]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={exporting}
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#172033] bg-white border border-[#E8EDF3] hover:border-[#2563EB] hover:text-[#2563EB] rounded-lg whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            {exporting ? 'Exporting...' : 'Export CSV'}
          </button>
        </div>
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-4">
        {[
          { label: 'Registrations', value: s?.totalRegistrations ?? 0 },
          { label: 'Completed', value: s?.completedCount ?? 0, accent: 'text-[#16A36A]' },
          { label: 'Absent', value: s?.absentCount ?? 0, accent: 'text-[#DC5454]' },
          { label: 'Cancelled', value: s?.cancelledCount ?? 0 },
          { label: 'Avg Wait Time', value: `${s?.avgWaitingMinutes ?? 0}m` },
          { label: 'Avg Consultation', value: `${s?.avgConsultationMinutes ?? 0}m` },
        ].map((kpi) => (
          <div key={kpi.label} className="bg-white border border-[#E8EDF3] rounded-xl p-4">
            <p className="text-[11px] font-medium text-[#64748B]">{kpi.label}</p>
            <p
              className={`mt-1.5 text-2xl font-bold font-mono tabular-nums ${
                kpi.accent || 'text-[#172033]'
              }`}
            >
              {loading && !data ? '—' : kpi.value}
            </p>
          </div>
        ))}
      </div>

      {/* Charts */}
      <div className="grid lg:grid-cols-2 gap-6">
        <div className="bg-white border border-[#E8EDF3] rounded-xl p-5">
          <h3 className="text-sm font-semibold text-[#172033]">Daily Registration Trend</h3>
          <p className="text-xs text-[#64748B] mt-0.5 mb-4">
            Tokens issued vs consultations completed
          </p>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data?.dailyTrend || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E8EDF3" vertical={false} />
                <XAxis
                  dataKey="date"
                  tick={{ fontSize: 11, fill: '#64748B' }}
                  tickFormatter={(v: string) => v.slice(5)}
                />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748B' }} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    borderColor: '#E8EDF3',
                    borderRadius: 10,
                    fontSize: 12,
                  }}
                />
                <Bar dataKey="total" name="Registered" fill="#2563EB" radius={[4, 4, 0, 0]} />
                <Bar dataKey="completed" name="Completed" fill="#16A36A" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-[#E8EDF3] rounded-xl p-5">
          <h3 className="text-sm font-semibold text-[#172033]">Peak Visiting Hours (IST)</h3>
          <p className="text-xs text-[#64748B] mt-0.5 mb-4">
            Hourly patient check-in distribution across reception
          </p>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data?.peakHours || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E8EDF3" vertical={false} />
                <XAxis dataKey="hour" tick={{ fontSize: 11, fill: '#64748B' }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748B' }} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    borderColor: '#E8EDF3',
                    borderRadius: 10,
                    fontSize: 12,
                  }}
                />
                <Bar
                  dataKey="registrations"
                  name="Registrations"
                  fill="#172033"
                  radius={[4, 4, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Doctor-wise Volume Table */}
      <div className="bg-white border border-[#E8EDF3] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E8EDF3]">
          <h3 className="text-sm font-semibold text-[#172033]">Doctor-wise Operational Volume</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E8EDF3] bg-[#F8FAFC] text-[11px] font-semibold text-[#64748B]">
                <th className="py-3 px-5">Doctor</th>
                <th className="py-3 px-4 text-right">Tokens Issued</th>
                <th className="py-3 px-4 text-right">Completed</th>
                <th className="py-3 px-4 text-right">Absent</th>
                <th className="py-3 px-5 text-right">Cancelled</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E8EDF3] text-sm">
              {(data?.doctorVolume || []).map((row) => (
                <tr key={row.doctorName} className="hover:bg-[#F8FAFC]">
                  <td className="py-3 px-5 font-medium text-[#172033] text-[13px]">
                    {row.doctorName}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-xs font-semibold text-[#172033]">
                    {row.total}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-[#16A36A]">
                    {row.completed}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-[#DC5454]">
                    {row.absent}
                  </td>
                  <td className="py-3 px-5 text-right font-mono tabular-nums text-xs text-[#64748B]">
                    {row.cancelled}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
