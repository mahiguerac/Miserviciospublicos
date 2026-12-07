import React, { useEffect, useState } from 'react';
import { Plus, DollarSign } from 'lucide-react';
import { apiFetch, fmtMoney, fmtDate } from '../../api/client';
import SearchableSelect from '../../components/SearchableSelect';

export default function AcuerdosNotasPage() {
  const [acuerdos, setAcuerdos] = useState([]);
  const [notas, setNotas] = useState([]);
  const [showAcuerdo, setShowAcuerdo] = useState(false);
  const [showNota, setShowNota] = useState(false);
  const [aForm, setAForm] = useState({ tipo: 'FINANCIACION_FACTURA', suscripcion_id: '', valor_total: '', cuota_inicial: 0, numero_cuotas: 3, tasa_interes: 0, observaciones: '' });
  const [pickedSusLabel, setPickedSusLabel] = useState('');
  const [nForm, setNForm] = useState({ tipo: 'CREDITO', factura_id: '', valor: '', motivo: 'Ajuste por reclamo', observaciones: '' });
  const [pickedFacLabel, setPickedFacLabel] = useState('');

  const load = () => {
    apiFetch('/op/acuerdos').then(setAcuerdos);
    apiFetch('/op/notas').then(setNotas);
  };
  useEffect(() => { load(); }, []);

  async function crearAcuerdo(e) {
    e.preventDefault();
    if (!aForm.suscripcion_id) return alert('Debe buscar y seleccionar una suscripción.');
    await apiFetch('/op/acuerdos', { method: 'POST', body: aForm });
    setShowAcuerdo(false);
    setAForm({ tipo: 'FINANCIACION_FACTURA', suscripcion_id: '', valor_total: '', cuota_inicial: 0, numero_cuotas: 3, tasa_interes: 0, observaciones: '' });
    setPickedSusLabel('');
    load();
  }

  async function abonoCapital(id) {
    const val = prompt('Valor del abono a capital (COP):');
    if (!val) return;
    await apiFetch(`/op/acuerdos/${id}/abono-capital`, { method: 'POST', body: { valor_abono: Number(val) } });
    load();
  }

  async function crearNota(e) {
    e.preventDefault();
    if (!nForm.factura_id) return alert('Debe buscar y seleccionar una factura.');
    await apiFetch('/op/notas', { method: 'POST', body: nForm });
    setShowNota(false);
    setNForm({ tipo: 'CREDITO', factura_id: '', valor: '', motivo: 'Ajuste por reclamo', observaciones: '' });
    setPickedFacLabel('');
    load();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">Acuerdos de Pago, Ventas y Notas</h2>
          <p className="text-sm text-slate-500">Financiación de facturas, venta de medidores/acometidas en cuotas, abonos a capital y notas crédito/débito.</p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => setShowAcuerdo(true)} className="btn-primary"><Plus className="w-4 h-4" /> Nuevo Acuerdo / Venta</button>
          <button onClick={() => setShowNota(true)} className="btn-secondary"><Plus className="w-4 h-4" /> Nueva Nota Crédito/Débito</button>
        </div>
      </div>

      <div className="card overflow-x-auto">
        <h3 className="font-bold text-slate-800 mb-3">Acuerdos de Pago y Ventas Financiadas</h3>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-slate-500 uppercase">
              <th className="py-2">#</th>
              <th className="py-2">Suscriptor</th>
              <th className="py-2">Tipo</th>
              <th className="py-2">Total / Cuota</th>
              <th className="py-2">Saldo Capital</th>
              <th className="py-2">Estado</th>
              <th className="py-2 text-right">Acción</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {acuerdos.length === 0 ? (
              <tr><td colSpan={7} className="py-5 text-center text-slate-400">No hay acuerdos registrados.</td></tr>
            ) : acuerdos.map((a) => (
              <tr key={a.id}>
                <td className="py-2.5 font-bold">#{a.numero_acuerdo}</td>
                <td className="py-2.5">{a.tercero_nombre} (#{a.codigo_suscripcion})</td>
                <td className="py-2.5 text-xs">{a.tipo}</td>
                <td className="py-2.5 text-xs">{fmtMoney(a.valor_total)} ({a.numero_cuotas} cuotas de {fmtMoney(a.valor_cuota)})</td>
                <td className="py-2.5 font-bold text-rose-600">{fmtMoney(a.saldo_capital)}</td>
                <td className="py-2.5"><span className="badge bg-sky-100 text-sky-700">{a.estado}</span></td>
                <td className="py-2.5 text-right">
                  {a.estado === 'ACTIVO' && (
                    <button onClick={() => abonoCapital(a.id)} className="btn-success text-xs py-1 px-2.5">
                      <DollarSign className="w-3.5 h-3.5" /> Abono Capital
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="card overflow-x-auto">
        <h3 className="font-bold text-slate-800 mb-3">Notas Crédito y Débito Aplicadas</h3>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-slate-500 uppercase">
              <th className="py-2">Fecha</th>
              <th className="py-2">Tipo</th>
              <th className="py-2">Factura</th>
              <th className="py-2">Suscriptor</th>
              <th className="py-2">Motivo</th>
              <th className="py-2">Valor</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {notas.length === 0 ? (
              <tr><td colSpan={6} className="py-5 text-center text-slate-400">Sin notas registradas.</td></tr>
            ) : notas.map((n) => (
              <tr key={n.id}>
                <td className="py-2.5 text-xs">{fmtDate(n.created_at)}</td>
                <td className="py-2.5"><span className={`badge ${n.tipo === 'CREDITO' ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}`}>{n.tipo}</span></td>
                <td className="py-2.5 font-bold">#{n.numero_factura}</td>
                <td className="py-2.5">{n.tercero_nombre}</td>
                <td className="py-2.5 text-xs">{n.motivo}</td>
                <td className="py-2.5 font-bold">{fmtMoney(n.valor)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {showAcuerdo && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={crearAcuerdo} className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4">
            <h3 className="font-bold text-lg">Nuevo Acuerdo de Pago / Venta</h3>
            <div>
              <label className="label">Tipo</label>
              <select className="input" value={aForm.tipo} onChange={(e) => setAForm({ ...aForm, tipo: e.target.value })}>
                <option value="FINANCIACION_FACTURA">Financiación de Factura</option>
                <option value="VENTA_MEDIDOR">Venta de Medidor</option>
                <option value="VENTA_ACOMETIDA">Venta de Acometida / Matrícula</option>
              </select>
            </div>
            <div>
              <label className="label">Suscripción (Buscar por ID, nombre, cédula, medidor o finca) *</label>
              <SearchableSelect
                endpoint="/core/suscripciones"
                placeholder="Escriba ID, nombre, cédula, medidor o finca..."
                value={aForm.suscripcion_id}
                selectedLabel={pickedSusLabel}
                getLabel={(s) => `#${s.codigo_suscripcion} — ${s.tercero_nombre} (${s.direccion})`}
                onSelect={(s) => {
                  setAForm({ ...aForm, suscripcion_id: s ? s.id : '' });
                  setPickedSusLabel(s ? `#${s.codigo_suscripcion} — ${s.tercero_nombre} (${s.direccion})` : '');
                }}
                renderOption={(s) => (
                  <div>
                    <p className="font-bold text-slate-900 text-xs">#{s.codigo_suscripcion} — {s.tercero_nombre}</p>
                    <p className="text-[11px] text-slate-500">Doc: {s.tercero_documento} • Med: {s.numero_medidor} • {s.direccion}</p>
                  </div>
                )}
                required
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label">Valor Total *</label>
                <input className="input" type="number" required value={aForm.valor_total} onChange={(e) => setAForm({ ...aForm, valor_total: e.target.value })} />
              </div>
              <div>
                <label className="label">Cuota Inicial</label>
                <input className="input" type="number" value={aForm.cuota_inicial} onChange={(e) => setAForm({ ...aForm, cuota_inicial: e.target.value })} />
              </div>
              <div>
                <label className="label">Núm. Cuotas</label>
                <input className="input" type="number" value={aForm.numero_cuotas} onChange={(e) => setAForm({ ...aForm, numero_cuotas: e.target.value })} />
              </div>
              <div>
                <label className="label">Interés (%)</label>
                <input className="input" type="number" step="0.1" value={aForm.tasa_interes} onChange={(e) => setAForm({ ...aForm, tasa_interes: e.target.value })} />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowAcuerdo(false)} className="btn-secondary">Cancelar</button>
              <button type="submit" className="btn-primary">Guardar Acuerdo</button>
            </div>
          </form>
        </div>
      )}

      {showNota && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={crearNota} className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4">
            <h3 className="font-bold text-lg">Registrar Nota Crédito / Débito</h3>
            <div>
              <label className="label">Tipo</label>
              <select className="input" value={nForm.tipo} onChange={(e) => setNForm({ ...nForm, tipo: e.target.value })}>
                <option value="CREDITO">Nota Crédito (Descuenta de la factura)</option>
                <option value="DEBITO">Nota Débito (Suma a la factura)</option>
              </select>
            </div>
            <div>
              <label className="label">Factura (Buscar por # factura, ID suscripción, nombre o cédula) *</label>
              <SearchableSelect
                endpoint="/op/facturas"
                placeholder="Escriba # factura, ID suscr, nombre o cédula..."
                value={nForm.factura_id}
                selectedLabel={pickedFacLabel}
                getLabel={(f) => `Fac #${f.numero_factura} — ${f.tercero_nombre} (Saldo: ${fmtMoney(f.saldo)})`}
                onSelect={(f) => {
                  setNForm({ ...nForm, factura_id: f ? f.id : '' });
                  setPickedFacLabel(f ? `Fac #${f.numero_factura} — ${f.tercero_nombre} (Saldo: ${fmtMoney(f.saldo)})` : '');
                }}
                renderOption={(f) => (
                  <div className="flex justify-between items-center gap-2">
                    <div>
                      <p className="font-bold text-slate-900 text-xs">Fac #{f.numero_factura} • Suscr #{f.codigo_suscripcion} — {f.tercero_nombre}</p>
                      <p className="text-[11px] text-slate-500">Doc: {f.tercero_documento} • {f.periodo_nombre}</p>
                    </div>
                    <span className="font-bold text-xs text-rose-600">{fmtMoney(f.saldo)}</span>
                  </div>
                )}
                required
              />
            </div>
            <div>
              <label className="label">Valor *</label>
              <input className="input" type="number" required value={nForm.valor} onChange={(e) => setNForm({ ...nForm, valor: e.target.value })} />
            </div>
            <div>
              <label className="label">Motivo *</label>
              <input className="input" required value={nForm.motivo} onChange={(e) => setNForm({ ...nForm, motivo: e.target.value })} />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowNota(false)} className="btn-secondary">Cancelar</button>
              <button type="submit" className="btn-primary">Aplicar Nota</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
