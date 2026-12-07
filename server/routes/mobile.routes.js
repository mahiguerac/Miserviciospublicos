import { Router } from 'express';
import { withSuperAdmin } from '../db/pool.js';
import { requireAuth, requireTenant } from '../middleware/auth.js';
import { liquidarSuscripcion } from '../services/billingEngine.js';

const router = Router();
router.use(requireAuth, requireTenant);

/**
 * Descarga paquete completo offline para la App Móvil Android (recorredores):
 * - Configuración del acueducto (formato impresora 80mm/105mm, código de barras, limpieza medidor)
 * - Período activo
 * - Rutas y suscripciones ordenadas con lectura anterior, promedio, estrato y saldo anterior
 * - Tarifas (conceptos + rangos) para calcular e imprimir en sitio sin conexión a internet
 */
router.get('/sync-down', async (req, res) => {
  try {
    const payload = await withSuperAdmin(async (client) => {
      const tRes = await client.query(`SELECT id, codigo, nombre, nit, direccion, telefono, configuracion FROM tenants WHERE id = $1`, [req.tenantId]);
      const perRes = await client.query(
        `SELECT * FROM periodos WHERE tenant_id = $1 AND estado = 'ACTIVO' ORDER BY numero_periodo DESC LIMIT 1`,
        [req.tenantId]
      );
      const periodo = perRes.rows[0] || null;

      const rutasRes = await client.query(
        `SELECT id, nombre, ciclo_id, operador_id FROM rutas WHERE tenant_id = $1 AND activa = TRUE ORDER BY id ASC`,
        [req.tenantId]
      );

      const susRes = await client.query(
        `SELECT s.id AS suscripcion_id, s.codigo_suscripcion, s.liquidacion_id, s.factor_correccion,
                TRIM(t.nombres || ' ' || t.apellidos) AS tercero_nombre, t.documento,
                p.numero_medidor, p.digitos_medidor, p.direccion, p.estrato, b.nombre AS barrio_nombre,
                rd.ruta_id, COALESCE(rd.orden, 9999) AS orden_ruta,
                l.id AS lectura_id, COALESCE(l.lectura_anterior, 0) AS lectura_anterior,
                COALESCE(l.lectura_actual, 0) AS lectura_actual, COALESCE(l.promedio_consumo, 0) AS promedio_consumo,
                COALESCE(l.realizada, FALSE) AS lectura_realizada,
                (SELECT COALESCE(SUM(f.saldo),0)::numeric FROM facturas f WHERE f.suscripcion_id = s.id AND f.estado IN ('EMITIDA','PARCIAL','VENCIDA') AND f.saldo > 0) AS saldo_anterior,
                (SELECT COALESCE(SUM(sc.valor),0)::numeric FROM suscripcion_cargos sc WHERE sc.suscripcion_id = s.id AND sc.estado = 'PENDIENTE') AS cargos_pendientes
         FROM suscripciones s
         INNER JOIN terceros t ON t.id = s.tercero_id
         INNER JOIN propiedades p ON p.id = s.propiedad_id
         LEFT JOIN barrios b ON b.id = p.barrio_id
         LEFT JOIN ruta_detalle rd ON rd.suscripcion_id = s.id
         LEFT JOIN lecturas l ON l.suscripcion_id = s.id AND l.periodo_id = $2 AND l.estado <> 'ANULADA'
         WHERE s.tenant_id = $1 AND s.estado = 'ACTIVA'
         ORDER BY rd.ruta_id NULLS LAST, rd.orden ASC, s.codigo_suscripcion ASC`,
        [req.tenantId, periodo?.id || -1]
      );

      const conceptos = await client.query(`SELECT * FROM conceptos WHERE tenant_id = $1 AND activo = TRUE ORDER BY orden_impresion ASC`, [req.tenantId]);
      const rangos = await client.query(`SELECT * FROM concepto_rangos WHERE tenant_id = $1 ORDER BY concepto_id, estrato NULLS FIRST, rango_desde ASC`, [req.tenantId]);

      return {
        sync_timestamp: new Date().toISOString(),
        tenant: tRes.rows[0],
        periodo_activo: periodo,
        rutas: rutasRes.rows,
        suscripciones: susRes.rows,
        conceptos: conceptos.rows,
        rangos: rangos.rows,
      };
    });

    return res.json(payload);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

/**
 * Sube lote de lecturas y facturas tomadas en sitio desde la App Móvil Android cuando el recorredor recupera señal.
 */
router.post('/sync-up', async (req, res) => {
  try {
    const { lecturas = [] } = req.body;
    const result = await withSuperAdmin(async (client) => {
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

      for (const item of lecturas) {
        const lRes = await client.query(
          `SELECT * FROM lecturas WHERE tenant_id = $1 AND suscripcion_id = $2 AND periodo_id = $3 AND estado <> 'ANULADA' LIMIT 1`,
          [req.tenantId, item.suscripcion_id, periodo.id]
        );
        const lAnt = Number(item.lectura_anterior ?? lRes.rows[0]?.lectura_anterior ?? 0);
        const lAct = Number(item.lectura_actual || 0);
        const consumo = Math.max(0, lAct - lAnt);

        if (lRes.rows.length > 0) {
          await client.query(
            `UPDATE lecturas SET lectura_actual = $1, consumo = $2, novedad = $3, limpieza_medidor = $4,
              realizada = TRUE, origen = 'APP_MOVIL', operador_id = $5, fecha_lectura = COALESCE($6::timestamptz, NOW()), updated_at = NOW()
             WHERE id = $7`,
            [lAct, consumo, item.novedad || null, Boolean(item.limpieza_medidor), req.user.id, item.fecha_lectura || null, lRes.rows[0].id]
          );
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
          if (!liq.skipped) facturasCreadas++;
        }
      }

      return { ok: true, procesadas, facturas_creadas: facturasCreadas };
    });

    return res.json(result);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

export default router;
