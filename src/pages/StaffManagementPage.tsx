import React, { useCallback, useEffect, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { formatDateIst, formatTimeIst } from '../components/StatusText';

interface StaffRow {
  id: string;
  displayName: string;
  email: string;
  phone: string | null;
  role: 'hospital_admin' | 'receptionist' | 'doctor';
  branchName: string;
  isActive: boolean;
}

interface AuditLogRow {
  id: string;
  actorEmail: string;
  actorRole: string;
  action: string;
  entityType: string;
  details: Record<string, unknown>;
  createdAt: string;
}

export const StaffManagementPage: React.FC = () => {
  const { apiFetch, activeOrgId, session } = useAuth();
  const [tab, setTab] = useState<'staff' | 'audit'>('staff');
  const [staff, setStaff] = useState<StaffRow[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [showAdd, setShowAdd] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState<'receptionist' | 'doctor' | 'hospital_admin'>('receptionist');

  const canManage =
    session?.activeRole === 'hospital_admin' || session?.activeRole === 'super_admin';

  const loadData = useCallback(async () => {
    if (!activeOrgId) return;
    try {
      setError(null);
      if (tab === 'staff') {
        const data = await apiFetch<StaffRow[]>('/api/staff');
        setStaff(data);
      } else if (canManage) {
        const data = await apiFetch<AuditLogRow[]>('/api/audit-logs');
        setAuditLogs(data);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load records');
    }
  }, [apiFetch, activeOrgId, tab, canManage]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleAddStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch('/api/staff', {
        method: 'POST',
        body: JSON.stringify({ displayName, email, phone, role }),
      });
      setShowAdd(false);
      setDisplayName('');
      setEmail('');
      setPhone('');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add staff member');
    }
  };

  const toggleActive = async (member: StaffRow) => {
    try {
      await apiFetch(`/api/staff/${member.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !member.isActive }),
      });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update staff status');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-[#172033]">
            Staff Management &amp; Audit Log
          </h2>
          <p className="mt-1 text-sm text-[#64748B]">
            Role-based access control for Hospital Admins, Receptionists / Compounders, and Doctors.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          {canManage && (
            <div className="flex items-center gap-1 p-1 bg-white border border-[#E8EDF3] rounded-lg">
              <button
                type="button"
                onClick={() => setTab('staff')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md ${
                  tab === 'staff' ? 'bg-[#172033] text-white' : 'text-[#64748B]'
                }`}
              >
                Staff Accounts
              </button>
              <button
                type="button"
                onClick={() => setTab('audit')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md ${
                  tab === 'audit' ? 'bg-[#172033] text-white' : 'text-[#64748B]'
                }`}
              >
                Audit Trail
              </button>
            </div>
          )}

          {canManage && tab === 'staff' && (
            <button
              type="button"
              onClick={() => setShowAdd(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Staff
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl border border-[#DC5454]/35 bg-white text-xs text-[#B91C1C]">
          {error}
        </div>
      )}

      {tab === 'staff' ? (
        <div className="bg-white border border-[#E8EDF3] rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E8EDF3] bg-[#F8FAFC] text-[11px] font-semibold text-[#64748B]">
                  <th className="py-3 px-5">Name</th>
                  <th className="py-3 px-4">Email &amp; Phone</th>
                  <th className="py-3 px-4">Role</th>
                  <th className="py-3 px-4">Branch</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E8EDF3] text-sm">
                {staff.map((m) => (
                  <tr key={m.id} className="hover:bg-[#F8FAFC]">
                    <td className="py-3.5 px-5 font-semibold text-[#172033] text-[13.5px]">
                      {m.displayName}
                    </td>
                    <td className="py-3.5 px-4 text-xs">
                      <p className="text-[#172033]">{m.email}</p>
                      <p className="text-[#64748B] font-mono">{m.phone || '—'}</p>
                    </td>
                    <td className="py-3.5 px-4 text-xs font-medium text-[#172033] capitalize">
                      {m.role.replace('_', ' ')}
                    </td>
                    <td className="py-3.5 px-4 text-xs text-[#64748B]">{m.branchName}</td>
                    <td className="py-3.5 px-4 text-xs">
                      <span className={m.isActive ? 'text-[#16A36A] font-semibold' : 'text-[#64748B]'}>
                        {m.isActive ? 'Active' : 'Disabled'}
                      </span>
                    </td>
                    <td className="py-3.5 px-5 text-right">
                      {canManage && (
                        <button
                          type="button"
                          onClick={() => toggleActive(m)}
                          className="text-xs font-semibold text-[#2563EB] hover:text-[#1D4ED8]"
                        >
                          {m.isActive ? 'Disable' : 'Reactivate'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="bg-white border border-[#E8EDF3] rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E8EDF3] bg-[#F8FAFC] text-[11px] font-semibold text-[#64748B]">
                  <th className="py-3 px-4">Timestamp</th>
                  <th className="py-3 px-4">Actor</th>
                  <th className="py-3 px-4">Action</th>
                  <th className="py-3 px-4">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E8EDF3] text-xs">
                {auditLogs.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-10 text-center text-[#64748B]">
                      No audit events recorded yet.
                    </td>
                  </tr>
                )}
                {auditLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-[#F8FAFC]">
                    <td className="py-3 px-4 font-mono tabular-nums text-[#64748B] whitespace-nowrap">
                      {formatDateIst(log.createdAt)} · {formatTimeIst(log.createdAt)}
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-medium text-[#172033]">{log.actorEmail}</p>
                      <p className="text-[#64748B] capitalize">{log.actorRole.replace('_', ' ')}</p>
                    </td>
                    <td className="py-3 px-4 font-mono font-semibold text-[#172033]">
                      {log.action}
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px] text-[#64748B] max-w-md truncate">
                      {JSON.stringify(log.details)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {showAdd && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#172033]/40">
          <form
            onSubmit={handleAddStaff}
            className="bg-white border border-[#E8EDF3] rounded-2xl max-w-md w-full p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#172033]">Add Staff Member</h3>
              <button type="button" onClick={() => setShowAdd(false)} className="p-1 text-[#64748B]">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#172033] mb-1">Full Name</label>
              <input
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="e.g., Meena Kulkarni"
                className="w-full px-3 py-2 text-xs bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#172033] mb-1">Google Email</label>
              <input
                required
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="reception@clinic.in"
                className="w-full px-3 py-2 text-xs bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#172033] mb-1">Phone</label>
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+91 98220 11223"
                className="w-full px-3 py-2 text-xs bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#172033] mb-1">Role</label>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as any)}
                className="w-full px-3 py-2 text-xs bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg"
              >
                <option value="receptionist">Receptionist / Compounder</option>
                <option value="doctor">Doctor</option>
                <option value="hospital_admin">Hospital Admin</option>
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="px-4 py-2 text-xs font-medium text-[#64748B]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg"
              >
                Save Staff Account
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
