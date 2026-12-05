import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Smartphone } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { BrandMark } from '../components/Layout';

export const LoginPage: React.FC = () => {
  const { signInWithGoogle, error } = useAuth();
  const [signingIn, setSigningIn] = useState(false);
  const [demoSecret, setDemoSecret] = useState<string | null>(null);
  const [demoTokenCode, setDemoTokenCode] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/public/demo-token')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.trackingSecret) {
          setDemoSecret(data.trackingSecret);
          setDemoTokenCode(data.tokenCode);
        }
      })
      .catch(() => {});
  }, []);

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    try {
      await signInWithGoogle();
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] grid lg:grid-cols-12 items-stretch">
      {/* Left column: Authentication */}
      <div className="lg:col-span-5 flex flex-col justify-between px-6 py-8 sm:px-12 lg:px-14 bg-white border-r border-[#E8EDF3]">
        <div className="flex items-center gap-2.5">
          <BrandMark size={28} />
          <span className="text-lg font-bold tracking-tight text-[#172033]">QueueCare</span>
        </div>

        <div className="my-12 max-w-md w-full mx-auto">
          <p className="text-xs font-semibold text-[#2563EB] mb-3">
            Hospital &amp; Clinic Queue Operations
          </p>
          <h1 className="text-3xl font-bold tracking-tight text-[#172033] leading-[1.2] text-balance">
            Calm waiting rooms, predictable consultations.
          </h1>
          <p className="mt-3 text-[15px] text-[#64748B] leading-relaxed">
            Sign in to manage multi-doctor digital queues, register walk-in patients in seconds,
            and notify patients automatically before their turn arrives.
          </p>

          {error && (
            <div className="mt-5 p-3.5 rounded-xl border border-[#DC5454]/30 bg-[#DC5454]/[0.05] text-xs text-[#B91C1C]">
              {error}
            </div>
          )}

          <div className="mt-8 space-y-4">
            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={signingIn}
              className="w-full min-h-[48px] px-5 py-3 bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 text-white text-sm font-semibold rounded-xl transition-colors flex items-center justify-center gap-3 cursor-pointer"
            >
              <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="currentColor"
                  d="M21.35 11.1h-9.18v2.98h5.27c-.23 1.48-1.74 4.35-5.27 4.35-3.17 0-5.76-2.62-5.76-5.85s2.59-5.85 5.76-5.85c1.81 0 3.02.77 3.71 1.43l2.53-2.44C16.79 4.21 14.7 3.3 12.17 3.3 7.1 3.3 3 7.4 3 12.58s4.1 9.28 9.17 9.28c5.29 0 8.8-3.72 8.8-8.95 0-.6-.06-1.06-.14-1.81z"
                />
              </svg>
              {signingIn ? 'Signing in...' : 'Continue with Google'}
            </button>

            <div className="pt-6 border-t border-[#E8EDF3]">
              <p className="text-xs font-medium text-[#64748B] mb-2.5">
                Visiting as a patient? No account is required.
              </p>
              {demoSecret && (
                <Link
                  to={`/track/${demoSecret}`}
                  className="w-full min-h-[44px] px-4 py-2.5 bg-[#F8FAFC] hover:bg-[#F1F5F9] border border-[#E8EDF3] rounded-xl text-xs font-semibold text-[#172033] flex items-center justify-between transition-colors"
                >
                  <span className="flex items-center gap-2">
                    <Smartphone className="w-4 h-4 text-[#2563EB]" />
                    Preview Live Patient Tracker ({demoTokenCode || 'QC-004'})
                  </span>
                  <ArrowRight className="w-4 h-4 text-[#64748B]" />
                </Link>
              )}
            </div>
          </div>
        </div>

        <div className="text-xs text-[#64748B] flex flex-wrap items-center gap-x-3 gap-y-1">
          <span>Multi-tenant clinic isolation</span>
          <span aria-hidden="true">·</span>
          <span>DPDPA privacy-first</span>
          <span aria-hidden="true">·</span>
          <span>Real-time token sync</span>
        </div>
      </div>

      {/* Right column: Editorial clinic interior & product summary */}
      <div className="hidden lg:flex lg:col-span-7 flex-col justify-between p-12 bg-[#F8FAFC]">
        <div className="flex items-center justify-between text-xs text-[#64748B]">
          <span>Built for Indian OPD clinics &amp; multi-specialty hospitals</span>
          <span className="font-mono tabular-nums">10–15s patient intake</span>
        </div>

        <div className="my-auto py-8 max-w-2xl mx-auto w-full">
          <div className="rounded-2xl overflow-hidden border border-[#E8EDF3] bg-white">
            <img
              src="/src/assets/images/clinic_reception_hero_1796475815008.jpg"
              alt="Calm modern medical clinic reception hall"
              referrerPolicy="no-referrer"
              className="w-full aspect-[4/3] object-cover"
            />
          </div>

          <div className="mt-8 grid grid-cols-3 gap-6">
            <div>
              <p className="text-sm font-semibold text-[#172033]">Independent Doctor Queues</p>
              <p className="mt-1 text-xs text-[#64748B] leading-relaxed">
                Manage multiple cabins, breaks, and emergency overrides without paper registers.
              </p>
            </div>
            <div>
              <p className="text-sm font-semibold text-[#172033]">Virtual Waiting Room</p>
              <p className="mt-1 text-xs text-[#64748B] leading-relaxed">
                Patients track their turn on mobile via QR or link and return right on time.
              </p>
            </div>
            <div>
              <p className="text-sm font-semibold text-[#172033]">Dynamic Wait Estimates</p>
              <p className="mt-1 text-xs text-[#64748B] leading-relaxed">
                Automatically recalculates queue position and triggers 5, 3, and 1-ahead alerts.
              </p>
            </div>
          </div>
        </div>

        <div className="text-xs text-[#64748B]">
          QueueCare SaaS Platform · Role-based workspace for Reception, Doctors, Hospital Admins &amp; Super Admins
        </div>
      </div>
    </div>
  );
};
