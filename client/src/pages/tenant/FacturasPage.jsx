import React, { useEffect, useState } from 'react';
import { Play, CheckCircle2, Trash2, FileDown, RotateCcw, Bell, Search } from 'lucide-react';
import { apiFetch, fmtMoney, fmtDate, getToken } from '../../api/client';

export default function FacturasPage() {
  const [facturas, setFacturas] = useState([]);
  const [ciclos, setCiclos] = useState([]);
  const [barrios, setBarrios] = useState([]);
  const [notifs, setNotifs] = useState([]);
  const [cicloId, setCicloId] = useState('');
  const [q, setQ] = useState('');
  const [reliquidarModal, setReliquidarModal] = useState(null);
  const [relForm, setRelForm] = useState({ reliquidar: true, nueva_lectura_anterior: '', nueva_lectura_actual: '' });
  const [notifForm, setNotifForm] = useState({ alcance: 'TODOS', barrio_id: '', mensaje: '' });
  const [tab, setTab] = useState('FACTURAS');

  const load = (query = q) => {
    apiFetch(`/op/facturas?q=${encodeURIComponent(query)}`).then(setFacturas);
    apiFetch('/core/ciclos').then((d) => {
      setCiclos(d.ciclos);
      if (d.ciclos.length > 0 && !cicloId) setCicloId(String(d.ciclos[0].id));
    });
    apiFetch('/core/barrios').then(setBarrios);
    apiFetch('/op/notificaciones-factura').then(setNotifs);
  };
  useEffect(() => { load(''); }, []);

  async function preliquidar() {
    try {
      const r = await apiFetch('/op/facturas/preliquidar', { method: 'POST', body: { ciclo_id: Number(cicloId) } });
      alert(`Preliquidación terminada: ${r.creadas} borradores creados, ${r.omitidas} omitidos.`);
      load();
    } catch (err) { alert(err.message); }
  }

  async function aprobar() {
    const r = await apiFetch('/op/facturas/aprobar-borradores', { method: 'POST', body: { ciclo_id: Number(cicloId) } });
    alert(`${r.aprobadas} facturas aprobadas y emitidas en firme.`);
    load();
  }

  async function descartar() {
    if (!confirm('¿Descartar todos los borradores pendientes?')) return;
    const r = await apiFetch('/op/facturas/descartar-borradores', { method: 'POST', body: { ciclo_id: Number(cicloId) } });
    alert(`${r.descartadas} borradores eliminados.`);
    load();
  }

  async function ejecutarReliquidacion(e) {
    e.preventDefault();
    try {
      const r = await apiFetch(`/op/facturas/${reliquidarModal.id}/anular-reliquidar`, { method: 'POST', body: relForm });
      alert(r.nueva_factura ? `Factura anulada y reliquidada como #${r.nueva_factura.numero_factura}` : 'Factura anulada. Lectura liberada para volver a facturar.');
      setReliquidarModal(null);
      load();
    } catch (err) { alert(err.message); }
  }

  async function crearNotif(e) {
    e.preventDefault();
    await apiFetch('/op/notificaciones-factura', { method: 'POST', body: notifForm });
    setNotifForm({ alcance: 'TODOS', barrio_id: '', mensaje: '' });
    load();
  }

  const token = getToken();
  const borradores = facturas.filter((f) => f.estado === 'BORRADOR').length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">Facturación del Servicio</h2>
          <p className="text-sm text-slate-500">Liquida por ciclo, aprueba borradores, imprime PDF/Tirilla o anula y reliquida facturas erróneas.</p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => setTab('FACTURAS')} className={tab === 'FACTURAS' ? 'btn-primary' : 'btn-secondary'}>Facturas</button>
          <button onClick={() => setTab('NOTIFICACIONES')} className={tab === 'NOTIFICACIONES' ? 'btn-primary' : 'btn-secondary'}>
            <Bell className="w-4 h-4" /> Notificaciones en Facturas
          </button>
        </div>
      </div>

      {tab === 'FACTURAS' ? (
        <>
          {/* Panel Proceso Facturar Servicio */}
          <div className="card bg-sky-50/70 border-sky-200 flex flex-wrap items-end justify-between gap-4">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className="label">Ciclo a Facturar</label>
                <select className="input" value={cicloId} onChange={(e) => setCicloId(e.target.value)}>
                  {ciclos.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                </select>
              </div>
              <button onClick={preliquidar} className="btn-primary">
                <Play className="w-4 h-4" /> Preliquidar Período Activo
              </button>
            </div>
            {borradores > 0 && (
              <div className="flex gap-2">
                <button onClick={aprobar} className="btn-success">
                  <CheckCircle2 className="w-4 h-4" /> Aprobar Resultados ({borradores})
                </button>
                <button onClick={descartar} className="btn-danger">
                  <Trash2 className="w-4 h-4" /> Descartar
                </button>
              </div>
            )}
          </div>

          <div className="card flex gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
              <input className="input pl-10" placeholder="Buscar por # factura, suscripción, código barras o usuario..." value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && load(q)} />
            </div>
            <button onClick={() => load(q)} className="btn-secondary">Buscar</button>
          </div>

          <div className="card overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-slate-500 uppercase">
                  <th className="py-2.5">Factura</th>
                  <th className="py-2.5">Suscriptor</th>
                  <th className="py-2.5">Período / Cons.</th>
                  <th className="py-2.5">Valor / Saldo</th>
                  <th className="py-2.5">Estado</th>
                  <th className="py-2.5 text-right">PDF y Corrección</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {facturas.map((f) => (
                  <tr key={f.id} className="hover:bg-slate-50">
                    <td className="py-3">
                      <p className="font-extrabold text-slate-900">#{f.numero_factura}</p>
                      <p className="text-[11px] text-slate-400">Vence: {fmtDate(f.fecha_vencimiento)}</p>
                    </td>
                    <td className="py-3">
                      <p className="font-bold text-slate-800">{f.tercero_nombre}</p>
                      <p className="text-xs text-slate-500">Suscr #{f.codigo_suscripcion} • {f.barrio_nombre || f.direccion}</p>
                    </td>
                    <td className="py-3 text-xs">
                      <p>{f.periodo_nombre}</p>
                      <p className="font-semibold text-sky-700">{f.consumo} m³ ({f.lectura_anterior}→{f.lectura_actual})</p>
                    </td>
                    <td className="py-3">
                      <p className="font-bold text-slate-900">{fmtMoney(f.valor_actual)}</p>
                      <p className={`text-xs font-semibold ${Number(f.saldo) > 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
                        Saldo: {fmtMoney(f.saldo)}
                      </p>
                    </td>
                    <td className="py-3">
                      <span className={`badge ${
                        f.estado === 'PAGADA' ? 'bg-emerald-100 text-emerald-700' :
                        f.estado === 'BORRADOR' ? 'bg-sky-100 text-sky-700' :
                        f.estado === 'ANULADA' ? 'bg-slate-200 text-slate-500' :
                        f.estado === 'VENCIDA' ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-700'
                      }`}>
                        {f.estado}
                      </span>
                    </td>
                    <td className="py-3 text-right space-x-1.5 whitespace-nowrap">
                      <a href={`/api/op/facturas/${f.id}/pdf?formato=CARTA&token=${token}`} target="_blank" rel="noreferrer" className="btn-secondary text-xs py-1 px-2">
                        <FileDown className="w-3.5 h-3.5" /> Carta
                      </a>
                      <a href={`/api/op/facturas/${f.id}/pdf?formato=80MM&token=${token}`} target="_blank" rel="noreferrer" className="btn-secondary text-xs py-1 px-2">
                        80mm
                      </a>
                      {f.estado !== 'ANULADA' && Number(f.valor_pagado) === 0 && (
                        <button
                          onClick={() => {
                            setReliquidarModal(f);
                            setRelForm({ reliquidar: true, nueva_lectura_anterior: f.lectura_anterior, nueva_lectura_actual: f.lectura_actual });
                          }}
                          className="btn-danger text-xs py-1 px-2"
                          title="Anular y Reliquidar"
                        >
                          <RotateCcw className="w-3.5 h-3.5" /> Reliquidar
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form onSubmit={crearNotif} className="card space-y-4">
            <h3 className="font-bold text-slate-900">Programar Mensaje Impreso en Facturas</h3>
            <div>
              <label className="label">Alcance</label>
              <select className="input" value={notifForm.alcance} onChange={(e) => setNotifForm({ ...notifForm, alcance: e.target.value })}>
                <option value="TODOS">Todos los suscriptores</option>
                <option value="SECTOR">Sector / Vereda específico</option>
              </select>
            </div>
            {notifForm.alcance === 'SECTOR' && (
              <div>
                <label className="label">Sector / Vereda</label>
                <select className="input" required value={notifForm.barrio_id} onChange={(e) => setNotifForm({ ...notifForm, barrio_id: e.target.value })}>
                  <option value="">Seleccione...</option>
                  {barrios.map((b) => <option key={b.id} value={b.id}>{b.nombre}</option>)}
                </select>
              </div>
            )}
            <div>
              <label className="label">Mensaje *</label>
              <textarea className="input" rows={4} required value={notifForm.mensaje} onChange={(e) => setNotifForm({ ...notifForm, mensaje: e.target.value })} placeholder="Ej. Próxima asamblea general el 24 de enero..." />
            </div>
            <button type="submit" className="btn-primary">Guardar Notificación</button>
          </form>

          <div className="card space-y-3">
            <h3 className="font-bold text-slate-900">Notificaciones Activas</h3>
            {notifs.map((n) => (
              <div key={n.id} className="p-3 rounded-xl bg-slate-50 border text-sm">
                <span className="badge bg-sky-100 text-sky-700 mb-1">{n.alcance} {n.barrio_nombre ? `(${n.barrio_nombre})` : ''}</span>
                <p className="text-slate-700">{n.mensaje}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Modal Anular y Reliquidar */}
      {reliquidarModal && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={ejecutarReliquidacion} className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4">
            <h3 className="font-bold text-lg text-slate-900">Corregir y Reliquidar Factura #{reliquidarModal.numero_factura}</h3>
            <p className="text-xs text-slate-500">Anula la factura actual (ej. error de lectura en sitio), ajusta la lectura y genera una nueva o la deja libre para descargar en la app móvil.</p>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label">Lectura Anterior</label>
                <input className="input" type="number" value={relForm.nueva_lectura_anterior} onChange={(e) => setRelForm({ ...relForm, nueva_lectura_anterior: e.target.value })} />
              </div>
              <div>
                <label className="label">Lectura Actual</label>
                <input className="input" type="number" value={relForm.nueva_lectura_actual} onChange={(e) => setRelForm({ ...relForm, nueva_lectura_actual: e.target.value })} />
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={relForm.reliquidar} onChange={(e) => setRelForm({ ...relForm, reliquidar: e.target.checked })} />
              <span>Generar inmediatamente la nueva factura corregida</span>
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setReliquidarModal(null)} className="btn-secondary">Cancelar</button>
              <button type="submit" className="btn-danger">Confirmar Anulación</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
