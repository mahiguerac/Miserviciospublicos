import React, { useEffect, useState } from 'react';
import { Plus, Building2, Edit3, CheckCircle2, XCircle } from 'lucide-react';
import { apiFetch, fmtMoney } from '../../api/client';
import { useAuth } from '../../context/AuthContext';

const emptyForm = {
  codigo: '', nombre: '', nit: '', tipo_entidad: 'ACUEDUCTO_RURAL',
  departamento: 'Cundinamarca', municipio: '', direccion: '', telefono: '', email: '',
  plan_saas: 'RURAL_PRO', valor_mensual_saas: 250000, dia_facturacion_saas: 1,
  usa_estratos: false, servicios_activos: ['ACUEDUCTO'], tipo_impresora: '80MM_GENERICA',
  tipo_codigo_barras: 'LOCAL', cobra_limpieza_medidor: false, valor_limpieza_medidor: 0,
  pago_electronico_activo: false,
  admin_nombre: '', admin_username: '', admin_email: '', admin_password: '',
};

export default function TenantsPage() {
  const { user } = useAuth();
  const canManageTenants = user?.rol === 'SUPERADMIN' || user?.rol === 'SUPERADMIN_GESTOR';
  const [tenants, setTenants] = useState([]);
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyForm);

  const load = () => apiFetch('/superadmin/tenants').then(setTenants);
  useEffect(() => { load(); }, []);

  function openNew() {
    setEditing(null);
    setForm(emptyForm);
    setShowModal(true);
  }

  function openEdit(t) {
    setEditing(t);
    const cfg = t.configuracion || {};
    setForm({
      ...emptyForm,
      ...t,
      usa_estratos: Boolean(cfg.usa_estratos),
      servicios_activos: cfg.servicios_activos || ['ACUEDUCTO'],
      tipo_impresora: cfg.tipo_impresora || '80MM_GENERICA',
      tipo_codigo_barras: cfg.tipo_codigo_barras || 'LOCAL',
      cobra_limpieza_medidor: Boolean(cfg.cobra_limpieza_medidor),
      valor_limpieza_medidor: cfg.valor_limpieza_medidor || 0,
      pago_electronico_activo: Boolean(cfg.pago_electronico_activo),
    });
    setShowModal(true);
  }

  function toggleServicio(srv) {
    setForm((prev) => {
      const exists = prev.servicios_activos.includes(srv);
      return {
        ...prev,
        servicios_activos: exists
          ? prev.servicios_activos.filter((s) => s !== srv)
          : [...prev.servicios_activos, srv],
      };
    });
  }

  async function save(e) {
    e.preventDefault();
    const payload = {
      ...form,
      configuracion: {
        usa_estratos: form.usa_estratos,
        servicios_activos: form.servicios_activos,
        tipo_impresora: form.tipo_impresora,
        tipo_codigo_barras: form.tipo_codigo_barras,
        cobra_limpieza_medidor: form.cobra_limpieza_medidor,
        valor_limpieza_medidor: Number(form.valor_limpieza_medidor || 0),
        pago_electronico_activo: form.pago_electronico_activo,
      },
    };
    try {
      if (editing) {
        await apiFetch(`/superadmin/tenants/${editing.id}`, { method: 'PUT', body: payload });
      } else {
        await apiFetch('/superadmin/tenants', { method: 'POST', body: payload });
      }
      setShowModal(false);
      load();
    } catch (err) {
      alert(err.message);
    }
  }

  async function toggleEstado(t) {
    const nuevo = t.estado === 'ACTIVO' ? 'SUSPENDIDO' : 'ACTIVO';
    await apiFetch(`/superadmin/tenants/${t.id}`, { method: 'PUT', body: { estado: nuevo } });
    load();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">Acueductos y Empresas Clientes</h2>
          <p className="text-sm text-slate-500">Crea, configura reglas de negocio y administra el estado de cada acueducto.</p>
        </div>
        {canManageTenants && (
          <button onClick={openNew} className="btn-primary">
            <Plus className="w-4 h-4" /> Nuevo Acueducto
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {tenants.map((t) => {
          const cfg = t.configuracion || {};
          return (
            <div key={t.id} className="card space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-sky-100 text-sky-700 flex items-center justify-center shrink-0">
                    <Building2 className="w-6 h-6" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-700">{t.codigo}</span>
                      <span className={`badge ${t.estado === 'ACTIVO' ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'}`}>
                        {t.estado}
                      </span>
                    </div>
                    <h3 className="font-bold text-slate-900 mt-1">{t.nombre}</h3>
                    <p className="text-xs text-slate-500">NIT: {t.nit} • {t.municipio}, {t.departamento}</p>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 bg-slate-50 p-3 rounded-xl text-xs">
                <div>
                  <p className="text-slate-500">Plan SaaS</p>
                  <p className="font-bold text-slate-800">{t.plan_saas}</p>
                  <p className="text-sky-700 font-semibold">{fmtMoney(t.valor_mensual_saas)}/mes</p>
                </div>
                <div>
                  <p className="text-slate-500">Servicios</p>
                  <p className="font-semibold text-slate-800">{(cfg.servicios_activos || ['ACUEDUCTO']).join(', ')}</p>
                  <p className="text-slate-500">{cfg.usa_estratos ? 'Con Estratos' : 'Sin Estratos'}</p>
                </div>
                <div>
                  <p className="text-slate-500">Impresora / Barras</p>
                  <p className="font-semibold text-slate-800">{cfg.tipo_impresora || '80MM'}</p>
                  <p className="text-slate-500">{cfg.tipo_codigo_barras || 'LOCAL'}</p>
                </div>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                <span className="text-xs text-slate-500">
                  {t.total_suscripciones} suscripciones • {t.total_admins} admins
                </span>
                {canManageTenants && (
                  <div className="flex gap-2">
                    <button onClick={() => openEdit(t)} className="btn-secondary text-xs py-1.5 px-3">
                      <Edit3 className="w-3.5 h-3.5" /> Editar Reglas
                    </button>
                    <button
                      onClick={() => toggleEstado(t)}
                      className={`text-xs py-1.5 px-3 rounded-xl font-medium inline-flex items-center gap-1 ${
                        t.estado === 'ACTIVO' ? 'bg-rose-50 text-rose-700 hover:bg-rose-100' : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                      }`}
                    >
                      {t.estado === 'ACTIVO' ? <><XCircle className="w-3.5 h-3.5" /> Suspender</> : <><CheckCircle2 className="w-3.5 h-3.5" /> Activar</>}
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {showModal && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4 overflow-y-auto">
          <form onSubmit={save} className="bg-white rounded-2xl max-w-2xl w-full p-6 space-y-4 my-8 shadow-2xl max-h-[90vh] overflow-y-auto">
            <h3 className="text-lg font-bold text-slate-900">
              {editing ? `Editar ${editing.nombre}` : 'Crear Nuevo Acueducto / Cliente'}
            </h3>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="label">Código Único *</label>
                <input className="input" required disabled={Boolean(editing)} value={form.codigo} onChange={(e) => setForm({ ...form, codigo: e.target.value })} placeholder="Ej. ACUEVEREDA" />
              </div>
              <div>
                <label className="label">NIT *</label>
                <input className="input" required value={form.nit} onChange={(e) => setForm({ ...form, nit: e.target.value })} placeholder="900123456-1" />
              </div>
              <div className="md:col-span-2">
                <label className="label">Razón Social / Nombre del Acueducto *</label>
                <input className="input" required value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} />
              </div>
              <div>
                <label className="label">Tipo Entidad</label>
                <select className="input" value={form.tipo_entidad} onChange={(e) => setForm({ ...form, tipo_entidad: e.target.value })}>
                  <option value="ACUEDUCTO_RURAL">Acueducto Rural / Comunal</option>
                  <option value="ACUEDUCTO_URBANO">Acueducto Urbano</option>
                  <option value="ESP_MULTISERVICIO">E.S.P. Multiservicio (Agua/Alcantarillado/Aseo)</option>
                </select>
              </div>
              <div>
                <label className="label">Municipio</label>
                <input className="input" value={form.municipio} onChange={(e) => setForm({ ...form, municipio: e.target.value })} />
              </div>
              <div>
                <label className="label">Plan SaaS</label>
                <input className="input" value={form.plan_saas} onChange={(e) => setForm({ ...form, plan_saas: e.target.value })} />
              </div>
              <div>
                <label className="label">Valor Mensual Plataforma (COP)</label>
                <input className="input" type="number" value={form.valor_mensual_saas} onChange={(e) => setForm({ ...form, valor_mensual_saas: e.target.value })} />
              </div>
            </div>

            <div className="border-t pt-4 space-y-3">
              <p className="text-xs font-bold uppercase text-sky-700">Reglas de Negocio del Acueducto</p>
              <div className="flex flex-wrap gap-4 text-sm">
                {['ACUEDUCTO', 'ALCANTARILLADO', 'ASEO'].map((s) => (
                  <label key={s} className="inline-flex items-center gap-2">
                    <input type="checkbox" checked={form.servicios_activos.includes(s)} onChange={() => toggleServicio(s)} />
                    <span>{s}</span>
                  </label>
                ))}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="label">Impresora Térmica Móvil</label>
                  <select className="input" value={form.tipo_impresora} onChange={(e) => setForm({ ...form, tipo_impresora: e.target.value })}>
                    <option value="80MM_GENERICA">80mm Térmica Genérica</option>
                    <option value="105MM_ZEBRA">105mm Zebra (Recaudo Bancario)</option>
                  </select>
                </div>
                <div>
                  <label className="label">Formato Código de Barras</label>
                  <select className="input" value={form.tipo_codigo_barras} onChange={(e) => setForm({ ...form, tipo_codigo_barras: e.target.value })}>
                    <option value="LOCAL">Local (Oficinas Acueducto)</option>
                    <option value="BANCO_GS1_128">Bancario GS1-128</option>
                  </select>
                </div>
              </div>
              <div className="flex flex-wrap gap-6 text-sm">
                <label className="inline-flex items-center gap-2">
                  <input type="checkbox" checked={form.usa_estratos} onChange={(e) => setForm({ ...form, usa_estratos: e.target.checked })} />
                  <span>Maneja Estratos (1-6)</span>
                </label>
                <label className="inline-flex items-center gap-2">
                  <input type="checkbox" checked={form.cobra_limpieza_medidor} onChange={(e) => setForm({ ...form, cobra_limpieza_medidor: e.target.checked })} />
                  <span>Cobra Limpieza Medidor</span>
                </label>
                <label className="inline-flex items-center gap-2">
                  <input type="checkbox" checked={form.pago_electronico_activo} onChange={(e) => setForm({ ...form, pago_electronico_activo: e.target.checked })} />
                  <span>Pago Electrónico Portal</span>
                </label>
              </div>
            </div>

            {!editing && (
              <div className="border-t pt-4 space-y-3">
                <p className="text-xs font-bold uppercase text-sky-700">Administrador Inicial del Acueducto (Opcional)</p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <input className="input" placeholder="Nombre Completo" value={form.admin_nombre} onChange={(e) => setForm({ ...form, admin_nombre: e.target.value })} />
                  <input className="input" placeholder="Usuario (ej. admin_acue)" value={form.admin_username} onChange={(e) => setForm({ ...form, admin_username: e.target.value })} />
                  <input className="input" type="email" placeholder="Correo Admin" value={form.admin_email} onChange={(e) => setForm({ ...form, admin_email: e.target.value })} />
                  <input className="input" type="password" placeholder="Contraseña Inicial" value={form.admin_password} onChange={(e) => setForm({ ...form, admin_password: e.target.value })} />
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-3 border-t">
              <button type="button" onClick={() => setShowModal(false)} className="btn-secondary">Cancelar</button>
              <button type="submit" className="btn-primary">Guardar Acueducto</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
