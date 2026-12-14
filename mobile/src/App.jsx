import React, { useEffect, useState, useMemo, useRef } from 'react';
import {
  Droplets, LogIn, Printer, RefreshCw, Search, Wifi, WifiOff,
  CheckCircle2, ArrowRight, RotateCcw, LogOut, ClipboardList, Bluetooth, Download,
  MapPin, Eye, X
} from 'lucide-react';
import QRCode from 'qrcode';
import { Network } from '@capacitor/network';
import { getDb, persistDb, queryAll, setMeta, getMeta, resetLocalDb } from './db/sqlite';
import { liquidarOffline } from './services/offlineBilling';
import { listPairedPrinters, printFacturaBluetooth, parseDetallesFactura } from './services/printerService';
import { apiCall, syncDownAll, syncUpPending, isOnlineNow, clearLocalTenantData, normalizeServerUrl } from './services/syncService';
import { captureCurrentGps, isValidCoordPair } from './services/gpsService';
import MobileMapView from './components/MobileMapView';

function fmtMoney(val) {
  return '$' + Math.round(Number(val || 0)).toLocaleString('es-CO');
}

function foldText(v) {
  return String(v ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export default function App() {
  const [ready, setReady] = useState(false);
  const [initError, setInitError] = useState('');
  const [user, setUser] = useState(null);
  const [tenant, setTenant] = useState(null);
  const [periodo, setPeriodo] = useState(null);
  const [limpiezaConfig, setLimpiezaConfig] = useState({ habilitado: false, valor: 0 });
  const [qrConfig, setQrConfig] = useState({ habilitado: false, texto: '', etiqueta: '' });

  // Login form
  const [serverUrl, setServerUrl] = useState('https://miserviciospublicos.mash86.com');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginStatus, setLoginStatus] = useState('');
  const [loginErr, setLoginErr] = useState('');

  // App state
  const [tab, setTab] = useState('RUTA'); // RUTA | MAPA | IMPRESAS | CONFIG
  const [online, setOnline] = useState(true);
  const [rutas, setRutas] = useState([]);
  const [rutaId, setRutaId] = useState('ALL');
  const [suscripciones, setSuscripciones] = useState([]);
  const [allSuscripciones, setAllSuscripciones] = useState([]);
  const [facturasLocales, setFacturasLocales] = useState([]);
  const [q, setQ] = useState('');
  const [visiblePendientes, setVisiblePendientes] = useState(40);
  const [qImpresas, setQImpresas] = useState('');
  const [visibleImpresas, setVisibleImpresas] = useState(40);
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncMsg, setSyncMsg] = useState('');

  // Facturar usuario seleccionado + GPS automático silencioso
  const [selectedSus, setSelectedSus] = useState(null);
  const [lecturaActual, setLecturaActual] = useState('');
  const [limpiezaMarcada, setLimpiezaMarcada] = useState(false);
  const [novedad, setNovedad] = useState('');
  const [billingBusy, setBillingBusy] = useState(false);
  const gpsRef = useRef({ latitud: null, longitud: null, precision_gps: null, fresh: false, susId: null });
  const [previewReceipt, setPreviewReceipt] = useState(null);
  const [qrDataUrl, setQrDataUrl] = useState('');

  // Impresora Bluetooth
  const [printers, setPrinters] = useState([]);
  const [printerAddr, setPrinterAddr] = useState('WEB-PREVIEW');
  const [printerType, setPrinterType] = useState('80MM_GENERICA');

  async function refreshFromSqlite() {
    const db = await getDb();
    setUser(await getMeta('user', null));
    const savedUrl = await getMeta('server_url', null);
    if (savedUrl) {
      const fixedUrl = String(savedUrl).trim().replace(/^http:\/\/miserviciospublicos\.mash86\.com/i, 'https://miserviciospublicos.mash86.com');
      setServerUrl(fixedUrl);
      if (fixedUrl !== savedUrl) {
        await setMeta('server_url', fixedUrl);
      }
    }
    const t = await getMeta('tenant', null);
    setTenant(t);
    setPeriodo(await getMeta('periodo', null));
    setLimpiezaConfig(await getMeta('limpieza_medidor', { habilitado: false, valor: 0 }));
    const qr = await getMeta('qr_pago', { habilitado: false, texto: '', etiqueta: '' });
    setQrConfig(qr);

    if (t?.configuracion?.tipo_impresora) {
      setPrinterType(await getMeta('printer_type', t.configuracion.tipo_impresora));
    }
    setPrinterAddr(await getMeta('printer_addr', 'WEB-PREVIEW'));

    setRutas(queryAll(db, `SELECT * FROM rutas ORDER BY id ASC`));
    setSuscripciones(
      queryAll(db, `SELECT * FROM suscripciones WHERE facturada = 0 ORDER BY orden_ruta ASC, codigo_suscripcion ASC`)
    );
    setAllSuscripciones(
      queryAll(db, `SELECT * FROM suscripciones ORDER BY orden_ruta ASC, codigo_suscripcion ASC`)
    );
    setFacturasLocales(
      queryAll(db, `SELECT * FROM facturas_locales ORDER BY id DESC`)
    );
  }

  async function bootstrapApp() {
    setInitError('');
    setReady(false);
    try {
      await getDb();
      await refreshFromSqlite();
      try {
        setOnline(await isOnlineNow());
      } catch {
        setOnline(typeof navigator !== 'undefined' ? navigator.onLine : true);
      }
      setReady(true);
    } catch (err) {
      setInitError(err?.message || 'Error iniciando base de datos local SQLite');
    }
  }

  useEffect(() => {
    bootstrapApp();

    // Sensor de conectividad automático para transmitir al recuperar señal
    let listener;
    try {
      Network.addListener('networkStatusChange', async (st) => {
        setOnline(st.connected);
        if (st.connected) {
          try {
            const r = await syncUpPending();
            if (r.procesadas > 0) {
              setSyncMsg(`Auto-sincronizado: ${r.procesadas} lecturas/facturas enviadas`);
              await refreshFromSqlite();
            }
          } catch {
            // reintentará en el próximo ciclo
          }
        }
      }).then((l) => { listener = l; }).catch(() => {});
    } catch {
      // fallback sin listener nativo
    }

    const interval = setInterval(async () => {
      const isOn = await isOnlineNow();
      setOnline(isOn);
      if (isOn) {
        try {
          const r = await syncUpPending();
          if (r.procesadas > 0) {
            setSyncMsg(`Auto-sincronizado: ${r.procesadas} registros subidos`);
            await refreshFromSqlite();
          }
        } catch {
          // silencioso
        }
      }
    }, 30000);

    return () => {
      if (listener) listener.remove();
      clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    if (!syncMsg) return;
    const t = setTimeout(() => setSyncMsg(''), 4500);
    return () => clearTimeout(t);
  }, [syncMsg]);

  useEffect(() => {
    if (qrConfig?.habilitado && qrConfig?.texto) {
      QRCode.toDataURL(qrConfig.texto, { width: 240, margin: 2 }).then(setQrDataUrl).catch(() => setQrDataUrl(qrConfig?.image_base64 || ''));
    } else if (qrConfig?.habilitado && qrConfig?.image_base64) {
      setQrDataUrl(qrConfig.image_base64);
    } else {
      setQrDataUrl('');
    }
  }, [qrConfig]);

  async function handleLogin(e) {
    e.preventDefault();
    setLoginErr('');
    setLoginBusy(true);
    setLoginStatus('Autenticando usuario...');
    try {
      const normalizedUrl = normalizeServerUrl(serverUrl).replace(/^http:\/\/miserviciospublicos\.mash86\.com/i, 'https://miserviciospublicos.mash86.com');
      const cleanUser = username.trim();
      if (normalizedUrl && normalizedUrl !== serverUrl) setServerUrl(normalizedUrl);
      const auth = await apiCall(normalizedUrl, '/auth/login', {
        method: 'POST',
        body: { username: cleanUser, password, client_type: 'mobile' },
      });
      if (!auth.user?.tenant_id) {
        throw new Error('Este usuario pertenece a consola global. Ingresa con un usuario de acueducto (ej. recorredor o admin).');
      }
      setLoginStatus('Descargando ruta, suscriptores y tarifas...');
      await clearLocalTenantData();
      await setMeta('server_url', normalizedUrl);
      await setMeta('token', auth.token);
      await syncDownAll(normalizedUrl, auth.token);
      await setMeta('user', auth.user);
      await refreshFromSqlite();
    } catch (err) {
      await clearLocalTenantData().catch(() => {});
      setLoginErr(err.message);
    } finally {
      setLoginBusy(false);
      setLoginStatus('');
    }
  }

  async function handleActualizarDatos() {
    setSyncBusy(true);
    setSyncMsg('');
    try {
      await syncUpPending();
      const sUrl = await getMeta('server_url');
      const tok = await getMeta('token');
      const payload = await syncDownAll(sUrl, tok);
      await refreshFromSqlite();
      setSyncMsg(`Datos actualizados: ${payload.suscripciones?.length || 0} suscripciones descargadas.`);
    } catch (err) {
      setSyncMsg(`Error: ${err.message}`);
    } finally {
      setSyncBusy(false);
    }
  }

  async function handleSubirPendientes() {
    setSyncBusy(true);
    try {
      const r = await syncUpPending();
      await refreshFromSqlite();
      if (r.skipped) setSyncMsg('Sin conexión a internet. Se enviará automáticamente al detectar señal.');
      else setSyncMsg(`Sincronización completa: ${r.procesadas} lecturas y ${r.facturas_creadas} facturas subidas.`);
    } catch (err) {
      setSyncMsg(`Error al sincronizar: ${err.message}`);
    } finally {
      setSyncBusy(false);
    }
  }

  async function buscarImpresoras() {
    try {
      const devs = await listPairedPrinters();
      setPrinters(devs);
    } catch (err) {
      alert(err.message);
    }
  }

  const pendientesFiltradas = useMemo(() => {
    const clean = foldText(q).replace(/^#+/, '').trim();
    const tokens = clean ? clean.split(/\s+/).filter(Boolean) : [];
    const base = suscripciones.filter((s) => {
      if (rutaId !== 'ALL' && String(s.ruta_id) !== String(rutaId)) return false;
      if (tokens.length === 0) return true;
      const haystack = foldText([
        s.codigo_suscripcion,
        s.tercero_nombre,
        s.documento,
        s.numero_medidor,
        s.direccion,
        s.barrio_nombre,
        s.estrato ? `estrato ${s.estrato}` : '',
      ].join(' '));
      return tokens.every((tok) => haystack.includes(tok));
    });
    if (!clean) return base;
    const score = (s) => {
      const cod = String(s.codigo_suscripcion ?? '');
      const med = foldText(s.numero_medidor);
      const doc = foldText(s.documento);
      const nom = foldText(s.tercero_nombre);
      const dir = foldText(s.direccion);
      if (cod === clean) return 0;
      if (med === clean || doc === clean) return 1;
      if (cod.startsWith(clean)) return 2;
      if (med.startsWith(clean) || doc.startsWith(clean)) return 3;
      if (nom.startsWith(clean) || dir.startsWith(clean)) return 4;
      return 5;
    };
    return [...base].sort((a, b) => score(a) - score(b));
  }, [suscripciones, rutaId, q]);

  const impresasFiltradas = useMemo(() => {
    const clean = foldText(qImpresas).replace(/^#+/, '').trim();
    const tokens = clean ? clean.split(/\s+/).filter(Boolean) : [];
    if (tokens.length === 0) return facturasLocales;
    const base = facturasLocales.filter((f) => {
      const haystack = foldText([
        f.codigo_suscripcion,
        f.numero_factura_ref,
        f.tercero_nombre,
        f.documento,
        f.numero_medidor,
        f.direccion,
        f.barrio_nombre,
        f.codigo_barras,
      ].join(' '));
      return tokens.every((tok) => haystack.includes(tok));
    });
    const score = (f) => {
      const cod = String(f.codigo_suscripcion ?? '');
      const fac = foldText(f.numero_factura_ref);
      const bar = foldText(f.codigo_barras);
      const med = foldText(f.numero_medidor);
      const doc = foldText(f.documento);
      const nom = foldText(f.tercero_nombre);
      const dir = foldText(f.direccion);
      if (cod === clean || fac === clean || bar === clean) return 0;
      if (med === clean || doc === clean) return 1;
      if (cod.startsWith(clean) || fac.startsWith(clean) || med.startsWith(clean) || doc.startsWith(clean)) return 2;
      if (nom.startsWith(clean) || dir.startsWith(clean)) return 3;
      return 4;
    };
    return [...base].sort((a, b) => score(a) - score(b));
  }, [facturasLocales, qImpresas]);

  const mapaFiltradas = useMemo(() => {
    return allSuscripciones.filter((s) => {
      if (rutaId !== 'ALL' && String(s.ruta_id) !== String(rutaId)) return false;
      return isValidCoordPair(s.latitud, s.longitud);
    });
  }, [allSuscripciones, rutaId]);

  function selectSuscripcionConGps(s) {
    setSelectedSus(s);
    setLecturaActual(s.lectura_actual > 0 ? String(s.lectura_actual) : '');
    setLimpiezaMarcada(false);
    setNovedad('');

    const hasPrev = isValidCoordPair(s.latitud, s.longitud);
    const susId = s.suscripcion_id;
    gpsRef.current = {
      latitud: hasPrev ? Number(s.latitud) : null,
      longitud: hasPrev ? Number(s.longitud) : null,
      precision_gps: s.precision_gps || null,
      fresh: false,
      susId,
    };

    // Precaptura silenciosa en segundo plano para tener el GPS listo al enviar a facturar
    captureCurrentGps()
      .then((gps) => {
        if (gpsRef.current.susId === susId) {
          gpsRef.current = {
            latitud: gps.latitud,
            longitud: gps.longitud,
            precision_gps: gps.precision_gps,
            fresh: true,
            susId,
          };
        }
      })
      .catch(() => {
        // se intentará nuevamente de forma automática al emitir la factura
      });
  }

  const [calculoEnVivo, setCalculoEnVivo] = useState(null);
  useEffect(() => {
    if (!selectedSus || lecturaActual === '') {
      setCalculoEnVivo(null);
      return;
    }
    (async () => {
      const db = await getDb();
      const res = liquidarOffline(db, {
        tenant,
        periodo,
        limpiezaConfig,
        suscripcion: selectedSus,
        lecturaActual: Number(lecturaActual),
        limpiezaMarcada,
        novedad,
      });
      setCalculoEnVivo(res);
    })();
  }, [selectedSus, lecturaActual, limpiezaMarcada, novedad]);

  async function generarEImprimir() {
    if (!selectedSus || lecturaActual === '' || billingBusy) return;
    if (Number(lecturaActual) < Number(selectedSus.lectura_anterior)) {
      if (!confirm('La lectura actual es menor a la anterior. ¿Desea continuar?')) return;
    }

    setBillingBusy(true);
    try {
      // Captura automática de GPS del sitio al enviar a facturar (sin bloquear si no hay señal)
      let latGuardar = isValidCoordPair(gpsRef.current.latitud, gpsRef.current.longitud)
        ? Number(gpsRef.current.latitud)
        : (isValidCoordPair(selectedSus.latitud, selectedSus.longitud) ? Number(selectedSus.latitud) : null);
      let lngGuardar = isValidCoordPair(gpsRef.current.latitud, gpsRef.current.longitud)
        ? Number(gpsRef.current.longitud)
        : (isValidCoordPair(selectedSus.latitud, selectedSus.longitud) ? Number(selectedSus.longitud) : null);
      let precGuardar = gpsRef.current.precision_gps ?? selectedSus.precision_gps ?? null;

      if (!gpsRef.current.fresh) {
        try {
          const gps = await Promise.race([
            captureCurrentGps(),
            new Promise((_, reject) => setTimeout(() => reject(new Error('gps_timeout')), 2000)),
          ]);
          if (isValidCoordPair(gps?.latitud, gps?.longitud)) {
            latGuardar = Number(gps.latitud);
            lngGuardar = Number(gps.longitud);
            precGuardar = gps.precision_gps ?? null;
          }
        } catch {
          // conservar coordenada previa si existe, o continuar sin GPS
        }
      }

      const db = await getDb();
      const calc = liquidarOffline(db, {
        tenant,
        periodo,
        limpiezaConfig,
        suscripcion: selectedSus,
        lecturaActual: Number(lecturaActual),
        limpiezaMarcada,
        novedad,
      });

      const ahoraIso = new Date().toISOString();
      const refLocal = `LOC-${selectedSus.codigo_suscripcion}-${Date.now().toString().slice(-4)}`;

      db.run(
        `INSERT INTO facturas_locales (
          suscripcion_id, codigo_suscripcion, numero_factura_ref, tercero_nombre, documento,
          direccion, barrio_nombre, numero_medidor, estrato,
          lectura_anterior, lectura_actual, consumo, promedio_consumo, limpieza_medidor, novedad,
          detalles_json, valor_periodo, saldo_anterior, total_pagar, codigo_barras, mensaje_notificacion,
          fecha_generacion, synced, latitud, longitud, precision_gps
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?,?)`,
        [
          selectedSus.suscripcion_id, selectedSus.codigo_suscripcion, refLocal,
          selectedSus.tercero_nombre, selectedSus.documento || '', selectedSus.direccion || '',
          selectedSus.barrio_nombre || '', selectedSus.numero_medidor || '', Number(selectedSus.estrato || 1),
          Number(selectedSus.lectura_anterior || 0), Number(lecturaActual), calc.consumo,
          Number(selectedSus.promedio_consumo || 0), limpiezaMarcada ? 1 : 0, novedad || null,
          JSON.stringify(calc.detalles), calc.valor_periodo, calc.saldo_anterior, calc.total_pagar,
          calc.codigo_barras, tenant?.configuracion?.mensaje_factura_default || '', ahoraIso,
          latGuardar, lngGuardar, precGuardar,
        ]
      );
      // Desaparece de la lista de pendientes inmediatamente y guarda GPS local del predio
      db.run(
        `UPDATE suscripciones
         SET facturada = 1, lectura_actual = ?,
             latitud = COALESCE(?, latitud), longitud = COALESCE(?, longitud), precision_gps = COALESCE(?, precision_gps)
         WHERE suscripcion_id = ?`,
        [Number(lecturaActual), latGuardar, lngGuardar, precGuardar, selectedSus.suscripcion_id]
      );
      await persistDb();

      const nuevaFactura = queryAll(db, `SELECT * FROM facturas_locales ORDER BY id DESC LIMIT 1`)[0];

      // Intentar impresión Bluetooth inmediatamente
      try {
        const pr = await printFacturaBluetooth({
          printerAddress: printerAddr,
          printerType,
          tenant,
          factura: nuevaFactura,
          periodo,
          qrConfig,
        });
        if (pr.mode === 'WEB_PREVIEW') {
          setPreviewReceipt(nuevaFactura);
        }
      } catch (err) {
        alert(`Factura guardada en SQLite, pero falló la impresora Bluetooth: ${err.message}. Puedes reimprimirla desde la pestaña Reimprimir.`);
      }

      // Subir en segundo plano si hay internet
      syncUpPending().then(() => refreshFromSqlite()).catch(() => {});

      const codFacturado = selectedSus.codigo_suscripcion;
      // Limpiar búsqueda y formulario automáticamente al terminar de facturar
      setQ('');
      setVisiblePendientes(40);
      setSelectedSus(null);
      setLecturaActual('');
      setLimpiezaMarcada(false);
      setNovedad('');
      setSyncMsg(`Factura Suscr #${codFacturado} generada (${fmtMoney(calc.total_pagar)})${latGuardar != null ? ' • GPS OK' : ''}`);
      await refreshFromSqlite();
    } finally {
      setBillingBusy(false);
    }
  }

  async function reimprimir(fac) {
    try {
      const pr = await printFacturaBluetooth({
        printerAddress: printerAddr,
        printerType,
        tenant,
        factura: fac,
        periodo,
        qrConfig,
      });
      if (pr.mode === 'WEB_PREVIEW') {
        setPreviewReceipt(fac);
      } else {
        alert(`Factura #${fac.codigo_suscripcion} reimpresa en impresora Bluetooth.`);
      }
    } catch (err) {
      alert(`Error imprimiendo: ${err.message}`);
    }
  }

  async function cerrarSesion() {
    if (facturasLocales.some((f) => f.synced === 0)) {
      if (!confirm('Tienes facturas pendientes por sincronizar en el dispositivo. ¿Seguro deseas cerrar sesión? Se borrarán los datos locales sin subir.')) return;
    }
    await clearLocalTenantData();
    setUser(null);
    setTab('RUTA');
    setSelectedSus(null);
    setSuscripciones([]);
    setFacturasLocales([]);
  }

  if (!ready) {
    if (initError) {
      return (
        <div className="min-h-screen bg-slate-100 flex items-center justify-center p-5">
          <div className="bg-white rounded-2xl p-6 max-w-md w-full shadow-lg space-y-4 text-center">
            <h2 className="text-base font-extrabold text-rose-700">No se pudo iniciar SQLite local</h2>
            <p className="text-xs text-slate-600 break-words bg-rose-50 p-3 rounded-xl border border-rose-200">{initError}</p>
            <div className="flex gap-2 justify-center">
              <button type="button" onClick={bootstrapApp} className="m-btn-primary text-xs px-4 py-2">
                Reintentar
              </button>
              <button
                type="button"
                onClick={async () => { await resetLocalDb(); await bootstrapApp(); }}
                className="m-btn-secondary text-xs px-4 py-2"
              >
                Reiniciar base local
              </button>
            </div>
          </div>
        </div>
      );
    }
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-2 text-slate-500 text-sm p-4">
        <div className="w-7 h-7 border-2 border-sky-600 border-t-transparent rounded-full animate-spin" />
        <span>Iniciando SQLite local...</span>
      </div>
    );
  }

  // PANTALLA LOGIN MÓVIL
  if (!user) {
    return (
      <div className="min-h-screen bg-gradient-to-b from-sky-700 to-slate-900 flex flex-col justify-center p-5">
        <div className="bg-white rounded-3xl p-6 shadow-2xl max-w-md w-full mx-auto space-y-5">
          <div className="text-center">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-sky-600 text-white flex items-center justify-center mb-3 shadow">
              <Droplets className="w-8 h-8" />
            </div>
            <h1 className="text-xl font-extrabold text-slate-900">MiServicios Móvil</h1>
            <p className="text-xs text-slate-500">Facturación en Sitio Offline + Impresión Bluetooth</p>
          </div>

          {loginErr && <div className="p-3 rounded-xl bg-rose-50 text-rose-700 text-xs font-medium">{loginErr}</div>}

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1 uppercase">Servidor Plataforma</label>
              <input className="m-input text-xs" type="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} required value={serverUrl} onChange={(e) => setServerUrl(e.target.value)} />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1 uppercase">Usuario Recorredor</label>
              <input className="m-input" autoCapitalize="none" autoCorrect="off" spellCheck={false} required value={username} onChange={(e) => setUsername(e.target.value)} placeholder="ej. lector_sanjorge" />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1 uppercase">Contraseña</label>
              <input className="m-input" type="password" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" />
            </div>
            <button type="submit" disabled={loginBusy} className="m-btn-primary w-full">
              <LogIn className="w-4 h-4" /> {loginBusy ? (loginStatus || 'Conectando...') : 'Ingresar y Descargar Ruta'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const pendientesSyncCount = facturasLocales.filter((f) => f.synced === 0).length;

  return (
    <div className="min-h-screen flex flex-col bg-slate-100 pb-20">
      {/* Top Bar */}
      <header className="bg-sky-700 text-white px-4 py-3 sticky top-0 z-30 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="font-bold text-sm truncate">{tenant?.codigo || 'ACUEDUCTO'} — Facturar Servicio</p>
            <p className="text-[11px] text-sky-100 truncate">
              {periodo ? periodo.nombre : 'Sin período activo'} • {suscripciones.length} pendientes
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold ${online ? 'bg-emerald-500 text-white' : 'bg-amber-400 text-slate-950'}`}>
              {online ? <><Wifi className="w-3 h-3" /> Online</> : <><WifiOff className="w-3 h-3" /> Offline</>}
            </span>
          </div>
        </div>
        {syncMsg && <p className="mt-1.5 text-[11px] bg-white/15 px-2.5 py-1 rounded-lg">{syncMsg}</p>}
      </header>

      <main className="flex-1 p-2.5 max-w-lg w-full mx-auto space-y-2.5">
        {/* TAB 1: RUTA Y PENDIENTES */}
        {tab === 'RUTA' && !selectedSus && (
          <>
            <div className="flex gap-2">
              <select className="m-input text-xs flex-1" value={rutaId} onChange={(e) => { setRutaId(e.target.value); setVisiblePendientes(40); }}>
                <option value="ALL">Todas las rutas ({suscripciones.length})</option>
                {rutas.map((r) => <option key={r.id} value={r.id}>{r.nombre}</option>)}
              </select>
              <button onClick={handleActualizarDatos} disabled={syncBusy || !online} className="m-btn-secondary py-2 px-3 text-xs shrink-0">
                <RefreshCw className={`w-4 h-4 ${syncBusy ? 'animate-spin' : ''}`} /> Actualizar
              </button>
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
              <input
                className="m-input pl-10 pr-9"
                placeholder="Buscar #ID, nombre, apellido, cédula, medidor, finca o vereda..."
                value={q}
                onChange={(e) => { setQ(e.target.value); setVisiblePendientes(40); }}
              />
              {q && (
                <button
                  type="button"
                  onClick={() => { setQ(''); setVisiblePendientes(40); }}
                  className="absolute right-2.5 top-2.5 p-1 rounded-lg text-slate-400 hover:text-slate-700"
                  title="Limpiar búsqueda"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {pendientesFiltradas.length > 0 && (
              <p className="text-[11px] font-semibold text-slate-500 px-1">
                Mostrando {Math.min(visiblePendientes, pendientesFiltradas.length)} de {pendientesFiltradas.length.toLocaleString('es-CO')} pendientes
              </p>
            )}

            {pendientesFiltradas.length === 0 ? (
              <div className="m-card text-center py-10 space-y-2">
                <CheckCircle2 className="w-10 h-10 text-emerald-500 mx-auto" />
                <p className="font-bold text-slate-800">¡Ruta completada!</p>
                <p className="text-xs text-slate-500">No hay usuarios pendientes por facturar en este filtro.</p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {pendientesFiltradas.slice(0, visiblePendientes).map((s) => (
                  <button
                    key={s.suscripcion_id}
                    onClick={() => selectSuscripcionConGps(s)}
                    className="m-card w-full text-left flex items-center justify-between gap-3 active:bg-sky-50"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded-lg bg-sky-100 text-sky-800 font-extrabold text-xs">
                          #{s.codigo_suscripcion}
                        </span>
                        <span className="text-xs font-mono text-slate-500">Med: {s.numero_medidor}</span>
                        {isValidCoordPair(s.latitud, s.longitud) && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 text-[10px] font-bold">
                            <MapPin className="w-3 h-3" /> GPS
                          </span>
                        )}
                      </div>
                      <p className="font-bold text-slate-900 text-sm truncate mt-1">{s.tercero_nombre}</p>
                      <p className="text-xs text-slate-500 truncate">{s.direccion} {s.barrio_nombre ? `• ${s.barrio_nombre}` : ''}</p>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        Lect. Ant: <b>{s.lectura_anterior}</b> • Prom: {s.promedio_consumo} m³
                        {Number(s.saldo_anterior) > 0 && <span className="text-rose-600 font-bold"> • Mora: {fmtMoney(s.saldo_anterior)}</span>}
                      </p>
                    </div>
                    <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                      <ArrowRight className="w-5 h-5" />
                    </div>
                  </button>
                ))}
                {visiblePendientes < pendientesFiltradas.length && (
                  <button
                    type="button"
                    onClick={() => setVisiblePendientes((n) => n + 40)}
                    className="m-btn-secondary w-full text-xs"
                  >
                    Mostrar más (+40) — quedan {(pendientesFiltradas.length - visiblePendientes).toLocaleString('es-CO')}
                  </button>
                )}
              </div>
            )}
          </>
        )}

        {/* PANTALLA ULTRA-COMPACTA DE LECTURA Y LIQUIDACIÓN EN SITIO (SIN SCROLL) */}
        {tab === 'RUTA' && selectedSus && (
          <div className="space-y-2">
            {/* Encabezado + Referencias combinados */}
            <div className="bg-white rounded-2xl border border-slate-200 p-2.5 shadow-sm space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedSus(null)}
                  className="text-[11px] font-bold text-sky-700 px-2 py-0.5 rounded-lg bg-sky-50"
                >
                  ← Ruta
                </button>
                <div className="flex items-center gap-1.5">
                  <span className="px-2 py-0.5 rounded-md bg-sky-600 text-white font-extrabold text-[11px]">
                    #{selectedSus.codigo_suscripcion}
                  </span>
                  <span className="text-[11px] font-mono text-slate-500">Med: {selectedSus.numero_medidor}</span>
                </div>
              </div>

              <div className="flex items-baseline justify-between gap-2">
                <h2 className="font-bold text-sm text-slate-900 truncate">{selectedSus.tercero_nombre}</h2>
                {tenant?.configuracion?.usa_estratos && (
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 shrink-0">
                    Est. {selectedSus.estrato || 1}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 truncate">{selectedSus.direccion}{selectedSus.barrio_nombre ? ` • ${selectedSus.barrio_nombre}` : ''}</p>

              <div className="grid grid-cols-3 gap-1.5 text-center bg-slate-50 px-2 py-1.5 rounded-xl">
                <div>
                  <p className="text-[9px] text-slate-500 uppercase leading-none">Lect. Ant.</p>
                  <p className="font-extrabold text-xs text-slate-900 mt-0.5">{selectedSus.lectura_anterior}</p>
                </div>
                <div>
                  <p className="text-[9px] text-slate-500 uppercase leading-none">Promedio</p>
                  <p className="font-extrabold text-xs text-slate-900 mt-0.5">{selectedSus.promedio_consumo} m³</p>
                </div>
                <div>
                  <p className="text-[9px] text-slate-500 uppercase leading-none">Saldo Ant.</p>
                  <p className={`font-extrabold text-xs mt-0.5 ${Number(selectedSus.saldo_anterior) > 0 ? 'text-rose-600' : 'text-slate-700'}`}>
                    {fmtMoney(selectedSus.saldo_anterior)}
                  </p>
                </div>
              </div>
            </div>

            {/* Captura ágil de lectura + novedad + limpieza */}
            <div className="bg-white rounded-2xl border border-slate-200 p-2.5 shadow-sm space-y-2">
              <div className="grid grid-cols-12 gap-2 items-end">
                <div className="col-span-7">
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[10px] font-bold text-slate-600 uppercase">Lectura Actual *</label>
                    {calculoEnVivo && (
                      <span className="text-[10px] font-extrabold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded">
                        Cons: {calculoEnVivo.consumo} m³
                      </span>
                    )}
                  </div>
                  <input
                    type="number"
                    inputMode="decimal"
                    autoFocus
                    className="m-input text-xl font-extrabold text-center text-sky-800 py-2"
                    value={lecturaActual}
                    onChange={(e) => setLecturaActual(e.target.value)}
                    placeholder="Lectura"
                  />
                </div>
                <div className="col-span-5">
                  <label className="block text-[10px] font-bold text-slate-600 mb-1 uppercase">Novedad</label>
                  <select className="m-input text-xs py-2.5 px-2" value={novedad} onChange={(e) => setNovedad(e.target.value)}>
                    <option value="">Normal</option>
                    <option value="MEDIDOR_DANADO">Med. dañado</option>
                    <option value="PREDIO_CERRADO">Predio cerrado</option>
                    <option value="FUGA_VISIBLE">Fuga visible</option>
                  </select>
                </div>
              </div>

              {/* Solo aparece si este acueducto tiene configurado el concepto Limpieza de Medidor */}
              {limpiezaConfig?.habilitado && (
                <label className="flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] font-bold text-amber-900">
                  <span>Incluir {limpiezaConfig.nombre || 'Limpieza medidor'} (+{fmtMoney(limpiezaConfig.valor)})</span>
                  <input type="checkbox" className="w-4 h-4" checked={limpiezaMarcada} onChange={(e) => setLimpiezaMarcada(e.target.checked)} />
                </label>
              )}
            </div>

            {/* Detalle compacto de factura */}
            {calculoEnVivo && (
              <div className="bg-sky-50 rounded-2xl border border-sky-200 p-2.5 space-y-1.5">
                <div className="flex justify-between items-center border-b border-sky-200 pb-1">
                  <span className="text-[11px] font-extrabold text-sky-900 uppercase">Detalle de Factura</span>
                  <span className="text-base font-extrabold text-sky-800">{fmtMoney(calculoEnVivo.total_pagar)}</span>
                </div>
                <div className="space-y-0.5 text-[11px]">
                  {calculoEnVivo.detalles.length === 0 ? (
                    <p className="text-[10px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-1.5">
                      Sin conceptos calculados. Pulsa "Actualizar" en la ruta.
                    </p>
                  ) : (
                    calculoEnVivo.detalles.map((d, i) => (
                      <div key={i} className="flex justify-between items-baseline gap-2">
                        <span className="text-slate-700 truncate">
                          {d.descripcion}
                          {Number(d.cantidad) > 1 && Number(d.valor_unitario) > 0 ? ` (${d.cantidad}×${fmtMoney(d.valor_unitario)})` : ''}
                        </span>
                        <span className="font-semibold text-slate-900 shrink-0">{fmtMoney(d.valor_actual)}</span>
                      </div>
                    ))
                  )}
                  {calculoEnVivo.saldo_anterior > 0 && (
                    <div className="flex justify-between text-[11px] text-rose-700 font-semibold pt-0.5 border-t border-sky-200/60">
                      <span>Saldo anterior en mora</span>
                      <span>{fmtMoney(calculoEnVivo.saldo_anterior)}</span>
                    </div>
                  )}
                </div>
              </div>
            )}

            <button
              onClick={generarEImprimir}
              disabled={lecturaActual === '' || billingBusy}
              className="m-btn-success w-full py-3 text-sm font-extrabold shadow-lg"
            >
              <Printer className="w-4 h-4" />
              {billingBusy ? 'Capturando GPS y Facturando...' : 'GENERAR E IMPRIMIR FACTURA'}
            </button>
          </div>
        )}

        {/* TAB 2: MAPA GPS DE PUNTOS DE LECTURA */}
        {tab === 'MAPA' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-bold text-slate-900 text-sm">
                Mapa de Ruta ({mapaFiltradas.length} con GPS de {allSuscripciones.length})
              </h2>
              <select className="m-input text-xs w-44 py-1.5" value={rutaId} onChange={(e) => setRutaId(e.target.value)}>
                <option value="ALL">Todas las rutas</option>
                {rutas.map((r) => <option key={r.id} value={r.id}>{r.nombre}</option>)}
              </select>
            </div>
            <MobileMapView
              points={mapaFiltradas}
              onOpenSuscripcion={(pt) => {
                setTab('RUTA');
                selectSuscripcionConGps(pt);
              }}
              heightClass="h-[60vh]"
            />
          </div>
        )}

        {/* TAB 3: FACTURAS IMPRESAS / REIMPRIMIR */}
        {tab === 'IMPRESAS' && (
          <div className="space-y-3">
            <div className="flex justify-between items-center">
              <h2 className="font-bold text-slate-900">Facturas Generadas ({impresasFiltradas.length})</h2>
              {pendientesSyncCount > 0 && (
                <button onClick={handleSubirPendientes} className="text-xs font-bold text-sky-700">
                  Subir {pendientesSyncCount} pendientes ↑
                </button>
              )}
            </div>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
              <input
                className="m-input pl-10 pr-9"
                placeholder="Buscar # factura, #ID suscripción, nombre, cédula, medidor o finca..."
                value={qImpresas}
                onChange={(e) => { setQImpresas(e.target.value); setVisibleImpresas(40); }}
              />
              {qImpresas && (
                <button
                  type="button"
                  onClick={() => { setQImpresas(''); setVisibleImpresas(40); }}
                  className="absolute right-2.5 top-2.5 p-1 rounded-lg text-slate-400 hover:text-slate-700"
                  title="Limpiar búsqueda"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            {impresasFiltradas.length === 0 ? (
              <div className="m-card text-center py-8 text-xs text-slate-400">No hay facturas generadas para este criterio.</div>
            ) : (
              <>
                {impresasFiltradas.slice(0, visibleImpresas).map((f) => {
                  const detList = parseDetallesFactura(f);
                  return (
                    <div key={f.id} className="m-card flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-extrabold text-xs text-sky-700">Suscr #{f.codigo_suscripcion}</span>
                          {f.numero_factura_ref && <span className="text-[11px] font-mono text-slate-500">#{f.numero_factura_ref}</span>}
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${f.synced ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-800'}`}>
                            {f.synced ? 'Sincronizada' : 'Pendiente Sync'}
                          </span>
                        </div>
                        <p className="font-bold text-sm text-slate-900 truncate">{f.tercero_nombre}</p>
                        <p className="text-xs text-slate-500">
                          Cons: {f.consumo} m³ • Total: <b className="text-slate-900">{fmtMoney(f.total_pagar)}</b>
                        </p>
                        {detList.length > 0 && (
                          <p className="text-[10px] text-slate-400 truncate">
                            {detList.map((d) => `${d.descripcion}: ${fmtMoney(d.valor_actual)}`).join(' • ')}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button onClick={() => setPreviewReceipt(f)} className="m-btn-secondary py-2 px-2.5 text-xs" title="Ver detalle de tirilla">
                          <Eye className="w-4 h-4" />
                        </button>
                        <button onClick={() => reimprimir(f)} className="m-btn-secondary py-2 px-3 text-xs">
                          <RotateCcw className="w-4 h-4" /> Reimprimir
                        </button>
                      </div>
                    </div>
                  );
                })}
                {visibleImpresas < impresasFiltradas.length && (
                  <button
                    type="button"
                    onClick={() => setVisibleImpresas((n) => n + 40)}
                    className="m-btn-secondary w-full text-xs"
                  >
                    Mostrar más (+40) — quedan {(impresasFiltradas.length - visibleImpresas).toLocaleString('es-CO')}
                  </button>
                )}
              </>
            )}
          </div>
        )}

        {/* TAB 3: IMPRESORA BLUETOOTH Y SINCRONIZACIÓN */}
        {tab === 'CONFIG' && (
          <div className="space-y-4">
            <div className="m-card space-y-3">
              <h3 className="font-bold text-sm flex items-center gap-2"><Bluetooth className="w-4 h-4 text-sky-600" /> Impresora Térmica Bluetooth</h3>
              <select
                className="m-input text-xs"
                value={printerType}
                onChange={async (e) => {
                  setPrinterType(e.target.value);
                  await setMeta('printer_type', e.target.value);
                }}
              >
                <option value="80MM_GENERICA">80mm Térmica Genérica (ESC/POS + QR)</option>
                <option value="105MM_ZEBRA">105mm Zebra (ZPL + Código Barras + QR)</option>
              </select>
              <button onClick={buscarImpresoras} className="m-btn-secondary w-full text-xs">
                Buscar Impresoras Bluetooth Emparejadas
              </button>
              {printers.length > 0 && (
                <select
                  className="m-input text-xs"
                  value={printerAddr}
                  onChange={async (e) => {
                    setPrinterAddr(e.target.value);
                    await setMeta('printer_addr', e.target.value);
                  }}
                >
                  {printers.map((p) => (
                    <option key={p.address} value={p.address}>{p.name} ({p.address})</option>
                  ))}
                </select>
              )}
            </div>

            <div className="m-card space-y-3">
              <h3 className="font-bold text-sm flex items-center gap-2"><RefreshCw className="w-4 h-4 text-emerald-600" /> Sincronización SQLite Offline</h3>
              <p className="text-xs text-slate-600">
                Facturas pendientes de subir al servidor: <b>{pendientesSyncCount}</b>
              </p>
              <button onClick={handleSubirPendientes} disabled={syncBusy || !online} className="m-btn-success w-full text-xs">
                Enviar Lecturas y Facturas al Servidor
              </button>
              <button onClick={handleActualizarDatos} disabled={syncBusy || !online} className="m-btn-primary w-full text-xs">
                <Download className="w-4 h-4" /> Descargar / Actualizar Ruta y Pagos
              </button>
            </div>

            <button onClick={cerrarSesion} className="m-btn w-full bg-rose-50 text-rose-700 border border-rose-200 text-xs">
              <LogOut className="w-4 h-4" /> Cerrar Sesión ({user.username})
            </button>
          </div>
        )}
      </main>

      {/* Bottom Navigation */}
      <nav className="fixed bottom-0 inset-x-0 bg-white border-t border-slate-200 grid grid-cols-4 h-16 z-30">
        <button onClick={() => setTab('RUTA')} className={`flex flex-col items-center justify-center text-[10px] font-bold ${tab === 'RUTA' ? 'text-sky-600' : 'text-slate-500'}`}>
          <ClipboardList className="w-5 h-5 mb-0.5" /> Facturar ({suscripciones.length})
        </button>
        <button onClick={() => { setSelectedSus(null); setTab('MAPA'); }} className={`flex flex-col items-center justify-center text-[10px] font-bold ${tab === 'MAPA' ? 'text-sky-600' : 'text-slate-500'}`}>
          <MapPin className="w-5 h-5 mb-0.5" /> Mapa ({mapaFiltradas.length})
        </button>
        <button onClick={() => setTab('IMPRESAS')} className={`flex flex-col items-center justify-center text-[10px] font-bold ${tab === 'IMPRESAS' ? 'text-sky-600' : 'text-slate-500'}`}>
          <Printer className="w-5 h-5 mb-0.5" /> Reimprimir ({facturasLocales.length})
        </button>
        <button onClick={() => setTab('CONFIG')} className={`flex flex-col items-center justify-center text-[10px] font-bold ${tab === 'CONFIG' ? 'text-sky-600' : 'text-slate-500'}`}>
          <Bluetooth className="w-5 h-5 mb-0.5" /> Sync / Imp.
        </button>
      </nav>

      {/* Vista Previa Tirilla Térmica (cuando se prueba desde navegador o botón Ver) */}
      {previewReceipt && (() => {
        const prevDetalles = parseDetallesFactura(previewReceipt);
        return (
          <div className="fixed inset-0 bg-slate-900/60 z-50 flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl max-w-xs w-full p-5 font-mono text-xs space-y-2 max-h-[85vh] overflow-y-auto shadow-2xl">
              <p className="text-center font-bold text-sm">{tenant?.nombre}</p>
              <p className="text-center text-[11px]">NIT: {tenant?.nit}</p>
              <hr className="border-dashed border-slate-400" />
              <p className="text-center font-bold">FACTURA {previewReceipt.numero_factura_ref}</p>
              {periodo?.nombre && <p>Período: {periodo.nombre}</p>}
              {periodo?.fecha_vencimiento && <p>Pago Oportuno: {String(periodo.fecha_vencimiento).slice(0, 10)}</p>}
              <p>Suscr: #{previewReceipt.codigo_suscripcion} | Med: {previewReceipt.numero_medidor}</p>
              <p>Usuario: {previewReceipt.tercero_nombre}</p>
              <p>Dir: {previewReceipt.direccion}{tenant?.configuracion?.usa_estratos ? ` | Est: ${previewReceipt.estrato || 1}` : ''}</p>
              <hr className="border-dashed border-slate-400" />
              <p>Lect Ant: {previewReceipt.lectura_anterior} | Act: {previewReceipt.lectura_actual}</p>
              <p className="font-bold">Consumo: {previewReceipt.consumo} m³ (Prom: {previewReceipt.promedio_consumo || 0})</p>
              <hr className="border-dashed border-slate-400" />
              <p className="font-bold text-[11px]">DETALLE DE LA FACTURA</p>
              {prevDetalles.map((d, i) => (
                <div key={i} className="space-y-0.5">
                  <div className="flex justify-between gap-2">
                    <span className="break-words">{d.descripcion}</span>
                    <span className="shrink-0 font-semibold">{fmtMoney(d.valor_actual)}</span>
                  </div>
                  {Number(d.cantidad) > 1 && Number(d.valor_unitario) > 0 && (
                    <p className="text-[10px] text-slate-500 pl-1">
                      {d.cantidad} m³ × {fmtMoney(d.valor_unitario)}
                    </p>
                  )}
                </div>
              ))}
              <hr className="border-dashed border-slate-400" />
              <div className="flex justify-between text-[11px]">
                <span>Subtotal Período</span>
                <span>{fmtMoney(previewReceipt.valor_periodo ?? prevDetalles.reduce((a, b) => a + Number(b.valor_actual || 0), 0))}</span>
              </div>
              <div className="flex justify-between text-[11px]">
                <span>Saldo Anterior</span>
                <span>{fmtMoney(previewReceipt.saldo_anterior || 0)}</span>
              </div>
              <hr className="border-dashed border-slate-400" />
              <p className="text-center font-bold text-base">TOTAL: {fmtMoney(previewReceipt.total_pagar)}</p>
              {previewReceipt.codigo_barras && (
                <p className="text-center text-[10px] tracking-widest bg-slate-100 py-1 rounded">||| {previewReceipt.codigo_barras} |||</p>
              )}
              {qrDataUrl && (
                <div className="text-center pt-1">
                  <img src={qrDataUrl} alt="QR" className="w-44 h-44 object-contain mx-auto" />
                  <p className="text-[11px] font-sans font-bold text-sky-800 mt-1">{qrConfig.etiqueta}</p>
                </div>
              )}
              <div className="pt-2 flex gap-2 font-sans">
                <button
                  onClick={() => (printerAddr && printerAddr !== 'WEB-PREVIEW' ? reimprimir(previewReceipt) : window.print())}
                  className="m-btn-primary flex-1 py-2 text-xs"
                >
                  Imprimir
                </button>
                <button onClick={() => setPreviewReceipt(null)} className="m-btn-secondary flex-1 py-2 text-xs">Cerrar</button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
