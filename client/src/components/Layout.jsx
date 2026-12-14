import React, { useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import {
  Droplets, LayoutDashboard, Building2, Receipt, Users, KeyRound, DatabaseBackup,
  Home, FileCheck2, Gauge, FileText, Wallet, Handshake, MapPin,
  CalendarCheck, Calculator, Settings, LogOut, Menu, X, ArrowLeft,
  Wrench, ShieldAlert, UserCog, Bell, HelpCircle, ClipboardCheck, Clock, Mail, CheckCircle2, AlertCircle, Smartphone
} from 'lucide-react';
import { useAuth, PLATFORM_ROLES, PLATFORM_ROLE_LABELS } from '../context/AuthContext';
import { apiFetch, apiDownload } from '../api/client';
import PasswordInput from './PasswordInput';

const superAdminMenu = [
  { to: '/superadmin', label: 'Panel Global SaaS', icon: LayoutDashboard, end: true, roles: PLATFORM_ROLES },
  { to: '/superadmin/solicitudes-trial', label: 'Solicitudes Trial 30d', icon: ClipboardCheck, roles: ['SUPERADMIN', 'SUPERADMIN_GESTOR'] },
  { to: '/superadmin/clientes', label: 'Acueductos / Clientes', icon: Building2, roles: PLATFORM_ROLES },
  { to: '/superadmin/facturacion', label: 'Facturación Plataforma', icon: Receipt, roles: PLATFORM_ROLES },
  { to: '/superadmin/notificaciones', label: 'Notificaciones SaaS', icon: Bell, roles: PLATFORM_ROLES },
  { to: '/superadmin/admins', label: 'Administradores Acueductos', icon: KeyRound, roles: ['SUPERADMIN'] },
  { to: '/superadmin/equipo', label: 'Equipo Superadmin', icon: UserCog, roles: ['SUPERADMIN'] },
  { to: '/superadmin/backups', label: 'Backups por Acueducto', icon: DatabaseBackup, roles: ['SUPERADMIN'] },
  { to: '/superadmin/correo-seguridad', label: 'Correo SMTP y Seguridad', icon: Mail, roles: ['SUPERADMIN'] },
  { to: '/superadmin/auditoria', label: 'Auditoría Global', icon: ShieldAlert, roles: ['SUPERADMIN'] },
];

const tenantMenu = [
  { to: '/', label: 'Panel General', icon: LayoutDashboard, end: true, roles: ['TENANT_ADMIN', 'GESTOR', 'RECORREDOR', 'OPERADOR_CAJA', 'CONTADOR'] },
  { to: '/solicitudes', label: 'Solicitudes Servicio', icon: Wrench, roles: ['TENANT_ADMIN', 'GESTOR', 'RECORREDOR', 'OPERADOR_CAJA'] },
  { to: '/terceros', label: 'Terceros', icon: Users, roles: ['TENANT_ADMIN', 'GESTOR', 'OPERADOR_CAJA'] },
  { to: '/propiedades', label: 'Propiedades y Medidores', icon: Home, roles: ['TENANT_ADMIN', 'GESTOR', 'OPERADOR_CAJA'] },
  { to: '/suscripciones', label: 'Suscripciones', icon: FileCheck2, roles: ['TENANT_ADMIN', 'GESTOR', 'OPERADOR_CAJA'] },
  { to: '/lecturas', label: 'Lecturas y Medición', icon: Gauge, roles: ['TENANT_ADMIN', 'GESTOR', 'RECORREDOR'] },
  { to: '/mapa', label: 'Mapa GPS y Rutas', icon: MapPin, roles: ['TENANT_ADMIN', 'GESTOR', 'RECORREDOR'] },
  { to: '/facturas', label: 'Facturación', icon: FileText, roles: ['TENANT_ADMIN', 'GESTOR', 'OPERADOR_CAJA'] },
  { to: '/recaudos', label: 'Recaudos y Cartera', icon: Wallet, roles: ['TENANT_ADMIN', 'GESTOR', 'OPERADOR_CAJA'] },
  { to: '/acuerdos', label: 'Acuerdos y Notas', icon: Handshake, roles: ['TENANT_ADMIN', 'GESTOR'] },
  { to: '/reuniones', label: 'Reuniones / Asambleas', icon: CalendarCheck, roles: ['TENANT_ADMIN', 'GESTOR'] },
  { to: '/contabilidad', label: 'Contabilidad PUC', icon: Calculator, roles: ['TENANT_ADMIN', 'GESTOR', 'CONTADOR'] },
  { to: '/configuracion', label: 'Configuración', icon: Settings, roles: ['TENANT_ADMIN', 'GESTOR'] },
];

export default function Layout({ children }) {
  const { user, logout, completeLoginWithToken, isSuperAdminMode, impersonatedTenant, exitTenantAsSuperAdmin, idleSecondsLeft, keepSessionAlive } = useAuth();
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const currentYear = new Date().getFullYear();

  // Modal cambio de contraseña con validación por correo
  const [pwdModalOpen, setPwdModalOpen] = useState(false);
  const [pwdCodeSent, setPwdCodeSent] = useState(false);
  const [pwdMaskedEmail, setPwdMaskedEmail] = useState('');
  const [pwdOtp, setPwdOtp] = useState('');
  const [pwdNew, setPwdNew] = useState('');
  const [pwdConfirm, setPwdConfirm] = useState('');
  const [pwdBusy, setPwdBusy] = useState(false);
  const [pwdErr, setPwdErr] = useState('');
  const [pwdMsg, setPwdMsg] = useState('');
  const [apkDownloading, setApkDownloading] = useState(false);

  async function descargarApkAutenticado() {
    setApkDownloading(true);
    try {
      await apiDownload('/auth/apk/download', 'MiServiciosPublicos-v2.1.apk');
    } catch (e) {
      alert(e.message);
    } finally {
      setApkDownloading(false);
    }
  }

  function openPwdModal() {
    setPwdModalOpen(true);
    setPwdCodeSent(false);
    setPwdMaskedEmail('');
    setPwdOtp('');
    setPwdNew('');
    setPwdConfirm('');
    setPwdErr('');
    setPwdMsg('');
  }

  async function solicitarCodigoModal() {
    setPwdBusy(true);
    setPwdErr('');
    setPwdMsg('');
    try {
      const res = await apiFetch('/auth/solicitar-codigo-clave', {
        method: 'POST',
        body: { proposito: 'CAMBIO_CLAVE_VOLUNTARIO' },
      });
      setPwdCodeSent(true);
      setPwdMaskedEmail(res.email_masked || '');
      setPwdMsg(res.message || 'Código enviado a tu correo.');
    } catch (e) {
      setPwdErr(e.message);
    } finally {
      setPwdBusy(false);
    }
  }

  async function confirmarCambioModal(e) {
    e.preventDefault();
    setPwdErr('');
    setPwdMsg('');
    if (pwdNew.length < 8) return setPwdErr('La nueva contraseña debe tener al menos 8 caracteres.');
    if (pwdNew !== pwdConfirm) return setPwdErr('Las contraseñas no coinciden.');
    if (pwdOtp.trim().length !== 6) return setPwdErr('Ingresa el código de 6 dígitos enviado a tu correo.');

    setPwdBusy(true);
    try {
      const res = await apiFetch('/auth/confirmar-cambio-clave', {
        method: 'POST',
        body: { codigo: pwdOtp.trim(), newPassword: pwdNew },
      });
      completeLoginWithToken(res.token, res.user);
      setPwdMsg('Contraseña actualizada y confirmada por correo.');
      setTimeout(() => setPwdModalOpen(false), 1200);
    } catch (err) {
      setPwdErr(err.message);
    } finally {
      setPwdBusy(false);
    }
  }

  function formatCountdown(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  const items = isSuperAdminMode
    ? superAdminMenu.filter((item) => !item.roles || item.roles.includes(user?.rol))
    : tenantMenu.filter((item) => user?.rol === 'SUPERADMIN' || !item.roles || item.roles.includes(user?.rol));
  const activeTitle = isSuperAdminMode
    ? 'Consola Superadministrador'
    : impersonatedTenant?.nombre || user?.tenant_nombre || 'Acueducto';

  return (
    <div className="min-h-screen flex bg-slate-50">
      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-64 bg-slate-900 text-slate-100 flex flex-col transform transition-transform lg:sticky lg:top-0 lg:h-screen shrink-0 lg:translate-x-0 ${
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

        <nav className="flex-1 min-h-0 overflow-y-auto px-3 py-4 space-y-1">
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
            <p className="text-[11px] text-slate-400 truncate">{PLATFORM_ROLE_LABELS[user?.rol] || user?.rol}</p>
          </div>
          <button
            onClick={openPwdModal}
            className="w-full mb-1.5 flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold text-sky-200 hover:bg-slate-800 transition"
          >
            <KeyRound className="w-3.5 h-3.5" /> Cambiar Contraseña
          </button>
          <button
            onClick={() => {
              logout();
              navigate('/login');
            }}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold text-rose-300 hover:bg-rose-500/15 transition"
          >
            <LogOut className="w-4 h-4" /> Cerrar Sesión
          </button>
          <div className="mt-2 pt-2 border-t border-slate-800/80 text-center text-[10px] text-slate-400 leading-tight">
            <p className="font-semibold text-slate-300">Appfuture Group {currentYear}</p>
            <a href="mailto:support@appfuture.net" className="text-sky-400 hover:underline">
              support@appfuture.net
            </a>
          </div>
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
          <div className="flex items-center gap-2 sm:gap-3">
            <button
              type="button"
              disabled={apkDownloading}
              onClick={descargarApkAutenticado}
              className="hidden md:inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-3 py-1.5 rounded-xl transition"
              title="Descargar App Móvil Android v2.1 (uso en campo)"
            >
              <Smartphone className="w-4 h-4" /> {apkDownloading ? 'Descargando APK...' : 'App Android (.APK)'}
            </button>
            <NavLink
              to="/ayuda"
              className={({ isActive }) =>
                `inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-xl transition ${
                  isActive
                    ? 'bg-amber-500 text-white shadow-sm'
                    : 'text-amber-700 bg-amber-50 hover:bg-amber-100'
                }`
              }
            >
              <HelpCircle className="w-4 h-4" /> Ayuda
            </NavLink>
            <a
              href="/portal"
              target="_blank"
              rel="noreferrer"
              className="hidden sm:inline-flex items-center gap-1.5 text-xs font-semibold text-sky-700 bg-sky-50 hover:bg-sky-100 px-3 py-1.5 rounded-xl transition"
            >
              Portal Suscriptores
            </a>
            <button
              type="button"
              onClick={openPwdModal}
              className="hidden xl:inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 px-2.5 py-1.5 rounded-xl transition"
              title="Cambiar contraseña"
            >
              <KeyRound className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                logout();
                navigate('/login');
              }}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 px-2.5 sm:px-3 py-1.5 rounded-xl transition"
              title="Cerrar Sesión"
            >
              <LogOut className="w-3.5 h-3.5" /> <span className="hidden sm:inline">Cerrar Sesión</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-6 max-w-7xl w-full mx-auto">{children}</main>
      </div>

      {idleSecondsLeft !== null && (
        <div className="fixed bottom-4 right-4 z-50 max-w-sm bg-amber-50 border-2 border-amber-400 shadow-2xl rounded-2xl p-4 flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0">
            <Clock className="w-5 h-5" />
          </div>
          <div className="flex-1">
            <p className="text-xs font-bold text-amber-900">Sesión próxima a cerrarse</p>
            <p className="text-xs text-amber-800 mt-0.5">
              Tu sesión se cerrará por inactividad en <span className="font-mono font-bold">{formatCountdown(idleSecondsLeft)}</span>.
            </p>
            <button
              onClick={keepSessionAlive}
              className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold transition"
            >
              Seguir conectado
            </button>
          </div>
        </div>
      )}

      {pwdModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                <KeyRound className="w-5 h-5 text-sky-600" /> Cambiar Contraseña (Validación por Correo)
              </h3>
              <button onClick={() => setPwdModalOpen(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Por seguridad, enviaremos un código de 6 dígitos a tu correo registrado antes de aplicar el cambio.
            </p>

            {pwdMsg && (
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" /> <span>{pwdMsg}</span>
              </div>
            )}
            {pwdErr && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" /> <span>{pwdErr}</span>
              </div>
            )}

            <button
              type="button"
              disabled={pwdBusy}
              onClick={solicitarCodigoModal}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-sky-50 hover:bg-sky-100 text-sky-800 border border-sky-200 text-xs font-bold transition"
            >
              <Mail className="w-4 h-4" />
              {pwdBusy
                ? 'Enviando...'
                : pwdCodeSent
                ? `Reenviar código a ${pwdMaskedEmail || 'mi correo'}`
                : 'Enviar código de verificación a mi correo'}
            </button>

            {pwdCodeSent && (
              <form onSubmit={confirmarCambioModal} className="space-y-3">
                <div>
                  <label className="label">Código de 6 dígitos</label>
                  <input
                    required
                    maxLength={6}
                    inputMode="numeric"
                    className="input text-center font-mono text-base tracking-[0.35em]"
                    value={pwdOtp}
                    onChange={(e) => setPwdOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="000000"
                  />
                </div>
                <div>
                  <label className="label">Nueva contraseña (mín. 8 caracteres)</label>
                  <PasswordInput
                    showLock
                    required
                    minLength={8}
                    autoComplete="new-password"
                    value={pwdNew}
                    onChange={(e) => setPwdNew(e.target.value)}
                    placeholder="Nueva contraseña"
                  />
                </div>
                <div>
                  <label className="label">Confirmar nueva contraseña</label>
                  <PasswordInput
                    showLock
                    required
                    minLength={8}
                    autoComplete="new-password"
                    value={pwdConfirm}
                    onChange={(e) => setPwdConfirm(e.target.value)}
                    placeholder="Repite la contraseña"
                  />
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button type="button" onClick={() => setPwdModalOpen(false)} className="btn-secondary">
                    Cancelar
                  </button>
                  <button type="submit" disabled={pwdBusy} className="btn-primary">
                    {pwdBusy ? 'Guardando...' : 'Confirmar Cambio'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
