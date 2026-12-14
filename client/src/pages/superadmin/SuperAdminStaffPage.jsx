import React, { useEffect, useMemo, useState } from 'react';
import { UserCog, Plus, KeyRound, Edit3, Power, ShieldCheck, Search } from 'lucide-react';
import { apiFetch, fmtDate } from '../../api/client';
import { useAuth } from '../../context/AuthContext';

const PERFILES = [
  {
    rol: 'SUPERADMIN',
    titulo: 'Superadministrador Total',
    color: 'border-sky-200 bg-sky-50/70 text-sky-900',
    badge: 'bg-sky-100 text-sky-800',
    desc: 'Control total de la plataforma SaaS, equipo interno, administradores de acueductos, backups, auditoría global e ingreso a tenants.',
  },
  {
    rol: 'SUPERADMIN_GESTOR',
    titulo: 'Gestor de Plataforma',
    color: 'border-emerald-200 bg-emerald-50/70 text-emerald-900',
    badge: 'bg-emerald-100 text-emerald-800',
    desc: 'Puede crear y editar clientes/acueductos, administrar facturación SaaS (generar y registrar pagos) y enviar notificaciones a acueductos.',
  },
  {
    rol: 'SUPERADMIN_FACTURACION',
    titulo: 'Facturación y Cobranza SaaS',
    color: 'border-amber-200 bg-amber-50/70 text-amber-900',
    badge: 'bg-amber-100 text-amber-800',
    desc: 'Consulta clientes en solo lectura, genera/administra facturación de la plataforma, registra pagos y envía notificaciones de cobro.',
  },
];

const emptyForm = {
  nombre: '',
  username: '',
  email: '',
  telefono: '',
  rol: 'SUPERADMIN_GESTOR',
  password: '',
  activo: true,
};

export default function SuperAdminStaffPage() {
  const { user: currentUser } = useAuth();
  const [staff, setStaff] = useState([]);
  const [q, setQ] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyForm);

  const load = () => apiFetch('/superadmin/staff').then(setStaff);
  useEffect(() => { load(); }, []);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return staff;
    return staff.filter(
      (u) =>
        u.nombre.toLowerCase().includes(s) ||
        u.username.toLowerCase().includes(s) ||
        u.email.toLowerCase().includes(s) ||
        u.rol.toLowerCase().includes(s)
    );
  }, [staff, q]);

  function openNew() {
    setEditing(null);
    setForm(emptyForm);
    setShowModal(true);
  }

  function openEdit(u) {
    setEditing(u);
    setForm({
      nombre: u.nombre,
      username: u.username,
      email: u.email,
      telefono: u.telefono || '',
      rol: u.rol,
      password: '',
      activo: u.activo,
    });
    setShowModal(true);
  }

  async function save(e) {
    e.preventDefault();
    try {
      if (editing) {
        await apiFetch(`/superadmin/staff/${editing.id}`, {
          method: 'PUT',
          body: {
            nombre: form.nombre,
            email: form.email,
            telefono: form.telefono,
            rol: form.rol,
            activo: form.activo,
          },
        });
      } else {
        const res = await apiFetch('/superadmin/staff', {
          method: 'POST',
          body: form,
        });
        alert(`Usuario de plataforma creado.\nUsuario: ${res.username}\nPerfil: ${res.rol}\nContraseña inicial: ${res.password_inicial}`);
      }
      setShowModal(false);
      load();
    } catch (err) {
      alert(err.message);
    }
  }

  async function resetClave(u) {
    const custom = prompt(`Nueva contraseña para ${u.username} (mín. 6 caracteres, o deja vacío para generar automáticamente):`, '');
    if (custom === null) return;
    try {
      const res = await apiFetch(`/superadmin/staff/${u.id}/password`, {
        method: 'PUT',
        body: { newPassword: custom },
      });
      alert(`Contraseña actualizada para ${u.username}:\n\n${res.password_asignada}`);
    } catch (err) {
      alert(err.message);
    }
  }

  async function toggleActivo(u) {
    try {
      await apiFetch(`/superadmin/staff/${u.id}`, {
        method: 'PUT',
        body: { activo: !u.activo },
      });
      load();
    } catch (err) {
      alert(err.message);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">Equipo y Perfiles de Plataforma (Superadmin)</h2>
          <p className="text-sm text-slate-500">Crea otros superadministradores, gestores de clientes o encargados de facturación y notificaciones SaaS.</p>
        </div>
        <button onClick={openNew} className="btn-primary">
          <Plus className="w-4 h-4" /> Nuevo Usuario de Plataforma
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {PERFILES.map((p) => (
          <div key={p.rol} className={`rounded-2xl border p-4 space-y-1.5 ${p.color}`}>
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <h3 className="font-bold text-sm">{p.titulo}</h3>
            </div>
            <p className="text-xs opacity-85 leading-relaxed">{p.desc}</p>
          </div>
        ))}
      </div>

      <div className="card space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[240px] max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
            <input
              className="input pl-9"
              placeholder="Buscar por nombre, usuario, correo o perfil..."
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <span className="text-xs text-slate-500">{filtered.length} usuario(s) de plataforma</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-slate-500 uppercase">
                <th className="py-2.5">Usuario / Nombre</th>
                <th className="py-2.5">Perfil</th>
                <th className="py-2.5">Contacto</th>
                <th className="py-2.5">Estado</th>
                <th className="py-2.5">Último Acceso</th>
                <th className="py-2.5 text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((u) => {
                const pInfo = PERFILES.find((x) => x.rol === u.rol);
                const isSelf = Number(u.id) === Number(currentUser?.id);
                return (
                  <tr key={u.id} className="hover:bg-slate-50">
                    <td className="py-3">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
                          <UserCog className="w-4 h-4" />
                        </div>
                        <div>
                          <p className="font-bold text-slate-900">
                            {u.nombre} {isSelf && <span className="text-[11px] font-semibold text-sky-600">(Tú)</span>}
                          </p>
                          <p className="text-xs text-slate-500">{u.username}</p>
                        </div>
                      </div>
                    </td>
                    <td className="py-3">
                      <span className={`badge ${pInfo?.badge || 'bg-slate-100 text-slate-700'}`}>
                        {pInfo?.titulo || u.rol}
                      </span>
                    </td>
                    <td className="py-3 text-xs">
                      <p className="text-slate-700">{u.email}</p>
                      {u.telefono && <p className="text-slate-400">{u.telefono}</p>}
                    </td>
                    <td className="py-3">
                      <span className={`badge ${u.activo ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'}`}>
                        {u.activo ? 'ACTIVO' : 'INACTIVO'}
                      </span>
                    </td>
                    <td className="py-3 text-xs text-slate-500">
                      {u.ultimo_acceso ? fmtDate(u.ultimo_acceso) : 'Sin ingresos'}
                    </td>
                    <td className="py-3 text-right space-x-1.5 whitespace-nowrap">
                      <button onClick={() => openEdit(u)} className="btn-secondary text-xs py-1 px-2.5" title="Editar perfil">
                        <Edit3 className="w-3.5 h-3.5" /> Editar
                      </button>
                      <button onClick={() => resetClave(u)} className="btn-secondary text-xs py-1 px-2.5" title="Cambiar / Resetear Clave">
                        <KeyRound className="w-3.5 h-3.5" /> Clave
                      </button>
                      {!isSelf && (
                        <button
                          onClick={() => toggleActivo(u)}
                          className={`text-xs py-1 px-2.5 rounded-xl font-medium inline-flex items-center gap-1 ${
                            u.activo ? 'bg-rose-50 text-rose-700 hover:bg-rose-100' : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                          }`}
                        >
                          <Power className="w-3.5 h-3.5" /> {u.activo ? 'Inactivar' : 'Activar'}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {showModal && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={save} className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <h3 className="font-bold text-lg text-slate-900">
              {editing ? `Editar Usuario: ${editing.username}` : 'Crear Usuario de Plataforma'}
            </h3>

            <div>
              <label className="label">Nombre Completo *</label>
              <input className="input" required value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} placeholder="Ej. Laura Gómez" />
            </div>

            {!editing && (
              <div>
                <label className="label">Usuario (Login) *</label>
                <input className="input" required value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} placeholder="ej. gestor_saas" />
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="label">Correo *</label>
                <input className="input" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
              </div>
              <div>
                <label className="label">Teléfono</label>
                <input className="input" value={form.telefono} onChange={(e) => setForm({ ...form, telefono: e.target.value })} />
              </div>
            </div>

            <div>
              <label className="label">Perfil de Plataforma *</label>
              <select
                className="input"
                value={form.rol}
                disabled={editing && Number(editing.id) === Number(currentUser?.id)}
                onChange={(e) => setForm({ ...form, rol: e.target.value })}
              >
                {PERFILES.map((p) => (
                  <option key={p.rol} value={p.rol}>{p.titulo}</option>
                ))}
              </select>
            </div>

            {!editing && (
              <div>
                <label className="label">Contraseña Inicial (opcional: autogenerada si se deja vacía)</label>
                <input className="input" type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder="Mínimo 6 caracteres" />
              </div>
            )}

            <div className="flex justify-end gap-2 pt-3 border-t">
              <button type="button" onClick={() => setShowModal(false)} className="btn-secondary">Cancelar</button>
              <button type="submit" className="btn-primary">{editing ? 'Guardar Cambios' : 'Crear Usuario'}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
