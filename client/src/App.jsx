import { Route, Routes } from 'react-router-dom'
import { ProtectedRoute } from './components/ProtectedRoute.jsx'
import { AppointmentDetailPage } from './pages/AppointmentDetailPage.jsx'
import { AppointmentsPage } from './pages/AppointmentsPage.jsx'
import { DoctorAppointmentsPage } from './pages/DoctorAppointmentsPage.jsx'
import { DoctorAvailabilityPage } from './pages/DoctorAvailabilityPage.jsx'
import { DoctorProfilePage } from './pages/DoctorProfilePage.jsx'
import { DoctorResultsPage } from './pages/DoctorResultsPage.jsx'
import { HomePage } from './pages/HomePage.jsx'
import { LoginPage } from './pages/LoginPage.jsx'
import { NotificationsPage } from './pages/NotificationsPage.jsx'
import { RegisterPage } from './pages/RegisterPage.jsx'
import { useLanguage } from './hooks/useLanguage.js'
import { AdminDoctorVerificationsPage } from './pages/AdminDoctorVerificationsPage.jsx'
import { AdminRefundsPage } from './pages/AdminRefundsPage.jsx'
import { DoctorAccountProfilePage } from './pages/DoctorAccountProfilePage.jsx'
import { DoctorGoogleOnboardingPage } from './pages/DoctorGoogleOnboardingPage.jsx'
import { DoctorVerificationPage } from './pages/DoctorVerificationPage.jsx'
import { ForgotPasswordPage } from './pages/ForgotPasswordPage.jsx'
import { GoogleOnboardingPage } from './pages/GoogleOnboardingPage.jsx'
import { PatientProfilePage } from './pages/PatientProfilePage.jsx'
import { ResetPasswordPage } from './pages/ResetPasswordPage.jsx'
import { VerifyEmailPage } from './pages/VerifyEmailPage.jsx'
import { MedicinesPage } from './pages/MedicinesPage.jsx'
import { MedicineDetailPage } from './pages/MedicineDetailPage.jsx'
import { MarketplaceCartProvider } from './context/MarketplaceCartProvider.jsx'
import { CartPage } from './pages/CartPage.jsx'
import { CheckoutPage } from './pages/CheckoutPage.jsx'
import { MedicineOrdersPage } from './pages/MedicineOrdersPage.jsx'
import { MedicineOrderDetailPage } from './pages/MedicineOrderDetailPage.jsx'
import { AdminMedicinesPage } from './pages/AdminMedicinesPage.jsx'
import { AdminMedicineOrdersPage } from './pages/AdminMedicineOrdersPage.jsx'
import { AdminMedicineOrderDetailPage } from './pages/AdminMedicineOrderDetailPage.jsx'
import { PrescriptionAutoSync } from './components/PrescriptionAutoSync.jsx'

function NotFoundPage() {
  const { t } = useLanguage()
  return (
    <main className="grid min-h-screen place-items-center bg-slate-50 px-6 text-center">
      <div>
        <p className="text-sm font-semibold uppercase tracking-[0.14em] text-blue-700">MedReach</p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight text-slate-950">{t('notFound.title')}</h1>
        <p className="mt-3 text-slate-600">{t('notFound.copy')}</p>
        <a
          className="mt-7 inline-flex min-h-11 items-center justify-center rounded-lg bg-blue-700 px-5 font-semibold text-white hover:bg-blue-800"
          href="/"
        >
          {t('notFound.back')}
        </a>
      </div>
    </main>
  )
}

function App() {
  return (
    <MarketplaceCartProvider><PrescriptionAutoSync/><Routes>
      <Route path="/admin/medicines" element={<ProtectedRoute allowedRoles={['admin']}><AdminMedicinesPage /></ProtectedRoute>} />
      <Route path="/admin/medicine-orders" element={<ProtectedRoute allowedRoles={['admin']}><AdminMedicineOrdersPage /></ProtectedRoute>} />
      <Route path="/admin/medicine-orders/:orderId" element={<ProtectedRoute allowedRoles={['admin']}><AdminMedicineOrderDetailPage /></ProtectedRoute>} />
      <Route path="/cart" element={<ProtectedRoute allowedRoles={['patient']}><CartPage /></ProtectedRoute>} />
      <Route path="/checkout" element={<ProtectedRoute allowedRoles={['patient']}><CheckoutPage /></ProtectedRoute>} />
      <Route path="/orders" element={<ProtectedRoute allowedRoles={['patient']}><MedicineOrdersPage /></ProtectedRoute>} />
      <Route path="/orders/:orderId" element={<ProtectedRoute allowedRoles={['patient']}><MedicineOrderDetailPage /></ProtectedRoute>} />
      <Route path="/medicines" element={<ProtectedRoute allowedRoles={['patient','doctor','admin']}><MedicinesPage /></ProtectedRoute>} />
      <Route path="/medicines/:medicineId" element={<ProtectedRoute allowedRoles={['patient','doctor','admin']}><MedicineDetailPage /></ProtectedRoute>} />
      <Route path="/" element={<HomePage />} />
      <Route path="/doctors" element={<DoctorResultsPage />} />
      <Route path="/doctors/:doctorId" element={<DoctorProfilePage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/verify-email" element={<VerifyEmailPage />} />
      <Route
        path="/google/onboarding"
        element={<ProtectedRoute allowedRoles={['patient']} allowIncompleteOnboarding><GoogleOnboardingPage /></ProtectedRoute>}
      />
      <Route
        path="/doctor/google/onboarding"
        element={<ProtectedRoute allowedRoles={['doctor']} allowIncompleteOnboarding><DoctorGoogleOnboardingPage /></ProtectedRoute>}
      />
      <Route path="/admin/doctor-verifications" element={<ProtectedRoute allowedRoles={['admin']}><AdminDoctorVerificationsPage /></ProtectedRoute>} />
      <Route path="/admin/refunds" element={<ProtectedRoute allowedRoles={['admin']}><AdminRefundsPage /></ProtectedRoute>} />
      <Route path="/doctor/verification" element={<ProtectedRoute allowedRoles={['doctor']}><DoctorVerificationPage /></ProtectedRoute>} />
      <Route
        path="/appointments"
        element={<ProtectedRoute allowedRoles={['patient']}><AppointmentsPage /></ProtectedRoute>}
      />
      <Route
        path="/appointments/:appointmentId"
        element={<ProtectedRoute allowedRoles={['patient', 'doctor']}><AppointmentDetailPage /></ProtectedRoute>}
      />
      <Route
        path="/doctor/appointments"
        element={<ProtectedRoute allowedRoles={['doctor']}><DoctorAppointmentsPage /></ProtectedRoute>}
      />
      <Route
        path="/doctor/availability"
        element={<ProtectedRoute allowedRoles={['doctor']}><DoctorAvailabilityPage /></ProtectedRoute>}
      />
      <Route
        path="/profile"
        element={<ProtectedRoute allowedRoles={['patient']}><PatientProfilePage /></ProtectedRoute>}
      />
      <Route
        path="/doctor/profile"
        element={<ProtectedRoute allowedRoles={['doctor']}><DoctorAccountProfilePage /></ProtectedRoute>}
      />
      <Route
        path="/notifications"
        element={<ProtectedRoute allowedRoles={['patient', 'doctor', 'admin']}><NotificationsPage /></ProtectedRoute>}
      />
      <Route path="*" element={<NotFoundPage />} />
    </Routes></MarketplaceCartProvider>
  )
}

export default App
