import React, { useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  Building2,
  ClipboardList,
  Clock,
  LayoutDashboard,
  LogOut,
  Menu,
  Settings,
  ShieldCheck,
  Stethoscope,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';

interface NavItem {
  to: string;
  label: string;
  icon: React.FC<{ className?: string }>;
  roles?: string[];
  superAdminOnly?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Overview', icon: LayoutDashboard },
  { to: '/live-queue', label: 'Live Queue', icon: Activity },
  { to: '/register', label: 'Register Patient', icon: UserPlus },
  { to: '/doctor-console', label: 'Doctor Desk', icon: Stethoscope },
  { to: '/doctors', label: 'Doctors', icon: Users },
  { to: '/departments', label: 'Departments', icon: Building2 },
  { to: '/history', label: 'Patient History', icon: Clock },
  { to: '/analytics', label: 'Analytics', icon: BarChart3 },
  { to: '/staff', label: 'Staff Management', icon: ClipboardList },
  { to: '/settings', label: 'Settings', icon: Settings },
  { to: '/super-admin', label: 'Platform Admin', icon: ShieldCheck, superAdminOnly: true },
];

const ROUTE_TITLES: Record<string, string> = {
  '/': 'Overview',
  '/live-queue': 'Live Queue',
  '/register': 'Register Patient',
  '/doctor-console': 'Doctor Desk',
  '/doctors': 'Doctors & Schedules',
  '/departments': 'Departments',
  '/history': 'Patient History',
  '/analytics': 'Operational Analytics',
  '/staff': 'Staff & Audit Log',
  '/settings': 'Hospital Settings & Billing',
  '/super-admin': 'Super Admin Console',
};

export const BrandMark: React.FC<{ size?: number }> = ({ size = 26 }) => (
  <svg width={size} height={size} viewBox="0 0 28 28" fill="none" aria-hidden="true">
    <rect width="28" height="28" rx="7" fill="#2563EB" />
    <path
      d="M14 7.5V20.5M7.5 14H20.5"
      stroke="white"
      strokeWidth="2.4"
      strokeLinecap="round"
    />
    <circle cx="20" cy="20" r="3" fill="#93C5FD" />
  </svg>
);

export const DashboardLayout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { session, activeOrgId, switchOrganization, signOut } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);

  const pageTitle = ROUTE_TITLES[location.pathname] || 'QueueCare';
  const orgName = session?.activeOrganization?.name || 'QueueCare Clinic';
  const isSuperAdmin = Boolean(session?.profile.isSuperAdmin);

  const visibleNav = NAV_ITEMS.filter((item) => {
    if (item.superAdminOnly && !isSuperAdmin) return false;
    return true;
  });

  const SidebarContent = (
    <div className="flex flex-col h-full bg-white border-r border-[#E8EDF3]">
      <div className="h-16 px-5 flex items-center justify-between border-b border-[#E8EDF3] shrink-0">
        <button
          type="button"
          onClick={() => navigate('/')}
          className="flex items-center gap-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] rounded-lg"
        >
          <BrandMark size={26} />
          <span className="text-[16px] font-bold tracking-tight text-[#172033] whitespace-nowrap">
            QueueCare
          </span>
        </button>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden p-2 text-[#64748B] hover:text-[#172033] rounded-lg"
          aria-label="Close navigation"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Multi-tenant Hospital Switcher */}
      {session && session.organizations.length > 0 && (
        <div className="px-4 py-3.5 border-b border-[#E8EDF3]">
          <label
            htmlFor="org-switcher"
            className="block text-[11px] font-medium text-[#64748B] mb-1.5"
          >
            Active Hospital
          </label>
          <select
            id="org-switcher"
            value={activeOrgId || ''}
            onChange={(e) => switchOrganization(e.target.value)}
            className="w-full text-xs font-medium text-[#172033] bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg px-2.5 py-2 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/25 focus:border-[#2563EB]"
          >
            {session.organizations.map((org) => (
              <option key={org.id} value={org.id}>
                {org.name} ({org.city})
              </option>
            ))}
          </select>
        </div>
      )}

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-0.5" aria-label="Primary">
        {visibleNav.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              onClick={() => setMobileOpen(false)}
              className={({ isActive }) =>
                `flex items-center gap-3 px-3 py-2.5 rounded-lg text-[13.5px] font-medium transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-[#2563EB]/[0.08] text-[#2563EB]'
                    : 'text-[#64748B] hover:text-[#172033] hover:bg-[#F8FAFC]'
                }`
              }
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </NavLink>
          );
        })}
      </nav>

      <div className="p-4 border-t border-[#E8EDF3] shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[#172033] truncate">
              {session?.profile.fullName}
            </p>
            <p className="text-[11px] text-[#64748B] truncate">
              {session?.activeRole.replace('_', ' ')}
            </p>
          </div>
          <button
            type="button"
            onClick={signOut}
            title="Sign out"
            className="p-2 text-[#64748B] hover:text-[#DC5454] hover:bg-[#F8FAFC] rounded-lg transition-colors shrink-0"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#172033] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-[252px] shrink-0 sticky top-0 h-screen">
        {SidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-[#172033]/35 backdrop-blur-[1px]"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative w-[268px] max-w-[82vw] h-full z-10">{SidebarContent}</div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-16 bg-white/95 backdrop-blur-sm border-b border-[#E8EDF3] px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 -ml-2 text-[#64748B] hover:text-[#172033] rounded-lg min-h-[40px] min-w-[40px] flex items-center justify-center"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="hidden sm:inline text-[#64748B] truncate max-w-[220px]">
                {orgName}
              </span>
              <span className="hidden sm:inline text-[#CBD5E1]" aria-hidden="true">
                /
              </span>
              <h1 className="text-[15px] font-semibold text-[#172033] truncate">{pageTitle}</h1>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {location.pathname !== '/register' && (
              <button
                type="button"
                onClick={() => navigate('/register')}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors whitespace-nowrap shrink-0 min-h-[38px]"
              >
                <UserPlus className="w-3.5 h-3.5" />
                Register Patient
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1360px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
};
