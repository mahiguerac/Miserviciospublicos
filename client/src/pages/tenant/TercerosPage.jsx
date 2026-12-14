import React, { useEffect, useState } from 'react';
import { Plus, Search, Edit3, Mail, Phone } from 'lucide-react';
import { apiFetch } from '../../api/client';
import PaginationBar from '../../components/PaginationBar';

const empty = { tipo_documento: 'CC', documento: '', nombres: '', apellidos: '', correo: '', telefono: '', whatsapp: '', direccion: '', clasificacion: 'PROPIETARIO' };

export default function TercerosPage() {
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(50);
  const [q, setQ] = useState('');
  const [modal, setModal] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(empty);

  const load = (query = q, nextPage = page, nextLimit = limit) =>
    apiFetch(`/core/terceros?paginated=1&page=${nextPage}&limit=${nextLimit}&q=${encodeURIComponent(query)}`).then((d) => {
      setRows(d.items || []);
      setTotal(d.total || 0);
      setPage(d.page || nextPage);
    });
  useEffect(() => { load('', 1, 50); }, []);

  async function save(e) {
    e.preventDefault();
    try {
      if (editing) await apiFetch(`/core/terceros/${editing.id}`, { method: 'PUT', body: form });
      else await apiFetch('/core/terceros', { method: 'POST', body: form });
      setModal(false);
      load();
    } catch (err) {
      alert(err.message);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">
            Terceros (Propietarios y Usuarios)
            <span className="ml-2 text-xs font-bold px-2.5 py-1 rounded-full bg-sky-100 text-sky-800 align-middle">
              {total.toLocaleString('es-CO')} registrados
            </span>
          </h2>
          <p className="text-sm text-slate-500">Un tercero puede tener múltiples predios y suscripciones registradas.</p>
        </div>
        <button onClick={() => { setEditing(null); setForm(empty); setModal(true); }} className="btn-primary">
          <Plus className="w-4 h-4" /> Registrar Tercero
        </button>
      </div>

      <div className="card flex gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
          <input
            className="input pl-10"
            placeholder="Buscar por ID suscripción, nombre, apellido, documento, medidor, teléfono o dirección..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && load(q, 1, limit)}
          />
        </div>
        <button onClick={() => load(q, 1, limit)} className="btn-secondary">Buscar</button>
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-slate-500 uppercase">
              <th className="py-2.5">Documento</th>
              <th className="py-2.5">Nombre Completo</th>
              <th className="py-2.5">Contacto</th>
              <th className="py-2.5">Predios / Suscr.</th>
              <th className="py-2.5 text-right">Editar</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => (
              <tr key={r.id} className="hover:bg-slate-50">
                <td className="py-3 font-mono font-semibold text-slate-700">{r.tipo_documento} {r.documento}</td>
                <td className="py-3 font-bold text-slate-900">{r.nombres} {r.apellidos}</td>
                <td className="py-3 text-xs text-slate-600 space-y-0.5">
                  {r.correo && <p className="flex items-center gap-1"><Mail className="w-3.5 h-3.5 text-sky-600" /> {r.correo}</p>}
                  {r.telefono && <p className="flex items-center gap-1"><Phone className="w-3.5 h-3.5 text-emerald-600" /> {r.telefono}</p>}
                </td>
                <td className="py-3">
                  <span className="badge bg-sky-100 text-sky-700 mr-1">{r.total_propiedades} predios</span>
                  <span className="badge bg-amber-100 text-amber-700">{r.total_suscripciones} suscr.</span>
                </td>
                <td className="py-3 text-right">
                  <button
                    onClick={() => { setEditing(r); setForm(r); setModal(true); }}
                    className="btn-secondary text-xs py-1 px-2.5"
                  >
                    <Edit3 className="w-3.5 h-3.5" /> Editar
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <PaginationBar
          page={page}
          limit={limit}
          total={total}
          onPageChange={(p) => load(q, p, limit)}
          onLimitChange={(lim) => { setLimit(lim); load(q, 1, lim); }}
        />
      </div>

      {modal && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={save} className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4">
            <h3 className="font-bold text-lg">{editing ? 'Editar Tercero' : 'Registrar Tercero'}</h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label">Tipo Documento</label>
                <select className="input" value={form.tipo_documento} onChange={(e) => setForm({ ...form, tipo_documento: e.target.value })}>
                  <option value="CC">Cédula (CC)</option>
                  <option value="NIT">NIT</option>
                  <option value="CE">Cédula Extranjería</option>
                </select>
              </div>
              <div>
                <label className="label">Documento *</label>
                <input className="input" required value={form.documento} onChange={(e) => setForm({ ...form, documento: e.target.value })} />
              </div>
              <div>
                <label className="label">Nombres *</label>
                <input className="input" required value={form.nombres} onChange={(e) => setForm({ ...form, nombres: e.target.value })} />
              </div>
              <div>
                <label className="label">Apellidos</label>
                <input className="input" value={form.apellidos || ''} onChange={(e) => setForm({ ...form, apellidos: e.target.value })} />
              </div>
              <div>
                <label className="label">Correo Electrónico</label>
                <input className="input" type="email" value={form.correo || ''} onChange={(e) => setForm({ ...form, correo: e.target.value })} />
              </div>
              <div>
                <label className="label">Teléfono / WhatsApp</label>
                <input className="input" value={form.telefono || ''} onChange={(e) => setForm({ ...form, telefono: e.target.value, whatsapp: e.target.value })} />
              </div>
              <div className="col-span-2">
                <label className="label">Dirección</label>
                <input className="input" value={form.direccion || ''} onChange={(e) => setForm({ ...form, direccion: e.target.value })} />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setModal(false)} className="btn-secondary">Cancelar</button>
              <button type="submit" className="btn-primary">Guardar</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
