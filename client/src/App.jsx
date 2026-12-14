import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth, PLATFORM_ROLES } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import Layout from './components/Layout';

import LoginPage from './pages/LoginPage';
import PortalPublicoPage from './pages/PortalPublicoPage';
import RegistroAcueductoPage from './pages/RegistroAcueductoPage';
import AyudaPage from './pages/AyudaPage';

import SuperAdminDashboard from './pages/superadmin/SuperAdminDashboard';
import TenantsPage from './pages/superadmin/TenantsPage';
import SaasBillingPage from './pages/superadmin/SaasBillingPage';
import TenantAdminsPage from './pages/superadmin/TenantAdminsPage';
import BackupsPage from './pages/superadmin/BackupsPage';
import AuditoriaPage from './pages/superadmin/AuditoriaPage';
import SuperAdminStaffPage from './pages/superadmin/SuperAdminStaffPage';
import SaasNotificacionesPage from './pages/superadmin/SaasNotificacionesPage';
import SolicitudesTrialPage from './pages/superadmin/SolicitudesTrialPage';
import ConfigCorreoSeguridadPage from './pages/superadmin/ConfigCorreoSeguridadPage';

import DashboardPage from './pages/tenant/DashboardPage';
import TercerosPage from './pages/tenant/TercerosPage';
import PropiedadesPage from './pages/tenant/PropiedadesPage';
import SuscripcionesPage from './pages/tenant/SuscripcionesPage';
import LecturasPage from './pages/tenant/LecturasPage';
import FacturasPage from './pages/tenant/FacturasPage';
import RecaudosPage from './pages/tenant/RecaudosPage';
import AcuerdosNotasPage from './pages/tenant/AcuerdosNotasPage';
import ReunionesPage from './pages/tenant/ReunionesPage';
import ContabilidadPage from './pages/tenant/ContabilidadPage';
import ConfiguracionPage from './pages/tenant/ConfiguracionPage';
import SolicitudesPage from './pages/tenant/SolicitudesPage';
import MapaLecturasPage from './pages/tenant/MapaLecturasPage';

function PrivateRoute({ children, superAdminOnly = false, allowedPlatformRoles = null }) {
  const { user, isSuperAdminMode, isPlatformUser } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  if (superAdminOnly) {
    if (!isPlatformUser) return <Navigate to="/" replace />;
    if (allowedPlatformRoles && !allowedPlatformRoles.includes(user.rol)) {
      return <Navigate to="/superadmin" replace />;
    }
  }
  if (!superAdminOnly && isSuperAdminMode) return <Navigate to="/superadmin" replace />;
  return <Layout>{children}</Layout>;
}

function HelpRoute() {
  const { user } = useAuth();
  if (user) {
    return (
      <Layout>
        <AyudaPage />
      </Layout>
    );
  }
  return <AyudaPage standalone />;
}

export default function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/portal" element={<PortalPublicoPage />} />
          <Route path="/registro" element={<RegistroAcueductoPage />} />
          <Route path="/ayuda" element={<HelpRoute />} />

          {/* Rutas Superadministrador */}
          <Route path="/superadmin" element={<PrivateRoute superAdminOnly allowedPlatformRoles={PLATFORM_ROLES}><SuperAdminDashboard /></PrivateRoute>} />
          <Route path="/superadmin/solicitudes-trial" element={<PrivateRoute superAdminOnly allowedPlatformRoles={['SUPERADMIN', 'SUPERADMIN_GESTOR']}><SolicitudesTrialPage /></PrivateRoute>} />
          <Route path="/superadmin/clientes" element={<PrivateRoute superAdminOnly allowedPlatformRoles={PLATFORM_ROLES}><TenantsPage /></PrivateRoute>} />
          <Route path="/superadmin/facturacion" element={<PrivateRoute superAdminOnly allowedPlatformRoles={PLATFORM_ROLES}><SaasBillingPage /></PrivateRoute>} />
          <Route path="/superadmin/notificaciones" element={<PrivateRoute superAdminOnly allowedPlatformRoles={PLATFORM_ROLES}><SaasNotificacionesPage /></PrivateRoute>} />
          <Route path="/superadmin/admins" element={<PrivateRoute superAdminOnly allowedPlatformRoles={['SUPERADMIN']}><TenantAdminsPage /></PrivateRoute>} />
          <Route path="/superadmin/equipo" element={<PrivateRoute superAdminOnly allowedPlatformRoles={['SUPERADMIN']}><SuperAdminStaffPage /></PrivateRoute>} />
          <Route path="/superadmin/backups" element={<PrivateRoute superAdminOnly allowedPlatformRoles={['SUPERADMIN']}><BackupsPage /></PrivateRoute>} />
          <Route path="/superadmin/correo-seguridad" element={<PrivateRoute superAdminOnly allowedPlatformRoles={['SUPERADMIN']}><ConfigCorreoSeguridadPage /></PrivateRoute>} />
          <Route path="/superadmin/auditoria" element={<PrivateRoute superAdminOnly allowedPlatformRoles={['SUPERADMIN']}><AuditoriaPage /></PrivateRoute>} />

          {/* Rutas Operativas de Acueducto */}
          <Route path="/" element={<PrivateRoute><DashboardPage /></PrivateRoute>} />
          <Route path="/solicitudes" element={<PrivateRoute><SolicitudesPage /></PrivateRoute>} />
          <Route path="/terceros" element={<PrivateRoute><TercerosPage /></PrivateRoute>} />
          <Route path="/propiedades" element={<PrivateRoute><PropiedadesPage /></PrivateRoute>} />
          <Route path="/suscripciones" element={<PrivateRoute><SuscripcionesPage /></PrivateRoute>} />
          <Route path="/rutas" element={<PrivateRoute><ConfiguracionPage defaultTab="rutas" /></PrivateRoute>} />
          <Route path="/lecturas" element={<PrivateRoute><LecturasPage /></PrivateRoute>} />
          <Route path="/mapa" element={<PrivateRoute><MapaLecturasPage /></PrivateRoute>} />
          <Route path="/facturas" element={<PrivateRoute><FacturasPage /></PrivateRoute>} />
          <Route path="/recaudos" element={<PrivateRoute><RecaudosPage /></PrivateRoute>} />
          <Route path="/acuerdos" element={<PrivateRoute><AcuerdosNotasPage /></PrivateRoute>} />
          <Route path="/multas" element={<PrivateRoute><ConfiguracionPage defaultTab="multas" /></PrivateRoute>} />
          <Route path="/estratos" element={<PrivateRoute><ConfiguracionPage defaultTab="estratos" /></PrivateRoute>} />
          <Route path="/tarifas" element={<PrivateRoute><ConfiguracionPage defaultTab="tarifas" /></PrivateRoute>} />
          <Route path="/ciclos" element={<PrivateRoute><ConfiguracionPage defaultTab="ciclos" /></PrivateRoute>} />
          <Route path="/reuniones" element={<PrivateRoute><ReunionesPage /></PrivateRoute>} />
          <Route path="/contabilidad" element={<PrivateRoute><ContabilidadPage /></PrivateRoute>} />
          <Route path="/usuarios" element={<PrivateRoute><ConfiguracionPage defaultTab="usuarios" /></PrivateRoute>} />
          <Route path="/configuracion" element={<PrivateRoute><ConfiguracionPage /></PrivateRoute>} />

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </ToastProvider>
  );
}
