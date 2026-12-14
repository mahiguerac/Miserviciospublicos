import { Network } from '@capacitor/network';
import { getDb, persistDb, queryAll, setMeta, getMeta } from '../db/sqlite';

export async function isOnlineNow() {
  try {
    const status = await Network.getStatus();
    return Boolean(status.connected);
  } catch {
    return typeof navigator !== 'undefined' ? navigator.onLine : true;
  }
}

function isPrivateOrLocalHost(base) {
  return /^https?:\/\/(localhost|127\.0\.0\.1|10\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.)/i.test(base);
}

export function normalizeServerUrl(serverUrl) {
  let clean = String(serverUrl || '').trim().replace(/\/+$/, '');
  if (!clean) return '';
  if (!/^https?:\/\//i.test(clean)) {
    const scheme = /^(localhost|127\.0\.0\.1|10\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.)/i.test(clean) ? 'http://' : 'https://';
    clean = `${scheme}${clean}`;
  }
  return clean;
}

function isNetworkFailure(err) {
  const m = String(err?.message || '').toLowerCase();
  return err?.name === 'TypeError' || m.includes('failed to fetch') || m.includes('load failed') || m.includes('network');
}

export async function apiCall(serverUrl, path, { method = 'GET', body = null, token = null } = {}) {
  const cleanBase = normalizeServerUrl(serverUrl);
  if (!cleanBase) throw new Error('Debe ingresar la URL del servidor');

  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  const doFetch = async (base) => {
    const res = await fetch(`${base}/api${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
    const rawText = await res.text();
    let data = {};
    try {
      data = rawText ? JSON.parse(rawText) : {};
    } catch {
      if (!res.ok) throw new Error(`Respuesta inválida del servidor (HTTP ${res.status})`);
      throw new Error('El servidor no devolvió un JSON válido');
    }
    if (!res.ok) throw new Error(data.error || `Error HTTP ${res.status}`);
    return data;
  };

  try {
    return await doFetch(cleanBase);
  } catch (err) {
    if (isNetworkFailure(err) && /^http:\/\//i.test(cleanBase) && !isPrivateOrLocalHost(cleanBase)) {
      const httpsBase = cleanBase.replace(/^http:\/\//i, 'https://');
      try {
        return await doFetch(httpsBase);
      } catch (err2) {
        if (isNetworkFailure(err2)) {
          throw new Error(`No se pudo conectar con ${httpsBase}. Verifica tu conexión a internet o que el servidor responda por HTTPS.`);
        }
        throw err2;
      }
    }
    if (isNetworkFailure(err)) {
      throw new Error(`No se pudo conectar con ${cleanBase}. Verifica tu conexión a internet o que la URL use https://`);
    }
    throw err;
  }
}

/**
 * Descarga rutas, usuarios, tarifas, QR, limpieza_medidor y facturas ya emitidas
 * desde la plataforma hacia SQLite local. Preserva las facturas locales pendientes por subir.
 */
export async function syncDownAll(serverUrl, token) {
  const payload = await apiCall(serverUrl, '/mobile/sync-down', { token });
  const db = await getDb();

  const unsyncedIds = new Set(
    queryAll(db, `SELECT suscripcion_id FROM facturas_locales WHERE synced = 0`).map((r) => Number(r.suscripcion_id))
  );

  db.run('BEGIN TRANSACTION');
  try {
    db.run('DELETE FROM rutas');
    for (const r of payload.rutas || []) {
      db.run(`INSERT INTO rutas (id, nombre, ciclo_id) VALUES (?, ?, ?)`, [r.id, r.nombre, r.ciclo_id || null]);
    }

    db.run('DELETE FROM suscripciones');
    for (const s of payload.suscripciones || []) {
      const yaFacturada = s.facturada_en_periodo || unsyncedIds.has(Number(s.suscripcion_id)) ? 1 : 0;
      db.run(
        `INSERT INTO suscripciones (
          suscripcion_id, codigo_suscripcion, liquidacion_id, ciclo_id, factor_correccion,
          tercero_nombre, documento, numero_medidor, digitos_medidor, direccion, estrato, barrio_nombre,
          ruta_id, orden_ruta, lectura_id, lectura_anterior, lectura_actual, promedio_consumo,
          consumo_medidor_anterior, saldo_anterior, cargos_pendientes, cargos_detalle_json, facturada,
          latitud, longitud, precision_gps
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          s.suscripcion_id, s.codigo_suscripcion, s.liquidacion_id, s.ciclo_id, Number(s.factor_correccion || 1),
          s.tercero_nombre, s.documento || '', s.numero_medidor || '', Number(s.digitos_medidor || 5),
          s.direccion || '', Number(s.estrato || 1), s.barrio_nombre || '',
          s.ruta_id || null, Number(s.orden_ruta || 9999), s.lectura_id || null,
          Number(s.lectura_anterior || 0), Number(s.lectura_actual || 0), Number(s.promedio_consumo || 0),
          Number(s.consumo_medidor_anterior || 0), Number(s.saldo_anterior || 0), Number(s.cargos_pendientes || 0),
          JSON.stringify(s.cargos_detalle || []), yaFacturada,
          s.latitud != null ? Number(s.latitud) : (s.lectura_latitud != null ? Number(s.lectura_latitud) : null),
          s.longitud != null ? Number(s.longitud) : (s.lectura_longitud != null ? Number(s.lectura_longitud) : null),
          s.precision_gps != null ? Number(s.precision_gps) : null,
        ]
      );
    }

    db.run('DELETE FROM conceptos');
    for (const c of payload.conceptos || []) {
      db.run(
        `INSERT INTO conceptos (id, codigo, nombre, servicio, tipo_calculo, operacion, usa_estrato, valor_fijo, porcentaje, orden_impresion)
         VALUES (?,?,?,?,?,?,?,?,?,?)`,
        [c.id, c.codigo, c.nombre, c.servicio, c.tipo_calculo, c.operacion, c.usa_estrato ? 1 : 0, Number(c.valor_fijo || 0), Number(c.porcentaje || 0), Number(c.orden_impresion || 10)]
      );
    }

    db.run('DELETE FROM concepto_rangos');
    for (const rg of payload.rangos || []) {
      db.run(
        `INSERT INTO concepto_rangos (id, concepto_id, estrato, rango_desde, rango_hasta, valor_unitario, valor_fijo, etiqueta)
         VALUES (?,?,?,?,?,?,?,?)`,
        [rg.id, rg.concepto_id, rg.estrato || null, Number(rg.rango_desde || 0), Number(rg.rango_hasta || 999999), Number(rg.valor_unitario || 0), Number(rg.valor_fijo || 0), rg.etiqueta || '']
      );
    }

    db.run('DELETE FROM liquidacion_conceptos');
    for (const lc of payload.liquidacion_conceptos || []) {
      db.run(`INSERT INTO liquidacion_conceptos (liquidacion_id, concepto_id, orden) VALUES (?,?,?)`, [lc.liquidacion_id, lc.concepto_id, lc.orden || 1]);
    }

    // Refrescar facturas del servidor ya sincronizadas sin tocar las offline pendientes (synced = 0)
    db.run('DELETE FROM facturas_locales WHERE synced = 1');

    // Incorporar facturas del período actual ya emitidas en oficina (para reimpresión si se necesita)
    for (const f of payload.facturas_periodo_actual || []) {
      const existsUnsynced = queryAll(db, `SELECT id FROM facturas_locales WHERE suscripcion_id = ? AND synced = 0`, [f.suscripcion_id]);
      if (existsUnsynced.length === 0) {
        const valTotal = Number(f.valor_actual || 0);
        const saldoAnt = Number(f.saldo_anterior || 0);
        const valPeriodo = Math.max(0, valTotal - saldoAnt);
        db.run(
          `INSERT INTO facturas_locales (
            suscripcion_id, codigo_suscripcion, numero_factura_ref, tercero_nombre, documento, direccion, barrio_nombre, numero_medidor, estrato,
            lectura_anterior, lectura_actual, consumo, promedio_consumo, limpieza_medidor, novedad,
            detalles_json, valor_periodo, saldo_anterior, total_pagar, codigo_barras, mensaje_notificacion,
            fecha_generacion, synced, server_synced_at
          ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?)`,
          [
            f.suscripcion_id, f.codigo_suscripcion, String(f.numero_factura), f.tercero_nombre,
            f.documento || '', f.direccion || '', f.barrio_nombre || '', f.numero_medidor || '', Number(f.estrato || 1),
            Number(f.lectura_anterior || 0), Number(f.lectura_actual || 0),
            Number(f.consumo || 0), Number(f.consumo_promedio || 0), 0, null,
            JSON.stringify(f.detalles || []), valPeriodo, saldoAnt,
            valTotal, f.codigo_barras || '',
            f.mensaje_notificacion || '', f.fecha_emision || new Date().toISOString(), new Date().toISOString(),
          ]
        );
      }
    }

    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }

  await persistDb();
  await setMeta('tenant', payload.tenant);
  await setMeta('periodo', payload.periodo_activo);
  await setMeta('limpieza_medidor', payload.limpieza_medidor);
  await setMeta('qr_pago', payload.qr_pago);
  await setMeta('ultima_sync', payload.sync_timestamp);

  return payload;
}

/**
 * Sube automáticamente todas las lecturas/facturas locales pendientes (synced = 0) al servidor.
 */
export async function syncUpPending() {
  const online = await isOnlineNow();
  if (!online) return { skipped: true, reason: 'offline' };

  const serverUrl = await getMeta('server_url');
  const token = await getMeta('token');
  if (!serverUrl || !token) return { skipped: true, reason: 'no_auth' };

  const db = await getDb();
  const pendientes = queryAll(db, `SELECT * FROM facturas_locales WHERE synced = 0 ORDER BY id ASC`);
  if (pendientes.length === 0) return { ok: true, procesadas: 0, facturas_creadas: 0 };

  const lecturasPayload = pendientes.map((f) => ({
    suscripcion_id: f.suscripcion_id,
    lectura_anterior: f.lectura_anterior,
    lectura_actual: f.lectura_actual,
    limpieza_medidor: Boolean(f.limpieza_medidor),
    novedad: f.novedad,
    fecha_lectura: f.fecha_generacion,
    latitud: f.latitud ?? null,
    longitud: f.longitud ?? null,
    precision_gps: f.precision_gps ?? null,
    facturada_en_sitio: true,
  }));

  const res = await apiCall(serverUrl, '/mobile/sync-up', {
    method: 'POST',
    token,
    body: { lecturas: lecturasPayload },
  });

  const nowIso = new Date().toISOString();
  const facMap = new Map((res.facturas || []).map((x) => [Number(x.suscripcion_id), x]));

  for (const p of pendientes) {
    const srvFac = facMap.get(Number(p.suscripcion_id));
    const numServer = srvFac?.numero_factura ? String(srvFac.numero_factura) : null;
    const srvDetallesJson = Array.isArray(srvFac?.detalles) && srvFac.detalles.length > 0
      ? JSON.stringify(srvFac.detalles)
      : null;
    db.run(
      `UPDATE facturas_locales
       SET synced = 1,
           server_synced_at = ?,
           numero_factura_ref = COALESCE(?, numero_factura_ref),
           detalles_json = COALESCE(?, detalles_json),
           valor_periodo = COALESCE(?, valor_periodo),
           total_pagar = COALESCE(?, total_pagar),
           codigo_barras = COALESCE(?, codigo_barras)
       WHERE id = ?`,
      [
        nowIso,
        numServer,
        srvDetallesJson,
        srvFac?.valor_periodo ?? null,
        srvFac?.total_pagar ?? null,
        srvFac?.codigo_barras || null,
        p.id,
      ]
    );
  }
  await persistDb();
  await setMeta('ultima_sync_up', nowIso);
  return res;
}

/**
 * Limpia los datos locales del acueducto actual al cerrar sesión para evitar mezclar tenants.
 */
export async function clearLocalTenantData() {
  const db = await getDb();
  db.run('BEGIN TRANSACTION');
  try {
    for (const tbl of ['rutas', 'suscripciones', 'conceptos', 'concepto_rangos', 'liquidacion_conceptos', 'facturas_locales']) {
      db.run(`DELETE FROM ${tbl}`);
    }
    for (const k of ['token', 'user', 'tenant', 'periodo', 'limpieza_medidor', 'qr_pago', 'ultima_sync', 'ultima_sync_up']) {
      db.run(`DELETE FROM meta WHERE key = ?`, [k]);
    }
    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }
  await persistDb();
}
