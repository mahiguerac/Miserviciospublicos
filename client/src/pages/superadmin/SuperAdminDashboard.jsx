import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Building2, DollarSign, Users, AlertCircle, ExternalLink } from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';
import { apiFetch, fmtMoney } from '../../api/client';
import { useAuth } from '../../context/AuthContext';

export default function SuperAdminDashboard() {
  const [data, setData] = useState(null);
  const { enterTenantAsSuperAdmin, isFullSuperAdmin } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    apiFetch('/superadmin/dashboard').then(setData);
  }, []);

  if (!data) return <div className="p-8 text-slate-500">Cargando panel global...</div>;
  const { kpis, clientes } = data;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold text-slate-900">Panel Global Superadministrador</h2>
        <p className="text-sm text-slate-500">Resumen de acueductos clientes, ingresos de la plataforma y estado operativo.</p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="card flex items-center gap-4">
          <div className="w-12 h-12 rounded-2xl bg-sky-100 text-sky-600 flex items-center justify-center">
            <Building2 className="w-6 h-6" />
          </div>
          <div>
            <p className="text-xs font-semibold text-slate-500 uppercase">Acueductos Activos</p>
            <p className="text-2xl font-extrabold text-slate-900">{kpis.activos} / {kpis.total_clientes}</p>
          </div>
        </div>

        <div className="card flex items-center gap-4">
          <div className="w-12 h-12 rounded-2xl bg-emerald-100 text-emerald-600 flex items-center justify-center">
            <DollarSign className="w-6 h-6" />
          </div>
          <div>
            <p className="text-xs font-semibold text-slate-500 uppercase">MRR Mensual SaaS</p>
            <p className="text-2xl font-extrabold text-slate-900">{fmtMoney(kpis.mrr_mensual)}</p>
          </div>
        </div>

        <div className="card flex items-center gap-4">
          <div className="w-12 h-12 rounded-2xl bg-amber-100 text-amber-600 flex items-center justify-center">
            <AlertCircle className="w-6 h-6" />
          </div>
          <div>
            <p className="text-xs font-semibold text-slate-500 uppercase">Por Cobrar Plataforma</p>
            <p className="text-2xl font-extrabold text-slate-900">{fmtMoney(kpis.pendiente_saas)}</p>
          </div>
        </div>

        <div className="card flex items-center gap-4">
          <div className="w-12 h-12 rounded-2xl bg-indigo-100 text-indigo-600 flex items-center justify-center">
            <Users className="w-6 h-6" />
          </div>
          <div>
            <p className="text-xs font-semibold text-slate-500 uppercase">Suscripciones Totales</p>
            <p className="text-2xl font-extrabold text-slate-900">{kpis.total_suscripciones}</p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="card">
          <h3 className="font-bold text-slate-800 mb-4">Mensualidad SaaS por Acueducto</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={clientes}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="codigo" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 12 }} />
                <Tooltip formatter={(v) => fmtMoney(v)} />
                <Bar dataKey="valor_mensual_saas" name="Valor Mensual" fill="#0284c7" radius={[8, 8, 0, 0]} />
                <Bar dataKey="deuda_saas" name="Saldo Pendiente" fill="#f43f5e" radius={[8, 8, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card overflow-x-auto">
          <h3 className="font-bold text-slate-800 mb-4">Acueductos Registrados</h3>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-slate-500 uppercase">
                <th className="py-2">Acueducto</th>
                <th className="py-2">Plan</th>
                <th className="py-2">Suscr.</th>
                <th className="py-2">Estado</th>
                {isFullSuperAdmin && <th className="py-2 text-right">Entrar</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {clientes.map((c) => (
                <tr key={c.id} className="hover:bg-slate-50">
                  <td className="py-3 pr-2">
                    <p className="font-bold text-slate-800">{c.codigo}</p>
                    <p className="text-xs text-slate-500 truncate max-w-[200px]">{c.nombre}</p>
                  </td>
                  <td className="py-3">
                    <p className="text-xs font-semibold">{c.plan_saas}</p>
                    <p className="text-xs text-slate-500">{fmtMoney(c.valor_mensual_saas)}/mes</p>
                  </td>
                  <td className="py-3 font-semibold">{c.suscripciones}</td>
                  <td className="py-3">
                    <span className={`badge ${c.estado === 'ACTIVO' ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'}`}>
                      {c.estado}
                    </span>
                  </td>
                  {isFullSuperAdmin && (
                    <td className="py-3 text-right">
                      <button
                        onClick={() => {
                          enterTenantAsSuperAdmin(c);
                          navigate('/');
                        }}
                        className="btn-secondary text-xs py-1 px-2.5"
                      >
                        <ExternalLink className="w-3.5 h-3.5" /> Administrar
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
