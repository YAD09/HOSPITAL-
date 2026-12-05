import React, { useCallback, useEffect, useState } from 'react';
import { Calendar, Plus, Trash2, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

interface DoctorScheduleItem {
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  maxTokens: number;
  isActive: boolean;
}

interface DoctorRecord {
  id: string;
  fullName: string;
  specialization: string;
  qualification: string;
  roomNumber: string;
  tokenPrefix: string;
  avgConsultationMinutes: number;
  availabilityStatus: string;
  isActive: boolean;
  departmentId: string | null;
  departmentName: string;
  branchName: string;
  completedToday: number;
  waitingToday: number;
  schedules: DoctorScheduleItem[];
}

interface DepartmentItem {
  id: string;
  name: string;
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const DoctorsPage: React.FC = () => {
  const { apiFetch, activeOrgId, session } = useAuth();
  const [doctors, setDoctors] = useState<DoctorRecord[]>([]);
  const [departments, setDepartments] = useState<DepartmentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);

  // Add form state
  const [fullName, setFullName] = useState('');
  const [specialization, setSpecialization] = useState('');
  const [qualification, setQualification] = useState('MBBS, MD');
  const [departmentId, setDepartmentId] = useState('');
  const [roomNumber, setRoomNumber] = useState('Cabin 105');
  const [tokenPrefix, setTokenPrefix] = useState('QC');
  const [avgMinutes, setAvgMinutes] = useState(10);

  // Schedule modal
  const [scheduleDoctor, setScheduleDoctor] = useState<DoctorRecord | null>(null);
  const [scheduleDraft, setScheduleDraft] = useState<DoctorScheduleItem[]>([]);

  const loadData = useCallback(async () => {
    if (!activeOrgId) return;
    try {
      setError(null);
      const [docs, depts] = await Promise.all([
        apiFetch<DoctorRecord[]>('/api/doctors'),
        apiFetch<DepartmentItem[]>('/api/departments'),
      ]);
      setDoctors(docs);
      setDepartments(depts);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load doctors');
    } finally {
      setLoading(false);
    }
  }, [apiFetch, activeOrgId]);

  useEffect(() => {
    setLoading(true);
    loadData();
  }, [loadData]);

  const canManage =
    session?.activeRole === 'hospital_admin' || session?.activeRole === 'super_admin';

  const handleAddDoctor = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch('/api/doctors', {
        method: 'POST',
        body: JSON.stringify({
          fullName,
          specialization,
          qualification,
          departmentId: departmentId || null,
          roomNumber,
          tokenPrefix,
          avgConsultationMinutes: Number(avgMinutes),
        }),
      });
      setShowAdd(false);
      setFullName('');
      setSpecialization('');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add doctor');
    }
  };

  const handleDeactivate = async (id: string) => {
    setError(null);
    try {
      await apiFetch(`/api/doctors/${id}`, { method: 'DELETE' });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove doctor');
    }
  };

  const openScheduleModal = (doc: DoctorRecord) => {
    const draft: DoctorScheduleItem[] = DAY_NAMES.map((_, day) => {
      const existing = doc.schedules.find((s) => s.dayOfWeek === day);
      return (
        existing || {
          dayOfWeek: day,
          startTime: '09:30',
          endTime: '18:00',
          maxTokens: 50,
          isActive: day !== 0,
        }
      );
    });
    setScheduleDraft(draft);
    setScheduleDoctor(doc);
  };

  const saveSchedule = async () => {
    if (!scheduleDoctor) return;
    setError(null);
    try {
      await apiFetch(`/api/doctors/${scheduleDoctor.id}/schedules`, {
        method: 'PUT',
        body: JSON.stringify({ schedules: scheduleDraft }),
      });
      setScheduleDoctor(null);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save schedule');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-[#172033]">Doctors &amp; Schedules</h2>
          <p className="mt-1 text-sm text-[#64748B]">
            Each active doctor runs an independent queue with configurable consultation timing.
          </p>
        </div>
        {canManage && (
          <button
            type="button"
            onClick={() => setShowAdd(true)}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Doctor
          </button>
        )}
      </div>

      {error && (
        <div className="p-3.5 rounded-xl border border-[#DC5454]/35 bg-white text-xs text-[#B91C1C]">
          {error}
        </div>
      )}

      <div className="bg-white border border-[#E8EDF3] rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E8EDF3] bg-[#F8FAFC] text-[11px] font-semibold text-[#64748B]">
                <th className="py-3 px-5">Doctor</th>
                <th className="py-3 px-4">Department &amp; Cabin</th>
                <th className="py-3 px-4">Token Format</th>
                <th className="py-3 px-4 text-right">Avg Pace</th>
                <th className="py-3 px-4 text-right">Today</th>
                <th className="py-3 px-4">Availability</th>
                <th className="py-3 px-5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E8EDF3] text-sm">
              {loading && doctors.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-xs text-[#64748B]">
                    Loading doctors...
                  </td>
                </tr>
              )}
              {doctors
                .filter((d) => d.isActive)
                .map((doc) => (
                  <tr key={doc.id} className="hover:bg-[#F8FAFC]">
                    <td className="py-3.5 px-5">
                      <p className="font-semibold text-[#172033] text-[13.5px]">{doc.fullName}</p>
                      <p className="text-xs text-[#64748B]">
                        {doc.specialization} · {doc.qualification}
                      </p>
                    </td>
                    <td className="py-3.5 px-4 text-xs text-[#172033]">
                      <p className="font-medium">{doc.departmentName}</p>
                      <p className="text-[#64748B] mt-0.5">{doc.roomNumber}</p>
                    </td>
                    <td className="py-3.5 px-4 font-mono text-xs font-semibold text-[#172033]">
                      {doc.tokenPrefix}-001
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-xs text-[#172033]">
                      {doc.avgConsultationMinutes} min
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-xs text-[#64748B]">
                      {doc.waitingToday} waiting · {doc.completedToday} done
                    </td>
                    <td className="py-3.5 px-4 text-xs">
                      <span
                        className={
                          doc.availabilityStatus === 'available'
                            ? 'text-[#16A36A] font-semibold'
                            : doc.availabilityStatus === 'on_break'
                              ? 'text-[#B45309] font-medium'
                              : 'text-[#64748B]'
                        }
                      >
                        {doc.availabilityStatus.replace('_', ' ')}
                      </span>
                    </td>
                    <td className="py-3.5 px-5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openScheduleModal(doc)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#172033] bg-white border border-[#E8EDF3] hover:border-[#2563EB] hover:text-[#2563EB] rounded-lg"
                        >
                          <Calendar className="w-3.5 h-3.5" />
                          Schedule
                        </button>
                        {canManage && (
                          <button
                            type="button"
                            onClick={() => handleDeactivate(doc.id)}
                            className="p-1.5 text-[#64748B] hover:text-[#DC5454] rounded-lg"
                            title="Remove doctor"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add Doctor Modal */}
      {showAdd && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#172033]/40">
          <form
            onSubmit={handleAddDoctor}
            className="bg-white border border-[#E8EDF3] rounded-2xl max-w-lg w-full p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#172033]">Add Doctor</h3>
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="p-1 text-[#64748B] hover:text-[#172033]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-medium text-[#172033] mb-1">Full Name</label>
                <input
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Dr. Kavita Shah"
                  className="w-full px-3 py-2 text-xs bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#172033] mb-1">
                  Specialization
                </label>
                <input
                  required
                  value={specialization}
                  onChange={(e) => setSpecialization(e.target.value)}
                  placeholder="Dermatologist"
                  className="w-full px-3 py-2 text-xs bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#172033] mb-1">
                  Qualification
                </label>
                <input
                  value={qualification}
                  onChange={(e) => setQualification(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#172033] mb-1">Department</label>
                <select
                  value={departmentId}
                  onChange={(e) => setDepartmentId(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg"
                >
                  <option value="">General / Unassigned</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#172033] mb-1">Cabin / Room</label>
                <input
                  value={roomNumber}
                  onChange={(e) => setRoomNumber(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-medium text-[#172033] mb-1">Prefix</label>
                  <input
                    maxLength={4}
                    value={tokenPrefix}
                    onChange={(e) => setTokenPrefix(e.target.value.toUpperCase())}
                    className="w-full px-3 py-2 text-xs font-mono bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#172033] mb-1">Avg Mins</label>
                  <input
                    type="number"
                    min={3}
                    max={60}
                    value={avgMinutes}
                    onChange={(e) => setAvgMinutes(Number(e.target.value))}
                    className="w-full px-3 py-2 text-xs font-mono bg-[#F8FAFC] border border-[#E8EDF3] rounded-lg"
                  />
                </div>
              </div>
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
                Save Doctor
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Weekly Schedule Editor Modal */}
      {scheduleDoctor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#172033]/40">
          <div className="bg-white border border-[#E8EDF3] rounded-2xl max-w-xl w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-[#172033]">
                  Consultation Schedule — {scheduleDoctor.fullName}
                </h3>
                <p className="text-xs text-[#64748B] mt-0.5">
                  Configure daily OPD hours and token capacity
                </p>
              </div>
              <button
                type="button"
                onClick={() => setScheduleDoctor(null)}
                className="p-1 text-[#64748B]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="divide-y divide-[#E8EDF3] border border-[#E8EDF3] rounded-xl overflow-hidden">
              {scheduleDraft.map((item, idx) => (
                <div
                  key={item.dayOfWeek}
                  className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 bg-white text-xs"
                >
                  <label className="inline-flex items-center gap-2 w-20 font-semibold text-[#172033]">
                    <input
                      type="checkbox"
                      checked={item.isActive}
                      onChange={(e) => {
                        const copy = [...scheduleDraft];
                        copy[idx] = { ...item, isActive: e.target.checked };
                        setScheduleDraft(copy);
                      }}
                    />
                    {DAY_NAMES[item.dayOfWeek]}
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="time"
                      disabled={!item.isActive}
                      value={item.startTime}
                      onChange={(e) => {
                        const copy = [...scheduleDraft];
                        copy[idx] = { ...item, startTime: e.target.value };
                        setScheduleDraft(copy);
                      }}
                      className="px-2 py-1 border border-[#E8EDF3] rounded bg-[#F8FAFC] font-mono disabled:opacity-40"
                    />
                    <span className="text-[#64748B]">to</span>
                    <input
                      type="time"
                      disabled={!item.isActive}
                      value={item.endTime}
                      onChange={(e) => {
                        const copy = [...scheduleDraft];
                        copy[idx] = { ...item, endTime: e.target.value };
                        setScheduleDraft(copy);
                      }}
                      className="px-2 py-1 border border-[#E8EDF3] rounded bg-[#F8FAFC] font-mono disabled:opacity-40"
                    />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[#64748B]">Max</span>
                    <input
                      type="number"
                      min={5}
                      max={250}
                      disabled={!item.isActive}
                      value={item.maxTokens}
                      onChange={(e) => {
                        const copy = [...scheduleDraft];
                        copy[idx] = { ...item, maxTokens: Number(e.target.value) };
                        setScheduleDraft(copy);
                      }}
                      className="w-16 px-2 py-1 border border-[#E8EDF3] rounded bg-[#F8FAFC] font-mono text-right disabled:opacity-40"
                    />
                  </div>
                </div>
              ))}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setScheduleDoctor(null)}
                className="px-4 py-2 text-xs font-medium text-[#64748B]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={saveSchedule}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg"
              >
                Save Schedule
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
