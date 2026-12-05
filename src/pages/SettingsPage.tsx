import React, { useCallback, useEffect, useState } from 'react';
import { Check, Plus, Trash2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { formatDateIst } from '../components/StatusText';
import type { HolidayEntry, SubscriptionPlan, SubscriptionRecord } from '../types';

interface BillingPayload {
  plans: SubscriptionPlan[];
  subscription: SubscriptionRecord | null;
  payments: Array<{
    id: string;
    invoiceNumber: string;
    description: string;
    amountInr: number;
    status: string;
    createdAt: string;
  }>;
  razorpay: { configured: boolean; mode: string };
}

export const SettingsPage: React.FC = () => {
  const { apiFetch, session, refreshSession, activeOrgId } = useAuth();
  const org = session?.activeOrganization;

  const [tab, setTab] = useState<'hospital' | 'queue' | 'billing' | 'support'>('hospital');
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  // Hospital Profile form
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [stateName, setStateName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [weekdays, setWeekdays] = useState('');
  const [saturday, setSaturday] = useState('');
  const [sunday, setSunday] = useState('');
  const [holidays, setHolidays] = useState<HolidayEntry[]>([]);
  const [newHolidayDate, setNewHolidayDate] = useState('');
  const [newHolidayLabel, setNewHolidayLabel] = useState('');

  // Queue Engine Rules form
  const [tokenPrefix, setTokenPrefix] = useState('QC');
  const [avgMinutes, setAvgMinutes] = useState(10);
  const [earlyThreshold, setEarlyThreshold] = useState(5);
  const [returnThreshold, setReturnThreshold] = useState(3);
  const [urgentThreshold, setUrgentThreshold] = useState(1);
  const [allowPatientCancellation, setAllowPatientCancellation] = useState(true);
  const [dataRetentionDays, setDataRetentionDays] = useState(90);

  // Billing
  const [billing, setBilling] = useState<BillingPayload | null>(null);
  const [changingPlan, setChangingPlan] = useState<string | null>(null);

  // Support ticket
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketMessage, setTicketMessage] = useState('');
  const [ticketPriority, setTicketPriority] = useState<'normal' | 'high'>('normal');

  useEffect(() => {
    if (!org) return;
    setName(org.name);
    setAddress(org.address);
    setCity(org.city);
    setStateName(org.state);
    setPhone(org.phone);
    setEmail(org.email);
    setWeekdays(org.operatingHours?.weekdays || '09:00 AM - 08:00 PM');
    setSaturday(org.operatingHours?.saturday || '09:00 AM - 05:00 PM');
    setSunday(org.operatingHours?.sunday || 'Closed');
    setHolidays(org.holidays || []);
    setTokenPrefix(org.tokenPrefix || 'QC');
    setAvgMinutes(org.averageConsultationMinutes || 10);
    setEarlyThreshold(org.alertThresholds?.early ?? 5);
    setReturnThreshold(org.alertThresholds?.returnToClinic ?? 3);
    setUrgentThreshold(org.alertThresholds?.urgent ?? 1);
    setAllowPatientCancellation(org.allowPatientCancellation);
    setDataRetentionDays(org.dataRetentionDays || 90);
  }, [org]);

  const loadBilling = useCallback(async () => {
    if (!activeOrgId) return;
    try {
      const data = await apiFetch<BillingPayload>('/api/billing');
      setBilling(data);
    } catch {
      // ignore if non-admin
    }
  }, [apiFetch, activeOrgId]);

  useEffect(() => {
    if (tab === 'billing') {
      loadBilling();
    }
  }, [tab, loadBilling]);

  const saveSettings = async (payload: Record<string, unknown>, message: string) => {
    setSaving(true);
    setStatusMsg(null);
    try {
      await apiFetch('/api/settings', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      await refreshSession();
      setStatusMsg({ type: 'success', text: message });
    } catch (err) {
      setStatusMsg({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to save settings',
      });
    } finally {
      setSaving(false);
    }
  };

  const handlePlanChange = async (planCode: string) => {
    setChangingPlan(planCode);
    setStatusMsg(null);
    try {
      const res = await apiFetch<{ mode: string }>('/api/billing/change-plan', {
        method: 'POST',
        body: JSON.stringify({ planCode }),
      });
      await Promise.all([loadBilling(), refreshSession()]);
      setStatusMsg({
        type: 'success',
        text:
          res.mode === 'live'
            ? `Razorpay order created for ${planCode.toUpperCase()} plan.`
            : `Updated plan to ${planCode.toUpperCase()} (Razorpay Development Simulation mode).`,
      });
    } catch (err) {
      setStatusMsg({
        type: 'error',
        text: err instanceof Error ? err.message : 'Plan change failed',
      });
    } finally {
      setChangingPlan(null);
    }
  };

  const handleSubmitSupport = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setStatusMsg(null);
    try {
      await apiFetch('/api/support-requests', {
        method: 'POST',
        body: JSON.stringify({
          subject: ticketSubject,
          message: ticketMessage,
          priority: ticketPriority,
        }),
      });
      setTicketSubject('');
      setTicketMessage('');
      setStatusMsg({
        type: 'success',
        text: 'Support request submitted to QueueCare Platform Support.',
      });
    } catch (err) {
      setStatusMsg({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to submit support request',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-[#172033]">
            Hospital Settings &amp; Billing
          </h2>
          <p className="mt-1 text-sm text-[#64748B]">
            Configure clinic profile, queue notification thresholds, privacy retention, and
            subscription plan.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-white border border-[#E8EDF3] rounded-lg self-start">
          {(
            [
              { id: 'hospital', label: 'Hospital Profile' },
              { id: 'queue', label: 'Queue & Alerts' },
              { id: 'billing', label: 'Subscription' },
              { id: 'support', label: 'Support' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setTab(item.id);
                setStatusMsg(null);
              }}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                tab === item.id ? 'bg-[#172033] text-white' : 'text-[#64748B] hover:text-[#172033]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {statusMsg && (
        <div
          className={`p-3.5 rounded-xl border text-xs ${
            statusMsg.type === 'error'
              ? 'bg-white border-[#DC5454]/35 text-[#B91C1C]'
              : 'bg-white border-[#16A36A]/35 text-[#15803D]'
          }`}
        >
          {statusMsg.text}
        </div>
      )}

      {tab === 'hospital' && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveSettings(
              {
                name,
                address,
                city,
                state: stateName,
                phone,
                email,
                operatingHours: { weekdays, saturday, sunday },
                holidays,
              },
              'Hospital profile and operating hours updated.'
            );
          }}
          className="bg-white border border-[#E8EDF3] rounded-xl p-6 space-y-6 max-w-3xl"
        >
          <div className="grid sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-[#172033] mb-1">
                Hospital / Clinic Name
              </label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-3.5 py-2 text-sm bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-[#172033] mb-1">
                Street Address
              </label>
              <input
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="w-full px-3.5 py-2 text-sm bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#172033] mb-1">City</label>
              <input
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="w-full px-3.5 py-2 text-sm bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#172033] mb-1">State</label>
              <input
                value={stateName}
                onChange={(e) => setStateName(e.target.value)}
                className="w-full px-3.5 py-2 text-sm bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#172033] mb-1">
                Reception Contact Phone
              </label>
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full px-3.5 py-2 text-sm font-mono bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#172033] mb-1">
                Contact Email
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3.5 py-2 text-sm bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg"
              />
            </div>
          </div>

          <div className="pt-5 border-t border-[#E8EDF3] space-y-3">
            <h3 className="text-sm font-semibold text-[#172033]">Operating Hours</h3>
            <div className="grid sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs text-[#64748B] mb-1">Mon – Fri</label>
                <input
                  value={weekdays}
                  onChange={(e) => setWeekdays(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs text-[#64748B] mb-1">Saturday</label>
                <input
                  value={saturday}
                  onChange={(e) => setSaturday(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs text-[#64748B] mb-1">Sunday</label>
                <input
                  value={sunday}
                  onChange={(e) => setSunday(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg"
                />
              </div>
            </div>
          </div>

          <div className="pt-5 border-t border-[#E8EDF3] space-y-3">
            <h3 className="text-sm font-semibold text-[#172033]">Holiday Calendar</h3>
            <div className="flex flex-wrap gap-2">
              <input
                type="date"
                value={newHolidayDate}
                onChange={(e) => setNewHolidayDate(e.target.value)}
                className="px-3 py-1.5 text-xs bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg font-mono"
              />
              <input
                value={newHolidayLabel}
                onChange={(e) => setNewHolidayLabel(e.target.value)}
                placeholder="Holiday label (e.g., Diwali)"
                className="flex-1 min-w-[180px] px-3 py-1.5 text-xs bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg"
              />
              <button
                type="button"
                onClick={() => {
                  if (!newHolidayDate || !newHolidayLabel.trim()) return;
                  setHolidays([...holidays, { date: newHolidayDate, label: newHolidayLabel.trim() }]);
                  setNewHolidayDate('');
                  setNewHolidayLabel('');
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-[#172033] bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg"
              >
                <Plus className="w-3.5 h-3.5" /> Add
              </button>
            </div>
            <div className="divide-y divide-[#E8EDF3] border border-[#E8EDF3] rounded-lg">
              {holidays.map((h, i) => (
                <div key={`${h.date}-${i}`} className="px-3.5 py-2 flex items-center justify-between text-xs">
                  <span>
                    <span className="font-mono text-[#64748B] mr-2">{h.date}</span>
                    <span className="font-medium text-[#172033]">{h.label}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setHolidays(holidays.filter((_, idx) => idx !== i))}
                    className="p-1 text-[#64748B] hover:text-[#DC5454]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2.5 text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg"
          >
            {saving ? 'Saving...' : 'Save Hospital Profile'}
          </button>
        </form>
      )}

      {tab === 'queue' && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveSettings(
              {
                tokenPrefix,
                averageConsultationMinutes: Number(avgMinutes),
                alertThresholds: {
                  early: Number(earlyThreshold),
                  returnToClinic: Number(returnThreshold),
                  urgent: Number(urgentThreshold),
                },
                allowPatientCancellation,
                dataRetentionDays: Number(dataRetentionDays),
              },
              'Queue rules and alert thresholds saved.'
            );
          }}
          className="bg-white border border-[#E8EDF3] rounded-xl p-6 space-y-6 max-w-3xl"
        >
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#172033] mb-1">
                Default Token Format Prefix
              </label>
              <input
                maxLength={5}
                value={tokenPrefix}
                onChange={(e) => setTokenPrefix(e.target.value.toUpperCase())}
                className="w-full px-3.5 py-2 text-sm font-mono bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg"
              />
              <p className="text-[11px] text-[#64748B] mt-1">Example: {tokenPrefix || 'QC'}-024</p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#172033] mb-1">
                Default Average Consultation (Minutes)
              </label>
              <input
                type="number"
                min={3}
                max={90}
                value={avgMinutes}
                onChange={(e) => setAvgMinutes(Number(e.target.value))}
                className="w-full px-3.5 py-2 text-sm font-mono bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg"
              />
              <p className="text-[11px] text-[#64748B] mt-1">
                Used until sufficient actual historical consultation durations exist.
              </p>
            </div>
          </div>

          <div className="pt-5 border-t border-[#E8EDF3] space-y-3">
            <h3 className="text-sm font-semibold text-[#172033]">
              Configurable Patient Notification Thresholds
            </h3>
            <p className="text-xs text-[#64748B]">
              QueueCare automatically alerts patients as their queue position crosses these
              milestones.
            </p>
            <div className="grid sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-[#172033] mb-1">
                  Early Heads-Up (patients ahead)
                </label>
                <input
                  type="number"
                  min={2}
                  max={20}
                  value={earlyThreshold}
                  onChange={(e) => setEarlyThreshold(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm font-mono bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#172033] mb-1">
                  Return-to-Clinic Alert
                </label>
                <input
                  type="number"
                  min={1}
                  max={15}
                  value={returnThreshold}
                  onChange={(e) => setReturnThreshold(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm font-mono bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#172033] mb-1">
                  Urgent &ldquo;Next Up&rdquo; Alert
                </label>
                <input
                  type="number"
                  min={1}
                  max={5}
                  value={urgentThreshold}
                  onChange={(e) => setUrgentThreshold(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm font-mono bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg"
                />
              </div>
            </div>
          </div>

          <div className="pt-5 border-t border-[#E8EDF3] space-y-4">
            <h3 className="text-sm font-semibold text-[#172033]">
              Patient Self-Service &amp; DPDPA Privacy Policy
            </h3>
            <label className="flex items-center gap-2.5 text-xs text-[#172033] cursor-pointer">
              <input
                type="checkbox"
                checked={allowPatientCancellation}
                onChange={(e) => setAllowPatientCancellation(e.target.checked)}
                className="rounded border-[#CBD5E1] text-[#2563EB]"
              />
              Allow patients to cancel their own waiting token from the mobile tracking page
            </label>

            <div className="max-w-xs">
              <label className="block text-xs font-medium text-[#172033] mb-1">
                Queue Log Retention Window (Days)
              </label>
              <input
                type="number"
                min={7}
                max={730}
                value={dataRetentionDays}
                onChange={(e) => setDataRetentionDays(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2.5 text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg"
          >
            {saving ? 'Saving...' : 'Save Queue Settings'}
          </button>
        </form>
      )}

      {tab === 'billing' && (
        <div className="space-y-6">
          <div className="bg-white border border-[#E8EDF3] rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <p className="text-xs font-medium text-[#64748B]">Current Subscription</p>
              <p className="text-xl font-bold text-[#172033] capitalize mt-0.5">
                QueueCare {billing?.subscription?.planCode || session?.subscription?.planCode || 'Standard'} ·{' '}
                <span className="font-mono">
                  ₹{billing?.subscription?.monthlyPriceInr ?? session?.subscription?.monthlyPriceInr ?? 999}/month
                </span>
              </p>
              <p className="text-xs text-[#64748B] mt-1">
                Status: <span className="font-semibold text-[#16A36A] capitalize">{billing?.subscription?.status || 'active'}</span> ·
                Razorpay Gateway:{' '}
                {billing?.razorpay.configured ? 'Live Keys Connected' : 'Development Simulation Mode'}
              </p>
            </div>
          </div>

          <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-4">
            {(billing?.plans || []).map((plan) => {
              const isCurrent = billing?.subscription?.planCode === plan.code;
              return (
                <div
                  key={plan.code}
                  className={`bg-white rounded-xl p-5 border flex flex-col justify-between gap-5 ${
                    isCurrent ? 'border-[#2563EB]' : 'border-[#E8EDF3]'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between">
                      <h3 className="text-base font-bold text-[#172033]">{plan.name}</h3>
                      {isCurrent && (
                        <span className="text-[11px] font-semibold text-[#2563EB]">Current</span>
                      )}
                    </div>
                    <p className="text-xs text-[#64748B] mt-1">{plan.targetAudience}</p>
                    <p className="mt-4 text-2xl font-bold font-mono tabular-nums text-[#172033]">
                      {plan.isCustomPricing ? 'Custom' : `₹${plan.priceInr.toLocaleString('en-IN')}`}
                      {!plan.isCustomPricing && (
                        <span className="text-xs font-sans font-normal text-[#64748B]"> /month</span>
                      )}
                    </p>
                    <p className="mt-1 text-xs text-[#64748B] font-mono">
                      Up to {plan.maxDoctors} doctors · {plan.maxStaff} staff
                    </p>

                    <ul className="mt-4 space-y-2 text-xs text-[#172033]">
                      {plan.features.map((feat) => (
                        <li key={feat} className="flex items-start gap-2">
                          <Check className="w-3.5 h-3.5 text-[#16A36A] shrink-0 mt-0.5" />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <button
                    type="button"
                    disabled={isCurrent || changingPlan === plan.code || plan.isCustomPricing}
                    onClick={() => handlePlanChange(plan.code)}
                    className={`w-full py-2 px-3 rounded-lg text-xs font-semibold transition-colors ${
                      isCurrent
                        ? 'bg-[#F8FAFC] text-[#64748B] cursor-default'
                        : 'bg-[#2563EB] hover:bg-[#1D4ED8] text-white disabled:opacity-50'
                    }`}
                  >
                    {isCurrent
                      ? 'Active Plan'
                      : plan.isCustomPricing
                        ? 'Contact Sales'
                        : changingPlan === plan.code
                          ? 'Updating...'
                          : `Switch to ${plan.name}`}
                  </button>
                </div>
              );
            })}
          </div>

          {/* Billing Ledger */}
          <div className="bg-white border border-[#E8EDF3] rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E8EDF3]">
              <h3 className="text-sm font-semibold text-[#172033]">Billing History</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#E8EDF3] bg-[#F8FAFC] font-semibold text-[#64748B]">
                    <th className="py-3 px-5">Invoice</th>
                    <th className="py-3 px-4">Description</th>
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-4 text-right">Amount</th>
                    <th className="py-3 px-5 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E8EDF3]">
                  {(billing?.payments || []).map((p) => (
                    <tr key={p.id}>
                      <td className="py-3 px-5 font-mono font-semibold text-[#172033]">
                        {p.invoiceNumber}
                      </td>
                      <td className="py-3 px-4 text-[#172033]">{p.description}</td>
                      <td className="py-3 px-4 font-mono text-[#64748B]">
                        {formatDateIst(p.createdAt)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums text-[#172033]">
                        ₹{p.amountInr.toLocaleString('en-IN')}
                      </td>
                      <td className="py-3 px-5 text-right capitalize font-medium text-[#16A36A]">
                        {p.status}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'support' && (
        <form
          onSubmit={handleSubmitSupport}
          className="bg-white border border-[#E8EDF3] rounded-xl p-6 space-y-4 max-w-xl"
        >
          <div>
            <h3 className="text-base font-bold text-[#172033]">Contact QueueCare Support</h3>
            <p className="text-xs text-[#64748B] mt-0.5">
              Submit WhatsApp onboarding requests, plan inquiries, or technical assistance tickets.
            </p>
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#172033] mb-1">Subject</label>
            <input
              required
              minLength={4}
              value={ticketSubject}
              onChange={(e) => setTicketSubject(e.target.value)}
              placeholder="e.g., WhatsApp Business API sender verification"
              className="w-full px-3.5 py-2 text-sm bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#172033] mb-1">Priority</label>
            <select
              value={ticketPriority}
              onChange={(e) => setTicketPriority(e.target.value as 'normal' | 'high')}
              className="w-full px-3.5 py-2 text-sm bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg"
            >
              <option value="normal">Normal</option>
              <option value="high">High (Urgent OPD disruption)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#172033] mb-1">Details</label>
            <textarea
              required
              minLength={10}
              rows={4}
              value={ticketMessage}
              onChange={(e) => setTicketMessage(e.target.value)}
              placeholder="Describe how our team can assist your hospital..."
              className="w-full px-3.5 py-2 text-sm bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg"
            />
          </div>
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2.5 text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg"
          >
            {saving ? 'Submitting...' : 'Submit Support Request'}
          </button>
        </form>
      )}
    </div>
  );
};
