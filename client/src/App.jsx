import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import Layout from './components/Layout';

import LoginPage from './pages/LoginPage';
import PortalPublicoPage from './pages/PortalPublicoPage';

import SuperAdminDashboard from './pages/superadmin/SuperAdminDashboard';
import TenantsPage from './pages/superadmin/TenantsPage';
import SaasBillingPage from './pages/superadmin/SaasBillingPage';
import TenantAdminsPage from './pages/superadmin/TenantAdminsPage';
import BackupsPage from './pages/superadmin/BackupsPage';
import AuditoriaPage from './pages/superadmin/AuditoriaPage';

import DashboardPage from './pages/tenant/DashboardPage';
import TercerosPage from './pages/tenant/TercerosPage';
import PropiedadesPage from './pages/tenant/PropiedadesPage';
import SuscripcionesPage from './pages/tenant/SuscripcionesPage';
import RutasPage from './pages/tenant/RutasPage';
import LecturasPage from './pages/tenant/LecturasPage';
import FacturasPage from './pages/tenant/FacturasPage';
import RecaudosPage from './pages/tenant/RecaudosPage';
import AcuerdosNotasPage from './pages/tenant/AcuerdosNotasPage';
import MultasPage from './pages/tenant/MultasPage';
import TarifasPage from './pages/tenant/TarifasPage';
import CiclosPage from './pages/tenant/CiclosPage';
import ReunionesPage from './pages/tenant/ReunionesPage';
import ContabilidadPage from './pages/tenant/ContabilidadPage';
import ConfiguracionPage from './pages/tenant/ConfiguracionPage';
import UsuariosPage from './pages/tenant/UsuariosPage';
import SolicitudesPage from './pages/tenant/SolicitudesPage';

function PrivateRoute({ children, superAdminOnly = false }) {
  const { user, isSuperAdminMode } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  if (superAdminOnly && user.rol !== 'SUPERADMIN') return <Navigate to="/" replace />;
  if (!superAdminOnly && isSuperAdminMode) return <Navigate to="/superadmin" replace />;
  return <Layout>{children}</Layout>;
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/portal" element={<PortalPublicoPage />} />

          {/* Rutas Superadministrador */}
          <Route path="/superadmin" element={<PrivateRoute superAdminOnly><SuperAdminDashboard /></PrivateRoute>} />
          <Route path="/superadmin/clientes" element={<PrivateRoute superAdminOnly><TenantsPage /></PrivateRoute>} />
          <Route path="/superadmin/facturacion" element={<PrivateRoute superAdminOnly><SaasBillingPage /></PrivateRoute>} />
          <Route path="/superadmin/admins" element={<PrivateRoute superAdminOnly><TenantAdminsPage /></PrivateRoute>} />
          <Route path="/superadmin/backups" element={<PrivateRoute superAdminOnly><BackupsPage /></PrivateRoute>} />
          <Route path="/superadmin/auditoria" element={<PrivateRoute superAdminOnly><AuditoriaPage /></PrivateRoute>} />

          {/* Rutas Operativas de Acueducto */}
          <Route path="/" element={<PrivateRoute><DashboardPage /></PrivateRoute>} />
          <Route path="/solicitudes" element={<PrivateRoute><SolicitudesPage /></PrivateRoute>} />
          <Route path="/terceros" element={<PrivateRoute><TercerosPage /></PrivateRoute>} />
          <Route path="/propiedades" element={<PrivateRoute><PropiedadesPage /></PrivateRoute>} />
          <Route path="/suscripciones" element={<PrivateRoute><SuscripcionesPage /></PrivateRoute>} />
          <Route path="/rutas" element={<PrivateRoute><RutasPage /></PrivateRoute>} />
          <Route path="/lecturas" element={<PrivateRoute><LecturasPage /></PrivateRoute>} />
          <Route path="/facturas" element={<PrivateRoute><FacturasPage /></PrivateRoute>} />
          <Route path="/recaudos" element={<PrivateRoute><RecaudosPage /></PrivateRoute>} />
          <Route path="/acuerdos" element={<PrivateRoute><AcuerdosNotasPage /></PrivateRoute>} />
          <Route path="/multas" element={<PrivateRoute><MultasPage /></PrivateRoute>} />
          <Route path="/tarifas" element={<PrivateRoute><TarifasPage /></PrivateRoute>} />
          <Route path="/ciclos" element={<PrivateRoute><CiclosPage /></PrivateRoute>} />
          <Route path="/reuniones" element={<PrivateRoute><ReunionesPage /></PrivateRoute>} />
          <Route path="/contabilidad" element={<PrivateRoute><ContabilidadPage /></PrivateRoute>} />
          <Route path="/usuarios" element={<PrivateRoute><UsuariosPage /></PrivateRoute>} />
          <Route path="/configuracion" element={<PrivateRoute><ConfiguracionPage /></PrivateRoute>} />

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
