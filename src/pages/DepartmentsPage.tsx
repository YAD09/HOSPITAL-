import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

interface DepartmentRow {
  id: string;
  name: string;
  description: string;
  floorOrWing: string;
  doctorCount: number;
}

export const DepartmentsPage: React.FC = () => {
  const { apiFetch, activeOrgId, session, refreshSession } = useAuth();
  const [departments, setDepartments] = useState<DepartmentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showDeptModal, setShowDeptModal] = useState(false);
  const [showBranchModal, setShowBranchModal] = useState(false);

  const [deptName, setDeptName] = useState('');
  const [deptDesc, setDeptDesc] = useState('');
  const [floorOrWing, setFloorOrWing] = useState('Ground Floor');

  const [branchName, setBranchName] = useState('');
  const [branchAddress, setBranchAddress] = useState('');
  const [branchPhone, setBranchPhone] = useState('');

  const canManage =
    session?.activeRole === 'hospital_admin' || session?.activeRole === 'super_admin';

  const loadDepartments = useCallback(async () => {
    if (!activeOrgId) return;
    try {
      const data = await apiFetch<DepartmentRow[]>('/api/departments');
      setDepartments(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load departments');
    } finally {
      setLoading(false);
    }
  }, [apiFetch, activeOrgId]);

  useEffect(() => {
    setLoading(true);
    loadDepartments();
  }, [loadDepartments]);

  const handleAddDept = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch('/api/departments', {
        method: 'POST',
        body: JSON.stringify({ name: deptName, description: deptDesc, floorOrWing }),
      });
      setShowDeptModal(false);
      setDeptName('');
      setDeptDesc('');
      await loadDepartments();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create department');
    }
  };

  const handleDeleteDept = async (id: string) => {
    try {
      await apiFetch(`/api/departments/${id}`, { method: 'DELETE' });
      await loadDepartments();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete department');
    }
  };

  const handleAddBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch('/api/branches', {
        method: 'POST',
        body: JSON.stringify({ name: branchName, address: branchAddress, phone: branchPhone }),
      });
      setShowBranchModal(false);
      setBranchName('');
      setBranchAddress('');
      setBranchPhone('');
      await refreshSession();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add branch');
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-[#172033]">
            Departments &amp; Branches
          </h2>
          <p className="mt-1 text-sm text-[#64748B]">
            Organize specialties, OPD wings, and hospital branches under one organization.
          </p>
        </div>
        {canManage && (
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setShowBranchModal(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#172033] bg-white border border-[#E8EDF3] hover:bg-[#F8FAFC] rounded-lg whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Branch
            </button>
            <button
              type="button"
              onClick={() => setShowDeptModal(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              New Department
            </button>
          </div>
        )}
      </div>

      {error && (
        <div className="p-3.5 rounded-xl border border-[#DC5454]/35 bg-white text-xs text-[#B91C1C]">
          {error}
        </div>
      )}

      {/* Departments Grid */}
      <section className="space-y-3">
        <h3 className="text-sm font-semibold text-[#172033]">Clinical Departments</h3>
        {loading ? (
          <div className="h-40 bg-white border border-[#E8EDF3] rounded-xl animate-pulse" />
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {departments.map((dept) => (
              <div
                key={dept.id}
                className="bg-white border border-[#E8EDF3] rounded-xl p-5 flex flex-col justify-between gap-4"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <h4 className="text-[15px] font-semibold text-[#172033]">{dept.name}</h4>
                    {canManage && (
                      <button
                        type="button"
                        onClick={() => handleDeleteDept(dept.id)}
                        className="p-1 text-[#64748B] hover:text-[#DC5454]"
                        title="Delete department"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <p className="mt-1.5 text-xs text-[#64748B] leading-relaxed">
                    {dept.description || 'OPD consultation specialty unit'}
                  </p>
                </div>
                <div className="pt-3 border-t border-[#E8EDF3] flex items-center justify-between text-xs text-[#64748B]">
                  <span>{dept.floorOrWing}</span>
                  <span className="font-mono font-semibold text-[#172033] tabular-nums">
                    {dept.doctorCount} doctor{dept.doctorCount === 1 ? '' : 's'}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Branches Section */}
      <section className="space-y-3">
        <h3 className="text-sm font-semibold text-[#172033]">Hospital Branches</h3>
        <div className="bg-white border border-[#E8EDF3] rounded-xl divide-y divide-[#E8EDF3]">
          {(session?.branches || []).map((branch) => (
            <div
              key={branch.id}
              className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
            >
              <div>
                <div className="flex items-center gap-2">
                  <p className="text-sm font-semibold text-[#172033]">{branch.name}</p>
                  {branch.isPrimary && (
                    <span className="text-[11px] font-semibold text-[#2563EB]">Primary</span>
                  )}
                </div>
                <p className="text-xs text-[#64748B] mt-0.5">{branch.address || 'Address not set'}</p>
              </div>
              <p className="text-xs font-mono text-[#64748B] tabular-nums">{branch.phone || '—'}</p>
            </div>
          ))}
        </div>
      </section>

      {showDeptModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#172033]/40">
          <form
            onSubmit={handleAddDept}
            className="bg-white border border-[#E8EDF3] rounded-2xl max-w-md w-full p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#172033]">Create Department</h3>
              <button type="button" onClick={() => setShowDeptModal(false)} className="p-1 text-[#64748B]">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#172033] mb-1">Department Name</label>
              <input
                required
                value={deptName}
                onChange={(e) => setDeptName(e.target.value)}
                placeholder="e.g., Dermatology"
                className="w-full px-3 py-2 text-xs bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#172033] mb-1">Floor / Wing</label>
              <input
                value={floorOrWing}
                onChange={(e) => setFloorOrWing(e.target.value)}
                placeholder="Second Floor · Wing B"
                className="w-full px-3 py-2 text-xs bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#172033] mb-1">Description</label>
              <textarea
                rows={2}
                value={deptDesc}
                onChange={(e) => setDeptDesc(e.target.value)}
                placeholder="Brief operational description"
                className="w-full px-3 py-2 text-xs bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowDeptModal(false)}
                className="px-4 py-2 text-xs font-medium text-[#64748B]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg"
              >
                Create
              </button>
            </div>
          </form>
        </div>
      )}

      {showBranchModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#172033]/40">
          <form
            onSubmit={handleAddBranch}
            className="bg-white border border-[#E8EDF3] rounded-2xl max-w-md w-full p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#172033]">Add Hospital Branch</h3>
              <button type="button" onClick={() => setShowBranchModal(false)} className="p-1 text-[#64748B]">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#172033] mb-1">Branch Name</label>
              <input
                required
                value={branchName}
                onChange={(e) => setBranchName(e.target.value)}
                placeholder="e.g., Wakad Satellite Clinic"
                className="w-full px-3 py-2 text-xs bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#172033] mb-1">Address</label>
              <input
                value={branchAddress}
                onChange={(e) => setBranchAddress(e.target.value)}
                placeholder="Street, Locality, City"
                className="w-full px-3 py-2 text-xs bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#172033] mb-1">Phone</label>
              <input
                value={branchPhone}
                onChange={(e) => setBranchPhone(e.target.value)}
                placeholder="+91 20 2500 1122"
                className="w-full px-3 py-2 text-xs bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowBranchModal(false)}
                className="px-4 py-2 text-xs font-medium text-[#64748B]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg"
              >
                Add Branch
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
