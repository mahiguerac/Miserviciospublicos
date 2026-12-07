import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Users, Home, FileCheck2, MapPin, Gauge, Wallet, FileText, Sliders,
  AlertCircle, CheckCircle2, Clock, TrendingUp
} from 'lucide-react';
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid,
  PieChart, Pie, Cell, Legend
} from 'recharts';
import { apiFetch, fmtMoney } from '../../api/client';

const quickCards = [
  { to: '/terceros', title: 'Terceros', sub: 'Registrar / Consultar', icon: Users, color: 'from-sky-500 to-blue-600' },
  { to: '/propiedades', title: 'Propiedades', sub: 'Medidores y Cambios', icon: Home, color: 'from-indigo-500 to-violet-600' },
  { to: '/suscripciones', title: 'Suscripciones', sub: 'Seguimiento 360°', icon: FileCheck2, color: 'from-amber-500 to-orange-500' },
  { to: '/rutas', title: 'Rutas', sub: 'Orden de Recorrido', icon: MapPin, color: 'from-rose-500 to-pink-600' },
  { to: '/lecturas', title: 'Lecturas', sub: 'Medición y Cierre', icon: Gauge, color: 'from-cyan-500 to-teal-600' },
  { to: '/recaudos', title: 'Recaudos', sub: 'Caja, Excel y Portal', icon: Wallet, color: 'from-emerald-500 to-green-600' },
  { to: '/facturas', title: 'Facturas', sub: 'Liquidar y PDF', icon: FileText, color: 'from-fuchsia-500 to-purple-600' },
  { to: '/tarifas', title: 'Tarifas', sub: 'Conceptos y Tramos', icon: Sliders, color: 'from-slate-700 to-slate-900' },
];

export default function DashboardPage() {
  const [data, setData] = useState(null);

  useEffect(() => {
    apiFetch('/dashboard').then(setData);
  }, []);

  if (!data) return <div className="p-8 text-slate-500">Cargando indicadores del acueducto...</div>;

  const { kpis, facturadoVsRecaudado, saldoPorSector, periodoActivo } = data;
  const pieData = [
    { name: 'Recaudado', value: Number(kpis.total_recaudado || 0) },
    { name: 'Pendiente', value: Number(kpis.cartera_pendiente || 0) },
  ];

  return (
    <div className="space-y-6">
      {/* Banner Período Activo */}
      <div className="rounded-2xl bg-gradient-to-r from-sky-700 via-blue-700 to-indigo-800 text-white p-5 flex flex-wrap items-center justify-between gap-4 shadow-md">
        <div>
          <p className="text-xs uppercase tracking-wider text-sky-200 font-semibold">Período Activo Actual</p>
          <h2 className="text-xl font-extrabold mt-0.5">
            {periodoActivo ? `${periodoActivo.nombre} (${periodoActivo.ciclo_nombre})` : 'Sin período activo'}
          </h2>
        </div>
        <div className="flex flex-wrap gap-3">
          {kpis.comprobantes_pendientes > 0 && (
            <Link to="/recaudos" className="bg-amber-400 text-slate-950 font-bold text-xs px-3.5 py-2 rounded-xl hover:bg-amber-300 transition">
              {kpis.comprobantes_pendientes} Comprobantes del Portal por Aprobar
            </Link>
          )}
          <Link to="/facturas" className="bg-white/15 hover:bg-white/25 text-white font-semibold text-xs px-3.5 py-2 rounded-xl transition">
            Ir a Facturación →
          </Link>
        </div>
      </div>

      {/* Accesos Rápidos Gráficos */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
        {quickCards.map((c) => {
          const Icon = c.icon;
          return (
            <Link
              key={c.to}
              to={c.to}
              className="bg-white rounded-2xl border border-slate-200/80 p-4 hover:shadow-md hover:-translate-y-0.5 transition flex items-center gap-3.5 group"
            >
              <div className={`w-11 h-11 rounded-2xl bg-gradient-to-br ${c.color} text-white flex items-center justify-center shadow-sm shrink-0 group-hover:scale-105 transition`}>
                <Icon className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <p className="font-bold text-slate-800 text-sm truncate">{c.title}</p>
                <p className="text-[11px] text-slate-500 truncate">{c.sub}</p>
              </div>
            </Link>
          );
        })}
      </div>

      {/* KPIs Principales */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="card flex items-center gap-4">
          <div className="w-11 h-11 rounded-2xl bg-sky-100 text-sky-600 flex items-center justify-center"><TrendingUp className="w-5 h-5" /></div>
          <div>
            <p className="text-xs font-semibold text-slate-500 uppercase">Total Facturado</p>
            <p className="text-xl font-extrabold text-slate-900">{fmtMoney(kpis.total_facturado)}</p>
          </div>
        </div>
        <div className="card flex items-center gap-4">
          <div className="w-11 h-11 rounded-2xl bg-emerald-100 text-emerald-600 flex items-center justify-center"><CheckCircle2 className="w-5 h-5" /></div>
          <div>
            <p className="text-xs font-semibold text-slate-500 uppercase">Total Recaudado</p>
            <p className="text-xl font-extrabold text-emerald-700">{fmtMoney(kpis.total_recaudado)}</p>
          </div>
        </div>
        <div className="card flex items-center gap-4">
          <div className="w-11 h-11 rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center"><AlertCircle className="w-5 h-5" /></div>
          <div>
            <p className="text-xs font-semibold text-slate-500 uppercase">Cartera Pendiente</p>
            <p className="text-xl font-extrabold text-rose-700">{fmtMoney(kpis.cartera_pendiente)}</p>
            <p className="text-[11px] text-slate-500">{kpis.usuarios_con_saldo} usuarios con saldo</p>
          </div>
        </div>
        <div className="card flex items-center gap-4">
          <div className="w-11 h-11 rounded-2xl bg-amber-100 text-amber-600 flex items-center justify-center"><Clock className="w-5 h-5" /></div>
          <div>
            <p className="text-xs font-semibold text-slate-500 uppercase">Suscripciones Activas</p>
            <p className="text-xl font-extrabold text-slate-900">{kpis.suscripciones_activas}</p>
            <p className="text-[11px] text-slate-500">{kpis.lecturas_pendientes} lecturas pendientes</p>
          </div>
        </div>
      </div>

      {/* Gráficos */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="card">
          <h3 className="font-bold text-slate-800 mb-3">Facturado vs Recaudado</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={pieData} dataKey="value" nameKey="name" innerRadius={55} outerRadius={85} paddingAngle={4}>
                  <Cell fill="#10b981" />
                  <Cell fill="#f43f5e" />
                </Pie>
                <Tooltip formatter={(v) => fmtMoney(v)} />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card lg:col-span-2">
          <h3 className="font-bold text-slate-800 mb-3">Cartera Pendiente por Sector / Vereda</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={saldoPorSector}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="sector" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 12 }} />
                <Tooltip formatter={(v) => fmtMoney(v)} />
                <Bar dataKey="saldo_pendiente" name="Saldo Pendiente" fill="#0284c7" radius={[8, 8, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {facturadoVsRecaudado.length > 0 && (
        <div className="card">
          <h3 className="font-bold text-slate-800 mb-3">Evolución Facturado vs Recaudado por Período</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={facturadoVsRecaudado}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="periodo" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 12 }} />
                <Tooltip formatter={(v) => fmtMoney(v)} />
                <Legend />
                <Bar dataKey="facturado" name="Facturado" fill="#38bdf8" radius={[6, 6, 0, 0]} />
                <Bar dataKey="recaudado" name="Recaudado" fill="#10b981" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </div>
  );
}
