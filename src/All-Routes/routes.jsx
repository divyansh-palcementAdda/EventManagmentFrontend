import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';

import StudentFillForm from "../pages/students/studentFillForm.jsx"

import MainLayout from '../Layouts/mainLayout';
import Dashboard from '../pages/Admin/dashboard';
import Attendees from '../pages/Admin/Attendees';
import AttendeeDetail from '../pages/Admin/Attendees/AttendeeDetail';
import Events from '../pages/Admin/Events';
import EventDetail from '../pages/Admin/eventDetail';
import AllUsers from '../pages/Admin/allUsers';
import RolesAndPermissions from '../pages/Admin/rolesAndPermissions';
import PassCategories from '../pages/Admin/PassCategories';
import WalkInAdmission from '../pages/Admin/WalkInAdmission';
import WhatsAppSettings from '../pages/Admin/WhatsAppSettings';
import CheckinApiTester from '../pages/Admin/CheckinApiTester';
import Login from '../pages/auth/login';
import CheckinScan from '../Components/CheckinScan';
import ActivatePass from '../pages/public/ActivatePass';
import PassPreview from '../pages/public/PassPreview';
import { PermissionProvider, usePermissions } from '../permissionContext/permissionContext.jsx';
// this componnet for Email 
import PassActivationEmail from "../Components/reusable/passActivationEmail.jsx"
import EventReminderEmail from "../Components/reusable/emailRemainder.jsx"

// Route guard to protect admin routes
const ProtectedRoute = ({ children }) => {
  const token = sessionStorage.getItem('accessToken');
  const { initialized, loading } = usePermissions();

  if (!token) {
    return <Navigate to="/login" replace />;
  }

  // Show loading state while permissions are being initialized
  if (!initialized || loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-green-800 mx-auto mb-4"></div>
          <p className="text-gray-600">Loading permissions...</p>
        </div>
      </div>
    );
  }

  return children;
};

const AppRoutes = () => {
  return (
    <PermissionProvider>
      <BrowserRouter>
        <Routes>
          {/* Public Attendee Activation Endpoints */}
          <Route path="/activate/:token" element={<ActivatePass />} />
          <Route path="/activate" element={<ActivatePass />} />
          <Route path="/pass/scan/:token" element={<ActivatePass />} />
          <Route path="/pass/scan" element={<ActivatePass />} />
          <Route path="/student-fill-form" element={<ActivatePass />} />
          {/* Pass email preview / test page */}
          <Route path="/pass-preview" element={<PassPreview />} />

           {/* This for Email body for backend test only frontend not use in frontend  */}
          <Route path='/email' element={<PassActivationEmail/>} />
          <Route path='/remainder' element={<EventReminderEmail/>} />

          {/* Authentication Endpoints */}
          <Route path="/login" element={<Login />} />
          <Route path="/" element={<Login />} />

          {/* Protected Admin & Dashboard Routes */}
          <Route
            path="/dashboard"
            element={
              <ProtectedRoute>
                <MainLayout>
                  <Dashboard />
                </MainLayout>
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin"
            element={
              <ProtectedRoute>
                <MainLayout>
                  <Dashboard />
                </MainLayout>
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/events"
            element={
              <ProtectedRoute>
                <MainLayout>
                  <Events />
                </MainLayout>
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/events/:eventId"
            element={
              <ProtectedRoute>
                <MainLayout>
                  <EventDetail />
                </MainLayout>
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/attendees"
            element={
              <ProtectedRoute>
                <MainLayout>
                  <Attendees />
                </MainLayout>
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/attendees/:id"
            element={
              <ProtectedRoute>
                <MainLayout>
                  <AttendeeDetail />
                </MainLayout>
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/users"
            element={
              <ProtectedRoute>
                <MainLayout>
                  <AllUsers />
                </MainLayout>
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/roles"
            element={
              <ProtectedRoute>
                <MainLayout>
                  <RolesAndPermissions />
                </MainLayout>
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/categories"
            element={
              <ProtectedRoute>
                <MainLayout>
                  <PassCategories />
                </MainLayout>
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/walkin"
            element={
              <ProtectedRoute>
                <MainLayout>
                  <WalkInAdmission />
                </MainLayout>
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/whatsapp"
            element={
              <ProtectedRoute>
                <MainLayout>
                  <WhatsAppSettings />
                </MainLayout>
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/checkin-test"
            element={
              <ProtectedRoute>
                <MainLayout>
                  <CheckinApiTester />
                </MainLayout>
              </ProtectedRoute>
            }
          />

          {/* Gatekeeper Checkin Scanner Routes */}
          <Route
            path="/admin/checkin"
            element={
              <ProtectedRoute>
                <CheckinScan />
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/checkin/:eventId"
            element={
              <ProtectedRoute>
                <CheckinScan />
              </ProtectedRoute>
            }
          />

          {/* Fallback */}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </PermissionProvider>
  );
};

export default AppRoutes;
