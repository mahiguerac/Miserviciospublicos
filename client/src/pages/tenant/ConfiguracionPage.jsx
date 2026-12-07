import React, { useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import { apiFetch } from '../../api/client';

export default function ConfiguracionPage() {
  const [tenant, setTenant] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    apiFetch('/core/config').then(setTenant);
  }, []);

  if (!tenant) return <div className="p-8 text-slate-500">Cargando configuración...</div>;
  const cfg = tenant.configuracion || {};

  function setCfg(key, val) {
    setTenant({ ...tenant, configuracion: { ...cfg, [key]: val } });
  }

  async function save(e) {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/core/config', { method: 'PUT', body: tenant });
      alert('Configuración guardada correctamente.');
    } catch (err) {
      alert(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-6 max-w-4xl">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">Configuración del Acueducto</h2>
          <p className="text-sm text-slate-500">Ajusta datos de facturación, impresoras térmicas, código de barras, pasarela de pago e IoT.</p>
        </div>
        <button type="submit" disabled={saving} className="btn-primary">
          <Save className="w-4 h-4" /> {saving ? 'Guardando...' : 'Guardar Cambios'}
        </button>
      </div>

      <div className="card grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="md:col-span-2">
          <label className="label">Nombre del Acueducto / E.S.P.</label>
          <input className="input" value={tenant.nombre} onChange={(e) => setTenant({ ...tenant, nombre: e.target.value })} />
        </div>
        <div>
          <label className="label">NIT</label>
          <input className="input" value={tenant.nit} onChange={(e) => setTenant({ ...tenant, nit: e.target.value })} />
        </div>
        <div>
          <label className="label">Teléfono / WhatsApp</label>
          <input className="input" value={tenant.telefono || ''} onChange={(e) => setTenant({ ...tenant, telefono: e.target.value, whatsapp: e.target.value })} />
        </div>
        <div className="md:col-span-2">
          <label className="label">Información de Cuentas Bancarias (Impresa en Factura y Portal)</label>
          <textarea className="input" rows={2} value={cfg.cuentas_bancarias || ''} onChange={(e) => setCfg('cuentas_bancarias', e.target.value)} />
        </div>
        <div className="md:col-span-2">
          <label className="label">Mensaje Informativo por Defecto en Facturas</label>
          <textarea className="input" rows={2} value={cfg.mensaje_factura_default || ''} onChange={(e) => setCfg('mensaje_factura_default', e.target.value)} />
        </div>
      </div>

      <div className="card grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label className="label">Impresora Térmica Portátil (App Móvil)</label>
          <select className="input" value={cfg.tipo_impresora || '80MM_GENERICA'} onChange={(e) => setCfg('tipo_impresora', e.target.value)}>
            <option value="80MM_GENERICA">80mm Térmica Genérica</option>
            <option value="105MM_ZEBRA">105mm Zebra (Recaudo Bancario)</option>
          </select>
        </div>
        <div>
          <label className="label">Tipo Código de Barras</label>
          <select className="input" value={cfg.tipo_codigo_barras || 'LOCAL'} onChange={(e) => setCfg('tipo_codigo_barras', e.target.value)}>
            <option value="LOCAL">Local (Oficinas Acueducto)</option>
            <option value="BANCO_GS1_128">Bancario GS1-128</option>
          </select>
        </div>
        <div>
          <label className="label">Convenio Bancario (para GS1-128)</label>
          <input className="input" value={cfg.convenio_banco || ''} onChange={(e) => setCfg('convenio_banco', e.target.value)} />
        </div>
        <div>
          <label className="label">Valor Limpieza de Medidor en Campo (COP)</label>
          <input className="input" type="number" value={cfg.valor_limpieza_medidor || 0} onChange={(e) => setCfg('valor_limpieza_medidor', Number(e.target.value))} />
        </div>
        <div>
          <label className="label">URL Pasarela de Pago Electrónico (Wompi / PSE)</label>
          <input className="input" value={cfg.pasarela_url || ''} onChange={(e) => setCfg('pasarela_url', e.target.value)} placeholder="https://checkout.wompi.co/..." />
        </div>
        <div>
          <label className="label">API Key Medidores Inteligentes (IoT)</label>
          <input className="input font-mono text-xs" value={cfg.iot_api_key || ''} onChange={(e) => setCfg('iot_api_key', e.target.value)} />
        </div>
        <div className="md:col-span-2 flex flex-wrap gap-6 pt-2 text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" checked={Boolean(cfg.usa_estratos)} onChange={(e) => setCfg('usa_estratos', e.target.checked)} /> Maneja Estratos</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={Boolean(cfg.cobra_limpieza_medidor)} onChange={(e) => setCfg('cobra_limpieza_medidor', e.target.checked)} /> Cobra Limpieza Medidor</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={Boolean(cfg.pago_electronico_activo)} onChange={(e) => setCfg('pago_electronico_activo', e.target.checked)} /> Pago Electrónico Activo</label>
        </div>
      </div>
    </form>
  );
}
