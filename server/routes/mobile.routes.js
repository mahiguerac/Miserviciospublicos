import { Router } from 'express';
import fs from 'fs';
import path from 'path';
import { withSuperAdmin } from '../db/pool.js';
import { requireAuth, requireTenant } from '../middleware/auth.js';
import { liquidarSuscripcion, tieneConceptoLimpiezaMedidor } from '../services/billingEngine.js';
import { logAudit } from '../services/auditService.js';
import { ensureGpsSchema, parseCoordPair } from '../services/gpsSchema.js';

const router = Router();
router.use(requireAuth, requireTenant);

async function assertMobileUserAndTenantActive(client, userId, tenantId) {
  const chk = await client.query(
    `SELECT u.activo, t.estado AS tenant_estado
     FROM usuarios u
     INNER JOIN tenants t ON t.id = u.tenant_id
     WHERE u.id = $1 AND u.tenant_id = $2`,
    [userId, tenantId]
  );
  if (chk.rowCount === 0 || !chk.rows[0].activo) {
    const err = new Error('Usuario desactivado o sin acceso al acueducto.');
    err.status = 401;
    throw err;
  }
  if (chk.rows[0].tenant_estado !== 'ACTIVO') {
    const err = new Error('El acueducto se encuentra suspendido o inactivo.');
    err.status = 403;
    throw err;
  }
}

/**
 * Descarga paquete completo offline para la App Móvil Android (recorredores):
 * - Configuración del acueducto (formato impresora 80mm/105mm, código de barras, QR, logo)
 * - Indicador condicional `limpieza_medidor` (solo habilitado si el acueducto tiene el concepto)
 * - Período activo
 * - Rutas y suscripciones ordenadas con lectura anterior, promedio, estrato, saldo anterior y estado facturado
 * - Tarifas (conceptos, rangos y liquidacion_conceptos) para liquidar 100% offline idéntico al servidor
 * - Facturas del período actual ya generadas (para reimpresión o actualización tras cambios en oficina)
 */
router.get('/sync-down', async (req, res) => {
  try {
    const payload = await withSuperAdmin(async (client) => {
      await assertMobileUserAndTenantActive(client, req.user.id, req.tenantId);
      await ensureGpsSchema(client);
      const tRes = await client.query(
        `SELECT id, codigo, nombre, nit, direccion, telefono, logo_url, configuracion FROM tenants WHERE id = $1`,
        [req.tenantId]
      );
      if (tRes.rows.length === 0) throw new Error('Acueducto no encontrado');
      const tenant = tRes.rows[0];
      const cfg = tenant.configuracion || {};

      const perRes = await client.query(
        `SELECT * FROM periodos WHERE tenant_id = $1 AND estado = 'ACTIVO' ORDER BY numero_periodo DESC LIMIT 1`,
        [req.tenantId]
      );
      const periodo = perRes.rows[0] || null;

      const rutasRes = await client.query(
        `SELECT id, nombre, ciclo_id, operador_id FROM rutas WHERE tenant_id = $1 AND activa = TRUE ORDER BY id ASC`,
        [req.tenantId]
      );

      const limpiezaMedidor = await tieneConceptoLimpiezaMedidor(client, tenant);

      const susRes = await client.query(
        `SELECT s.id AS suscripcion_id, s.codigo_suscripcion, s.liquidacion_id, s.ciclo_id, s.factor_correccion,
                TRIM(t.nombres || ' ' || t.apellidos) AS tercero_nombre, t.documento,
                p.numero_medidor, p.digitos_medidor, p.direccion, p.estrato, b.nombre AS barrio_nombre,
                p.latitud, p.longitud, p.precision_gps, p.coordenadas,
                rd.ruta_id, COALESCE(rd.orden, 9999) AS orden_ruta,
                l.id AS lectura_id, COALESCE(l.lectura_anterior, 0) AS lectura_anterior,
                COALESCE(l.lectura_actual, 0) AS lectura_actual, COALESCE(l.promedio_consumo, 0) AS promedio_consumo,
                COALESCE(l.consumo_medidor_anterior, 0) AS consumo_medidor_anterior,
                COALESCE(l.realizada, FALSE) AS lectura_realizada,
                l.latitud AS lectura_latitud, l.longitud AS lectura_longitud, l.precision_gps AS lectura_precision_gps,
                COALESCE(sa.saldo_anterior, 0)::numeric AS saldo_anterior,
                COALESCE(cp.cargos_pendientes, 0)::numeric AS cargos_pendientes,
                COALESCE(cd.cargos_detalle, '[]'::json) AS cargos_detalle,
                (fp.suscripcion_id IS NOT NULL) AS facturada_en_periodo
         FROM suscripciones s
         INNER JOIN terceros t ON t.id = s.tercero_id
         INNER JOIN propiedades p ON p.id = s.propiedad_id
         LEFT JOIN barrios b ON b.id = p.barrio_id
         LEFT JOIN ruta_detalle rd ON rd.tenant_id = $1 AND rd.suscripcion_id = s.id
         LEFT JOIN lecturas l ON l.tenant_id = $1 AND l.suscripcion_id = s.id AND l.periodo_id = $2 AND l.estado <> 'ANULADA'
         LEFT JOIN (
           SELECT f.suscripcion_id, SUM(f.saldo) AS saldo_anterior
           FROM facturas f
           WHERE f.tenant_id = $1 AND f.periodo_id <> $2 AND f.estado IN ('EMITIDA','PARCIAL','VENCIDA') AND f.saldo > 0
           GROUP BY f.suscripcion_id
         ) sa ON sa.suscripcion_id = s.id
         LEFT JOIN (
           SELECT sc.suscripcion_id, SUM(sc.valor) AS cargos_pendientes
           FROM suscripcion_cargos sc
           WHERE sc.tenant_id = $1 AND sc.estado = 'PENDIENTE'
           GROUP BY sc.suscripcion_id
         ) cp ON cp.suscripcion_id = s.id
         LEFT JOIN (
           SELECT sc.suscripcion_id,
                  json_agg(json_build_object('id', sc.id, 'descripcion', sc.descripcion, 'valor', sc.valor, 'tipo', sc.tipo) ORDER BY sc.id) AS cargos_detalle
           FROM suscripcion_cargos sc
           WHERE sc.tenant_id = $1 AND sc.estado = 'PENDIENTE'
           GROUP BY sc.suscripcion_id
         ) cd ON cd.suscripcion_id = s.id
         LEFT JOIN (
           SELECT DISTINCT fa.suscripcion_id
           FROM facturas fa
           WHERE fa.tenant_id = $1 AND fa.periodo_id = $2 AND fa.estado <> 'ANULADA'
         ) fp ON fp.suscripcion_id = s.id
         WHERE s.tenant_id = $1 AND s.estado = 'ACTIVA'
         ORDER BY rd.ruta_id NULLS LAST, rd.orden ASC, s.codigo_suscripcion ASC`,
        [req.tenantId, periodo?.id || -1]
      );

      const conceptos = await client.query(`SELECT * FROM conceptos WHERE tenant_id = $1 AND activo = TRUE ORDER BY orden_impresion ASC`, [req.tenantId]);
      const rangos = await client.query(`SELECT * FROM concepto_rangos WHERE tenant_id = $1 ORDER BY concepto_id, estrato NULLS FIRST, rango_desde ASC`, [req.tenantId]);
      const liqConceptos = await client.query(`SELECT liquidacion_id, concepto_id, orden FROM liquidacion_conceptos WHERE tenant_id = $1 ORDER BY orden ASC`, [req.tenantId]);

      const facRes = periodo
        ? await client.query(
            `SELECT f.id, f.numero_factura, f.suscripcion_id, s.codigo_suscripcion,
                    TRIM(t.nombres || ' ' || t.apellidos) AS tercero_nombre, t.documento, p.direccion, p.numero_medidor, p.estrato,
                    b.nombre AS barrio_nombre,
                    f.lectura_anterior, f.lectura_actual, f.consumo, f.consumo_promedio,
                    f.saldo_anterior, f.valor_actual, f.saldo, f.codigo_barras, f.mensaje_notificacion, f.fecha_emision, f.fecha_vencimiento,
                    COALESCE(det.detalles, '[]'::json) AS detalles
             FROM facturas f
             INNER JOIN suscripciones s ON s.id = f.suscripcion_id
             INNER JOIN terceros t ON t.id = f.tercero_id
             INNER JOIN propiedades p ON p.id = s.propiedad_id
             LEFT JOIN barrios b ON b.id = p.barrio_id
             LEFT JOIN (
               SELECT fd.factura_id,
                      json_agg(
                        json_build_object(
                          'descripcion', fd.descripcion,
                          'cantidad', fd.cantidad,
                          'valor_unitario', fd.valor_unitario,
                          'valor_actual', fd.valor_actual,
                          'servicio', fd.servicio
                        )
                        ORDER BY fd.id
                      ) AS detalles
               FROM factura_detalles fd
               INNER JOIN facturas fp ON fp.id = fd.factura_id
               WHERE fp.tenant_id = $1 AND fp.periodo_id = $2 AND fp.estado <> 'ANULADA'
               GROUP BY fd.factura_id
             ) det ON det.factura_id = f.id
             WHERE f.tenant_id = $1 AND f.periodo_id = $2 AND f.estado <> 'ANULADA'
             ORDER BY f.id DESC`,
            [req.tenantId, periodo.id]
          )
        : { rows: [] };

      let qrImageBase64 = null;
      if (cfg.qr_habilitado !== false && cfg.qr_pago_url) {
        try {
          const cleanQr = String(cfg.qr_pago_url).replace(/^\/+/, '');
          const qrFullPath = path.resolve(process.cwd(), cleanQr);
          if (fs.existsSync(qrFullPath)) {
            const st = fs.statSync(qrFullPath);
            if (st.size <= 2 * 1024 * 1024) {
              const ext = path.extname(qrFullPath).toLowerCase();
              const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/png';
              const buf = fs.readFileSync(qrFullPath);
              qrImageBase64 = `data:${mime};base64,${buf.toString('base64')}`;
            }
          }
        } catch {
          qrImageBase64 = null;
        }
      }

      return {
        sync_timestamp: new Date().toISOString(),
        tenant,
        logo_url: tenant.logo_url || cfg.logo_url || null,
        limpieza_medidor: limpiezaMedidor,
        qr_pago: {
          habilitado: Boolean(cfg.qr_habilitado !== false && (cfg.qr_pago_texto || cfg.qr_pago_url)),
          texto: cfg.qr_pago_texto || '',
          etiqueta: cfg.qr_pago_etiqueta || 'Paga con QR (Bancolombia / Bold)',
          url: cfg.qr_pago_url || '',
          image_base64: qrImageBase64,
        },
        periodo_activo: periodo,
        rutas: rutasRes.rows,
        suscripciones: susRes.rows,
        conceptos: conceptos.rows,
        rangos: rangos.rows,
        liquidacion_conceptos: liqConceptos.rows,
        facturas_periodo_actual: facRes.rows,
      };
    });

    return res.json(payload);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message });
  }
});

/**
 * Sube lote de lecturas y facturas tomadas en sitio desde la App Móvil Android cuando el recorredor recupera señal.
 */
router.post('/sync-up', async (req, res) => {
  try {
    const { lecturas = [] } = req.body;
    const result = await withSuperAdmin(async (client) => {
      await assertMobileUserAndTenantActive(client, req.user.id, req.tenantId);
      await ensureGpsSchema(client);
      const tRes = await client.query(`SELECT * FROM tenants WHERE id = $1`, [req.tenantId]);
      const tenant = tRes.rows[0];
      const perRes = await client.query(
        `SELECT * FROM periodos WHERE tenant_id = $1 AND estado = 'ACTIVO' ORDER BY numero_periodo DESC LIMIT 1`,
        [req.tenantId]
      );
      if (perRes.rows.length === 0) throw new Error('No hay período activo para sincronizar');
      const periodo = perRes.rows[0];

      let procesadas = 0;
      let facturasCreadas = 0;
      let coordenadasActualizadas = 0;
      const detallesFacturas = [];

      for (const item of lecturas) {
        const lRes = await client.query(
          `SELECT * FROM lecturas WHERE tenant_id = $1 AND suscripcion_id = $2 AND periodo_id = $3 AND estado <> 'ANULADA' LIMIT 1`,
          [req.tenantId, item.suscripcion_id, periodo.id]
        );
        const lAnt = Number(item.lectura_anterior ?? lRes.rows[0]?.lectura_anterior ?? 0);
        const lAct = Number(item.lectura_actual || 0);
        const consumo = Math.max(0, lAct - lAnt);
        const coords = parseCoordPair(item.latitud, item.longitud, item.coordenadas);
        const precGps = item.precision_gps !== undefined && item.precision_gps !== null && item.precision_gps !== ''
          ? Number(Number(item.precision_gps).toFixed(2))
          : null;

        let propIdTarget = lRes.rows[0]?.propiedad_id || null;

        if (lRes.rows.length > 0) {
          await client.query(
            `UPDATE lecturas SET lectura_actual = $1, consumo = $2, novedad = $3, limpieza_medidor = $4,
              realizada = TRUE, origen = 'APP_MOVIL', operador_id = $5, fecha_lectura = COALESCE($6::timestamptz, NOW()),
              latitud = COALESCE($7, latitud), longitud = COALESCE($8, longitud), precision_gps = COALESCE($9, precision_gps),
              updated_at = NOW()
             WHERE id = $10`,
            [
              lAct, consumo, item.novedad || null, Boolean(item.limpieza_medidor),
              req.user.id, item.fecha_lectura || null,
              coords ? coords.lat : null, coords ? coords.lng : null, precGps,
              lRes.rows[0].id,
            ]
          );
        } else {
          const susInfo = await client.query(
            `SELECT s.propiedad_id, s.ciclo_id, p.numero_medidor FROM suscripciones s INNER JOIN propiedades p ON p.id = s.propiedad_id WHERE s.id = $1`,
            [item.suscripcion_id]
          );
          if (susInfo.rows.length > 0) {
            propIdTarget = susInfo.rows[0].propiedad_id;
            await client.query(
              `INSERT INTO lecturas (
                tenant_id, suscripcion_id, propiedad_id, ciclo_id, periodo_id, numero_medidor,
                lectura_anterior, lectura_actual, consumo, novedad, limpieza_medidor, realizada,
                origen, operador_id, fecha_lectura, latitud, longitud, precision_gps, estado
              ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,TRUE,'APP_MOVIL',$12,COALESCE($13::timestamptz,NOW()),$14,$15,$16,'ACTIVA')`,
              [
                req.tenantId, item.suscripcion_id, susInfo.rows[0].propiedad_id, susInfo.rows[0].ciclo_id, periodo.id,
                susInfo.rows[0].numero_medidor, lAnt, lAct, consumo, item.novedad || null,
                Boolean(item.limpieza_medidor), req.user.id, item.fecha_lectura || null,
                coords ? coords.lat : null, coords ? coords.lng : null, precGps,
              ]
            );
          }
        }

        if (coords && propIdTarget) {
          await client.query(
            `UPDATE propiedades
             SET latitud = $1, longitud = $2, precision_gps = COALESCE($3, precision_gps),
                 coordenadas = $4, gps_actualizado_at = NOW(), updated_at = NOW()
             WHERE id = $5 AND tenant_id = $6`,
            [coords.lat, coords.lng, precGps, coords.text, propIdTarget, req.tenantId]
          );
          coordenadasActualizadas++;
        }

        procesadas++;

        if (item.facturada_en_sitio) {
          const liq = await liquidarSuscripcion(client, {
            tenant,
            suscripcionId: item.suscripcion_id,
            periodoId: periodo.id,
            usuarioId: req.user.id,
            estadoInicial: 'EMITIDA',
            origen: 'APP_MOVIL',
            impresaEnSitio: true,
          });
          if (!liq.skipped) {
            facturasCreadas++;
            detallesFacturas.push({
              suscripcion_id: item.suscripcion_id,
              numero_factura: liq.factura.numero_factura,
              valor_periodo: Number(liq.factura.valor_periodo || liq.factura.valor_actual || 0),
              saldo_anterior: Number(liq.factura.saldo_anterior || 0),
              total_pagar: Number(liq.factura.valor_actual || 0) + Number(liq.factura.saldo_anterior || 0),
              codigo_barras: liq.factura.codigo_barras || '',
              detalles: (liq.detalles || []).map((d) => ({
                descripcion: d.descripcion,
                cantidad: Number(d.cantidad ?? 1),
                valor_unitario: Number(d.valor_unitario ?? d.valor_total ?? 0),
                valor_actual: Number(d.valor_total ?? 0),
                servicio: d.servicio || 'ACUEDUCTO',
              })),
            });
          } else if (liq.facturaId) {
            const exFac = await client.query(`SELECT * FROM facturas WHERE id = $1`, [liq.facturaId]);
            const exDet = await client.query(
              `SELECT descripcion, cantidad, valor_unitario, valor_actual, servicio
               FROM factura_detalles WHERE factura_id = $1 ORDER BY id ASC`,
              [liq.facturaId]
            );
            if (exFac.rows[0]) {
              const ef = exFac.rows[0];
              detallesFacturas.push({
                suscripcion_id: item.suscripcion_id,
                numero_factura: ef.numero_factura,
                valor_periodo: Number(ef.valor_periodo || ef.valor_actual || 0),
                saldo_anterior: Number(ef.saldo_anterior || 0),
                total_pagar: Number(ef.valor_actual || 0) + Number(ef.saldo_anterior || 0),
                codigo_barras: ef.codigo_barras || '',
                detalles: exDet.rows.map((d) => ({
                  descripcion: d.descripcion,
                  cantidad: Number(d.cantidad ?? 1),
                  valor_unitario: Number(d.valor_unitario ?? d.valor_actual ?? 0),
                  valor_actual: Number(d.valor_actual ?? 0),
                  servicio: d.servicio || 'ACUEDUCTO',
                })),
              });
            }
          }
        }
      }

      return { ok: true, procesadas, facturas_creadas: facturasCreadas, coordenadas_actualizadas: coordenadasActualizadas, facturas: detallesFacturas };
    });

    if (result.procesadas > 0) {
      await logAudit(req, {
        accion: 'SYNC_APP_MOVIL',
        entidad: 'lecturas',
        resumen: `Sincronizó ${result.procesadas} lecturas y ${result.facturas_creadas} facturas desde la App Móvil`,
        datosNuevos: result,
      });
    }

    return res.json(result);
  } catch (err) {
    return res.status(err.status || 400).json({ error: err.message });
  }
});

export default router;
