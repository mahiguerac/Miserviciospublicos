import { Router } from 'express';
import multer from 'multer';
import * as XLSX from 'xlsx';
import { withTenant, withSuperAdmin } from '../db/pool.js';
import { requireAuth, requireTenant, requireRoles } from '../middleware/auth.js';
import { liquidarSuscripcion } from '../services/billingEngine.js';
import { ejecutarMultasProgramadas, ensureMultasSchema } from '../services/finesEngine.js';
import { generarFacturaPDF } from '../services/pdfInvoice.js';
import { logAudit } from '../services/auditService.js';
import { buildMultiTokenSearch, normalizeSearchQuery, sqlFold } from '../utils/searchHelper.js';
import { ensureGpsSchema, parseCoordPair } from '../services/gpsSchema.js';

const ADMIN_ONLY = requireRoles('TENANT_ADMIN');
const ADMIN_OR_GESTOR = requireRoles('TENANT_ADMIN', 'GESTOR', 'OPERADOR_CAJA', 'CONTADOR');

const router = Router();
const uploadMem = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

// ============================================================================
// WEBHOOK IOT PARA MEDIDORES INTELIGENTES (PÚBLICO CON API KEY DEL ACUEDUCTO)
// ============================================================================
router.post('/iot/lectura', async (req, res) => {
  try {
    const apiKey = req.headers['x-iot-api-key'] || req.body.api_key;
    const { numero_medidor, lectura_actual, generar_factura } = req.body;
    if (!apiKey || !numero_medidor || lectura_actual === undefined) {
      return res.status(400).json({ error: 'api_key, numero_medidor y lectura_actual son requeridos' });
    }

    const result = await withSuperAdmin(async (client) => {
      const tRes = await client.query(`SELECT * FROM tenants WHERE configuracion->>'iot_api_key' = $1 AND estado = 'ACTIVO'`, [apiKey]);
      if (tRes.rows.length === 0) throw new Error('API Key IoT inválida o acueducto inactivo');
      const tenant = tRes.rows[0];

      const susRes = await client.query(
        `SELECT s.*, p.id AS propiedad_id FROM suscripciones s
         INNER JOIN propiedades p ON p.id = s.propiedad_id
         WHERE s.tenant_id = $1 AND p.numero_medidor = $2 AND s.estado = 'ACTIVA' LIMIT 1`,
        [tenant.id, numero_medidor]
      );
      if (susRes.rows.length === 0) throw new Error('Medidor no encontrado en suscripciones activas');
      const sus = susRes.rows[0];

      const perRes = await client.query(
        `SELECT * FROM periodos WHERE tenant_id = $1 AND ciclo_id = $2 AND estado = 'ACTIVO' LIMIT 1`,
        [tenant.id, sus.ciclo_id]
      );
      if (perRes.rows.length === 0) throw new Error('No hay período activo para el ciclo');
      const periodo = perRes.rows[0];

      const lecRes = await client.query(
        `SELECT * FROM lecturas WHERE suscripcion_id = $1 AND periodo_id = $2 AND estado = 'ACTIVA' LIMIT 1`,
        [sus.id, periodo.id]
      );
      let lecturaId;
      if (lecRes.rows.length > 0) {
        const lec = lecRes.rows[0];
        const consumo = Math.max(0, Number(lectura_actual) - Number(lec.lectura_anterior));
        await client.query(
          `UPDATE lecturas SET lectura_actual = $1, consumo = $2, realizada = TRUE, origen = 'IOT', fecha_lectura = NOW(), updated_at = NOW() WHERE id = $3`,
          [Number(lectura_actual), consumo, lec.id]
        );
        lecturaId = lec.id;
      } else {
        const ins = await client.query(
          `INSERT INTO lecturas (tenant_id, suscripcion_id, propiedad_id, ciclo_id, periodo_id, numero_medidor, lectura_anterior, lectura_actual, consumo, realizada, origen, fecha_lectura, estado)
           VALUES ($1,$2,$3,$4,$5,$6,0,$7,$7,TRUE,'IOT',NOW(),'ACTIVA') RETURNING id`,
          [tenant.id, sus.id, sus.propiedad_id, sus.ciclo_id, periodo.id, numero_medidor, Number(lectura_actual)]
        );
        lecturaId = ins.rows[0].id;
      }

      let factura = null;
      if (generar_factura) {
        const liq = await liquidarSuscripcion(client, {
          tenant,
          suscripcionId: sus.id,
          periodoId: periodo.id,
          usuarioId: null,
          estadoInicial: 'EMITIDA',
          origen: 'AUTO_IOT',
        });
        factura = liq.factura || null;
      }
      return { ok: true, lectura_id: lecturaId, factura_numero: factura?.numero_factura || null };
    });

    return res.json(result);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// Todas las rutas siguientes requieren autenticación y tenant
router.use(requireAuth, requireTenant);

function parsePagination(query, defaultLimit = 50) {
  const paginated = query.paginated === '1';
  const page = Math.max(1, parseInt(query.page, 10) || 1);
  const limit = Math.min(200, Math.max(1, parseInt(query.limit, 10) || defaultLimit));
  return { paginated, page, limit, offset: (page - 1) * limit };
}

// ============================================================================
// LECTURAS (REGISTRO, CORRECCIÓN DE LECTURA ANTERIOR/ACTUAL)
// ============================================================================
router.get('/lecturas', async (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    const periodoId = req.query.periodo_id ? Number(req.query.periodo_id) : null;
    const { paginated, page, limit, offset } = parsePagination(req.query, 50);
    const data = await withTenant(req.tenantId, async (client) => {
      await ensureGpsSchema(client);
      const effLimit = paginated ? limit : (parseInt(req.query.limit, 10) || 300);
      const effOffset = paginated ? offset : 0;
      const { folded, tokens } = normalizeSearchQuery(q);

      if (tokens.length === 0) {
        const params = [req.tenantId];
        const clauses = ['l.tenant_id = $1'];
        if (periodoId) {
          params.push(periodoId);
          clauses.push(`l.periodo_id = $${params.length}`);
        }
        const whereSql = clauses.join(' AND ');
        let total = null;
        if (paginated) {
          const cntRes = await client.query(`SELECT COUNT(*)::int AS total FROM lecturas l WHERE ${whereSql}`, params);
          total = cntRes.rows[0].total;
        }
        const limitIdx = params.length + 1;
        const offsetIdx = params.length + 2;
        const r = await client.query(
          `SELECT l.*, s.codigo_suscripcion,
                  TRIM(t.nombres || ' ' || t.apellidos) AS tercero_nombre, t.documento AS tercero_documento,
                  p.direccion, p.numero_medidor AS propiedad_medidor, p.latitud AS propiedad_latitud, p.longitud AS propiedad_longitud,
                  b.nombre AS barrio_nombre, per.nombre AS periodo_nombre
           FROM lecturas l
           INNER JOIN suscripciones s ON s.id = l.suscripcion_id
           INNER JOIN terceros t ON t.id = s.tercero_id
           INNER JOIN propiedades p ON p.id = l.propiedad_id
           LEFT JOIN barrios b ON b.id = p.barrio_id
           INNER JOIN periodos per ON per.id = l.periodo_id
           WHERE ${whereSql}
           ORDER BY per.numero_periodo DESC, s.codigo_suscripcion ASC
           LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
          [...params, effLimit, effOffset]
        );
        if (!paginated) return r.rows;
        return { items: r.rows, total, page, limit: effLimit, totalPages: Math.max(1, Math.ceil(total / effLimit)) };
      }

      const params = [req.tenantId];
      const clauses = ['l.tenant_id = $1'];
      if (periodoId) {
        params.push(periodoId);
        clauses.push(`l.periodo_id = $${params.length}`);
      }
      for (const tok of tokens) {
        params.push(`%${tok}%`);
        const ti = params.length;
        clauses.push(`(sus.sus_txt LIKE $${ti} OR pers.per_txt LIKE $${ti} OR ${sqlFold('l.numero_medidor')} LIKE $${ti} OR ${sqlFold('l.novedad')} LIKE $${ti} OR ${sqlFold('l.observaciones')} LIKE $${ti})`);
      }
      params.push(folded);
      const exactIdx = params.length;
      const limitIdx = params.length + 1;
      const offsetIdx = params.length + 2;

      const r = await client.query(
        `WITH sus AS (
           SELECT s.id, s.codigo_suscripcion,
                  TRIM(t.nombres || ' ' || t.apellidos) AS tercero_nombre, t.documento AS tercero_documento,
                  p.direccion, p.numero_medidor AS propiedad_medidor, p.latitud AS propiedad_latitud, p.longitud AS propiedad_longitud,
                  b.nombre AS barrio_nombre,
                  ${sqlFold('p.numero_medidor')} AS fold_med,
                  ${sqlFold('t.documento')} AS fold_doc,
                  ${sqlFold('t.nombres')} AS fold_nom,
                  ${sqlFold('t.apellidos')} AS fold_ape,
                  ${sqlFold("concat_ws(' ', CAST(s.codigo_suscripcion AS TEXT), t.documento, t.nombres, t.apellidos, t.telefono, t.whatsapp, p.numero_medidor, p.direccion, b.nombre)")} AS sus_txt
           FROM suscripciones s
           INNER JOIN terceros t ON t.id = s.tercero_id
           INNER JOIN propiedades p ON p.id = s.propiedad_id
           LEFT JOIN barrios b ON b.id = p.barrio_id
           WHERE s.tenant_id = $1
           OFFSET 0
         ),
         pers AS (
           SELECT per.id, per.nombre, per.numero_periodo, ${sqlFold('per.nombre')} AS per_txt
           FROM periodos per
           WHERE per.tenant_id = $1
           OFFSET 0
         )
         SELECT l.*, sus.codigo_suscripcion, sus.tercero_nombre, sus.tercero_documento,
                sus.direccion, sus.propiedad_medidor, sus.propiedad_latitud, sus.propiedad_longitud, sus.barrio_nombre, pers.nombre AS periodo_nombre
                ${paginated ? ', COUNT(*) OVER()::int AS _total_count' : ''}
         FROM lecturas l
         INNER JOIN sus ON sus.id = l.suscripcion_id
         INNER JOIN pers ON pers.id = l.periodo_id
         WHERE ${clauses.join(' AND ')}
         ORDER BY CASE
             WHEN CAST(sus.codigo_suscripcion AS TEXT) = $${exactIdx} THEN 0
             WHEN sus.fold_med = $${exactIdx} OR ${sqlFold('l.numero_medidor')} = $${exactIdx} OR sus.fold_doc = $${exactIdx} THEN 1
             WHEN CAST(sus.codigo_suscripcion AS TEXT) LIKE $${exactIdx} || '%' OR sus.fold_med LIKE $${exactIdx} || '%' OR sus.fold_doc LIKE $${exactIdx} || '%' THEN 2
             WHEN sus.fold_nom LIKE $${exactIdx} || '%' OR sus.fold_ape LIKE $${exactIdx} || '%' THEN 3
             ELSE 4
           END ASC, pers.numero_periodo DESC, sus.codigo_suscripcion ASC
         LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
        [...params, effLimit, effOffset]
      );
      if (!paginated) return r.rows;
      const total = r.rows[0]?._total_count || 0;
      const items = r.rows.map(({ _total_count, ...row }) => row);
      return { items, total, page, limit: effLimit, totalPages: Math.max(1, Math.ceil(total / effLimit)) };
    });
    return res.json(data);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.put('/lecturas/:id', ADMIN_OR_GESTOR, async (req, res) => {
  try {
    const { lectura_anterior, lectura_actual, novedad, limpieza_medidor, observaciones, motivo_ajuste, actualizar_factura, latitud, longitud, precision_gps } = req.body;
    const outcome = await withSuperAdmin(async (client) => {
      await ensureGpsSchema(client);
      const cur = await client.query(
        `SELECT l.*, per.estado AS periodo_estado
         FROM lecturas l
         INNER JOIN periodos per ON per.id = l.periodo_id
         WHERE l.id = $1 AND l.tenant_id = $2`,
        [req.params.id, req.tenantId]
      );
      if (cur.rows.length === 0) throw new Error('Lectura no encontrada');
      const l = cur.rows[0];
      if (l.estado === 'CERRADA' || l.periodo_estado === 'CERRADO') {
        throw new Error('El período está cerrado; no se pueden modificar lecturas');
      }

      const lAnt = lectura_anterior !== undefined && lectura_anterior !== '' ? Number(lectura_anterior) : Number(l.lectura_anterior);
      const lAct = lectura_actual !== undefined && lectura_actual !== '' ? Number(lectura_actual) : Number(l.lectura_actual);
      const consumo = Math.max(0, (lAct - lAnt) * Number(l.factor_correccion || 1));
      const prom = Number(l.promedio_consumo || 0);
      const desviacion = prom > 0 ? Math.round(((consumo - prom) / prom) * 100) : 0;

      const coords = parseCoordPair(latitud, longitud);
      const precGps = precision_gps !== undefined && precision_gps !== null && precision_gps !== '' ? Number(Number(precision_gps).toFixed(2)) : null;

      const r = await client.query(
        `UPDATE lecturas SET
          lectura_anterior = $1,
          lectura_actual = $2,
          consumo = $3,
          desviacion = $4,
          novedad = $5,
          limpieza_medidor = COALESCE($6, limpieza_medidor),
          realizada = TRUE,
          fecha_lectura = COALESCE(fecha_lectura, NOW()),
          operador_id = $7,
          observaciones = $8,
          motivo_ajuste = COALESCE($9, motivo_ajuste),
          latitud = COALESCE($10, latitud),
          longitud = COALESCE($11, longitud),
          precision_gps = COALESCE($12, precision_gps),
          updated_at = NOW()
         WHERE id = $13 RETURNING *`,
        [
          lAnt, lAct, consumo, desviacion, novedad || null, limpieza_medidor,
          req.user.id, observaciones || null, motivo_ajuste || null,
          coords ? coords.lat : null, coords ? coords.lng : null, precGps, l.id,
        ]
      );
      const lecturaActualizada = r.rows[0];

      let nuevaFactura = null;
      let facturaAnulada = null;
      if (actualizar_factura) {
        const facRes = await client.query(
          `SELECT * FROM facturas
           WHERE tenant_id = $1 AND suscripcion_id = $2 AND periodo_id = $3 AND estado <> 'ANULADA'
           ORDER BY id DESC LIMIT 1`,
          [req.tenantId, l.suscripcion_id, l.periodo_id]
        );
        if (facRes.rows.length > 0) {
          const oldFac = facRes.rows[0];
          if (Number(oldFac.valor_pagado) > 0) {
            throw new Error(`La lectura se guardó pero la factura #${oldFac.numero_factura} ya tiene pagos aplicados; realice nota crédito/débito.`);
          }
          await client.query(`UPDATE facturas SET estado = 'ANULADA', saldo = 0, updated_at = NOW() WHERE id = $1`, [oldFac.id]);
          facturaAnulada = oldFac.numero_factura;
          const tRes = await client.query(`SELECT * FROM tenants WHERE id = $1`, [req.tenantId]);
          const liq = await liquidarSuscripcion(client, {
            tenant: tRes.rows[0],
            suscripcionId: l.suscripcion_id,
            periodoId: l.periodo_id,
            usuarioId: req.user.id,
            estadoInicial: 'EMITIDA',
            origen: 'WEB',
          });
          nuevaFactura = liq.factura;
        }
      }

      return { before: l, after: lecturaActualizada, facturaAnulada, nuevaFactura };
    });

    await logAudit(req, {
      accion: 'AJUSTAR_LECTURA',
      entidad: 'lecturas',
      entidadId: req.params.id,
      resumen: `Ajustó lectura de suscripción #${outcome.after.suscripcion_id} (${outcome.before.lectura_anterior}->${outcome.before.lectura_actual} => ${outcome.after.lectura_anterior}->${outcome.after.lectura_actual}). Motivo: ${motivo_ajuste || 'Registro/corrección'}${outcome.nuevaFactura ? `. Reliquidada Fac #${outcome.nuevaFactura.numero_factura}` : ''}`,
      datosAnteriores: {
        lectura_anterior: outcome.before.lectura_anterior,
        lectura_actual: outcome.before.lectura_actual,
        consumo: outcome.before.consumo,
      },
      datosNuevos: {
        lectura_anterior: outcome.after.lectura_anterior,
        lectura_actual: outcome.after.lectura_actual,
        consumo: outcome.after.consumo,
        motivo_ajuste,
        factura_anulada: outcome.facturaAnulada,
        nueva_factura: outcome.nuevaFactura?.numero_factura || null,
      },
    });

    return res.json({ ...outcome.after, nueva_factura: outcome.nuevaFactura });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// FACTURACIÓN (PRELIQUIDAR, APROBAR, DESCARTAR, ANULAR Y RELIQUIDAR, PDF)
// ============================================================================
router.get('/facturas', async (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    const periodoId = req.query.periodo_id ? Number(req.query.periodo_id) : null;
    const estado = (req.query.estado || '').trim();
    const { paginated, page, limit, offset } = parsePagination(req.query, 50);
    const data = await withTenant(req.tenantId, async (client) => {
      const effLimit = paginated ? limit : (parseInt(req.query.limit, 10) || 100);
      const effOffset = paginated ? offset : 0;
      const { folded, tokens } = normalizeSearchQuery(q);

      if (tokens.length === 0) {
        const params = [req.tenantId];
        const clauses = ['f.tenant_id = $1'];
        if (periodoId) {
          params.push(periodoId);
          clauses.push(`f.periodo_id = $${params.length}`);
        }
        if (estado) {
          params.push(estado);
          clauses.push(`f.estado = $${params.length}`);
        }
        const whereSql = clauses.join(' AND ');
        let total = null;
        if (paginated) {
          const cntRes = await client.query(`SELECT COUNT(*)::int AS total FROM facturas f WHERE ${whereSql}`, params);
          total = cntRes.rows[0].total;
        }
        const limitIdx = params.length + 1;
        const offsetIdx = params.length + 2;
        const r = await client.query(
          `SELECT f.*, s.codigo_suscripcion,
                  TRIM(t.nombres || ' ' || t.apellidos) AS tercero_nombre, t.documento AS tercero_documento, t.correo, t.whatsapp,
                  p.numero_medidor, p.direccion, b.nombre AS barrio_nombre,
                  per.nombre AS periodo_nombre, l.nombre AS liquidacion_nombre
           FROM facturas f
           INNER JOIN suscripciones s ON s.id = f.suscripcion_id
           INNER JOIN terceros t ON t.id = f.tercero_id
           INNER JOIN propiedades p ON p.id = s.propiedad_id
           LEFT JOIN barrios b ON b.id = p.barrio_id
           INNER JOIN periodos per ON per.id = f.periodo_id
           LEFT JOIN liquidaciones l ON l.id = f.liquidacion_id
           WHERE ${whereSql}
           ORDER BY f.id DESC LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
          [...params, effLimit, effOffset]
        );
        if (!paginated) return r.rows;
        return { items: r.rows, total, page, limit: effLimit, totalPages: Math.max(1, Math.ceil(total / effLimit)) };
      }

      const params = [req.tenantId];
      const clauses = ['f.tenant_id = $1'];
      if (periodoId) {
        params.push(periodoId);
        clauses.push(`f.periodo_id = $${params.length}`);
      }
      if (estado) {
        params.push(estado);
        clauses.push(`f.estado = $${params.length}`);
      }
      for (const tok of tokens) {
        params.push(`%${tok}%`);
        const ti = params.length;
        clauses.push(`(sus.sus_txt LIKE $${ti} OR pers.per_txt LIKE $${ti} OR CAST(f.numero_factura AS TEXT) LIKE $${ti} OR lower(COALESCE(f.codigo_barras,'')) LIKE $${ti} OR lower(COALESCE(f.estado,'')) LIKE $${ti})`);
      }
      params.push(folded);
      const exactIdx = params.length;
      const limitIdx = params.length + 1;
      const offsetIdx = params.length + 2;

      const r = await client.query(
        `WITH sus AS (
           SELECT s.id, s.codigo_suscripcion,
                  TRIM(t.nombres || ' ' || t.apellidos) AS tercero_nombre, t.documento AS tercero_documento, t.correo, t.whatsapp,
                  p.numero_medidor, p.direccion, b.nombre AS barrio_nombre,
                  ${sqlFold('p.numero_medidor')} AS fold_med,
                  ${sqlFold('t.documento')} AS fold_doc,
                  ${sqlFold('t.nombres')} AS fold_nom,
                  ${sqlFold('t.apellidos')} AS fold_ape,
                  ${sqlFold("concat_ws(' ', CAST(s.codigo_suscripcion AS TEXT), t.documento, t.nombres, t.apellidos, t.telefono, t.whatsapp, p.numero_medidor, p.direccion, b.nombre)")} AS sus_txt
           FROM suscripciones s
           INNER JOIN terceros t ON t.id = s.tercero_id
           INNER JOIN propiedades p ON p.id = s.propiedad_id
           LEFT JOIN barrios b ON b.id = p.barrio_id
           WHERE s.tenant_id = $1
           OFFSET 0
         ),
         pers AS (
           SELECT per.id, per.nombre, ${sqlFold('per.nombre')} AS per_txt
           FROM periodos per
           WHERE per.tenant_id = $1
           OFFSET 0
         )
         SELECT f.*, sus.codigo_suscripcion, sus.tercero_nombre, sus.tercero_documento, sus.correo, sus.whatsapp,
                sus.numero_medidor, sus.direccion, sus.barrio_nombre,
                pers.nombre AS periodo_nombre, l.nombre AS liquidacion_nombre
                ${paginated ? ', COUNT(*) OVER()::int AS _total_count' : ''}
         FROM facturas f
         INNER JOIN sus ON sus.id = f.suscripcion_id
         INNER JOIN pers ON pers.id = f.periodo_id
         LEFT JOIN liquidaciones l ON l.id = f.liquidacion_id
         WHERE ${clauses.join(' AND ')}
         ORDER BY CASE
             WHEN CAST(f.numero_factura AS TEXT) = $${exactIdx} OR lower(COALESCE(f.codigo_barras,'')) = $${exactIdx} THEN 0
             WHEN CAST(sus.codigo_suscripcion AS TEXT) = $${exactIdx} THEN 1
             WHEN sus.fold_med = $${exactIdx} OR sus.fold_doc = $${exactIdx} THEN 2
             WHEN CAST(f.numero_factura AS TEXT) LIKE $${exactIdx} || '%'
               OR CAST(sus.codigo_suscripcion AS TEXT) LIKE $${exactIdx} || '%'
               OR sus.fold_med LIKE $${exactIdx} || '%'
               OR sus.fold_doc LIKE $${exactIdx} || '%' THEN 3
             WHEN sus.fold_nom LIKE $${exactIdx} || '%' OR sus.fold_ape LIKE $${exactIdx} || '%' THEN 4
             ELSE 5
           END ASC, f.id DESC
         LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
        [...params, effLimit, effOffset]
      );
      if (!paginated) return r.rows;
      const total = r.rows[0]?._total_count || 0;
      const items = r.rows.map(({ _total_count, ...row }) => row);
      return { items, total, page, limit: effLimit, totalPages: Math.max(1, Math.ceil(total / effLimit)) };
    });
    return res.json(data);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.get('/facturas/:id', async (req, res) => {
  try {
    const data = await withTenant(req.tenantId, async (client) => {
      const fRes = await client.query(`SELECT * FROM facturas WHERE id = $1 AND tenant_id = $2`, [req.params.id, req.tenantId]);
      if (fRes.rows.length === 0) throw new Error('Factura no encontrada');
      const detRes = await client.query(`SELECT * FROM factura_detalles WHERE factura_id = $1 ORDER BY id ASC`, [req.params.id]);
      return { factura: fRes.rows[0], detalles: detRes.rows };
    });
    return res.json(data);
  } catch (err) {
    return res.status(404).json({ error: err.message });
  }
});

// Preliquidar ciclo completo o suscripción individual
router.post('/facturas/preliquidar', async (req, res) => {
  try {
    const { ciclo_id, periodo_id, suscripcion_id } = req.body;
    const result = await withSuperAdmin(async (client) => {
      const tRes = await client.query(`SELECT * FROM tenants WHERE id = $1`, [req.tenantId]);
      const tenant = tRes.rows[0];

      let targetPeriodoId = periodo_id;
      if (!targetPeriodoId && ciclo_id) {
        const pRes = await client.query(
          `SELECT id, estado FROM periodos WHERE tenant_id = $1 AND ciclo_id = $2 AND estado = 'ACTIVO' LIMIT 1`,
          [req.tenantId, ciclo_id]
        );
        if (pRes.rows.length === 0) throw new Error('No hay período activo para el ciclo seleccionado');
        targetPeriodoId = pRes.rows[0].id;
      } else if (targetPeriodoId) {
        const pCheck = await client.query(`SELECT estado FROM periodos WHERE id = $1 AND tenant_id = $2`, [targetPeriodoId, req.tenantId]);
        if (pCheck.rows[0]?.estado === 'CERRADO') {
          throw new Error('El período seleccionado ya está cerrado; no se pueden generar facturas en él');
        }
      }

      let susIds = [];
      if (suscripcion_id) {
        susIds = [Number(suscripcion_id)];
      } else {
        const sRes = await client.query(
          `SELECT id FROM suscripciones WHERE tenant_id = $1 AND ciclo_id = $2 AND estado = 'ACTIVA'`,
          [req.tenantId, ciclo_id]
        );
        susIds = sRes.rows.map((r) => r.id);
      }

      let creadas = 0;
      let omitidas = 0;
      for (const sid of susIds) {
        const r = await liquidarSuscripcion(client, {
          tenant,
          suscripcionId: sid,
          periodoId: targetPeriodoId,
          usuarioId: req.user.id,
          estadoInicial: 'BORRADOR',
          origen: 'WEB',
        });
        if (r.skipped) omitidas++;
        else creadas++;
      }
      return { ok: true, creadas, omitidas, periodo_id: targetPeriodoId };
    });
    return res.json(result);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// Reversar facturación emitida/borrador sin pagos del período activo (ej. si se preliquidó en oficina antes de usar la App Móvil)
router.post('/facturas/reversar-periodo', ADMIN_ONLY, async (req, res) => {
  try {
    const { ciclo_id, periodo_id, motivo } = req.body || {};
    const result = await withSuperAdmin(async (client) => {
      let targetPeriodo = null;
      if (periodo_id) {
        const pRes = await client.query(`SELECT * FROM periodos WHERE id = $1 AND tenant_id = $2`, [periodo_id, req.tenantId]);
        targetPeriodo = pRes.rows[0] || null;
      } else if (ciclo_id) {
        const pRes = await client.query(
          `SELECT * FROM periodos WHERE tenant_id = $1 AND ciclo_id = $2 AND estado = 'ACTIVO' ORDER BY numero_periodo DESC LIMIT 1`,
          [req.tenantId, ciclo_id]
        );
        targetPeriodo = pRes.rows[0] || null;
      } else {
        const pRes = await client.query(
          `SELECT * FROM periodos WHERE tenant_id = $1 AND estado = 'ACTIVO' ORDER BY numero_periodo DESC LIMIT 1`,
          [req.tenantId]
        );
        targetPeriodo = pRes.rows[0] || null;
      }

      if (!targetPeriodo) throw new Error('No se encontró un período activo para reversar.');
      if (targetPeriodo.estado === 'CERRADO') {
        throw new Error(`El período "${targetPeriodo.nombre}" ya está CERRADO. Primero revierte el cierre de período en Configuración > Ciclos.`);
      }

      const facRes = await client.query(
        `SELECT f.id, f.suscripcion_id, f.lectura_id, f.valor_pagado, f.estado
         FROM facturas f
         WHERE f.tenant_id = $1 AND f.periodo_id = $2`,
        [req.tenantId, targetPeriodo.id]
      );
      if (facRes.rowCount === 0) {
        throw new Error(`El período "${targetPeriodo.nombre}" no tiene facturas registradas para reversar.`);
      }

      const reversablesIds = [];
      const susIds = new Set();
      const lecIds = new Set();
      let omitidasConPagoONota = 0;

      for (const f of facRes.rows) {
        const recChk = await client.query(
          `SELECT 1 FROM recaudo_detalles rd INNER JOIN recaudos r ON r.id = rd.recaudo_id WHERE rd.factura_id = $1 AND r.estado = 'ACTIVO' LIMIT 1`,
          [f.id]
        );
        const notaChk = await client.query(`SELECT 1 FROM notas WHERE factura_id = $1 LIMIT 1`, [f.id]);
        if (Number(f.valor_pagado || 0) > 0 || recChk.rowCount > 0 || notaChk.rowCount > 0) {
          omitidasConPagoONota++;
          continue;
        }
        reversablesIds.push(f.id);
        susIds.add(f.suscripcion_id);
        if (f.lectura_id) lecIds.add(f.lectura_id);
      }

      if (reversablesIds.length === 0) {
        throw new Error('Todas las facturas del período tienen pagos aplicados o notas contables; no se pueden reversar automáticamente.');
      }

      if (susIds.size > 0) {
        await client.query(
          `UPDATE suscripcion_cargos SET estado = 'PENDIENTE'
           WHERE tenant_id = $1 AND estado = 'FACTURADO' AND suscripcion_id = ANY($2::int[])`,
          [req.tenantId, Array.from(susIds)]
        );
      }

      let lecturasLiberadas = 0;
      if (lecIds.size > 0) {
        const updL = await client.query(
          `UPDATE lecturas
           SET estado = 'ACTIVA',
               realizada = CASE WHEN COALESCE(lectura_actual, 0) = 0 AND COALESCE(consumo, 0) = 0 THEN FALSE ELSE realizada END,
               updated_at = NOW()
           WHERE tenant_id = $1 AND id = ANY($2::int[]) AND estado <> 'CERRADA'`,
          [req.tenantId, Array.from(lecIds)]
        );
        lecturasLiberadas = updL.rowCount || 0;
      }

      const delFac = await client.query(
        `DELETE FROM facturas WHERE tenant_id = $1 AND id = ANY($2::int[])`,
        [req.tenantId, reversablesIds]
      );

      const maxFacRes = await client.query(
        `SELECT COALESCE(MAX(numero_factura), 1000)::int AS max_num FROM facturas WHERE tenant_id = $1`,
        [req.tenantId]
      );
      await client.query(
        `UPDATE tenants SET configuracion = COALESCE(configuracion, '{}'::jsonb) || jsonb_build_object('consecutivo_factura_actual', $2::int), updated_at = NOW() WHERE id = $1`,
        [req.tenantId, maxFacRes.rows[0].max_num]
      );

      return {
        periodo: targetPeriodo,
        facturas_reversadas: delFac.rowCount || 0,
        lecturas_liberadas: lecturasLiberadas,
        omitidas_con_pago: omitidasConPagoONota,
      };
    });

    await logAudit(req, {
      accion: 'REVERSAR_FACTURACION_PERIODO',
      entidad: 'facturas',
      entidadId: result.periodo.id,
      resumen: `Reversó ${result.facturas_reversadas} facturas del período "${result.periodo.nombre}" (liberadas ${result.lecturas_liberadas} lecturas; omitidas con pago=${result.omitidas_con_pago}). Motivo: ${motivo || 'Corrección / habilitación App Móvil'}`,
      datosNuevos: result,
    });

    return res.json({ ok: true, ...result });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// Aprobar borradores (pasan a EMITIDA y marcan lecturas/cargos como facturados)
router.post('/facturas/aprobar-borradores', async (req, res) => {
  try {
    const { ciclo_id, periodo_id } = req.body;
    const result = await withTenant(req.tenantId, async (client) => {
      const borRes = await client.query(
        `UPDATE facturas SET estado = 'EMITIDA', updated_at = NOW()
         WHERE tenant_id = $1 AND estado = 'BORRADOR'
           AND ($2::int IS NULL OR ciclo_id = $2)
           AND ($3::int IS NULL OR periodo_id = $3)
         RETURNING id, lectura_id, suscripcion_id`,
        [req.tenantId, ciclo_id || null, periodo_id || null]
      );
      for (const f of borRes.rows) {
        if (f.lectura_id) {
          await client.query(`UPDATE lecturas SET estado = 'FACTURADA' WHERE id = $1`, [f.lectura_id]);
        }
        await client.query(
          `UPDATE suscripcion_cargos SET estado = 'FACTURADO' WHERE tenant_id = $1 AND suscripcion_id = $2 AND estado = 'PENDIENTE'`,
          [req.tenantId, f.suscripcion_id]
        );
      }
      return { ok: true, aprobadas: borRes.rows.length };
    });
    return res.json(result);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// Descartar borradores (solo Administrador)
router.post('/facturas/descartar-borradores', ADMIN_ONLY, async (req, res) => {
  try {
    const { ciclo_id, periodo_id } = req.body;
    const result = await withTenant(req.tenantId, async (client) => {
      const del = await client.query(
        `DELETE FROM facturas
         WHERE tenant_id = $1 AND estado = 'BORRADOR'
           AND ($2::int IS NULL OR ciclo_id = $2)
           AND ($3::int IS NULL OR periodo_id = $3)`,
        [req.tenantId, ciclo_id || null, periodo_id || null]
      );
      return { ok: true, descartadas: del.rowCount };
    });
    await logAudit(req, {
      accion: 'DESCARTAR_BORRADORES_FACTURA',
      entidad: 'facturas',
      resumen: `Eliminó ${result.descartadas} facturas en borrador`,
      datosNuevos: { ciclo_id, periodo_id, descartadas: result.descartadas },
    });
    return res.json(result);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// Anular factura errónea (solo Administrador) y opcionalmente corregir lectura y reliquidar
router.post('/facturas/:id/anular-reliquidar', ADMIN_ONLY, async (req, res) => {
  try {
    const { reliquidar, nueva_lectura_anterior, nueva_lectura_actual } = req.body;
    const result = await withSuperAdmin(async (client) => {
      const fRes = await client.query(`SELECT * FROM facturas WHERE id = $1 AND tenant_id = $2`, [req.params.id, req.tenantId]);
      if (fRes.rows.length === 0) throw new Error('Factura no encontrada');
      const fac = fRes.rows[0];
      if (Number(fac.valor_pagado) > 0) throw new Error('No se puede anular una factura que ya tiene pagos aplicados');

      await client.query(`UPDATE facturas SET estado = 'ANULADA', saldo = 0, updated_at = NOW() WHERE id = $1`, [fac.id]);

      if (fac.lectura_id) {
        const lRes = await client.query(`SELECT * FROM lecturas WHERE id = $1`, [fac.lectura_id]);
        if (lRes.rows.length > 0) {
          const lec = lRes.rows[0];
          const lAnt = nueva_lectura_anterior !== undefined && nueva_lectura_anterior !== '' ? Number(nueva_lectura_anterior) : Number(lec.lectura_anterior);
          const lAct = nueva_lectura_actual !== undefined && nueva_lectura_actual !== '' ? Number(nueva_lectura_actual) : Number(lec.lectura_actual);
          const cons = Math.max(0, lAct - lAnt);
          await client.query(
            `UPDATE lecturas SET lectura_anterior = $1, lectura_actual = $2, consumo = $3, estado = 'ACTIVA', updated_at = NOW() WHERE id = $4`,
            [lAnt, lAct, cons, lec.id]
          );
        }
      }

      let nuevaFactura = null;
      if (reliquidar) {
        const tRes = await client.query(`SELECT * FROM tenants WHERE id = $1`, [req.tenantId]);
        const liq = await liquidarSuscripcion(client, {
          tenant: tRes.rows[0],
          suscripcionId: fac.suscripcion_id,
          periodoId: fac.periodo_id,
          usuarioId: req.user.id,
          estadoInicial: 'EMITIDA',
          origen: 'WEB',
        });
        nuevaFactura = liq.factura;
      }

      return { ok: true, anulada_id: fac.id, factura_anterior: fac, nueva_factura: nuevaFactura };
    });
    await logAudit(req, {
      accion: 'ANULAR_RELIQUIDAR_FACTURA',
      entidad: 'facturas',
      entidadId: req.params.id,
      resumen: `Anuló factura #${result.factura_anterior.numero_factura} (valor ${result.factura_anterior.valor_actual})${result.nueva_factura ? ` y reliquidó como #${result.nueva_factura.numero_factura}` : ''}`,
      datosAnteriores: { numero: result.factura_anterior.numero_factura, valor: result.factura_anterior.valor_actual, lectura_anterior: result.factura_anterior.lectura_anterior, lectura_actual: result.factura_anterior.lectura_actual },
      datosNuevos: { reliquidar, nueva_factura: result.nueva_factura?.numero_factura || null, nueva_lectura_anterior, nueva_lectura_actual },
    });
    return res.json({ ok: true, anulada_id: result.anulada_id, nueva_factura: result.nueva_factura });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// Quitar multas/sanciones de una factura sin pagos y reliquidarla (para que el cliente pague solo el servicio)
router.post('/facturas/:id/quitar-multa-reliquidar', ADMIN_ONLY, async (req, res) => {
  try {
    const { motivo } = req.body;
    const outcome = await withSuperAdmin(async (client) => {
      const fRes = await client.query(`SELECT * FROM facturas WHERE id = $1 AND tenant_id = $2`, [req.params.id, req.tenantId]);
      if (fRes.rows.length === 0) throw new Error('Factura no encontrada');
      const fac = fRes.rows[0];
      if (fac.estado === 'ANULADA') throw new Error('La factura ya está anulada');
      if (Number(fac.valor_pagado) > 0) throw new Error('No se puede reliquidar una factura con pagos aplicados; anule primero el recaudo o aplique nota crédito');

      // Exonerar multas aplicadas o cargos pendientes/facturados asociados a esta suscripción/factura
      await client.query(
        `UPDATE multas_aplicadas SET estado = 'EXONERADA', motivo_exoneracion = $1
         WHERE tenant_id = $2 AND suscripcion_id = $3 AND estado IN ('ACTIVA', 'FACTURADA')`,
        [motivo || 'Pago a tiempo no reportado', req.tenantId, fac.suscripcion_id]
      );
      await client.query(
        `UPDATE suscripcion_cargos SET estado = 'EXONERADO'
         WHERE tenant_id = $1 AND suscripcion_id = $2 AND tipo = 'MULTA' AND estado IN ('PENDIENTE', 'FACTURADO')`,
        [req.tenantId, fac.suscripcion_id]
      );

      await client.query(`UPDATE facturas SET estado = 'ANULADA', saldo = 0, updated_at = NOW() WHERE id = $1`, [fac.id]);

      const tRes = await client.query(`SELECT * FROM tenants WHERE id = $1`, [req.tenantId]);
      const liq = await liquidarSuscripcion(client, {
        tenant: tRes.rows[0],
        suscripcionId: fac.suscripcion_id,
        periodoId: fac.periodo_id,
        usuarioId: req.user.id,
        estadoInicial: 'EMITIDA',
        origen: 'WEB',
      });

      return { facturaAnterior: fac, nuevaFactura: liq.factura };
    });

    await logAudit(req, {
      accion: 'EXONERAR_MULTA_Y_RELIQUIDAR',
      entidad: 'facturas',
      entidadId: req.params.id,
      resumen: `Eliminó multas de Factura #${outcome.facturaAnterior.numero_factura} (${outcome.facturaAnterior.valor_actual}) y generó Factura #${outcome.nuevaFactura.numero_factura} (${outcome.nuevaFactura.valor_actual}). Motivo: ${motivo || 'Pago oportuno'}`,
      datosAnteriores: { numero: outcome.facturaAnterior.numero_factura, valor: outcome.facturaAnterior.valor_actual },
      datosNuevos: { numero: outcome.nuevaFactura.numero_factura, valor: outcome.nuevaFactura.valor_actual, motivo },
    });

    return res.json({ ok: true, anulada_id: outcome.facturaAnterior.id, nueva_factura: outcome.nuevaFactura });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// Consultar desglose detallado de una factura
router.get('/facturas/:id/detalle', async (req, res) => {
  try {
    const data = await withTenant(req.tenantId, async (client) => {
      const fRes = await client.query(
        `SELECT f.*, s.codigo_suscripcion,
                TRIM(t.nombres || ' ' || t.apellidos) AS tercero_nombre, t.documento AS tercero_documento,
                p.numero_medidor, p.direccion, p.estrato, b.nombre AS barrio_nombre,
                per.nombre AS periodo_nombre, l.nombre AS liquidacion_nombre
         FROM facturas f
         INNER JOIN suscripciones s ON s.id = f.suscripcion_id
         INNER JOIN terceros t ON t.id = f.tercero_id
         INNER JOIN propiedades p ON p.id = s.propiedad_id
         LEFT JOIN barrios b ON b.id = p.barrio_id
         INNER JOIN periodos per ON per.id = f.periodo_id
         LEFT JOIN liquidaciones l ON l.id = f.liquidacion_id
         WHERE f.id = $1 AND f.tenant_id = $2`,
        [req.params.id, req.tenantId]
      );
      if (fRes.rows.length === 0) throw new Error('Factura no encontrada');
      const detRes = await client.query(
        `SELECT id, concepto_id, descripcion, servicio, tipo, cantidad, valor_unitario, valor_inicial, valor_actual, valor_pagado, saldo
         FROM factura_detalles
         WHERE factura_id = $1 AND tenant_id = $2
         ORDER BY id ASC`,
        [req.params.id, req.tenantId]
      );
      return { factura: fRes.rows[0], detalles: detRes.rows };
    });
    return res.json(data);
  } catch (err) {
    return res.status(404).json({ error: err.message });
  }
});

// Descargar PDF de factura (Carta, 80MM o 105MM)
router.get('/facturas/:id/pdf', async (req, res) => {
  try {
    const formato = (req.query.formato || 'CARTA').toUpperCase();
    const pdfBuf = await withSuperAdmin(async (client) => {
      const fRes = await client.query(`SELECT * FROM facturas WHERE id = $1 AND tenant_id = $2`, [req.params.id, req.tenantId]);
      if (fRes.rows.length === 0) throw new Error('Factura no encontrada');
      const factura = fRes.rows[0];

      const tRes = await client.query(`SELECT * FROM tenants WHERE id = $1`, [req.tenantId]);
      const susRes = await client.query(`SELECT * FROM suscripciones WHERE id = $1`, [factura.suscripcion_id]);
      const terRes = await client.query(`SELECT * FROM terceros WHERE id = $1`, [factura.tercero_id]);
      const propRes = await client.query(
        `SELECT p.*, b.nombre AS barrio_nombre FROM propiedades p LEFT JOIN barrios b ON b.id = p.barrio_id WHERE p.id = $1`,
        [susRes.rows[0].propiedad_id]
      );
      const perRes = await client.query(`SELECT * FROM periodos WHERE id = $1`, [factura.periodo_id]);
      const detRes = await client.query(`SELECT * FROM factura_detalles WHERE factura_id = $1 ORDER BY id ASC`, [factura.id]);
      const rangosRes = await client.query(
        `SELECT cr.* FROM concepto_rangos cr
         INNER JOIN conceptos c ON c.id = cr.concepto_id
         WHERE c.tenant_id = $1 AND c.tipo_calculo = 'CONSUMO_TRAMOS'
           AND (cr.estrato IS NULL OR cr.estrato = $2)
         ORDER BY cr.rango_desde ASC`,
        [req.tenantId, propRes.rows[0].estrato || 1]
      );

      return generarFacturaPDF({
        tenant: tRes.rows[0],
        factura,
        suscripcion: susRes.rows[0],
        tercero: terRes.rows[0],
        propiedad: propRes.rows[0],
        periodo: perRes.rows[0],
        detalles: detRes.rows,
        rangos: rangosRes.rows,
        formato,
      });
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="factura_${req.params.id}.pdf"`);
    return res.send(pdfBuf);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// Notificaciones en facturas (mensajes impresos)
router.get('/notificaciones-factura', async (req, res) => {
  try {
    const rows = await withTenant(req.tenantId, async (client) => {
      const r = await client.query(
        `SELECT n.*, b.nombre AS barrio_nombre, s.codigo_suscripcion, c.nombre AS ciclo_nombre
         FROM factura_notificaciones n
         LEFT JOIN barrios b ON b.id = n.barrio_id
         LEFT JOIN suscripciones s ON s.id = n.suscripcion_id
         LEFT JOIN ciclos c ON c.id = n.ciclo_id
         WHERE n.tenant_id = $1 ORDER BY n.id DESC`,
        [req.tenantId]
      );
      return r.rows;
    });
    return res.json(rows);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.post('/notificaciones-factura', async (req, res) => {
  try {
    const { alcance, barrio_id, suscripcion_id, ciclo_id, mensaje } = req.body;
    const created = await withTenant(req.tenantId, async (client) => {
      const r = await client.query(
        `INSERT INTO factura_notificaciones (tenant_id, alcance, barrio_id, suscripcion_id, ciclo_id, mensaje)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
        [req.tenantId, alcance || 'TODOS', barrio_id || null, suscripcion_id || null, ciclo_id || null, mensaje]
      );
      return r.rows[0];
    });
    return res.status(201).json(created);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// RECAUDOS (CAJA CÓDIGO BARRAS, ANULACIÓN, CARGA EXCEL/CSV, COMPROBANTES PORTAL)
// ============================================================================
router.get('/recaudos/buscar-pendiente', async (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    const rows = await withTenant(req.tenantId, async (client) => {
      const params = [req.tenantId];
      const search = buildMultiTokenSearch(
        [
          'f.codigo_barras',
          'CAST(f.numero_factura AS TEXT)',
          'CAST(s.codigo_suscripcion AS TEXT)',
          't.documento',
          't.nombres',
          't.apellidos',
          't.telefono',
          'p.numero_medidor',
          'p.direccion',
          'b.nombre',
          'per.nombre',
        ],
        q,
        params.length + 1
      );
      let searchClause = '';
      let orderSql = 'f.fecha_vencimiento ASC, f.id ASC';
      if (search.clause) {
        params.push(...search.params);
        searchClause = `AND ${search.clause}`;
        params.push(search.folded);
        const exactIdx = params.length;
        orderSql = `CASE
            WHEN ${sqlFold('f.codigo_barras')} = $${exactIdx}
              OR CAST(f.numero_factura AS TEXT) = $${exactIdx}
              OR CAST(s.codigo_suscripcion AS TEXT) = $${exactIdx} THEN 0
            WHEN ${sqlFold('p.numero_medidor')} = $${exactIdx}
              OR ${sqlFold('t.documento')} = $${exactIdx} THEN 1
            WHEN CAST(s.codigo_suscripcion AS TEXT) LIKE $${exactIdx} || '%'
              OR CAST(f.numero_factura AS TEXT) LIKE $${exactIdx} || '%'
              OR ${sqlFold('p.numero_medidor')} LIKE $${exactIdx} || '%'
              OR ${sqlFold('t.documento')} LIKE $${exactIdx} || '%' THEN 2
            WHEN ${sqlFold('t.nombres')} LIKE $${exactIdx} || '%'
              OR ${sqlFold('t.apellidos')} LIKE $${exactIdx} || '%' THEN 3
            ELSE 4
          END ASC, f.fecha_vencimiento ASC, f.id ASC`;
      }

      const r = await client.query(
        `SELECT f.id, f.numero_factura, f.codigo_barras, f.saldo, f.valor_actual, f.fecha_vencimiento, f.estado,
                s.id AS suscripcion_id, s.codigo_suscripcion,
                TRIM(t.nombres || ' ' || t.apellidos) AS tercero_nombre, t.documento AS tercero_documento,
                p.numero_medidor, p.direccion, b.nombre AS barrio_nombre, per.nombre AS periodo_nombre
         FROM facturas f
         INNER JOIN suscripciones s ON s.id = f.suscripcion_id
         INNER JOIN terceros t ON t.id = f.tercero_id
         INNER JOIN propiedades p ON p.id = s.propiedad_id
         LEFT JOIN barrios b ON b.id = p.barrio_id
         INNER JOIN periodos per ON per.id = f.periodo_id
         WHERE f.tenant_id = $1 AND f.saldo > 0 AND f.estado IN ('EMITIDA','PARCIAL','VENCIDA')
           ${searchClause}
         ORDER BY ${orderSql} LIMIT 30`,
        params
      );
      return r.rows;
    });
    return res.json(rows);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.get('/recaudos', async (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    const { paginated, page, limit, offset } = parsePagination(req.query, 50);
    const data = await withTenant(req.tenantId, async (client) => {
      const effLimit = paginated ? limit : (parseInt(req.query.limit, 10) || 200);
      const effOffset = paginated ? offset : 0;
      const { folded, tokens } = normalizeSearchQuery(q);

      if (tokens.length === 0) {
        let total = null;
        if (paginated) {
          const cntRes = await client.query(`SELECT COUNT(*)::int AS total FROM recaudos r WHERE r.tenant_id = $1`, [req.tenantId]);
          total = cntRes.rows[0].total;
        }
        const r = await client.query(
          `SELECT r.*, s.codigo_suscripcion, TRIM(t.nombres || ' ' || t.apellidos) AS tercero_nombre, t.documento,
                  f.numero_factura, p.numero_medidor, p.direccion
           FROM recaudos r
           INNER JOIN suscripciones s ON s.id = r.suscripcion_id
           INNER JOIN terceros t ON t.id = r.tercero_id
           INNER JOIN propiedades p ON p.id = s.propiedad_id
           LEFT JOIN barrios b ON b.id = p.barrio_id
           LEFT JOIN facturas f ON f.id = r.factura_id
           WHERE r.tenant_id = $1
           ORDER BY r.fecha_pago DESC, r.id DESC LIMIT $2 OFFSET $3`,
          [req.tenantId, effLimit, effOffset]
        );
        if (!paginated) return r.rows;
        return { items: r.rows, total, page, limit: effLimit, totalPages: Math.max(1, Math.ceil(total / effLimit)) };
      }

      const params = [req.tenantId];
      const clauses = ['r.tenant_id = $1'];
      for (const tok of tokens) {
        params.push(`%${tok}%`);
        const ti = params.length;
        clauses.push(`(sus.sus_txt LIKE $${ti} OR CAST(r.numero_recibo AS TEXT) LIKE $${ti} OR CAST(f.numero_factura AS TEXT) LIKE $${ti} OR lower(COALESCE(f.codigo_barras,'')) LIKE $${ti} OR ${sqlFold('r.referencia_pago')} LIKE $${ti} OR lower(COALESCE(r.medio_pago,'')) LIKE $${ti})`);
      }
      params.push(folded);
      const exactIdx = params.length;
      const limitIdx = params.length + 1;
      const offsetIdx = params.length + 2;

      const r = await client.query(
        `WITH sus AS (
           SELECT s.id, s.codigo_suscripcion,
                  TRIM(t.nombres || ' ' || t.apellidos) AS tercero_nombre, t.documento,
                  p.numero_medidor, p.direccion,
                  ${sqlFold('p.numero_medidor')} AS fold_med,
                  ${sqlFold('t.documento')} AS fold_doc,
                  ${sqlFold("concat_ws(' ', CAST(s.codigo_suscripcion AS TEXT), t.documento, t.nombres, t.apellidos, t.telefono, p.numero_medidor, p.direccion, b.nombre)")} AS sus_txt
           FROM suscripciones s
           INNER JOIN terceros t ON t.id = s.tercero_id
           INNER JOIN propiedades p ON p.id = s.propiedad_id
           LEFT JOIN barrios b ON b.id = p.barrio_id
           WHERE s.tenant_id = $1
           OFFSET 0
         )
         SELECT r.*, sus.codigo_suscripcion, sus.tercero_nombre, sus.documento,
                f.numero_factura, sus.numero_medidor, sus.direccion
                ${paginated ? ', COUNT(*) OVER()::int AS _total_count' : ''}
         FROM recaudos r
         INNER JOIN sus ON sus.id = r.suscripcion_id
         LEFT JOIN facturas f ON f.id = r.factura_id
         WHERE ${clauses.join(' AND ')}
         ORDER BY CASE
             WHEN CAST(r.numero_recibo AS TEXT) = $${exactIdx}
               OR CAST(sus.codigo_suscripcion AS TEXT) = $${exactIdx}
               OR CAST(f.numero_factura AS TEXT) = $${exactIdx} THEN 0
             WHEN sus.fold_med = $${exactIdx}
               OR sus.fold_doc = $${exactIdx}
               OR ${sqlFold('r.referencia_pago')} = $${exactIdx} THEN 1
             WHEN CAST(sus.codigo_suscripcion AS TEXT) LIKE $${exactIdx} || '%'
               OR CAST(r.numero_recibo AS TEXT) LIKE $${exactIdx} || '%'
               OR CAST(f.numero_factura AS TEXT) LIKE $${exactIdx} || '%'
               OR sus.fold_med LIKE $${exactIdx} || '%'
               OR sus.fold_doc LIKE $${exactIdx} || '%' THEN 2
             ELSE 3
           END ASC, r.fecha_pago DESC, r.id DESC
         LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
        [...params, effLimit, effOffset]
      );
      if (!paginated) return r.rows;
      const total = r.rows[0]?._total_count || 0;
      const items = r.rows.map(({ _total_count, ...row }) => row);
      return { items, total, page, limit: effLimit, totalPages: Math.max(1, Math.ceil(total / effLimit)) };
    });
    return res.json(data);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Registrar pago (por factura_id, codigo_barras o suscripcion_id)
router.post('/recaudos', async (req, res) => {
  try {
    const { factura_id, codigo_barras, suscripcion_id, valor_pagado, valor_recibido, medio_pago, referencia_pago, observaciones } = req.body;
    const result = await withSuperAdmin(async (client) => {
      let fac = null;
      if (factura_id) {
        const r = await client.query(`SELECT * FROM facturas WHERE id = $1 AND tenant_id = $2`, [factura_id, req.tenantId]);
        fac = r.rows[0];
      } else if (codigo_barras) {
        const qStr = String(codigo_barras).trim().replace(/^#+/, '');
        const r = await client.query(
          `SELECT f.* FROM facturas f
           INNER JOIN suscripciones s ON s.id = f.suscripcion_id
           WHERE f.tenant_id = $1 AND f.saldo > 0 AND f.estado IN ('EMITIDA','PARCIAL','VENCIDA')
             AND (f.codigo_barras = $2 OR CAST(f.numero_factura AS TEXT) = $2 OR CAST(s.codigo_suscripcion AS TEXT) = $2)
           ORDER BY f.fecha_vencimiento ASC, f.id ASC LIMIT 1`,
          [req.tenantId, qStr]
        );
        fac = r.rows[0];
      } else if (suscripcion_id) {
        const r = await client.query(
          `SELECT * FROM facturas WHERE tenant_id = $1 AND suscripcion_id = $2 AND saldo > 0 AND estado IN ('EMITIDA','PARCIAL','VENCIDA') ORDER BY id ASC LIMIT 1`,
          [req.tenantId, suscripcion_id]
        );
        fac = r.rows[0];
      }

      if (!fac) throw new Error('No se encontró factura pendiente para recaudar');
      if (Number(fac.saldo) <= 0) throw new Error(`La factura #${fac.numero_factura} ya está pagada`);

      // Bloquear pagos sobre período cerrado si el ciclo ya cerró ese período
      const perCheck = await client.query(`SELECT estado, nombre FROM periodos WHERE id = $1`, [fac.periodo_id]);
      if (perCheck.rows[0]?.estado === 'CERRADO') {
        const newerRes = await client.query(
          `SELECT id, numero_factura FROM facturas
           WHERE tenant_id = $1 AND suscripcion_id = $2 AND id > $3 AND estado <> 'ANULADA' LIMIT 1`,
          [req.tenantId, fac.suscripcion_id, fac.id]
        );
        if (newerRes.rows.length > 0) {
          throw new Error(`El período "${perCheck.rows[0].nombre}" está cerrado y el saldo ya fue trasladado a la factura #${newerRes.rows[0].numero_factura}. Aplique el pago sobre la factura vigente.`);
        }
        throw new Error(`El período "${perCheck.rows[0].nombre}" está cerrado; no se permiten más pagos sobre períodos cerrados.`);
      }

      const montoAplicar = Math.min(Number(valor_pagado || fac.saldo), Number(fac.saldo));
      const recibido = Number(valor_recibido || montoAplicar);
      const cambio = Math.max(0, recibido - montoAplicar);

      const consRes = await client.query(
        `UPDATE tenants SET configuracion = jsonb_set(configuracion, '{consecutivo_recaudo_actual}',
          to_jsonb(COALESCE((configuracion->>'consecutivo_recaudo_actual')::bigint, 100) + 1))
         WHERE id = $1 RETURNING (configuracion->>'consecutivo_recaudo_actual')::bigint AS num`,
        [req.tenantId]
      );
      const numRecibo = Number(consRes.rows[0].num);

      const recRes = await client.query(
        `INSERT INTO recaudos (tenant_id, numero_recibo, suscripcion_id, factura_id, tercero_id, valor_pagado, valor_recibido, valor_cambio, medio_pago, referencia_pago, observaciones, usuario_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
        [req.tenantId, numRecibo, fac.suscripcion_id, fac.id, fac.tercero_id, montoAplicar, recibido, cambio, medio_pago || 'EFECTIVO', referencia_pago || null, observaciones || null, req.user.id]
      );
      const recaudo = recRes.rows[0];

      await client.query(
        `INSERT INTO recaudo_detalles (tenant_id, recaudo_id, factura_id, valor_aplicado) VALUES ($1,$2,$3,$4)`,
        [req.tenantId, recaudo.id, fac.id, montoAplicar]
      );

      await client.query(`SELECT actualizar_saldos_factura($1)`, [fac.id]);
      return recaudo;
    });
    return res.status(201).json(result);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// Anular recaudo (solo Administrador)
router.post('/recaudos/:id/anular', ADMIN_ONLY, async (req, res) => {
  try {
    const { motivo_anulacion, observaciones } = req.body;
    const result = await withTenant(req.tenantId, async (client) => {
      const rRes = await client.query(
        `UPDATE recaudos SET estado = 'ANULADO', motivo_anulacion = $1, observaciones = COALESCE($2, observaciones)
         WHERE id = $3 AND tenant_id = $4 AND estado = 'ACTIVO' RETURNING *`,
        [motivo_anulacion || 'Error en registro', observaciones || null, req.params.id, req.tenantId]
      );
      if (rRes.rows.length === 0) throw new Error('Recaudo no encontrado o ya anulado');
      const dets = await client.query(`SELECT factura_id FROM recaudo_detalles WHERE recaudo_id = $1`, [req.params.id]);
      for (const d of dets.rows) {
        await client.query(`SELECT actualizar_saldos_factura($1)`, [d.factura_id]);
      }
      return { ok: true, recaudo: rRes.rows[0] };
    });
    await logAudit(req, {
      accion: 'ANULAR_RECAUDO',
      entidad: 'recaudos',
      entidadId: req.params.id,
      resumen: `Anuló recaudo #${result.recaudo.numero_recibo} por ${result.recaudo.valor_pagado}. Motivo: ${motivo_anulacion || 'Error'}`,
      datosAnteriores: { numero_recibo: result.recaudo.numero_recibo, valor_pagado: result.recaudo.valor_pagado },
      datosNuevos: { estado: 'ANULADO', motivo_anulacion, observaciones },
    });
    return res.json({ ok: true });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

function foldColKey(k) {
  return String(k || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\s\-]+/g, '_');
}

function normalizeExcelRow(rawRow) {
  const out = {};
  for (const [k, v] of Object.entries(rawRow || {})) {
    out[foldColKey(k)] = v;
  }
  return out;
}

function parseExcelValor(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN;
  let s = String(raw).replace(/[$COP\s]/gi, '').trim();
  if (!s) return null;
  // Formato colombiano con puntos de miles (ej. 49.000 o 1.250.000,50)
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(s)) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(s)) {
    s = s.replace(/,/g, '');
  } else {
    s = s.replace(/,/g, '.');
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

function parseExcelFecha(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return raw.toISOString();
  }
  if (typeof raw === 'number' && raw > 20000 && raw < 90000) {
    const utcMs = Math.round((raw - 25569) * 86400 * 1000);
    const dt = new Date(utcMs);
    return Number.isNaN(dt.getTime()) ? null : dt.toISOString();
  }
  const s = String(raw).trim();
  if (!s) return null;
  const iso = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (iso) {
    const dt = new Date(`${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}T12:00:00Z`);
    return Number.isNaN(dt.getTime()) ? null : dt.toISOString();
  }
  const dmy = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmy) {
    const dt = new Date(`${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}T12:00:00Z`);
    return Number.isNaN(dt.getTime()) ? null : dt.toISOString();
  }
  const dt = new Date(s);
  return Number.isNaN(dt.getTime()) ? null : dt.toISOString();
}

// Descargar plantilla Excel para cargue masivo de pagos realizados por banco
router.get('/recaudos/plantilla-excel', async (req, res) => {
  try {
    const conPendientes = req.query.con_pendientes === '1';
    const wb = XLSX.utils.book_new();

    if (conPendientes) {
      const filasPend = await withTenant(req.tenantId, async (client) => {
        const r = await client.query(
          `SELECT f.numero_factura, s.codigo_suscripcion,
                  TRIM(t.nombres || ' ' || t.apellidos) AS suscriptor,
                  per.nombre AS periodo,
                  f.saldo AS saldo_pendiente
           FROM facturas f
           INNER JOIN suscripciones s ON s.id = f.suscripcion_id
           INNER JOIN terceros t ON t.id = f.tercero_id
           INNER JOIN periodos per ON per.id = f.periodo_id
           WHERE f.tenant_id = $1 AND f.saldo > 0 AND f.estado IN ('EMITIDA','PARCIAL','VENCIDA')
           ORDER BY s.codigo_suscripcion ASC, f.id ASC`,
          [req.tenantId]
        );
        return r.rows;
      });

      const dataRows = (filasPend.length > 0 ? filasPend : []).map((f) => ({
        numero_factura: Number(f.numero_factura),
        codigo_suscripcion: Number(f.codigo_suscripcion),
        suscriptor: f.suscriptor,
        periodo: f.periodo,
        saldo_pendiente: Number(f.saldo_pendiente),
        valor: '',
        fecha_pago: '',
        banco: '',
        referencia: '',
        observaciones: '',
      }));

      const ws1 = dataRows.length > 0
        ? XLSX.utils.json_to_sheet(dataRows)
        : XLSX.utils.aoa_to_sheet([
            ['numero_factura', 'codigo_suscripcion', 'suscriptor', 'periodo', 'saldo_pendiente', 'valor', 'fecha_pago', 'banco', 'referencia', 'observaciones'],
          ]);
      ws1['!cols'] = [
        { wch: 16 }, { wch: 18 }, { wch: 30 }, { wch: 22 }, { wch: 16 },
        { wch: 15 }, { wch: 14 }, { wch: 18 }, { wch: 20 }, { wch: 28 },
      ];
      XLSX.utils.book_append_sheet(wb, ws1, 'Pagos_Banco');
    } else {
      const ws1 = XLSX.utils.aoa_to_sheet([
        ['numero_factura', 'codigo_suscripcion', 'valor', 'fecha_pago', 'banco', 'referencia', 'observaciones'],
      ]);
      ws1['!cols'] = [
        { wch: 18 }, { wch: 20 }, { wch: 16 }, { wch: 16 }, { wch: 20 }, { wch: 22 }, { wch: 30 },
      ];
      XLSX.utils.book_append_sheet(wb, ws1, 'Pagos_Banco');
    }

    const instrucciones = [
      ['PLANTILLA DE CARGUE MASIVO DE PAGOS BANCARIOS — MISERVICIOSPÚBLICOS'],
      [],
      ['Columna', 'Obligatoria', 'Descripción y Formato', 'Ejemplo'],
      ['numero_factura', 'Sí (o codigo_suscripcion)', 'Número exacto de la factura pendiente a pagar.', '40989'],
      ['codigo_suscripcion', 'Opcional si envía factura', 'ID/Código de la suscripción. Si no indica numero_factura, aplica a su factura pendiente más antigua.', '1215'],
      ['valor', 'Sí', 'Valor pagado por el usuario en el banco (solo número sin símbolos o pesos COP). Filas con valor vacío se omiten.', '49000'],
      ['fecha_pago', 'Opcional', 'Fecha real de la consignación en formato YYYY-MM-DD o DD/MM/YYYY. Si se deja vacía toma la fecha de hoy.', '2026-08-10'],
      ['banco', 'Opcional', 'Nombre del banco o entidad (Bancolombia, Banco Agrario, Davivienda, Nequi, Bold, etc.).', 'Bancolombia'],
      ['referencia', 'Opcional', 'Número de comprobante, CUS o referencia bancaria de la consignación.', 'CONS-884512'],
      ['observaciones', 'Opcional', 'Nota aclaratoria adicional para el recibo de caja.', 'Pago reportado extracto agosto'],
      [],
      ['EJEMPLOS DE DILIGENCIAMIENTO (NO MODIFIQUE LOS ENCABEZADOS DE LA HOJA "Pagos_Banco"):'],
      ['Ejemplo 1 (Por # de Factura): numero_factura = 40989 | codigo_suscripcion = (vacío) | valor = 49000 | fecha_pago = 2026-08-10 | banco = Bancolombia | referencia = 0019283'],
      ['Ejemplo 2 (Por # Suscripción): numero_factura = (vacío) | codigo_suscripcion = 1215 | valor = 16100 | fecha_pago = 10/08/2026 | banco = Davivienda | referencia = 77412'],
      ['Ejemplo 3 (Plantilla con Cartera Pendiente): escriba el monto únicamente en la columna "valor" de los usuarios que pagaron y deje en blanco los demás.'],
    ];
    const ws2 = XLSX.utils.aoa_to_sheet(instrucciones);
    ws2['!cols'] = [{ wch: 24 }, { wch: 24 }, { wch: 68 }, { wch: 26 }];
    XLSX.utils.book_append_sheet(wb, ws2, 'Instrucciones');

    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    const filename = conPendientes ? 'plantilla_pagos_pendientes.xlsx' : 'plantilla_pagos_banco.xlsx';
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(buf);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Carga masiva de pagos desde Excel o CSV (bancos no conectados)
router.post('/recaudos/cargar-excel', uploadMem.single('archivo'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Debe adjuntar un archivo Excel o CSV' });
    const wb = XLSX.read(req.file.buffer, { type: 'buffer' });
    const sheetName = wb.SheetNames.find((n) => foldColKey(n) !== 'instrucciones') || wb.SheetNames[0];
    const sheet = wb.Sheets[sheetName];
    const rawRows = XLSX.utils.sheet_to_json(sheet, { defval: '' });

    const resumen = await withSuperAdmin(async (client) => {
      let aplicados = 0;
      let omitidasSinValor = 0;
      const errores = [];
      for (let i = 0; i < rawRows.length; i++) {
        const row = normalizeExcelRow(rawRows[i]);
        const filaNum = i + 2;
        const numFacRaw = row.numero_factura ?? row.factura ?? row.nro_factura ?? '';
        const codSusRaw = row.codigo_suscripcion ?? row.suscripcion ?? row.id_suscripcion ?? '';
        const valorRaw = row.valor ?? row.valor_pagado ?? row.monto ?? '';

        const hasIdent = String(numFacRaw).trim() !== '' || String(codSusRaw).trim() !== '';
        const valor = parseExcelValor(valorRaw);

        // Si la fila está vacía o proviene de la plantilla con pendientes y no se digitó valor, omitir sin error
        if (!hasIdent && valor === null) {
          omitidasSinValor++;
          continue;
        }
        if (hasIdent && valor === null) {
          omitidasSinValor++;
          continue;
        }
        if (valor === null || Number.isNaN(valor) || valor <= 0) {
          errores.push({ fila: filaNum, error: `Valor inválido ("${valorRaw}")` });
          continue;
        }

        const numFac = Number(String(numFacRaw).replace(/[^\d]/g, '')) || 0;
        const codSus = Number(String(codSusRaw).replace(/[^\d]/g, '')) || 0;
        if (!numFac && !codSus) {
          errores.push({ fila: filaNum, error: 'Debe indicar numero_factura o codigo_suscripcion válido' });
          continue;
        }

        let fac = null;
        let facSinSaldo = false;
        if (numFac) {
          const r = await client.query(
            `SELECT * FROM facturas WHERE tenant_id = $1 AND numero_factura = $2 AND estado <> 'ANULADA' LIMIT 1`,
            [req.tenantId, numFac]
          );
          if (r.rows[0]) {
            if (Number(r.rows[0].saldo) > 0) fac = r.rows[0];
            else facSinSaldo = true;
          }
        }
        if (!fac && !facSinSaldo && codSus) {
          const r = await client.query(
            `SELECT f.* FROM facturas f INNER JOIN suscripciones s ON s.id = f.suscripcion_id
             WHERE f.tenant_id = $1 AND s.codigo_suscripcion = $2 AND f.estado <> 'ANULADA' AND f.saldo > 0
             ORDER BY f.id ASC LIMIT 1`,
            [req.tenantId, codSus]
          );
          fac = r.rows[0] || null;
        }
        if (!fac) {
          errores.push({
            fila: filaNum,
            error: facSinSaldo
              ? `Factura #${numFac} ya se encuentra pagada (saldo $0)`
              : `Factura/Suscripción no encontrada o sin saldo pendiente (${numFac || codSus})`,
          });
          continue;
        }

        const banco = String(row.banco || row.entidad || '').trim();
        const refRaw = String(row.referencia || row.comprobante || `LOTE-${i + 1}`).trim();
        const refFinal = banco ? `${banco} - ${refRaw}` : refRaw;
        const obsFinal = String(row.observaciones || row.observacion || '').trim() || null;
        const fechaPagoIso = parseExcelFecha(row.fecha_pago ?? row.fecha);

        const monto = Math.min(valor, Number(fac.saldo));
        const consRes = await client.query(
          `UPDATE tenants SET configuracion = jsonb_set(configuracion, '{consecutivo_recaudo_actual}',
            to_jsonb(COALESCE((configuracion->>'consecutivo_recaudo_actual')::bigint, 100) + 1))
           WHERE id = $1 RETURNING (configuracion->>'consecutivo_recaudo_actual')::bigint AS num`,
          [req.tenantId]
        );
        const recRes = await client.query(
          `INSERT INTO recaudos (tenant_id, numero_recibo, suscripcion_id, factura_id, tercero_id, fecha_pago, valor_pagado, valor_recibido, medio_pago, referencia_pago, observaciones, usuario_id)
           VALUES ($1,$2,$3,$4,$5,COALESCE($6::timestamptz, NOW()),$7,$7,'CONSIGNACION_BANCO',$8,$9,$10) RETURNING id`,
          [req.tenantId, Number(consRes.rows[0].num), fac.suscripcion_id, fac.id, fac.tercero_id, fechaPagoIso, monto, refFinal.slice(0, 120), obsFinal, req.user.id]
        );
        await client.query(
          `INSERT INTO recaudo_detalles (tenant_id, recaudo_id, factura_id, valor_aplicado) VALUES ($1,$2,$3,$4)`,
          [req.tenantId, recRes.rows[0].id, fac.id, monto]
        );
        await client.query(`SELECT actualizar_saldos_factura($1)`, [fac.id]);
        aplicados++;
      }
      return { total_filas: rawRows.length, aplicados, omitidas_sin_valor: omitidasSinValor, errores };
    });

    if (resumen.aplicados > 0) {
      await logAudit(req, {
        accion: 'CARGAR_RECAUDOS_EXCEL',
        entidad: 'recaudos',
        resumen: `Cargó archivo bancario Excel (${req.file.originalname}): ${resumen.aplicados} pagos aplicados de ${resumen.total_filas} filas`,
        datosNuevos: { archivo: req.file.originalname, aplicados: resumen.aplicados, errores: resumen.errores.length },
      });
    }

    return res.json(resumen);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// Comprobantes de pago enviados por suscriptores desde el portal público
router.get('/comprobantes-portal', async (req, res) => {
  try {
    const rows = await withTenant(req.tenantId, async (client) => {
      const r = await client.query(
        `SELECT cp.*, s.codigo_suscripcion, TRIM(t.nombres || ' ' || t.apellidos) AS tercero_nombre, t.documento, f.numero_factura, f.saldo AS factura_saldo
         FROM comprobantes_pago_portal cp
         INNER JOIN suscripciones s ON s.id = cp.suscripcion_id
         INNER JOIN terceros t ON t.id = s.tercero_id
         LEFT JOIN facturas f ON f.id = cp.factura_id
         WHERE cp.tenant_id = $1 ORDER BY cp.created_at DESC`,
        [req.tenantId]
      );
      return r.rows;
    });
    return res.json(rows);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.post('/comprobantes-portal/:id/revisar', async (req, res) => {
  try {
    const { accion, observaciones_admin } = req.body; // APROBAR o RECHAZAR
    const result = await withSuperAdmin(async (client) => {
      const cpRes = await client.query(`SELECT * FROM comprobantes_pago_portal WHERE id = $1 AND tenant_id = $2`, [req.params.id, req.tenantId]);
      if (cpRes.rows.length === 0) throw new Error('Comprobante no encontrado');
      const cp = cpRes.rows[0];
      if (cp.estado !== 'PENDIENTE') throw new Error('El comprobante ya fue revisado');

      if (accion === 'APROBAR') {
        const facRes = cp.factura_id
          ? await client.query(`SELECT * FROM facturas WHERE id = $1`, [cp.factura_id])
          : await client.query(`SELECT * FROM facturas WHERE suscripcion_id = $1 AND saldo > 0 ORDER BY id ASC LIMIT 1`, [cp.suscripcion_id]);
        const fac = facRes.rows[0];
        if (fac && Number(fac.saldo) > 0) {
          const monto = Math.min(Number(cp.valor_reportado), Number(fac.saldo));
          const consRes = await client.query(
            `UPDATE tenants SET configuracion = jsonb_set(configuracion, '{consecutivo_recaudo_actual}',
              to_jsonb(COALESCE((configuracion->>'consecutivo_recaudo_actual')::bigint, 100) + 1))
             WHERE id = $1 RETURNING (configuracion->>'consecutivo_recaudo_actual')::bigint AS num`,
            [req.tenantId]
          );
          const recRes = await client.query(
            `INSERT INTO recaudos (tenant_id, numero_recibo, suscripcion_id, factura_id, tercero_id, valor_pagado, valor_recibido, medio_pago, referencia_pago, observaciones, usuario_id)
             VALUES ($1,$2,$3,$4,$5,$6,$6,'CONSIGNACION_BANCO',$7,$8,$9) RETURNING id`,
            [req.tenantId, Number(consRes.rows[0].num), fac.suscripcion_id, fac.id, fac.tercero_id, monto, cp.referencia, `Aprobado desde portal (${cp.banco || 'Banco'})`, req.user.id]
          );
          await client.query(
            `INSERT INTO recaudo_detalles (tenant_id, recaudo_id, factura_id, valor_aplicado) VALUES ($1,$2,$3,$4)`,
            [req.tenantId, recRes.rows[0].id, fac.id, monto]
          );
          await client.query(`SELECT actualizar_saldos_factura($1)`, [fac.id]);
        }
      }

      await client.query(
        `UPDATE comprobantes_pago_portal SET estado = $1, observaciones_admin = $2, revisado_por = $3, revisado_at = NOW() WHERE id = $4`,
        [accion === 'APROBAR' ? 'APROBADO' : 'RECHAZADO', observaciones_admin || null, req.user.id, cp.id]
      );
      return { ok: true };
    });
    return res.json(result);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// Reportes exportables a Excel (cartera, recaudos, facturado vs recaudado)
router.get('/reportes/excel/:tipo', async (req, res) => {
  try {
    const tipo = req.params.tipo;
    const rows = await withTenant(req.tenantId, async (client) => {
      if (tipo === 'cartera') {
        const r = await client.query(`
          SELECT s.codigo_suscripcion AS "Suscripcion", t.documento AS "Documento",
                 TRIM(t.nombres || ' ' || t.apellidos) AS "Usuario", COALESCE(b.nombre,'') AS "Sector",
                 p.direccion AS "Direccion", f.numero_factura AS "Factura", f.fecha_vencimiento AS "Vencimiento",
                 f.valor_actual AS "Valor_Factura", f.valor_pagado AS "Pagado", f.saldo AS "Saldo_Pendiente", f.estado AS "Estado"
          FROM facturas f
          INNER JOIN suscripciones s ON s.id = f.suscripcion_id
          INNER JOIN terceros t ON t.id = f.tercero_id
          INNER JOIN propiedades p ON p.id = s.propiedad_id
          LEFT JOIN barrios b ON b.id = p.barrio_id
          WHERE f.tenant_id = $1 AND f.saldo > 0 AND f.estado IN ('EMITIDA','PARCIAL','VENCIDA')
          ORDER BY f.saldo DESC
        `, [req.tenantId]);
        return r.rows;
      }
      if (tipo === 'recaudos') {
        const r = await client.query(`
          SELECT r.numero_recibo AS "Recibo", r.fecha_pago AS "Fecha_Pago", s.codigo_suscripcion AS "Suscripcion",
                 t.documento AS "Documento", TRIM(t.nombres || ' ' || t.apellidos) AS "Usuario",
                 f.numero_factura AS "Factura", r.valor_pagado AS "Valor", r.medio_pago AS "Medio_Pago",
                 r.referencia_pago AS "Referencia", r.estado AS "Estado"
          FROM recaudos r
          INNER JOIN suscripciones s ON s.id = r.suscripcion_id
          INNER JOIN terceros t ON t.id = r.tercero_id
          LEFT JOIN facturas f ON f.id = r.factura_id
          WHERE r.tenant_id = $1 ORDER BY r.fecha_pago DESC
        `, [req.tenantId]);
        return r.rows;
      }
      const r = await client.query(`
        SELECT per.nombre AS "Periodo", COUNT(f.id)::int AS "Facturas",
               COALESCE(SUM(f.valor_actual),0) AS "Facturado",
               COALESCE(SUM(f.valor_pagado),0) AS "Recaudado",
               COALESCE(SUM(f.saldo),0) AS "Saldo_Pendiente"
        FROM periodos per
        LEFT JOIN facturas f ON f.periodo_id = per.id AND f.estado <> 'ANULADA'
        WHERE per.tenant_id = $1 GROUP BY per.id, per.nombre ORDER BY per.numero_periodo DESC
      `, [req.tenantId]);
      return r.rows;
    });

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(rows.length > 0 ? rows : [{ Mensaje: 'Sin registros' }]);
    XLSX.utils.book_append_sheet(wb, ws, tipo.toUpperCase());
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="reporte_${tipo}.xlsx"`);
    return res.send(buf);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// ============================================================================
// ACUERDOS DE PAGO / VENTAS / FINANCIACIONES Y NOTAS CRÉDITO / DÉBITO
// ============================================================================
router.get('/acuerdos', async (req, res) => {
  try {
    const rows = await withTenant(req.tenantId, async (client) => {
      const r = await client.query(`
        SELECT a.*, s.codigo_suscripcion, TRIM(t.nombres || ' ' || t.apellidos) AS tercero_nombre, t.documento
        FROM acuerdos_pago a
        INNER JOIN suscripciones s ON s.id = a.suscripcion_id
        INNER JOIN terceros t ON t.id = a.tercero_id
        WHERE a.tenant_id = $1 ORDER BY a.id DESC
      `, [req.tenantId]);
      return r.rows;
    });
    return res.json(rows);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.post('/acuerdos', async (req, res) => {
  try {
    const { tipo, suscripcion_id, factura_id, valor_total, cuota_inicial, numero_cuotas, tasa_interes, observaciones } = req.body;
    const created = await withTenant(req.tenantId, async (client) => {
      const susRes = await client.query(`SELECT tercero_id FROM suscripciones WHERE id = $1 AND tenant_id = $2`, [suscripcion_id, req.tenantId]);
      if (susRes.rows.length === 0) throw new Error('Suscripción no encontrada');
      const capital = Math.max(0, Number(valor_total) - Number(cuota_inicial || 0));
      const cuotas = Math.max(1, Number(numero_cuotas || 1));
      const interesMes = Number(tasa_interes || 0) / 100;
      const valorCuota = Math.round((capital / cuotas) * (1 + interesMes));

      const aRes = await client.query(
        `INSERT INTO acuerdos_pago (tenant_id, tipo, suscripcion_id, tercero_id, factura_id, valor_total, cuota_inicial, numero_cuotas, tasa_interes, valor_cuota, saldo_capital, observaciones, usuario_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
        [req.tenantId, tipo || 'FINANCIACION_FACTURA', suscripcion_id, susRes.rows[0].tercero_id, factura_id || null, Number(valor_total), Number(cuota_inicial || 0), cuotas, Number(tasa_interes || 0), valorCuota, capital, observaciones || null, req.user.id]
      );
      const acuerdo = aRes.rows[0];

      // Crear primera cuota como cargo pendiente en la próxima factura
      await client.query(
        `INSERT INTO suscripcion_cargos (tenant_id, suscripcion_id, descripcion, valor, tipo, estado)
         VALUES ($1,$2,$3,$4,'CUOTA_ACUERDO','PENDIENTE')`,
        [req.tenantId, suscripcion_id, `Cuota 1/${cuotas} Acuerdo #${acuerdo.numero_acuerdo} (${tipo})`, valorCuota]
      );

      return acuerdo;
    });
    return res.status(201).json(created);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.post('/acuerdos/:id/abono-capital', async (req, res) => {
  try {
    const { valor_abono } = req.body;
    const updated = await withTenant(req.tenantId, async (client) => {
      const r = await client.query(
        `UPDATE acuerdos_pago
         SET saldo_capital = GREATEST(0, saldo_capital - $1),
             estado = CASE WHEN saldo_capital - $1 <= 0 THEN 'PAGADO' ELSE estado END,
             updated_at = NOW()
         WHERE id = $2 AND tenant_id = $3 RETURNING *`,
        [Number(valor_abono), req.params.id, req.tenantId]
      );
      return r.rows[0];
    });
    return res.json(updated);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.get('/notas', async (req, res) => {
  try {
    const rows = await withTenant(req.tenantId, async (client) => {
      const r = await client.query(`
        SELECT n.*, f.numero_factura, s.codigo_suscripcion, TRIM(t.nombres || ' ' || t.apellidos) AS tercero_nombre
        FROM notas n
        INNER JOIN facturas f ON f.id = n.factura_id
        INNER JOIN suscripciones s ON s.id = n.suscripcion_id
        INNER JOIN terceros t ON t.id = s.tercero_id
        WHERE n.tenant_id = $1 ORDER BY n.created_at DESC LIMIT 200
      `, [req.tenantId]);
      return r.rows;
    });
    return res.json(rows);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.post('/notas', ADMIN_ONLY, async (req, res) => {
  try {
    const { tipo, factura_id, valor, motivo, observaciones } = req.body;
    const created = await withTenant(req.tenantId, async (client) => {
      const fRes = await client.query(`SELECT suscripcion_id, numero_factura FROM facturas WHERE id = $1 AND tenant_id = $2`, [factura_id, req.tenantId]);
      if (fRes.rows.length === 0) throw new Error('Factura no encontrada');
      const r = await client.query(
        `INSERT INTO notas (tenant_id, tipo, factura_id, suscripcion_id, valor, motivo, observaciones, usuario_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [req.tenantId, tipo || 'CREDITO', factura_id, fRes.rows[0].suscripcion_id, Number(valor), motivo, observaciones || null, req.user.id]
      );
      await client.query(`SELECT actualizar_saldos_factura($1)`, [factura_id]);
      return { ...r.rows[0], numero_factura: fRes.rows[0].numero_factura };
    });
    await logAudit(req, {
      accion: 'CREAR_NOTA_FACTURA',
      entidad: 'notas',
      entidadId: created.id,
      resumen: `Aplicó Nota ${created.tipo} por ${created.valor} a Factura #${created.numero_factura} (${motivo})`,
      datosNuevos: { tipo, factura_id, valor, motivo },
    });
    return res.status(201).json(created);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// MULTAS PROGRAMADAS (REGLAS, EJECUCIÓN MANUAL Y EXONERACIÓN)
// ============================================================================
router.get('/multas', async (req, res) => {
  try {
    const data = await withTenant(req.tenantId, async (client) => {
      await ensureMultasSchema(client);
      const reglas = await client.query(
        `SELECT * FROM reglas_multas WHERE tenant_id = $1 ORDER BY activa DESC, dias_despues_vencimiento ASC, id ASC`,
        [req.tenantId]
      );
      const aplicadas = await client.query(`
        SELECT m.*, s.codigo_suscripcion, TRIM(t.nombres || ' ' || t.apellidos) AS tercero_nombre, f.numero_factura
        FROM multas_aplicadas m
        INNER JOIN suscripciones s ON s.id = m.suscripcion_id
        INNER JOIN terceros t ON t.id = s.tercero_id
        LEFT JOIN facturas f ON f.id = m.factura_origen_id
        WHERE m.tenant_id = $1 ORDER BY m.fecha_aplicacion DESC LIMIT 200
      `, [req.tenantId]);
      return { reglas: reglas.rows, aplicadas: aplicadas.rows };
    });
    return res.json(data);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.post('/multas/reglas', ADMIN_OR_GESTOR, async (req, res) => {
  try {
    const {
      nombre, dias_despues_vencimiento, valor_multa, porcentaje_multa,
      reemplaza_regla_id, ejecucion_automatica, activa, fecha_inicio, fecha_fin,
    } = req.body;
    if (!String(nombre || '').trim()) {
      return res.status(400).json({ error: 'El nombre de la regla es obligatorio' });
    }
    const created = await withTenant(req.tenantId, async (client) => {
      await ensureMultasSchema(client);
      const r = await client.query(
        `INSERT INTO reglas_multas (
           tenant_id, nombre, dias_despues_vencimiento, valor_multa, porcentaje_multa,
           reemplaza_regla_id, ejecucion_automatica, activa, fecha_inicio, fecha_fin
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
        [
          req.tenantId,
          nombre.trim(),
          Number(dias_despues_vencimiento ?? 1),
          Number(valor_multa || 0),
          Number(porcentaje_multa || 0),
          reemplaza_regla_id ? Number(reemplaza_regla_id) : null,
          ejecucion_automatica !== false,
          activa !== false,
          fecha_inicio || null,
          fecha_fin || null,
        ]
      );
      return r.rows[0];
    });
    await logAudit(req, {
      accion: 'CREAR_REGLA_MULTA',
      entidad: 'reglas_multas',
      entidadId: created.id,
      resumen: `Creó regla de multa "${created.nombre}" (${created.dias_despues_vencimiento} días, ${Number(created.valor_multa) > 0 ? `$${created.valor_multa}` : `${created.porcentaje_multa}%`})`,
      datosNuevos: created,
    });
    return res.status(201).json(created);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.put('/multas/reglas/:id', ADMIN_OR_GESTOR, async (req, res) => {
  try {
    const reglaId = Number(req.params.id);
    const {
      nombre, dias_despues_vencimiento, valor_multa, porcentaje_multa,
      reemplaza_regla_id, ejecucion_automatica, activa, fecha_inicio, fecha_fin,
    } = req.body;
    const nextReemplaza = reemplaza_regla_id ? Number(reemplaza_regla_id) : null;
    if (nextReemplaza && nextReemplaza === reglaId) {
      return res.status(400).json({ error: 'Una regla no puede reemplazarse a sí misma' });
    }
    const { before, after } = await withTenant(req.tenantId, async (client) => {
      await ensureMultasSchema(client);
      const cur = await client.query(`SELECT * FROM reglas_multas WHERE id = $1 AND tenant_id = $2`, [reglaId, req.tenantId]);
      if (cur.rows.length === 0) throw new Error('Regla de multa no encontrada');
      const prev = cur.rows[0];
      const r = await client.query(
        `UPDATE reglas_multas SET
           nombre = COALESCE($1, nombre),
           dias_despues_vencimiento = COALESCE($2, dias_despues_vencimiento),
           valor_multa = COALESCE($3, valor_multa),
           porcentaje_multa = COALESCE($4, porcentaje_multa),
           reemplaza_regla_id = $5,
           ejecucion_automatica = COALESCE($6, ejecucion_automatica),
           activa = COALESCE($7, activa),
           fecha_inicio = $8,
           fecha_fin = $9
         WHERE id = $10 AND tenant_id = $11 RETURNING *`,
        [
          nombre !== undefined ? String(nombre).trim() : null,
          dias_despues_vencimiento !== undefined && dias_despues_vencimiento !== '' ? Number(dias_despues_vencimiento) : null,
          valor_multa !== undefined && valor_multa !== '' ? Number(valor_multa) : null,
          porcentaje_multa !== undefined && porcentaje_multa !== '' ? Number(porcentaje_multa) : null,
          reemplaza_regla_id !== undefined ? nextReemplaza : prev.reemplaza_regla_id,
          ejecucion_automatica !== undefined ? Boolean(ejecucion_automatica) : null,
          activa !== undefined ? Boolean(activa) : null,
          fecha_inicio !== undefined ? (fecha_inicio || null) : prev.fecha_inicio,
          fecha_fin !== undefined ? (fecha_fin || null) : prev.fecha_fin,
          reglaId,
          req.tenantId,
        ]
      );
      return { before: prev, after: r.rows[0] };
    });
    await logAudit(req, {
      accion: 'EDITAR_REGLA_MULTA',
      entidad: 'reglas_multas',
      entidadId: reglaId,
      resumen: `Editó regla de multa "${after.nombre}" (${after.dias_despues_vencimiento} días, valor $${after.valor_multa}, ${after.porcentaje_multa}%, activa=${after.activa})`,
      datosAnteriores: before,
      datosNuevos: after,
    });
    return res.json(after);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.delete('/multas/reglas/:id', ADMIN_ONLY, async (req, res) => {
  try {
    const reglaId = Number(req.params.id);
    const deleted = await withTenant(req.tenantId, async (client) => {
      const r = await client.query(
        `DELETE FROM reglas_multas WHERE id = $1 AND tenant_id = $2 RETURNING *`,
        [reglaId, req.tenantId]
      );
      if (r.rows.length === 0) throw new Error('Regla de multa no encontrada');
      return r.rows[0];
    });
    await logAudit(req, {
      accion: 'ELIMINAR_REGLA_MULTA',
      entidad: 'reglas_multas',
      entidadId: reglaId,
      resumen: `Eliminó regla de multa "${deleted.nombre}"`,
      datosAnteriores: deleted,
    });
    return res.json({ ok: true, id: reglaId });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.post('/multas/ejecutar', async (req, res) => {
  try {
    const resumen = await ejecutarMultasProgramadas(req.tenantId, req.user.id);
    return res.json({ ok: true, resumen });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.post('/multas/:id/exonerar', ADMIN_ONLY, async (req, res) => {
  try {
    const { motivo_exoneracion } = req.body;
    const multa = await withTenant(req.tenantId, async (client) => {
      const mRes = await client.query(
        `UPDATE multas_aplicadas SET estado = 'EXONERADA', motivo_exoneracion = $1
         WHERE id = $2 AND tenant_id = $3 RETURNING *`,
        [motivo_exoneracion || 'Pago a tiempo comprobado', req.params.id, req.tenantId]
      );
      if (mRes.rows[0]?.cargo_id) {
        await client.query(`UPDATE suscripcion_cargos SET estado = 'EXONERADO' WHERE id = $1`, [mRes.rows[0].cargo_id]);
      }
      return mRes.rows[0];
    });
    await logAudit(req, {
      accion: 'EXONERAR_MULTA',
      entidad: 'multas_aplicadas',
      entidadId: req.params.id,
      resumen: `Exoneró multa "${multa?.descripcion || req.params.id}" por ${multa?.valor || 0}. Motivo: ${motivo_exoneracion || 'N/A'}`,
      datosNuevos: { estado: 'EXONERADA', motivo_exoneracion },
    });
    return res.json({ ok: true });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// Exonerar multa y reliquidar automáticamente factura emitida sin pagos que contenga la multa
router.post('/multas/:id/exonerar-reliquidar', ADMIN_ONLY, async (req, res) => {
  try {
    const { motivo_exoneracion } = req.body;
    const outcome = await withSuperAdmin(async (client) => {
      const mRes = await client.query(
        `UPDATE multas_aplicadas SET estado = 'EXONERADA', motivo_exoneracion = $1
         WHERE id = $2 AND tenant_id = $3 RETURNING *`,
        [motivo_exoneracion || 'Pago oportuno no reportado a tiempo', req.params.id, req.tenantId]
      );
      if (mRes.rows.length === 0) throw new Error('Multa no encontrada');
      const multa = mRes.rows[0];

      if (multa.cargo_id) {
        await client.query(`UPDATE suscripcion_cargos SET estado = 'EXONERADO' WHERE id = $1`, [multa.cargo_id]);
      }

      // Buscar la factura más reciente emitida/vencida sin pagos de esa suscripción para reliquidar sin la multa
      let nuevaFactura = null;
      let facturaAnulada = null;
      const facRes = await client.query(
        `SELECT f.* FROM facturas f
         INNER JOIN periodos per ON per.id = f.periodo_id
         WHERE f.tenant_id = $1 AND f.suscripcion_id = $2
           AND f.estado IN ('EMITIDA', 'VENCIDA') AND f.valor_pagado = 0
           AND per.estado <> 'CERRADO'
         ORDER BY f.id DESC LIMIT 1`,
        [req.tenantId, multa.suscripcion_id]
      );

      if (facRes.rows.length > 0) {
        const oldFac = facRes.rows[0];
        await client.query(`UPDATE facturas SET estado = 'ANULADA', saldo = 0, updated_at = NOW() WHERE id = $1`, [oldFac.id]);
        facturaAnulada = oldFac.numero_factura;
        const tRes = await client.query(`SELECT * FROM tenants WHERE id = $1`, [req.tenantId]);
        const liq = await liquidarSuscripcion(client, {
          tenant: tRes.rows[0],
          suscripcionId: multa.suscripcion_id,
          periodoId: oldFac.periodo_id,
          usuarioId: req.user.id,
          estadoInicial: 'EMITIDA',
          origen: 'WEB',
        });
        nuevaFactura = liq.factura;
      }

      return { multa, facturaAnulada, nuevaFactura };
    });

    await logAudit(req, {
      accion: 'EXONERAR_MULTA_Y_RELIQUIDAR',
      entidad: 'multas_aplicadas',
      entidadId: req.params.id,
      resumen: `Exoneró multa "${outcome.multa.descripcion}" (${outcome.multa.valor})${outcome.nuevaFactura ? ` y reliquidó Fac #${outcome.facturaAnulada} -> #${outcome.nuevaFactura.numero_factura}` : ''}. Motivo: ${motivo_exoneracion || 'Pago oportuno'}`,
      datosAnteriores: { multa_id: outcome.multa.id, valor: outcome.multa.valor, factura_anulada: outcome.facturaAnulada },
      datosNuevos: { estado: 'EXONERADA', motivo_exoneracion, nueva_factura: outcome.nuevaFactura?.numero_factura || null },
    });

    return res.json({ ok: true, factura_anulada: outcome.facturaAnulada, nueva_factura: outcome.nuevaFactura });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// REUNIONES / ASAMBLEAS Y ASISTENCIA POR CARNET CON CÓDIGO DE BARRAS
// ============================================================================
router.get('/reuniones', async (req, res) => {
  try {
    const rows = await withTenant(req.tenantId, async (client) => {
      const r = await client.query(`
        SELECT r.*,
               (SELECT COUNT(*)::int FROM reunion_asistencias ra WHERE ra.reunion_id = r.id AND ra.asistio = TRUE) AS total_asistentes,
               (SELECT COUNT(*)::int FROM suscripciones s WHERE s.tenant_id = r.tenant_id AND s.estado = 'ACTIVA') AS total_suscripciones
        FROM reuniones r WHERE r.tenant_id = $1 ORDER BY r.fecha DESC
      `, [req.tenantId]);
      return r.rows;
    });
    return res.json(rows);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.post('/reuniones', async (req, res) => {
  try {
    const { asunto, descripcion, fecha, responsable, valor_multa_inasistencia } = req.body;
    const created = await withTenant(req.tenantId, async (client) => {
      const r = await client.query(
        `INSERT INTO reuniones (tenant_id, asunto, descripcion, fecha, responsable, valor_multa_inasistencia)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
        [req.tenantId, asunto, descripcion || '', fecha, responsable || 'Junta Directiva', Number(valor_multa_inasistencia || 0)]
      );
      return r.rows[0];
    });
    return res.status(201).json(created);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.get('/reuniones/:id/asistencia', async (req, res) => {
  try {
    const rows = await withTenant(req.tenantId, async (client) => {
      const r = await client.query(`
        SELECT s.id AS suscripcion_id, s.codigo_suscripcion, t.documento, TRIM(t.nombres || ' ' || t.apellidos) AS tercero_nombre,
               ra.hora_entrada, ra.hora_salida, COALESCE(ra.asistio, FALSE) AS asistio, COALESCE(ra.multa_generada, FALSE) AS multa_generada
        FROM suscripciones s
        INNER JOIN terceros t ON t.id = s.tercero_id
        LEFT JOIN reunion_asistencias ra ON ra.suscripcion_id = s.id AND ra.reunion_id = $2
        WHERE s.tenant_id = $1 AND s.estado = 'ACTIVA'
        ORDER BY s.codigo_suscripcion ASC
      `, [req.tenantId, req.params.id]);
      return r.rows;
    });
    return res.json(rows);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Escaneo de carnet con código de barras (documento o código de suscripción) para ENTRADA o SALIDA
router.post('/reuniones/:id/escanear', async (req, res) => {
  try {
    const { codigo_carnet, tipo_marca } = req.body; // tipo_marca: ENTRADA | SALIDA
    const result = await withTenant(req.tenantId, async (client) => {
      const susRes = await client.query(
        `SELECT s.id, s.codigo_suscripcion, TRIM(t.nombres || ' ' || t.apellidos) AS nombre
         FROM suscripciones s INNER JOIN terceros t ON t.id = s.tercero_id
         WHERE s.tenant_id = $1 AND (t.documento = $2 OR CAST(s.codigo_suscripcion AS TEXT) = $2) LIMIT 1`,
        [req.tenantId, String(codigo_carnet).trim()]
      );
      if (susRes.rows.length === 0) throw new Error('Carnet / Suscripción no encontrado');
      const sus = susRes.rows[0];

      if (tipo_marca === 'SALIDA') {
        await client.query(
          `INSERT INTO reunion_asistencias (tenant_id, reunion_id, suscripcion_id, hora_entrada, hora_salida, asistio)
           VALUES ($1,$2,$3,NOW(),NOW(),TRUE)
           ON CONFLICT (reunion_id, suscripcion_id) DO UPDATE SET hora_salida = NOW(), asistio = TRUE`,
          [req.tenantId, req.params.id, sus.id]
        );
      } else {
        await client.query(
          `INSERT INTO reunion_asistencias (tenant_id, reunion_id, suscripcion_id, hora_entrada, asistio)
           VALUES ($1,$2,$3,NOW(),TRUE)
           ON CONFLICT (reunion_id, suscripcion_id) DO UPDATE SET hora_entrada = COALESCE(reunion_asistencias.hora_entrada, NOW()), asistio = TRUE`,
          [req.tenantId, req.params.id, sus.id]
        );
      }
      return { ok: true, suscripcion: sus, tipo_marca: tipo_marca || 'ENTRADA' };
    });
    return res.json(result);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// Aplicar multa por inasistencia a quienes no asistieron a la reunión
router.post('/reuniones/:id/aplicar-multas', async (req, res) => {
  try {
    const result = await withTenant(req.tenantId, async (client) => {
      const rRes = await client.query(`SELECT * FROM reuniones WHERE id = $1 AND tenant_id = $2`, [req.params.id, req.tenantId]);
      if (rRes.rows.length === 0) throw new Error('Reunión no encontrada');
      const reunion = rRes.rows[0];
      if (reunion.multas_generadas) throw new Error('Las multas de esta reunión ya fueron generadas');
      if (Number(reunion.valor_multa_inasistencia) <= 0) throw new Error('Esta reunión no tiene valor de multa configurado');

      const ausentes = await client.query(`
        SELECT s.id AS suscripcion_id
        FROM suscripciones s
        LEFT JOIN reunion_asistencias ra ON ra.suscripcion_id = s.id AND ra.reunion_id = $2
        WHERE s.tenant_id = $1 AND s.estado = 'ACTIVA' AND COALESCE(ra.asistio, FALSE) = FALSE
      `, [req.tenantId, reunion.id]);

      for (const a of ausentes.rows) {
        await client.query(
          `INSERT INTO suscripcion_cargos (tenant_id, suscripcion_id, descripcion, valor, tipo, estado)
           VALUES ($1,$2,$3,$4,'MULTA','PENDIENTE')`,
          [req.tenantId, a.suscripcion_id, `Multa inasistencia: ${reunion.asunto}`, reunion.valor_multa_inasistencia]
        );
        await client.query(
          `INSERT INTO reunion_asistencias (tenant_id, reunion_id, suscripcion_id, asistio, multa_generada)
           VALUES ($1,$2,$3,FALSE,TRUE)
           ON CONFLICT (reunion_id, suscripcion_id) DO UPDATE SET multa_generada = TRUE`,
          [req.tenantId, reunion.id, a.suscripcion_id]
        );
      }

      await client.query(`UPDATE reuniones SET estado = 'FINALIZADA', multas_generadas = TRUE WHERE id = $1`, [reunion.id]);
      return { ok: true, multas_generadas: ausentes.rows.length };
    });
    return res.json(result);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// INTEGRACIÓN CONTABLE (EXPORTACIÓN ASIENTOS PUC PARA SIIGO / WORLD OFFICE / ALEGRA)
// ============================================================================
router.get('/contabilidad/exportar', async (req, res) => {
  try {
    const asientos = await withTenant(req.tenantId, async (client) => {
      const facRes = await client.query(`
        SELECT f.fecha_emision AS fecha, 'FV-' || f.numero_factura AS comprobante,
               t.documento AS nit_tercero, TRIM(t.nombres || ' ' || t.apellidos) AS tercero,
               COALESCE(c.cuenta_puc_ingreso, '414505') AS cuenta_credito,
               COALESCE(c.cuenta_puc_cxc, '130505') AS cuenta_debito,
               fd.descripcion, fd.valor_actual AS valor
        FROM factura_detalles fd
        INNER JOIN facturas f ON f.id = fd.factura_id
        INNER JOIN terceros t ON t.id = f.tercero_id
        LEFT JOIN conceptos c ON c.id = fd.concepto_id
        WHERE f.tenant_id = $1 AND f.estado <> 'ANULADA'
        ORDER BY f.fecha_emision DESC, f.id DESC LIMIT 500
      `, [req.tenantId]);

      const rows = [];
      for (const item of facRes.rows) {
        rows.push({
          Fecha: item.fecha,
          Comprobante: item.comprobante,
          Cuenta_PUC: item.cuenta_debito,
          NIT_Tercero: item.nit_tercero,
          Tercero: item.tercero,
          Descripcion: item.descripcion,
          Debito: Number(item.valor),
          Credito: 0,
        });
        rows.push({
          Fecha: item.fecha,
          Comprobante: item.comprobante,
          Cuenta_PUC: item.cuenta_credito,
          NIT_Tercero: item.nit_tercero,
          Tercero: item.tercero,
          Descripcion: item.descripcion,
          Debito: 0,
          Credito: Number(item.valor),
        });
      }
      return rows;
    });

    if (req.query.formato === 'json') {
      return res.json(asientos);
    }
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(asientos.length > 0 ? asientos : [{ Mensaje: 'Sin movimientos' }]);
    XLSX.utils.book_append_sheet(wb, ws, 'ASIENTOS_PUC');
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="comprobante_contable_puc.xlsx"');
    return res.send(buf);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

export default router;
