import { Suspense, lazy } from 'react'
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
import { DoctorVerificationPage } from './pages/DoctorVerificationPage.jsx'

const HealthHubPage = lazy(() =>
  import('./pages/HealthHubPage.jsx').then(module => ({ default: module.HealthHubPage })),
)
const PublicArticleDetailPage = lazy(() =>
  import('./pages/PublicArticleDetailPage.jsx').then(module => ({ default: module.PublicArticleDetailPage })),
)
const DoctorArticlesPage = lazy(() =>
  import('./pages/DoctorArticlesPage.jsx').then(module => ({ default: module.DoctorArticlesPage })),
)
const DoctorArticleEditorPage = lazy(() =>
  import('./pages/DoctorArticleEditorPage.jsx').then(module => ({ default: module.DoctorArticleEditorPage })),
)
const AdminArticlesPage = lazy(() =>
  import('./pages/AdminArticlesPage.jsx').then(module => ({ default: module.AdminArticlesPage })),
)

function RouteLoadingFallback() {
  return (
    <main aria-live="polite" className="grid min-h-screen place-items-center bg-[#f8f6f1] px-5">
      <div className="text-center" role="status">
        <span className="mx-auto block size-10 animate-pulse rounded-full bg-[#2c7a68]/20" />
        <p className="mt-4 text-sm font-medium text-slate-700">Loading workspace…</p>
      </div>
    </main>
  )
}

function renderLazyProtectedRoute(allowedRoles, element) {
  return (
    <ProtectedRoute allowedRoles={allowedRoles}>
      <Suspense fallback={<RouteLoadingFallback />}>{element}</Suspense>
    </ProtectedRoute>
  )
}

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
    <Routes>
      <Route path="/" element={<HomePage />} />
      <Route path="/doctors" element={<DoctorResultsPage />} />
      <Route path="/doctors/:doctorId" element={<DoctorProfilePage />} />
      <Route path="/health-hub" element={<Suspense fallback={<RouteLoadingFallback />}><HealthHubPage /></Suspense>} />
      <Route path="/health-hub/:id" element={<Suspense fallback={<RouteLoadingFallback />}><PublicArticleDetailPage /></Suspense>} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/admin/doctor-verifications" element={<ProtectedRoute allowedRoles={['admin']}><AdminDoctorVerificationsPage /></ProtectedRoute>} />
      <Route path="/admin/articles" element={renderLazyProtectedRoute(['admin'], <AdminArticlesPage />)} />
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
        path="/doctor/articles"
        element={renderLazyProtectedRoute(['doctor'], <DoctorArticlesPage />)}
      />
      <Route
        path="/doctor/articles/new"
        element={renderLazyProtectedRoute(['doctor'], <DoctorArticleEditorPage />)}
      />
      <Route
        path="/doctor/articles/:id"
        element={renderLazyProtectedRoute(['doctor'], <DoctorArticleEditorPage />)}
      />
      <Route
        path="/notifications"
        element={<ProtectedRoute allowedRoles={['patient', 'doctor', 'admin']}><NotificationsPage /></ProtectedRoute>}
      />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  )
}

export default App
