import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { DashboardLayout } from './components/Layout';
import { LoginPage } from './pages/LoginPage';
import { OverviewPage } from './pages/OverviewPage';
import { LiveQueuePage } from './pages/LiveQueuePage';
import { RegisterPatientPage } from './pages/RegisterPatientPage';
import { DoctorConsolePage } from './pages/DoctorConsolePage';
import { DoctorsPage } from './pages/DoctorsPage';
import { DepartmentsPage } from './pages/DepartmentsPage';
import { PatientHistoryPage } from './pages/PatientHistoryPage';
import { AnalyticsPage } from './pages/AnalyticsPage';
import { StaffManagementPage } from './pages/StaffManagementPage';
import { SettingsPage } from './pages/SettingsPage';
import { SuperAdminPage } from './pages/SuperAdminPage';
import { PatientTrackingPage } from './pages/PatientTrackingPage';

const ProtectedShell: React.FC = () => {
  const { firebaseUser, session, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
        <div className="w-full max-w-sm space-y-3 text-center">
          <div className="h-2 w-32 bg-[#E8EDF3] rounded-full mx-auto animate-pulse" />
          <p className="text-xs font-medium text-[#64748B]">Loading QueueCare workspace...</p>
        </div>
      </div>
    );
  }

  if (!firebaseUser || !session) {
    return <LoginPage />;
  }

  return (
    <DashboardLayout>
      <Routes>
        <Route path="/" element={<OverviewPage />} />
        <Route path="/live-queue" element={<LiveQueuePage />} />
        <Route path="/register" element={<RegisterPatientPage />} />
        <Route path="/doctor-console" element={<DoctorConsolePage />} />
        <Route path="/doctors" element={<DoctorsPage />} />
        <Route path="/departments" element={<DepartmentsPage />} />
        <Route path="/history" element={<PatientHistoryPage />} />
        <Route path="/analytics" element={<AnalyticsPage />} />
        <Route path="/staff" element={<StaffManagementPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        {session.profile.isSuperAdmin && (
          <Route path="/super-admin" element={<SuperAdminPage />} />
        )}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </DashboardLayout>
  );
};

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          {/* Public, unguessable patient tracking URL — never requires login */}
          <Route path="/track/:trackingSecret" element={<PatientTrackingPage />} />
          {/* Authenticated multi-tenant staff & admin SaaS workspace */}
          <Route path="/*" element={<ProtectedShell />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}
