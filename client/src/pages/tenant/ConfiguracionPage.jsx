import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Save, Building2, QrCode, RefreshCw, Sliders, AlertTriangle, MapPin, UserCog, CreditCard, Upload, Layers, Crop, Trash2
} from 'lucide-react';
import { apiFetch } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import CiclosPage from './CiclosPage';
import EstratosPage from './EstratosPage';
import TarifasPage from './TarifasPage';
import MultasPage from './MultasPage';
import RutasPage from './RutasPage';
import UsuariosPage from './UsuariosPage';
import QrCropperModal from '../../components/QrCropperModal';

const TABS = [
  { id: 'general', label: 'Acueducto y Logo', icon: Building2, roles: ['TENANT_ADMIN'] },
  { id: 'factura', label: 'Factura, QR y Mensajes', icon: QrCode, roles: ['TENANT_ADMIN'] },
  { id: 'ciclos', label: 'Ciclos, Períodos y Cierres', icon: RefreshCw, roles: ['TENANT_ADMIN'] },
  { id: 'estratos', label: 'Estratos', icon: Layers, roles: ['TENANT_ADMIN', 'GESTOR'] },
  { id: 'tarifas', label: 'Tarifas y Conceptos', icon: Sliders, roles: ['TENANT_ADMIN', 'GESTOR'] },
  { id: 'multas', label: 'Programación de Multas', icon: AlertTriangle, roles: ['TENANT_ADMIN', 'GESTOR'] },
  { id: 'rutas', label: 'Rutas de Lectura', icon: MapPin, roles: ['TENANT_ADMIN', 'GESTOR', 'RECORREDOR'] },
  { id: 'usuarios', label: 'Usuarios y Perfiles', icon: UserCog, roles: ['TENANT_ADMIN'] },
  { id: 'electronicos', label: 'Fact. Electrónica y Pagos', icon: CreditCard, roles: ['TENANT_ADMIN'] },
];

export default function ConfiguracionPage({ defaultTab }) {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const allowedTabs = TABS.filter((t) => user?.rol === 'SUPERADMIN' || t.roles.includes(user?.rol));
  const initialTab = defaultTab || searchParams.get('tab') || allowedTabs[0]?.id || 'general';
  const [activeTab, setActiveTab] = useState(initialTab);
  const [tenant, setTenant] = useState(null);
  const [saving, setSaving] = useState(false);
  const [qrCropState, setQrCropState] = useState(null); // { file, url }

  useEffect(() => {
    if (defaultTab) setActiveTab(defaultTab);
    else if (searchParams.get('tab')) setActiveTab(searchParams.get('tab'));
  }, [defaultTab, searchParams]);

  const loadTenant = () => apiFetch('/core/config').then(setTenant);
  useEffect(() => { loadTenant(); }, []);

  function selectTab(id) {
    setActiveTab(id);
    setSearchParams({ tab: id });
    if (id === 'general') loadTenant();
  }

  if (!tenant) return <div className="p-8 text-slate-500">Cargando configuración...</div>;
  const cfg = tenant.configuracion || {};

  function setCfg(key, val) {
    setTenant({ ...tenant, configuracion: { ...cfg, [key]: val } });
  }

  async function save(e) {
    e.preventDefault();
    setSaving(true);
    try {
      const updated = await apiFetch('/core/config', { method: 'PUT', body: tenant });
      setTenant(updated);
      alert('Configuración guardada correctamente.');
    } catch (err) {
      alert(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function subirImagen(endpoint, file) {
    if (!file) return;
    const fd = new FormData();
    fd.append('archivo', file);
    try {
      const r = await apiFetch(endpoint, { method: 'POST', body: fd });
      setTenant(r.tenant);
      alert('Imagen cargada y aplicada correctamente.');
    } catch (err) {
      alert(err.message);
    }
  }

  async function guardarQrRecortado(croppedFile, decodedText) {
    const fd = new FormData();
    fd.append('archivo', croppedFile);
    try {
      const r = await apiFetch('/core/config/qr-pago', { method: 'POST', body: fd });
      let nextTenant = r.tenant;
      if (decodedText) {
        nextTenant = await apiFetch('/core/config', {
          method: 'PUT',
          body: { ...nextTenant, configuracion: { ...(nextTenant.configuracion || {}), qr_pago_texto: decodedText } },
        });
      }
      setTenant(nextTenant);
      setQrCropState(null);
      alert('Código QR recortado, optimizado y aplicado correctamente.');
    } catch (err) {
      alert(err.message);
    }
  }

  async function quitarImagenQr() {
    if (!confirm('¿Quitar la imagen QR actual? Si dejas texto QR configurado se generará un QR vectorial automático.')) return;
    try {
      const updated = await apiFetch('/core/config', {
        method: 'PUT',
        body: { ...tenant, configuracion: { ...cfg, qr_pago_url: '' } },
      });
      setTenant(updated);
    } catch (err) {
      alert(err.message);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">Centro de Configuración del Acueducto</h2>
          <p className="text-sm text-slate-500">
            Administra datos generales, logos, código QR de pago, ciclos/cierres, tarifas, multas, rutas, usuarios y conexiones electrónicas.
          </p>
        </div>
      </div>

      {/* Navegación por pestañas */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {allowedTabs.map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => selectTab(t.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition ${
                active ? 'bg-sky-600 text-white shadow-sm' : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-4 h-4" /> {t.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: GENERAL Y LOGO */}
      {activeTab === 'general' && (
        <form onSubmit={save} className="space-y-6 max-w-4xl">
          <div className="card grid grid-cols-1 md:grid-cols-3 gap-5 items-center">
            <div className="flex flex-col items-center justify-center p-4 bg-slate-50 rounded-2xl border border-dashed border-slate-300">
              {tenant.logo_url || cfg.logo_url ? (
                <img src={tenant.logo_url || cfg.logo_url} alt="Logo Acueducto" className="h-24 w-auto object-contain mb-3" />
              ) : (
                <div className="h-24 w-24 rounded-2xl bg-slate-200 flex items-center justify-center text-xs text-slate-500 mb-3">Sin logo</div>
              )}
              <label className="btn-secondary text-xs cursor-pointer">
                <Upload className="w-3.5 h-3.5" /> Subir Logo (PNG/JPG)
                <input type="file" accept="image/png,image/jpeg" className="hidden" onChange={(e) => subirImagen('/core/config/logo', e.target.files[0])} />
              </label>
            </div>
            <div className="md:col-span-2 grid grid-cols-1 md:grid-cols-2 gap-4">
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
              <div>
                <label className="label">Municipio</label>
                <input className="input" value={tenant.municipio || ''} onChange={(e) => setTenant({ ...tenant, municipio: e.target.value })} />
              </div>
              <div>
                <label className="label">Dirección Oficina</label>
                <input className="input" value={tenant.direccion || ''} onChange={(e) => setTenant({ ...tenant, direccion: e.target.value })} />
              </div>
            </div>
          </div>

          <div className="card space-y-4">
            <h3 className="font-bold text-slate-900">Reglas Generales del Servicio</h3>
            <div className="flex flex-wrap items-center gap-6 text-sm">
              <label className="flex items-center gap-2"><input type="checkbox" checked={Boolean(cfg.usa_estratos)} onChange={(e) => setCfg('usa_estratos', e.target.checked)} /> Maneja Estratos (1–6)</label>
              <button type="button" onClick={() => selectTab('estratos')} className="text-xs font-bold text-sky-700 hover:underline">
                Configurar lista de estratos →
              </button>
              <label className="flex items-center gap-2"><input type="checkbox" checked={Boolean(cfg.cobra_limpieza_medidor)} onChange={(e) => setCfg('cobra_limpieza_medidor', e.target.checked)} /> Cobra Limpieza Medidor en App Móvil</label>
            </div>
            {cfg.cobra_limpieza_medidor && (
              <div className="max-w-xs">
                <label className="label">Valor Limpieza Medidor (COP)</label>
                <input className="input" type="number" value={cfg.valor_limpieza_medidor || 0} onChange={(e) => setCfg('valor_limpieza_medidor', Number(e.target.value))} />
              </div>
            )}
            <div className="flex justify-end">
              <button type="submit" disabled={saving} className="btn-primary"><Save className="w-4 h-4" /> {saving ? 'Guardando...' : 'Guardar Configuración'}</button>
            </div>
          </div>
        </form>
      )}

      {/* TAB 2: FACTURA, CÓDIGO QR Y MENSAJES */}
      {activeTab === 'factura' && (
        <form onSubmit={save} className="space-y-6 max-w-4xl">
          <div className="card grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="label">Impresora Térmica Portátil (App Móvil)</label>
              <select className="input" value={cfg.tipo_impresora || '80MM_GENERICA'} onChange={(e) => setCfg('tipo_impresora', e.target.value)}>
                <option value="80MM_GENERICA">80mm Térmica Genérica (ESC/POS)</option>
                <option value="105MM_ZEBRA">105mm Zebra (ZPL / Bancario)</option>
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
            <div className="md:col-span-2">
              <label className="label">Información de Cuentas Bancarias (Impresa en Factura y Portal)</label>
              <textarea className="input" rows={2} value={cfg.cuentas_bancarias || ''} onChange={(e) => setCfg('cuentas_bancarias', e.target.value)} />
            </div>
            <div className="md:col-span-2">
              <label className="label">Mensaje Informativo por Defecto en Facturas</label>
              <textarea className="input" rows={2} value={cfg.mensaje_factura_default || ''} onChange={(e) => setCfg('mensaje_factura_default', e.target.value)} />
            </div>
          </div>

          <div className="card space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-bold text-slate-900">Código QR de Pago en Factura Física, PDF y Portal</h3>
                <p className="text-xs text-slate-500">
                  Al subir un QR bancario (Bancolombia Bre-B / Bold / Nequi), el sistema extrae su código exacto y genera un QR HD 100% nítido para PDF y térmica Bluetooth.
                </p>
              </div>
              <label className="flex items-center gap-2 text-sm font-semibold">
                <input type="checkbox" checked={cfg.qr_habilitado !== false} onChange={(e) => setCfg('qr_habilitado', e.target.checked)} /> Mostrar QR
              </label>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-center">
              <div className="flex flex-col items-center p-4 bg-slate-50 rounded-2xl border border-dashed border-slate-300 gap-2">
                {cfg.qr_pago_url ? (
                  <img src={cfg.qr_pago_url} alt="QR Pago" className="w-40 h-40 object-contain bg-white p-1.5 rounded-xl border border-slate-200" />
                ) : (
                  <div className="w-40 h-40 rounded-xl bg-slate-200 flex items-center justify-center text-xs text-slate-500 text-center p-3">
                    {cfg.qr_pago_texto ? 'QR vectorial nítido generado desde texto/URL' : 'Sin imagen QR'}
                  </div>
                )}
                <div className="flex flex-wrap justify-center gap-1.5">
                  <label className="btn-secondary text-xs cursor-pointer py-1.5 px-2.5">
                    <Upload className="w-3.5 h-3.5" /> Subir QR
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) setQrCropState({ file: f, url: null });
                        e.target.value = '';
                      }}
                    />
                  </label>
                  {cfg.qr_pago_url && (
                    <>
                      <button
                        type="button"
                        onClick={() => setQrCropState({ file: null, url: cfg.qr_pago_url })}
                        className="btn-secondary text-xs py-1.5 px-2.5"
                      >
                        <Crop className="w-3.5 h-3.5" /> Recortar / Mejorar
                      </button>
                      <button
                        type="button"
                        onClick={quitarImagenQr}
                        className="p-1.5 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                        title="Quitar imagen QR"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </>
                  )}
                </div>
              </div>
              <div className="md:col-span-2 space-y-3">
                <div>
                  <label className="label">Texto o URL del QR (para impresión térmica Bluetooth / QR dinámico)</label>
                  <input className="input" value={cfg.qr_pago_texto || ''} onChange={(e) => setCfg('qr_pago_texto', e.target.value)} placeholder="https://checkout.bold.co/... o llave QR Bancolombia" />
                </div>
                <div>
                  <label className="label">Etiqueta debajo del QR</label>
                  <input className="input" value={cfg.qr_pago_etiqueta || 'Escanea y paga con Bancolombia / Bold'} onChange={(e) => setCfg('qr_pago_etiqueta', e.target.value)} />
                </div>
              </div>
            </div>
            <div className="flex justify-end">
              <button type="submit" disabled={saving} className="btn-primary"><Save className="w-4 h-4" /> Guardar Personalización de Factura</button>
            </div>
          </div>
        </form>
      )}

      {activeTab === 'ciclos' && <CiclosPage />}
      {activeTab === 'estratos' && <EstratosPage onGoToTarifas={() => selectTab('tarifas')} />}
      {activeTab === 'tarifas' && <TarifasPage onGoToEstratos={() => selectTab('estratos')} />}
      {activeTab === 'multas' && <MultasPage />}
      {activeTab === 'rutas' && <RutasPage />}
      {activeTab === 'usuarios' && <UsuariosPage />}

      {/* TAB 8: FACTURACIÓN ELECTRÓNICA Y MEDIOS DE PAGO ELECTRÓNICOS */}
      {activeTab === 'electronicos' && (
        <form onSubmit={save} className="space-y-6 max-w-4xl">
          <div className="card space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900">Conexión Facturación Electrónica (DIAN)</h3>
              <label className="flex items-center gap-2 text-sm font-semibold">
                <input type="checkbox" checked={Boolean(cfg.fe_habilitada)} onChange={(e) => setCfg('fe_habilitada', e.target.checked)} /> Activar Facturación Electrónica
              </label>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="label">Proveedor Tecnológico</label>
                <select className="input" value={cfg.fe_proveedor || 'NINGUNO'} onChange={(e) => setCfg('fe_proveedor', e.target.value)}>
                  <option value="NINGUNO">No aplica (Documento equivalente E.S.P.)</option>
                  <option value="ALEGRA">Alegra API</option>
                  <option value="SIIGO">Siigo Nube API</option>
                  <option value="DATAICO">Dataico</option>
                  <option value="DIAN_PROPIA">Software Propio DIAN</option>
                </select>
              </div>
              <div>
                <label className="label">Ambiente</label>
                <select className="input" value={cfg.fe_ambiente || 'PRUEBAS'} onChange={(e) => setCfg('fe_ambiente', e.target.value)}>
                  <option value="PRUEBAS">Pruebas / Habilitación</option>
                  <option value="PRODUCCION">Producción</option>
                </select>
              </div>
              <div><label className="label">Resolución DIAN</label><input className="input" value={cfg.fe_resolucion || ''} onChange={(e) => setCfg('fe_resolucion', e.target.value)} /></div>
              <div><label className="label">Prefijo Autorizado</label><input className="input" value={cfg.fe_prefijo || ''} onChange={(e) => setCfg('fe_prefijo', e.target.value)} placeholder="Ej. FE" /></div>
              <div><label className="label">Endpoint API Facturación</label><input className="input" value={cfg.fe_api_url || ''} onChange={(e) => setCfg('fe_api_url', e.target.value)} /></div>
              <div><label className="label">Token / API Key</label><input className="input font-mono text-xs" type="password" value={cfg.fe_api_token || ''} onChange={(e) => setCfg('fe_api_token', e.target.value)} /></div>
            </div>
          </div>

          <div className="card space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900">Pasarela de Pagos Electrónicos (PSE / Tarjetas / Botón Bancolombia)</h3>
              <label className="flex items-center gap-2 text-sm font-semibold">
                <input type="checkbox" checked={Boolean(cfg.pago_electronico_activo)} onChange={(e) => setCfg('pago_electronico_activo', e.target.checked)} /> Activar Pago en Portal
              </label>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="label">Pasarela</label>
                <select className="input" value={cfg.pasarela_proveedor || 'WOMPI'} onChange={(e) => setCfg('pasarela_proveedor', e.target.value)}>
                  <option value="WOMPI">Wompi (Bancolombia / PSE / Nequi)</option>
                  <option value="BOLD">Bold Link / Botón</option>
                  <option value="EPAYCO">ePayco</option>
                  <option value="PAYU">PayU</option>
                </select>
              </div>
              <div><label className="label">Llave Pública / Comercio</label><input className="input font-mono text-xs" value={cfg.pasarela_public_key || ''} onChange={(e) => setCfg('pasarela_public_key', e.target.value)} /></div>
              <div className="md:col-span-2"><label className="label">URL Checkout / Enlace de Pago</label><input className="input" value={cfg.pasarela_url || ''} onChange={(e) => setCfg('pasarela_url', e.target.value)} placeholder="https://checkout.wompi.co/..." /></div>
              <div className="md:col-span-2"><label className="label">API Key Medidores Inteligentes (IoT)</label><input className="input font-mono text-xs" value={cfg.iot_api_key || ''} onChange={(e) => setCfg('iot_api_key', e.target.value)} /></div>
            </div>
            <div className="flex justify-end">
              <button type="submit" disabled={saving} className="btn-primary"><Save className="w-4 h-4" /> Guardar Conexiones</button>
            </div>
          </div>
        </form>
      )}

      {qrCropState && (
        <QrCropperModal
          sourceFile={qrCropState.file}
          sourceUrl={qrCropState.url}
          onCancel={() => setQrCropState(null)}
          onConfirm={guardarQrRecortado}
        />
      )}
    </div>
  );
}
