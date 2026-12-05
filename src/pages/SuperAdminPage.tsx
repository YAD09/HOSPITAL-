import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { formatDateIst } from '../components/StatusText';
import type { SubscriptionPlan } from '../types';

interface SuperAdminPayload {
  metrics: {
    totalOrganizations: number;
    activeOrganizations: number;
    trialOrganizations: number;
    mrrInr: number;
    totalCollectedInr: number;
    totalTokensIssued: number;
    openSupportTickets: number;
  };
  health: {
    databaseOk: boolean;
    dbLatencyMs: number;
    razorpayConfigured: boolean;
    providers: {
      whatsapp: { configured: boolean; mode: string };
      sms: { configured: boolean; mode: string };
    };
  };
  organizations: Array<{
    id: string;
    name: string;
    city: string;
    state: string;
    status: string;
    doctorCount: number;
    tokenCount: number;
    createdAt: string;
    subscription: { planCode: string; status: string; monthlyPriceInr: number } | null;
  }>;
  plans: SubscriptionPlan[];
  supportRequests: Array<{
    id: string;
    organizationName: string;
    subject: string;
    message: string;
    priority: string;
    status: string;
    createdAt: string;
  }>;
}

export const SuperAdminPage: React.FC = () => {
  const { apiFetch, switchOrganization, refreshSession } = useAuth();
  const navigate = useNavigate();

  const [data, setData] = useState<SuperAdminPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showCreateOrg, setShowCreateOrg] = useState(false);

  const [orgName, setOrgName] = useState('');
  const [orgCity, setOrgCity] = useState('Mumbai');
  const [orgPhone, setOrgPhone] = useState('+91 22 4000 1234');
  const [orgPlan, setOrgPlan] = useState<'basic' | 'standard' | 'pro'>('standard');

  // Plan price draft map
  const [planDrafts, setPlanDrafts] = useState<
    Record<string, { priceInr: number; maxDoctors: number; maxStaff: number }>
  >({});

  const loadData = useCallback(async () => {
    try {
      setError(null);
      const res = await apiFetch<SuperAdminPayload>('/api/super-admin/overview');
      setData(res);
      const drafts: Record<string, { priceInr: number; maxDoctors: number; maxStaff: number }> = {};
      for (const p of res.plans) {
        drafts[p.code] = { priceInr: p.priceInr, maxDoctors: p.maxDoctors, maxStaff: p.maxStaff };
      }
      setPlanDrafts(drafts);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load platform admin console');
    }
  }, [apiFetch]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const updateOrgStatus = async (orgId: string, status: string) => {
    setNotice(null);
    try {
      await apiFetch(`/api/super-admin/organizations/${orgId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      setNotice(`Organization status updated to ${status}.`);
      await Promise.all([loadData(), refreshSession()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Status update failed');
    }
  };

  const savePlan = async (planCode: string) => {
    const draft = planDrafts[planCode];
    if (!draft) return;
    setNotice(null);
    try {
      await apiFetch(`/api/super-admin/plans/${planCode}`, {
        method: 'PATCH',
        body: JSON.stringify(draft),
      });
      setNotice(`Saved pricing and limits for ${planCode.toUpperCase()} plan.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Plan update failed');
    }
  };

  const updateTicketStatus = async (id: string, status: string) => {
    await apiFetch(`/api/super-admin/support/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    await loadData();
  };

  const handleCreateOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/organizations', {
        method: 'POST',
        body: JSON.stringify({
          name: orgName,
          city: orgCity,
          phone: orgPhone,
          planCode: orgPlan,
        }),
      });
      setShowCreateOrg(false);
      setOrgName('');
      await Promise.all([loadData(), refreshSession()]);
      setNotice('New hospital organization onboarded.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to onboard hospital');
    }
  };

  const m = data?.metrics;

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-[#172033]">
            Super Admin Platform Console
          </h2>
          <p className="mt-1 text-sm text-[#64748B]">
            Manage registered hospitals, platform subscriptions, revenue, pricing plans, and
            support requests.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowCreateOrg(true)}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg whitespace-nowrap"
        >
          <Plus className="w-3.5 h-3.5" />
          Onboard Hospital
        </button>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl border border-[#DC5454]/35 bg-white text-xs text-[#B91C1C]">
          {error}
        </div>
      )}
      {notice && (
        <div className="p-3.5 rounded-xl border border-[#16A36A]/35 bg-white text-xs text-[#15803D]">
          {notice}
        </div>
      )}

      {/* Platform KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white border border-[#E8EDF3] rounded-xl p-4">
          <p className="text-xs text-[#64748B]">Registered Hospitals</p>
          <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-[#172033]">
            {m?.totalOrganizations ?? 0}
          </p>
          <p className="text-[11px] text-[#64748B] mt-1">
            {m?.activeOrganizations ?? 0} active · {m?.trialOrganizations ?? 0} trial
          </p>
        </div>
        <div className="bg-white border border-[#E8EDF3] rounded-xl p-4">
          <p className="text-xs text-[#64748B]">Monthly Recurring Revenue</p>
          <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-[#16A36A]">
            ₹{(m?.mrrInr ?? 0).toLocaleString('en-IN')}
          </p>
          <p className="text-[11px] text-[#64748B] mt-1">
            Collected: ₹{(m?.totalCollectedInr ?? 0).toLocaleString('en-IN')}
          </p>
        </div>
        <div className="bg-white border border-[#E8EDF3] rounded-xl p-4">
          <p className="text-xs text-[#64748B]">Platform Tokens Issued</p>
          <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-[#172033]">
            {m?.totalTokensIssued ?? 0}
          </p>
        </div>
        <div className="bg-white border border-[#E8EDF3] rounded-xl p-4">
          <p className="text-xs text-[#64748B]">Open Support Tickets</p>
          <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-[#2563EB]">
            {m?.openSupportTickets ?? 0}
          </p>
        </div>
        <div className="bg-white border border-[#E8EDF3] rounded-xl p-4">
          <p className="text-xs text-[#64748B]">PostgreSQL Health</p>
          <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-[#16A36A]">
            {data?.health.dbLatencyMs ?? 0}ms
          </p>
          <p className="text-[11px] text-[#64748B] mt-1">
            WA: {data?.health.providers.whatsapp.mode || 'sim'} · RZP:{' '}
            {data?.health.razorpayConfigured ? 'live' : 'sim'}
          </p>
        </div>
      </div>

      {/* Registered Hospitals Table */}
      <section className="bg-white border border-[#E8EDF3] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E8EDF3]">
          <h3 className="text-sm font-semibold text-[#172033]">Registered Hospitals &amp; Clinics</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#E8EDF3] bg-[#F8FAFC] font-semibold text-[#64748B]">
                <th className="py-3 px-5">Organization</th>
                <th className="py-3 px-4">Plan</th>
                <th className="py-3 px-4 text-right">Doctors</th>
                <th className="py-3 px-4 text-right">Tokens</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-5 text-right">Governance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E8EDF3]">
              {(data?.organizations || []).map((org) => (
                <tr key={org.id} className="hover:bg-[#F8FAFC]">
                  <td className="py-3.5 px-5">
                    <p className="font-semibold text-[#172033] text-[13px]">{org.name}</p>
                    <p className="text-[#64748B]">
                      {org.city}, {org.state} · Onboarded {formatDateIst(org.createdAt)}
                    </p>
                  </td>
                  <td className="py-3.5 px-4 capitalize">
                    <span className="font-semibold text-[#172033]">
                      {org.subscription?.planCode || '—'}
                    </span>
                    <span className="text-[#64748B] font-mono ml-1.5">
                      ₹{org.subscription?.monthlyPriceInr ?? 0}/mo
                    </span>
                  </td>
                  <td className="py-3.5 px-4 text-right font-mono tabular-nums">{org.doctorCount}</td>
                  <td className="py-3.5 px-4 text-right font-mono tabular-nums">{org.tokenCount}</td>
                  <td className="py-3.5 px-4 capitalize font-semibold">
                    <span
                      className={
                        org.status === 'active'
                          ? 'text-[#16A36A]'
                          : org.status === 'suspended'
                            ? 'text-[#DC5454]'
                            : 'text-[#B45309]'
                      }
                    >
                      {org.status}
                    </span>
                  </td>
                  <td className="py-3.5 px-5 text-right whitespace-nowrap space-x-2">
                    <button
                      type="button"
                      onClick={() => {
                        switchOrganization(org.id);
                        navigate('/');
                      }}
                      className="text-xs font-semibold text-[#2563EB] hover:text-[#1D4ED8]"
                    >
                      Open
                    </button>
                    {org.status !== 'active' && (
                      <button
                        type="button"
                        onClick={() => updateOrgStatus(org.id, 'active')}
                        className="text-xs font-semibold text-[#16A36A]"
                      >
                        Activate
                      </button>
                    )}
                    {org.status !== 'suspended' && (
                      <button
                        type="button"
                        onClick={() => updateOrgStatus(org.id, 'suspended')}
                        className="text-xs font-semibold text-[#DC5454]"
                      >
                        Suspend
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Configurable Platform Plans */}
      <section className="bg-white border border-[#E8EDF3] rounded-xl p-5 space-y-4">
        <div>
          <h3 className="text-sm font-semibold text-[#172033]">Configurable Platform Plans</h3>
          <p className="text-xs text-[#64748B] mt-0.5">
            Adjust monthly INR pricing and doctor/staff seat limits live across all organizations.
          </p>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {(data?.plans || []).map((plan) => {
            const draft = planDrafts[plan.code] || {
              priceInr: plan.priceInr,
              maxDoctors: plan.maxDoctors,
              maxStaff: plan.maxStaff,
            };
            return (
              <div
                key={plan.code}
                className="p-4 bg-[#F8FAFC] border border-[#E8EDF3] rounded-xl space-y-3"
              >
                <p className="text-sm font-bold text-[#172033]">{plan.name}</p>
                <div className="space-y-2 text-xs">
                  <div>
                    <label className="block text-[#64748B] mb-0.5">Price (₹ / month)</label>
                    <input
                      type="number"
                      min={0}
                      value={draft.priceInr}
                      onChange={(e) =>
                        setPlanDrafts({
                          ...planDrafts,
                          [plan.code]: { ...draft, priceInr: Number(e.target.value) },
                        })
                      }
                      className="w-full px-2.5 py-1.5 font-mono bg-white border border-[#E8EDF3] rounded-lg"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[#64748B] mb-0.5">Max Docs</label>
                      <input
                        type="number"
                        min={1}
                        value={draft.maxDoctors}
                        onChange={(e) =>
                          setPlanDrafts({
                            ...planDrafts,
                            [plan.code]: { ...draft, maxDoctors: Number(e.target.value) },
                          })
                        }
                        className="w-full px-2.5 py-1.5 font-mono bg-white border border-[#E8EDF3] rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-[#64748B] mb-0.5">Max Staff</label>
                      <input
                        type="number"
                        min={1}
                        value={draft.maxStaff}
                        onChange={(e) =>
                          setPlanDrafts({
                            ...planDrafts,
                            [plan.code]: { ...draft, maxStaff: Number(e.target.value) },
                          })
                        }
                        className="w-full px-2.5 py-1.5 font-mono bg-white border border-[#E8EDF3] rounded-lg"
                      />
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => savePlan(plan.code)}
                  className="w-full py-1.5 text-xs font-semibold text-[#172033] bg-white border border-[#E8EDF3] hover:border-[#2563EB] hover:text-[#2563EB] rounded-lg"
                >
                  Update Plan
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* Support Requests */}
      <section className="bg-white border border-[#E8EDF3] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E8EDF3]">
          <h3 className="text-sm font-semibold text-[#172033]">Support Requests</h3>
        </div>
        <div className="divide-y divide-[#E8EDF3]">
          {(data?.supportRequests || []).map((t) => (
            <div
              key={t.id}
              className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div>
                <div className="flex items-center gap-2 text-xs">
                  <span className="font-semibold text-[#172033]">{t.subject}</span>
                  <span className="text-[#64748B]">· {t.organizationName}</span>
                  {t.priority === 'high' && (
                    <span className="font-semibold text-[#DC5454]">High Priority</span>
                  )}
                </div>
                <p className="text-xs text-[#64748B] mt-1">{t.message}</p>
              </div>
              <select
                value={t.status}
                onChange={(e) => updateTicketStatus(t.id, e.target.value)}
                className="text-xs font-semibold bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg px-2.5 py-1.5 shrink-0"
              >
                <option value="open">Open</option>
                <option value="in_progress">In Progress</option>
                <option value="resolved">Resolved</option>
              </select>
            </div>
          ))}
        </div>
      </section>

      {showCreateOrg && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#172033]/40">
          <form
            onSubmit={handleCreateOrg}
            className="bg-white border border-[#E8EDF3] rounded-2xl max-w-md w-full p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#172033]">Onboard Hospital Organization</h3>
              <button type="button" onClick={() => setShowCreateOrg(false)} className="p-1 text-[#64748B]">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#172033] mb-1">Hospital Name</label>
              <input
                required
                value={orgName}
                onChange={(e) => setOrgName(e.target.value)}
                placeholder="e.g., Kokilaben Polyclinic"
                className="w-full px-3 py-2 text-xs bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#172033] mb-1">City</label>
                <input
                  required
                  value={orgCity}
                  onChange={(e) => setOrgCity(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#172033] mb-1">Initial Plan</label>
                <select
                  value={orgPlan}
                  onChange={(e) => setOrgPlan(e.target.value as any)}
                  className="w-full px-3 py-2 text-xs bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg"
                >
                  <option value="basic">Basic</option>
                  <option value="standard">Standard</option>
                  <option value="pro">Pro</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#172033] mb-1">Phone</label>
              <input
                value={orgPhone}
                onChange={(e) => setOrgPhone(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreateOrg(false)}
                className="px-4 py-2 text-xs font-medium text-[#64748B]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg"
              >
                Create Organization
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
