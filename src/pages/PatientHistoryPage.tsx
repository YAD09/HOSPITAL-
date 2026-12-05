import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { TokenStatusText, formatDateIst, formatTimeIst } from '../components/StatusText';
import type { TokenStatus } from '../types';

interface HistoryItem {
  id: string;
  tokenCode: string;
  trackingSecret: string;
  patientName: string;
  mobileMasked: string;
  notificationPreference: string;
  communicationConsent: boolean;
  doctorName: string;
  departmentName: string;
  consultationCategory: string;
  isEmergency: boolean;
  status: TokenStatus;
  issuedAt: string;
  completedAt: string | null;
  actualWaitMinutes: number | null;
  consultationMinutes: number | null;
}

interface NotificationLogRow {
  id: string;
  tokenCode: string;
  patientName: string;
  channel: string;
  eventType: string;
  templateName: string;
  messageBody: string;
  deliveryMode: string;
  deliveryStatus: string;
  retryCount: number;
  createdAt: string;
}

export const PatientHistoryPage: React.FC = () => {
  const { apiFetch, activeOrgId, session } = useAuth();
  const [tab, setTab] = useState<'history' | 'notifications'>('history');
  const [rows, setRows] = useState<HistoryItem[]>([]);
  const [logs, setLogs] = useState<NotificationLogRow[]>([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [loading, setLoading] = useState(true);

  const loadData = useCallback(async () => {
    if (!activeOrgId) return;
    setLoading(true);
    try {
      if (tab === 'history') {
        const qs = new URLSearchParams();
        if (search.trim()) qs.set('search', search.trim());
        if (statusFilter !== 'all') qs.set('status', statusFilter);
        const data = await apiFetch<HistoryItem[]>(`/api/patients/history?${qs.toString()}`);
        setRows(data);
      } else {
        const data = await apiFetch<{ logs: NotificationLogRow[] }>('/api/notifications');
        setLogs(data.logs);
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, [apiFetch, activeOrgId, tab, search, statusFilter]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleRetry = async (logId: string) => {
    await apiFetch(`/api/notifications/${logId}/retry`, { method: 'POST' });
    await loadData();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-[#172033]">
            Patient Queue History &amp; Alerts
          </h2>
          <p className="mt-1 text-sm text-[#64748B]">
            Minimal operational records with masked contact numbers. Retention policy:{' '}
            {session?.activeOrganization?.dataRetentionDays ?? 90} days (DPDPA aligned).
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-white border border-[#E8EDF3] rounded-lg self-start">
          <button
            type="button"
            onClick={() => setTab('history')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
              tab === 'history' ? 'bg-[#172033] text-white' : 'text-[#64748B] hover:text-[#172033]'
            }`}
          >
            Visit Tokens
          </button>
          <button
            type="button"
            onClick={() => setTab('notifications')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
              tab === 'notifications'
                ? 'bg-[#172033] text-white'
                : 'text-[#64748B] hover:text-[#172033]'
            }`}
          >
            Notification Logs
          </button>
        </div>
      </div>

      {tab === 'history' ? (
        <>
          <div className="bg-white border border-[#E8EDF3] rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter by patient name, token, or doctor..."
                className="w-full pl-9 pr-3 py-2 text-xs bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg focus:outline-none focus:border-[#2563EB]"
              />
            </div>

            <div className="flex items-center gap-2">
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="text-xs font-medium text-[#172033] bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg px-3 py-2"
              >
                <option value="all">All Statuses</option>
                <option value="completed">Completed</option>
                <option value="waiting">Waiting</option>
                <option value="absent">Absent</option>
                <option value="cancelled">Cancelled</option>
              </select>
            </div>
          </div>

          <div className="bg-white border border-[#E8EDF3] rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E8EDF3] bg-[#F8FAFC] text-[11px] font-semibold text-[#64748B]">
                    <th className="py-3 px-4">Token</th>
                    <th className="py-3 px-4">Patient</th>
                    <th className="py-3 px-4">Doctor</th>
                    <th className="py-3 px-4">Date &amp; Time</th>
                    <th className="py-3 px-4 text-right">Wait</th>
                    <th className="py-3 px-4 text-right">Consult</th>
                    <th className="py-3 px-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E8EDF3] text-sm">
                  {loading && (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-xs text-[#64748B]">
                        Loading visit history...
                      </td>
                    </tr>
                  )}
                  {!loading && rows.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-xs text-[#64748B]">
                        No matching queue records found.
                      </td>
                    </tr>
                  )}
                  {rows.map((r) => (
                    <tr key={r.id} className="hover:bg-[#F8FAFC]">
                      <td className="py-3 px-4 font-mono font-semibold text-xs text-[#172033]">
                        {r.tokenCode}
                      </td>
                      <td className="py-3 px-4">
                        <p className="text-[13px] font-medium text-[#172033]">{r.patientName}</p>
                        <p className="text-[11px] text-[#64748B] font-mono">
                          {r.mobileMasked} · {r.notificationPreference}
                        </p>
                      </td>
                      <td className="py-3 px-4 text-xs text-[#172033]">
                        <p className="font-medium">{r.doctorName}</p>
                        <p className="text-[#64748B]">{r.departmentName}</p>
                      </td>
                      <td className="py-3 px-4 text-xs text-[#64748B] font-mono tabular-nums">
                        {formatDateIst(r.issuedAt)} · {formatTimeIst(r.issuedAt)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-[#172033]">
                        {r.actualWaitMinutes !== null ? `${r.actualWaitMinutes}m` : '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-[#64748B]">
                        {r.consultationMinutes !== null ? `${r.consultationMinutes}m` : '—'}
                      </td>
                      <td className="py-3 px-4">
                        <TokenStatusText status={r.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : (
        <div className="bg-white border border-[#E8EDF3] rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#E8EDF3] flex flex-wrap items-center justify-between gap-2 text-xs text-[#64748B]">
            <span>
              Delivery status reflects confirmed provider status only. Unconfigured gateways run in
              clearly labelled simulation mode.
            </span>
            <button
              type="button"
              onClick={loadData}
              className="inline-flex items-center gap-1 text-[#2563EB] font-semibold"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Refresh
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E8EDF3] bg-[#F8FAFC] text-[11px] font-semibold text-[#64748B]">
                  <th className="py-3 px-4">Token</th>
                  <th className="py-3 px-4">Channel &amp; Template</th>
                  <th className="py-3 px-4">Message</th>
                  <th className="py-3 px-4">Delivery Status</th>
                  <th className="py-3 px-4 text-right">Time</th>
                  <th className="py-3 px-4 text-right">Retry</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E8EDF3] text-xs">
                {logs.map((log) => (
                  <tr key={log.id} className="hover:bg-[#F8FAFC]">
                    <td className="py-3 px-4 font-mono font-semibold text-[#172033]">
                      {log.tokenCode}
                      <p className="font-sans font-normal text-[#64748B]">{log.patientName}</p>
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-semibold text-[#172033] uppercase">{log.channel}</p>
                      <p className="font-mono text-[11px] text-[#64748B]">{log.templateName}</p>
                    </td>
                    <td className="py-3 px-4 max-w-md text-[#172033] leading-relaxed">
                      {log.messageBody}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={
                          log.deliveryStatus === 'delivered' || log.deliveryStatus === 'sent'
                            ? 'text-[#16A36A] font-semibold'
                            : log.deliveryStatus === 'failed'
                              ? 'text-[#DC5454] font-semibold'
                              : 'text-[#64748B] font-medium'
                        }
                      >
                        {log.deliveryStatus === 'simulated'
                          ? 'Simulated (Dev Mode)'
                          : log.deliveryStatus}
                      </span>
                      {log.retryCount > 0 && (
                        <span className="text-[#64748B] ml-1.5">· {log.retryCount} retries</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-[#64748B] whitespace-nowrap">
                      {formatTimeIst(log.createdAt)}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => handleRetry(log.id)}
                        className="text-xs font-semibold text-[#2563EB] hover:text-[#1D4ED8]"
                      >
                        Retry
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
