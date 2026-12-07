import React, { useEffect, useState } from 'react';
import { FileSpreadsheet } from 'lucide-react';
import { apiFetch, apiDownload, fmtMoney, fmtDate } from '../../api/client';

export default function ContabilidadPage() {
  const [asientos, setAsientos] = useState([]);

  useEffect(() => {
    apiFetch('/op/contabilidad/exportar?formato=json').then(setAsientos);
  }, []);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">Integración Contable (PUC Colombia)</h2>
          <p className="text-sm text-slate-500">Exporta comprobantes contables de facturación y recaudos compatibles con Siigo, World Office, Alegra y Helisa.</p>
        </div>
        <button onClick={() => apiDownload('/op/contabilidad/exportar', 'comprobante_contable_puc.xlsx')} className="btn-success">
          <FileSpreadsheet className="w-4 h-4" /> Exportar Comprobante Excel PUC
        </button>
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-slate-500 uppercase">
              <th className="py-2">Fecha</th>
              <th className="py-2">Comprobante</th>
              <th className="py-2">Cuenta PUC</th>
              <th className="py-2">Tercero</th>
              <th className="py-2">Descripción</th>
              <th className="py-2 text-right">Débito</th>
              <th className="py-2 text-right">Crédito</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {asientos.slice(0, 60).map((a, idx) => (
              <tr key={idx} className="hover:bg-slate-50">
                <td className="py-2 text-xs">{fmtDate(a.Fecha)}</td>
                <td className="py-2 font-mono text-xs font-bold">{a.Comprobante}</td>
                <td className="py-2 font-mono text-xs text-sky-700 font-bold">{a.Cuenta_PUC}</td>
                <td className="py-2 text-xs">{a.Tercero} ({a.NIT_Tercero})</td>
                <td className="py-2 text-xs">{a.Descripcion}</td>
                <td className="py-2 text-right font-semibold">{a.Debito > 0 ? fmtMoney(a.Debito) : '-'}</td>
                <td className="py-2 text-right font-semibold">{a.Credito > 0 ? fmtMoney(a.Credito) : '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
