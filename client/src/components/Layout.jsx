import React, { useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import {
  Droplets, LayoutDashboard, Building2, Receipt, Users, KeyRound, DatabaseBackup,
  Home, FileCheck2, MapPin, Gauge, FileText, Wallet, Handshake, AlertTriangle,
  Sliders, RefreshCw, CalendarCheck, Calculator, Settings, LogOut, Menu, X, ArrowLeft,
  Wrench, ShieldAlert, UserCog
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';

const superAdminMenu = [
  { to: '/superadmin', label: 'Panel Global SaaS', icon: LayoutDashboard, end: true },
  { to: '/superadmin/clientes', label: 'Acueductos / Clientes', icon: Building2 },
  { to: '/superadmin/facturacion', label: 'Facturación Plataforma', icon: Receipt },
  { to: '/superadmin/admins', label: 'Administradores y Claves', icon: KeyRound },
  { to: '/superadmin/backups', label: 'Backups por Acueducto', icon: DatabaseBackup },
  { to: '/superadmin/auditoria', label: 'Auditoría Global', icon: ShieldAlert },
];

const tenantMenu = [
  { to: '/', label: 'Panel General', icon: LayoutDashboard, end: true, roles: ['TENANT_ADMIN', 'GESTOR', 'RECORREDOR', 'OPERADOR_CAJA', 'CONTADOR'] },
  { to: '/solicitudes', label: 'Solicitudes Servicio', icon: Wrench, roles: ['TENANT_ADMIN', 'GESTOR', 'RECORREDOR', 'OPERADOR_CAJA'] },
  { to: '/terceros', label: 'Terceros', icon: Users, roles: ['TENANT_ADMIN', 'GESTOR', 'OPERADOR_CAJA'] },
  { to: '/propiedades', label: 'Propiedades y Medidores', icon: Home, roles: ['TENANT_ADMIN', 'GESTOR', 'OPERADOR_CAJA'] },
  { to: '/suscripciones', label: 'Suscripciones', icon: FileCheck2, roles: ['TENANT_ADMIN', 'GESTOR', 'OPERADOR_CAJA'] },
  { to: '/rutas', label: 'Rutas de Lectura', icon: MapPin, roles: ['TENANT_ADMIN', 'GESTOR', 'RECORREDOR'] },
  { to: '/lecturas', label: 'Lecturas y Medición', icon: Gauge, roles: ['TENANT_ADMIN', 'GESTOR', 'RECORREDOR'] },
  { to: '/facturas', label: 'Facturación', icon: FileText, roles: ['TENANT_ADMIN', 'GESTOR', 'OPERADOR_CAJA'] },
  { to: '/recaudos', label: 'Recaudos y Cartera', icon: Wallet, roles: ['TENANT_ADMIN', 'GESTOR', 'OPERADOR_CAJA'] },
  { to: '/acuerdos', label: 'Acuerdos y Notas', icon: Handshake, roles: ['TENANT_ADMIN', 'GESTOR'] },
  { to: '/multas', label: 'Multas Programadas', icon: AlertTriangle, roles: ['TENANT_ADMIN', 'GESTOR'] },
  { to: '/tarifas', label: 'Conceptos y Tarifas', icon: Sliders, roles: ['TENANT_ADMIN', 'GESTOR'] },
  { to: '/ciclos', label: 'Ciclos y Períodos', icon: RefreshCw, roles: ['TENANT_ADMIN'] },
  { to: '/reuniones', label: 'Reuniones / Asambleas', icon: CalendarCheck, roles: ['TENANT_ADMIN', 'GESTOR'] },
  { to: '/contabilidad', label: 'Contabilidad PUC', icon: Calculator, roles: ['TENANT_ADMIN', 'GESTOR', 'CONTADOR'] },
  { to: '/usuarios', label: 'Usuarios y Perfiles', icon: UserCog, roles: ['TENANT_ADMIN'] },
  { to: '/configuracion', label: 'Configuración', icon: Settings, roles: ['TENANT_ADMIN'] },
];

export default function Layout({ children }) {
  const { user, logout, isSuperAdminMode, impersonatedTenant, exitTenantAsSuperAdmin } = useAuth();
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();

  const items = isSuperAdminMode
    ? superAdminMenu
    : tenantMenu.filter((item) => user?.rol === 'SUPERADMIN' || !item.roles || item.roles.includes(user?.rol));
  const activeTitle = isSuperAdminMode
    ? 'Consola Superadministrador'
    : impersonatedTenant?.nombre || user?.tenant_nombre || 'Acueducto';

  return (
    <div className="min-h-screen flex bg-slate-50">
      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-64 bg-slate-900 text-slate-100 flex flex-col transform transition-transform lg:static lg:translate-x-0 ${
          open ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-16 px-4 flex items-center justify-between border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-sky-400 to-blue-600 flex items-center justify-center shadow">
              <Droplets className="w-5 h-5 text-white" />
            </div>
            <div>
              <p className="font-bold text-sm leading-tight">MiServiciosPúblicos</p>
              <p className="text-[10px] text-sky-400 font-medium tracking-wider uppercase">
                {isSuperAdminMode ? 'SaaS Superadmin' : 'Gestión Acueducto'}
              </p>
            </div>
          </div>
          <button onClick={() => setOpen(false)} className="lg:hidden text-slate-400 hover:text-white">
            <X className="w-5 h-5" />
          </button>
        </div>

        {impersonatedTenant && (
          <div className="mx-3 mt-3 p-2.5 rounded-xl bg-amber-500/15 border border-amber-400/30">
            <p className="text-[11px] text-amber-300 font-semibold">Supervisando acueducto:</p>
            <p className="text-xs text-white font-medium truncate">{impersonatedTenant.nombre}</p>
            <button
              onClick={() => {
                exitTenantAsSuperAdmin();
                navigate('/superadmin');
              }}
              className="mt-2 w-full inline-flex items-center justify-center gap-1.5 text-xs bg-amber-500 hover:bg-amber-600 text-slate-950 font-semibold py-1 rounded-lg transition"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Volver a Superadmin
            </button>
          </div>
        )}

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
          {items.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                onClick={() => setOpen(false)}
                className={({ isActive }) =>
                  `flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition ${
                    isActive
                      ? 'bg-sky-600 text-white shadow-sm'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`
                }
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </NavLink>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-800">
          <div className="px-3 py-2 mb-2 rounded-xl bg-slate-800/70">
            <p className="text-xs font-semibold text-white truncate">{user?.nombre}</p>
            <p className="text-[11px] text-slate-400 truncate">{user?.rol}</p>
          </div>
          <button
            onClick={() => {
              logout();
              navigate('/login');
            }}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold text-rose-300 hover:bg-rose-500/15 transition"
          >
            <LogOut className="w-4 h-4" /> Cerrar Sesión
          </button>
        </div>
      </aside>

      {/* Main */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 bg-white border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button onClick={() => setOpen(true)} className="lg:hidden p-2 rounded-xl hover:bg-slate-100">
              <Menu className="w-5 h-5 text-slate-700" />
            </button>
            <h1 className="text-sm sm:text-base font-bold text-slate-800 truncate">{activeTitle}</h1>
          </div>
          <div className="flex items-center gap-3">
            <a
              href="/portal"
              target="_blank"
              rel="noreferrer"
              className="hidden sm:inline-flex items-center gap-1.5 text-xs font-semibold text-sky-700 bg-sky-50 hover:bg-sky-100 px-3 py-1.5 rounded-xl transition"
            >
              Portal Suscriptores
            </a>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-6 max-w-7xl w-full mx-auto">{children}</main>
      </div>
    </div>
  );
}
