import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Copy,
  ExternalLink,
  RotateCcw,
  UserPlus,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import type { LiveQueueInfo } from '../types';

interface IssuedResult {
  token: {
    id: string;
    tokenCode: string;
    trackingSecret: string;
    waitingPosition: number;
    estimatedWaitMinutes: number;
    isEmergency: boolean;
    status: string;
  };
  patient: {
    fullName: string;
    mobileNumber: string;
    notificationPreference: string;
    communicationConsent: boolean;
  };
  doctor: {
    fullName: string;
    roomNumber: string;
    specialization: string;
  };
}

const CATEGORIES = [
  'OPD Consultation',
  'Follow-up',
  'Report Review',
  'Vaccination',
  'Prescription Renewal',
];

export const RegisterPatientPage: React.FC = () => {
  const { apiFetch, activeOrgId, session } = useAuth();
  const navigate = useNavigate();

  const [doctors, setDoctors] = useState<LiveQueueInfo[]>([]);
  const [doctorId, setDoctorId] = useState('');
  const [fullName, setFullName] = useState('');
  const [mobileNumber, setMobileNumber] = useState('+91');
  const [consultationCategory, setConsultationCategory] = useState('OPD Consultation');
  const [notificationPreference, setNotificationPreference] = useState<'whatsapp' | 'sms' | 'in_app'>('whatsapp');
  const [communicationConsent, setCommunicationConsent] = useState(true);
  const [isEmergency, setIsEmergency] = useState(false);
  const [emergencyReason, setEmergencyReason] = useState('');
  const [isTemporarilyAway, setIsTemporarilyAway] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [issued, setIssued] = useState<IssuedResult | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!activeOrgId) return;
    apiFetch<{ queues: LiveQueueInfo[] }>('/api/queues/live')
      .then((res) => {
        setDoctors(res.queues);
        if (res.queues.length > 0 && !doctorId) {
          setDoctorId(res.queues[0].doctorId);
        }
      })
      .catch(() => {});
  }, [apiFetch, activeOrgId, doctorId]);

  const handleSubmit = async (e: React.FormEvent, allowDuplicate = false) => {
    e.preventDefault();
    setError(null);
    if (!doctorId) {
      setError('Please select a doctor.');
      return;
    }
    if (isEmergency && emergencyReason.trim().length < 3) {
      setError('Please enter brief hospital authorization reason for Emergency Priority.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await apiFetch<IssuedResult>('/api/queues/register', {
        method: 'POST',
        body: JSON.stringify({
          doctorId,
          fullName: fullName.trim(),
          mobileNumber: mobileNumber.trim(),
          consultationCategory: isEmergency ? 'Emergency Priority' : consultationCategory,
          notificationPreference,
          communicationConsent,
          isEmergency,
          emergencyReason: isEmergency ? emergencyReason.trim() : undefined,
          isTemporarilyAway,
          allowDuplicate,
        }),
      });
      setIssued(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to issue token');
    } finally {
      setSubmitting(false);
    }
  };

  const resetForNext = () => {
    setIssued(null);
    setFullName('');
    setMobileNumber('+91');
    setConsultationCategory('OPD Consultation');
    setIsEmergency(false);
    setEmergencyReason('');
    setIsTemporarilyAway(false);
    setError(null);
  };

  const trackingUrl = issued ? `${window.location.origin}/track/${issued.token.trackingSecret}` : '';

  const copyLink = async () => {
    if (!trackingUrl) return;
    await navigator.clipboard.writeText(trackingUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const providerMode = session?.providers.notifications.whatsapp.mode === 'provider'
    ? 'Live WhatsApp API'
    : 'Development Simulation Mode';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-[#172033]">Register Patient</h2>
          <p className="mt-1 text-sm text-[#64748B]">
            Fast 15-second front-desk intake. Issues a digital token and secure mobile tracking link.
          </p>
        </div>
        <button
          type="button"
          onClick={() => navigate('/live-queue')}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2563EB] hover:text-[#1D4ED8] whitespace-nowrap"
        >
          View Live Queue
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="grid lg:grid-cols-12 gap-6 items-start">
        {/* Intake Form */}
        <form
          onSubmit={(e) => handleSubmit(e, false)}
          className="lg:col-span-7 bg-white border border-[#E8EDF3] rounded-xl p-6 space-y-5"
        >
          {error && (
            <div className="p-3.5 rounded-lg border border-[#DC5454]/35 bg-[#DC5454]/[0.05] text-xs text-[#B91C1C] flex items-center justify-between gap-3">
              <span>{error}</span>
              {error.includes('already has an active token') && (
                <button
                  type="button"
                  onClick={(e) => handleSubmit(e, true)}
                  className="px-2.5 py-1 bg-[#DC5454] text-white rounded text-[11px] font-semibold whitespace-nowrap"
                >
                  Issue Anyway
                </button>
              )}
            </div>
          )}

          {/* Step 1: Select Doctor */}
          <div>
            <label className="block text-xs font-semibold text-[#172033] mb-2">
              1. Select Doctor / Queue
            </label>
            <div className="grid sm:grid-cols-2 gap-2.5">
              {doctors.map((doc) => {
                const selected = doc.doctorId === doctorId;
                return (
                  <button
                    key={doc.doctorId}
                    type="button"
                    onClick={() => setDoctorId(doc.doctorId)}
                    className={`p-3.5 rounded-xl border text-left transition-colors ${
                      selected
                        ? 'border-[#2563EB] bg-[#2563EB]/[0.04]'
                        : 'border-[#E8EDF3] hover:border-[#CBD5E1] bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-semibold text-[#172033] truncate">
                        {doc.doctorName}
                      </span>
                      <span className="text-[11px] font-mono text-[#64748B] shrink-0">
                        {doc.tokenPrefix}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#64748B] mt-1">
                      {doc.departmentName} · {doc.roomNumber}
                      {doc.queueStatus === 'paused' ? ' · Paused' : ''}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Step 2: Patient Name & Mobile */}
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="p-name" className="block text-xs font-semibold text-[#172033] mb-1.5">
                2. Patient Full Name
              </label>
              <input
                id="p-name"
                required
                minLength={2}
                autoFocus
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g., Rohan Deshmukh"
                className="w-full px-3.5 py-2.5 text-sm bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB]"
              />
            </div>

            <div>
              <label htmlFor="p-mobile" className="block text-xs font-semibold text-[#172033] mb-1.5">
                3. Mobile Number (WhatsApp / SMS)
              </label>
              <input
                id="p-mobile"
                required
                minLength={8}
                value={mobileNumber}
                onChange={(e) => setMobileNumber(e.target.value)}
                placeholder="+91 98220 00000"
                className="w-full px-3.5 py-2.5 text-sm font-mono tabular-nums bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB]"
              />
            </div>
          </div>

          {/* Consultation Category */}
          <div>
            <label className="block text-xs font-semibold text-[#172033] mb-2">
              4. Visit Category
            </label>
            <div className="flex flex-wrap gap-2">
              {CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setConsultationCategory(cat)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                    consultationCategory === cat
                      ? 'bg-[#172033] text-white border-[#172033]'
                      : 'bg-white text-[#64748B] border-[#E8EDF3] hover:text-[#172033]'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          {/* Notification Channel & Consent */}
          <div className="pt-3 border-t border-[#E8EDF3] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#172033]">
                5. Alert Preference
              </span>
              <span className="text-[11px] text-[#64748B]">{providerMode}</span>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'whatsapp', label: 'WhatsApp' },
                  { id: 'sms', label: 'SMS' },
                  { id: 'in_app', label: 'Web Link Only' },
                ] as const
              ).map((ch) => (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => setNotificationPreference(ch.id)}
                  className={`py-2 px-3 rounded-lg text-xs font-medium border transition-colors ${
                    notificationPreference === ch.id
                      ? 'border-[#2563EB] bg-[#2563EB]/[0.06] text-[#2563EB]'
                      : 'border-[#E8EDF3] bg-white text-[#64748B]'
                  }`}
                >
                  {ch.label}
                </button>
              ))}
            </div>

            <label className="flex items-start gap-2.5 text-xs text-[#64748B] cursor-pointer">
              <input
                type="checkbox"
                checked={communicationConsent}
                onChange={(e) => setCommunicationConsent(e.target.checked)}
                className="mt-0.5 rounded border-[#CBD5E1] text-[#2563EB]"
              />
              <span>
                Patient consents to receive queue token &amp; return-to-clinic alerts for this
                visit (DPDPA minimal data notice — no clinical records stored).
              </span>
            </label>

            <label className="flex items-center gap-2.5 text-xs text-[#64748B] cursor-pointer">
              <input
                type="checkbox"
                checked={isTemporarilyAway}
                onChange={(e) => setIsTemporarilyAway(e.target.checked)}
                className="rounded border-[#CBD5E1] text-[#2563EB]"
              />
              <span>Patient will step out temporarily and return on alert</span>
            </label>
          </div>

          {/* Authorized Emergency Priority Workflow */}
          <div className="pt-3 border-t border-[#E8EDF3] space-y-3">
            <label className="flex items-center gap-2.5 text-xs font-semibold text-[#DC5454] cursor-pointer">
              <input
                type="checkbox"
                checked={isEmergency}
                onChange={(e) => setIsEmergency(e.target.checked)}
                className="rounded border-[#DC5454] text-[#DC5454]"
              />
              <AlertTriangle className="w-3.5 h-3.5" />
              Hospital-Authorized Emergency Priority
            </label>

            {isEmergency && (
              <input
                required
                value={emergencyReason}
                onChange={(e) => setEmergencyReason(e.target.value)}
                placeholder="Authorized by / triage note (recorded in audit log, no clinical diagnosis)"
                className="w-full px-3.5 py-2 text-xs bg-[#DC5454]/[0.04] border border-[#DC5454]/30 rounded-lg focus:outline-none focus:border-[#DC5454]"
              />
            )}
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full min-h-[46px] px-5 py-2.5 bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 text-white text-sm font-semibold rounded-xl transition-colors inline-flex items-center justify-center gap-2"
          >
            <UserPlus className="w-4 h-4" />
            {submitting ? 'Generating Token...' : 'Generate Digital Token'}
          </button>
        </form>

        {/* Right Column: Instant Token Slip */}
        <div className="lg:col-span-5 bg-white border border-[#E8EDF3] rounded-xl p-6">
          {!issued ? (
            <div className="py-16 text-center space-y-3">
              <p className="text-sm font-semibold text-[#172033]">Digital Token Slip Preview</p>
              <p className="text-xs text-[#64748B] max-w-xs mx-auto leading-relaxed">
                Complete the form on the left to issue a unique token number, QR code, and secure
                mobile tracking link.
              </p>
            </div>
          ) : (
            <div className="space-y-5">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-xs font-semibold text-[#16A36A]">Token Generated</p>
                  <p className="text-4xl font-bold font-mono tabular-nums text-[#172033] mt-1">
                    {issued.token.tokenCode}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={resetForNext}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#172033] bg-[#F8FAFC] border border-[#E8EDF3] hover:bg-[#F1F5F9] rounded-lg"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Next Patient
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3 py-3 border-y border-[#E8EDF3] text-xs">
                <div>
                  <p className="text-[#64748B]">Patient</p>
                  <p className="font-semibold text-[#172033] mt-0.5">{issued.patient.fullName}</p>
                </div>
                <div>
                  <p className="text-[#64748B]">Doctor</p>
                  <p className="font-semibold text-[#172033] mt-0.5">
                    {issued.doctor.fullName} ({issued.doctor.roomNumber})
                  </p>
                </div>
                <div>
                  <p className="text-[#64748B]">Patients Ahead</p>
                  <p className="font-mono font-semibold text-[#172033] tabular-nums mt-0.5">
                    {issued.token.waitingPosition}
                  </p>
                </div>
                <div>
                  <p className="text-[#64748B]">Estimated Wait</p>
                  <p className="font-mono font-semibold text-[#2563EB] tabular-nums mt-0.5">
                    ~{issued.token.estimatedWaitMinutes} mins
                  </p>
                </div>
              </div>

              <div className="flex flex-col items-center py-4 bg-[#F8FAFC] rounded-xl border border-[#E8EDF3]">
                <QRCodeSVG value={trackingUrl} size={160} />
                <p className="text-[11px] text-[#64748B] mt-3">
                  Patient scans to track live queue position without installing an app
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={copyLink}
                  className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#172033] bg-white border border-[#E8EDF3] hover:bg-[#F8FAFC] rounded-lg"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-[#16A36A]" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? 'Link Copied' : 'Copy Link'}
                </button>
                <a
                  href={`/track/${issued.token.trackingSecret}`}
                  target="_blank"
                  rel="noreferrer"
                  className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg"
                >
                  Open Tracker
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
