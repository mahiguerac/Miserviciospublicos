import React, { useEffect, useState } from 'react';
import { KeyRound, UserPlus, RefreshCw, Power } from 'lucide-react';
import { apiFetch } from '../../api/client';

export default function TenantAdminsPage() {
  const [admins, setAdmins] = useState([]);
  const [tenants, setTenants] = useState([]);
  const [showNew, setShowNew] = useState(false);
  const [form, setForm] = useState({ tenant_id: '', nombre: '', username: '', email: '', password: '', rol: 'TENANT_ADMIN', telefono: '' });

  const load = () => {
    apiFetch('/superadmin/admins').then(setAdmins);
    apiFetch('/superadmin/tenants').then(setTenants);
  };
  useEffect(() => { load(); }, []);

  async function crear(e) {
    e.preventDefault();
    try {
      await apiFetch('/superadmin/admins', { method: 'POST', body: form });
      setShowNew(false);
      setForm({ tenant_id: '', nombre: '', username: '', email: '', password: '', rol: 'TENANT_ADMIN', telefono: '' });
      load();
    } catch (err) {
      alert(err.message);
    }
  }

  async function cambiarClave(u, autoReset = false) {
    let newPassword = '';
    if (!autoReset) {
      newPassword = prompt(`Nueva contraseña para ${u.username} (mínimo 6 caracteres):`);
      if (!newPassword) return;
    }
    const r = await apiFetch(`/superadmin/admins/${u.id}/password`, {
      method: 'PUT',
      body: { newPassword },
    });
    alert(`Contraseña actualizada para ${u.username}.\nNueva clave: ${r.password_asignada}`);
  }

  async function toggleActivo(u) {
    await apiFetch(`/superadmin/admins/${u.id}/toggle`, { method: 'PUT' });
    load();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">Administradores por Acueducto</h2>
          <p className="text-sm text-slate-500">
            El Superadministrador gestiona únicamente los administradores de cada acueducto (pueden existir varios por acueducto). Los demás perfiles (Gestor, Recorredor) los administra cada tenant internamente.
          </p>
        </div>
        <button onClick={() => setShowNew(true)} className="btn-primary">
          <UserPlus className="w-4 h-4" /> Nuevo Administrador
        </button>
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-slate-500 uppercase">
              <th className="py-2.5">Acueducto</th>
              <th className="py-2.5">Nombre</th>
              <th className="py-2.5">Usuario / Email</th>
              <th className="py-2.5">Rol</th>
              <th className="py-2.5">Estado</th>
              <th className="py-2.5 text-right">Gestión de Clave</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {admins.map((u) => (
              <tr key={u.id} className="hover:bg-slate-50">
                <td className="py-3 font-semibold text-sky-700">{u.tenant_codigo}</td>
                <td className="py-3 font-medium text-slate-900">{u.nombre}</td>
                <td className="py-3">
                  <p className="font-mono text-xs font-bold">{u.username}</p>
                  <p className="text-xs text-slate-500">{u.email}</p>
                </td>
                <td className="py-3"><span className="badge bg-slate-100 text-slate-700">{u.rol}</span></td>
                <td className="py-3">
                  <span className={`badge ${u.activo ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'}`}>
                    {u.activo ? 'ACTIVO' : 'INACTIVO'}
                  </span>
                </td>
                <td className="py-3 text-right space-x-2 whitespace-nowrap">
                  <button onClick={() => cambiarClave(u, false)} className="btn-secondary text-xs py-1 px-2.5">
                    <KeyRound className="w-3.5 h-3.5" /> Cambiar Clave
                  </button>
                  <button onClick={() => cambiarClave(u, true)} className="btn-primary text-xs py-1 px-2.5">
                    <RefreshCw className="w-3.5 h-3.5" /> Resetear
                  </button>
                  <button onClick={() => toggleActivo(u)} className="btn-secondary text-xs py-1 px-2">
                    <Power className="w-3.5 h-3.5" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {showNew && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={crear} className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4">
            <h3 className="font-bold text-lg">Crear Administrador de Acueducto</h3>
            <div>
              <label className="label">Acueducto *</label>
              <select className="input" required value={form.tenant_id} onChange={(e) => setForm({ ...form, tenant_id: e.target.value })}>
                <option value="">Seleccione...</option>
                {tenants.map((t) => <option key={t.id} value={t.id}>{t.codigo} - {t.nombre}</option>)}
              </select>
            </div>
            <div>
              <label className="label">Nombre Completo *</label>
              <input className="input" required value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label">Usuario *</label>
                <input className="input" required value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} />
              </div>
              <div>
                <label className="label">Teléfono</label>
                <input className="input" value={form.telefono} onChange={(e) => setForm({ ...form, telefono: e.target.value })} />
              </div>
            </div>
            <p className="text-xs bg-sky-50 text-sky-800 px-3 py-2 rounded-xl border border-sky-200">
              Perfil asignado: <b>TENANT_ADMIN</b> (Administrador del acueducto).
            </p>
            <div>
              <label className="label">Correo Electrónico *</label>
              <input className="input" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </div>
            <div>
              <label className="label">Contraseña *</label>
              <input className="input" type="password" required value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowNew(false)} className="btn-secondary">Cancelar</button>
              <button type="submit" className="btn-primary">Crear Usuario</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
