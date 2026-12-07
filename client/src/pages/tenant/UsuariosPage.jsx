import React, { useEffect, useState } from 'react';
import { UserPlus, KeyRound, RefreshCw, Shield, Edit3, Power } from 'lucide-react';
import { apiFetch, fmtDate } from '../../api/client';

const PERFILES = [
  {
    rol: 'TENANT_ADMIN',
    titulo: 'Administrador Global',
    color: 'border-sky-300 bg-sky-50/70 text-sky-900',
    desc: 'Control total: crear usuarios, resetear claves, anular/reliquidar facturas, anular recaudos, notas, ciclos, conceptos y parametrización.',
  },
  {
    rol: 'GESTOR',
    titulo: 'Usuario Gestor',
    color: 'border-emerald-300 bg-emerald-50/70 text-emerald-900',
    desc: 'Suscripciones, predios, medidores, cambios de propietario/medidor/estrato, caja y carga Excel de pagos, reportes, acuerdos, tarifas y solicitudes.',
  },
  {
    rol: 'RECORREDOR',
    titulo: 'Usuario Recorredor',
    color: 'border-amber-300 bg-amber-50/70 text-amber-900',
    desc: 'App móvil offline (lecturas y facturación en sitio), consulta de rutas, registro de solicitudes de servicio y aportes/avances en casos.',
  },
];

const emptyForm = { nombre: '', username: '', email: '', password: '', rol: 'GESTOR', telefono: '' };

export default function UsuariosPage() {
  const [users, setUsers] = useState([]);
  const [modal, setModal] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyForm);

  const load = () => apiFetch('/auth/tenant-users').then(setUsers);
  useEffect(() => { load(); }, []);

  async function save(e) {
    e.preventDefault();
    try {
      if (editing) {
        await apiFetch(`/auth/tenant-users/${editing.id}`, {
          method: 'PUT',
          body: { nombre: form.nombre, email: form.email, rol: form.rol, telefono: form.telefono, activo: form.activo },
        });
      } else {
        const r = await apiFetch('/auth/tenant-users', { method: 'POST', body: form });
        alert(`Usuario "${r.username}" creado con perfil ${r.rol}.\nContraseña inicial: ${r.password_inicial}`);
      }
      setModal(false);
      setEditing(null);
      setForm(emptyForm);
      load();
    } catch (err) {
      alert(err.message);
    }
  }

  async function cambiarClave(u, autoReset = false) {
    let password = '';
    if (!autoReset) {
      password = prompt(`Nueva contraseña para ${u.username} (mínimo 6 caracteres):`);
      if (!password) return;
    }
    try {
      const r = await apiFetch(`/auth/tenant-users/${u.id}/password`, { method: 'PUT', body: { password } });
      alert(`Contraseña actualizada para ${u.username}.\nNueva clave: ${r.password_asignada}`);
    } catch (err) {
      alert(err.message);
    }
  }

  async function toggleActivo(u) {
    await apiFetch(`/auth/tenant-users/${u.id}`, { method: 'PUT', body: { activo: !u.activo } });
    load();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">Usuarios y Perfiles del Acueducto</h2>
          <p className="text-sm text-slate-500">Administra cuentas de Administradores, Gestores y Recorredores con permisos diferenciados.</p>
        </div>
        <button onClick={() => { setEditing(null); setForm(emptyForm); setModal(true); }} className="btn-primary">
          <UserPlus className="w-4 h-4" /> Nuevo Usuario
        </button>
      </div>

      {/* Guía visual de perfiles */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {PERFILES.map((p) => (
          <div key={p.rol} className={`rounded-2xl border p-4 ${p.color}`}>
            <p className="font-bold text-sm flex items-center gap-1.5"><Shield className="w-4 h-4" /> {p.titulo}</p>
            <p className="text-xs mt-1.5 opacity-90 leading-relaxed">{p.desc}</p>
          </div>
        ))}
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-slate-500 uppercase">
              <th className="py-2.5">Nombre</th>
              <th className="py-2.5">Usuario / Correo</th>
              <th className="py-2.5">Perfil</th>
              <th className="py-2.5">Último Acceso</th>
              <th className="py-2.5">Estado</th>
              <th className="py-2.5 text-right">Acciones</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {users.map((u) => (
              <tr key={u.id} className="hover:bg-slate-50">
                <td className="py-3 font-bold text-slate-900">{u.nombre}</td>
                <td className="py-3">
                  <p className="font-mono text-xs font-bold text-sky-700">{u.username}</p>
                  <p className="text-xs text-slate-500">{u.email}</p>
                </td>
                <td className="py-3">
                  <span className={`badge ${
                    u.rol === 'TENANT_ADMIN' ? 'bg-sky-100 text-sky-800' :
                    u.rol === 'GESTOR' ? 'bg-emerald-100 text-emerald-800' :
                    'bg-amber-100 text-amber-800'
                  }`}>
                    {u.rol === 'TENANT_ADMIN' ? 'Admin Global' : u.rol === 'GESTOR' ? 'Gestor' : u.rol === 'RECORREDOR' ? 'Recorredor' : u.rol}
                  </span>
                </td>
                <td className="py-3 text-xs text-slate-500">{fmtDate(u.ultimo_acceso)}</td>
                <td className="py-3">
                  <span className={`badge ${u.activo ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'}`}>
                    {u.activo ? 'ACTIVO' : 'INACTIVO'}
                  </span>
                </td>
                <td className="py-3 text-right space-x-1.5 whitespace-nowrap">
                  <button onClick={() => { setEditing(u); setForm({ ...u, password: '' }); setModal(true); }} className="btn-secondary text-xs py-1 px-2">
                    <Edit3 className="w-3.5 h-3.5" /> Perfil
                  </button>
                  <button onClick={() => cambiarClave(u, false)} className="btn-secondary text-xs py-1 px-2">
                    <KeyRound className="w-3.5 h-3.5" /> Clave
                  </button>
                  <button onClick={() => cambiarClave(u, true)} className="btn-primary text-xs py-1 px-2">
                    <RefreshCw className="w-3.5 h-3.5" /> Reset
                  </button>
                  <button onClick={() => toggleActivo(u)} className="btn-secondary text-xs py-1 px-2" title="Activar/Desactivar">
                    <Power className="w-3.5 h-3.5" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {modal && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={save} className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4">
            <h3 className="font-bold text-lg">{editing ? `Editar Usuario: ${editing.username}` : 'Crear Nuevo Usuario'}</h3>
            <div>
              <label className="label">Nombre Completo *</label>
              <input className="input" required value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} />
            </div>
            {!editing && (
              <div>
                <label className="label">Usuario de Acceso *</label>
                <input className="input" required value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} placeholder="ej. gestor_sanjorge" />
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label">Correo Electrónico *</label>
                <input className="input" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
              </div>
              <div>
                <label className="label">Teléfono</label>
                <input className="input" value={form.telefono || ''} onChange={(e) => setForm({ ...form, telefono: e.target.value })} />
              </div>
            </div>
            <div>
              <label className="label">Perfil / Permisos *</label>
              <select className="input" value={form.rol} onChange={(e) => setForm({ ...form, rol: e.target.value })}>
                <option value="TENANT_ADMIN">Administrador Global (Todos los permisos)</option>
                <option value="GESTOR">Gestor (Suscripciones, pagos, cambios, tarifas, solicitudes)</option>
                <option value="RECORREDOR">Recorredor (App móvil, lecturas y solicitudes de campo)</option>
              </select>
            </div>
            {!editing && (
              <div>
                <label className="label">Contraseña Inicial (vacío = automática)</label>
                <input className="input" type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder="Mínimo 6 caracteres" />
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setModal(false)} className="btn-secondary">Cancelar</button>
              <button type="submit" className="btn-primary">{editing ? 'Guardar Cambios' : 'Crear Usuario'}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
