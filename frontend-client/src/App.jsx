import { lazy, Suspense } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import BookingPage from './pages/BookingPage';
import { BookingProvider } from './context/BookingContext';
import { AuthProvider } from './context/AuthContext';
import GlobalLoadingBar from './components/GlobalLoadingBar';
import AppErrorBoundary, { retryImport } from './components/AppErrorBoundary';
// Restul paginilor se descarcă doar când sunt deschise (pagina de rezervare pornește mai repede)
const AdminLogin = lazy(retryImport(() => import('./pages/AdminLogin')));
const AdminDashboard = lazy(retryImport(() => import('./pages/AdminDashboard')));
const AdminOrderDetail = lazy(retryImport(() => import('./pages/AdminOrderDetail')));
const DriverJobPage = lazy(retryImport(() => import('./pages/DriverJobPage')));
const DriverPortal = lazy(retryImport(() => import('./pages/DriverPortal')));
const AboutPage = lazy(retryImport(() => import('./pages/CompanyPages').then((m) => ({ default: m.AboutPage }))));
const ContactPage = lazy(retryImport(() => import('./pages/CompanyPages').then((m) => ({ default: m.ContactPage }))));
const PrivacyPolicy = lazy(retryImport(() => import('./pages/PrivacyPolicy')));
const TermsOfService = lazy(retryImport(() => import('./pages/TermsOfService')));
const AuthPage = lazy(retryImport(() => import('./pages/AuthPage')));
const AccountPage = lazy(retryImport(() => import('./pages/AccountPage')));
const AccountSettingsPage = lazy(retryImport(() => import('./pages/AccountSettingsPage')));
const ForgotPasswordPage = lazy(retryImport(() => import('./pages/PasswordResetPages').then((m) => ({ default: m.ForgotPasswordPage }))));
const ResetPasswordPage = lazy(retryImport(() => import('./pages/PasswordResetPages').then((m) => ({ default: m.ResetPasswordPage }))));
const PaymentCompletePage = lazy(retryImport(() => import('./pages/PaymentCompletePage')));
// Stiluri folosite și de pagina de rezervare (câmpuri de cont, linkuri legale) — încărcate de la început
import './pages/Account.css';
import './pages/Legal.css';
import './App.css';

function App() {
    return (
        <Router>
            <AuthProvider>
            <GlobalLoadingBar />
            <AppErrorBoundary>
            <Suspense fallback={null}>
            <Routes>
                {/* Fluxul Clientului */}
                <Route
                    path="/"
                    element={
                        <BookingProvider>
                            <BookingPage />
                        </BookingProvider>
                    }
                />

                {/* Contul clientului */}
                <Route path="/login" element={<AuthPage mode="login" />} />
                <Route path="/signup" element={<AuthPage mode="signup" />} />
                <Route path="/account" element={<AccountPage />} />
                <Route path="/account/settings" element={<AccountSettingsPage />} />
                <Route path="/forgot-password" element={<ForgotPasswordPage />} />
                <Route path="/reset-password" element={<ResetPasswordPage />} />

                {/* Pagini legale */}
                <Route path="/privacy" element={<PrivacyPolicy />} />
                <Route path="/terms" element={<TermsOfService />} />
                <Route path="/payment-complete" element={<PaymentCompletePage />} />
                <Route path="/about" element={<AboutPage />} />
                <Route path="/contact" element={<ContactPage />} />

                {/* Zona de Administrare */}
                <Route path="/job/:token" element={<DriverJobPage />} />
                <Route path="/driver" element={<DriverPortal />} />
                <Route path="/driver/login" element={<DriverPortal />} />
                {/* aceeași pagină de job, dar în interiorul aplicației instalabile (scope /driver) */}
                <Route path="/driver/job/:token" element={<DriverJobPage />} />
                <Route path="/admin" element={<Navigate to="/admin/dashboard" replace />} />
                <Route path="/admin/login" element={<AdminLogin />} />
                <Route path="/admin/dashboard" element={<AdminDashboard />} />
                <Route path="/admin/order/:id" element={<AdminOrderDetail />} />

                {/* Orice altă rută nevalidă redirecționează la pagina principală */}
                <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
            </Suspense>
            </AppErrorBoundary>
            </AuthProvider>
        </Router>
    );
}

export default App;