import { Router } from 'express';
import multer from 'multer';
import * as XLSX from 'xlsx';
import { withTenant, withSuperAdmin } from '../db/pool.js';
import { requireAuth, requireTenant, requireRoles } from '../middleware/auth.js';
import { liquidarSuscripcion } from '../services/billingEngine.js';
import { ejecutarMultasProgramadas } from '../services/finesEngine.js';
import { generarFacturaPDF } from '../services/pdfInvoice.js';
import { logAudit } from '../services/auditService.js';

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

// ============================================================================
// LECTURAS (REGISTRO, CORRECCIÓN DE LECTURA ANTERIOR/ACTUAL)
// ============================================================================
router.get('/lecturas', async (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    const periodoId = req.query.periodo_id ? Number(req.query.periodo_id) : null;
    const rows = await withTenant(req.tenantId, async (client) => {
      const r = await client.query(
        `SELECT l.*, s.codigo_suscripcion,
                TRIM(t.nombres || ' ' || t.apellidos) AS tercero_nombre, t.documento AS tercero_documento,
                p.direccion, p.numero_medidor AS propiedad_medidor, per.nombre AS periodo_nombre
         FROM lecturas l
         INNER JOIN suscripciones s ON s.id = l.suscripcion_id
         INNER JOIN terceros t ON t.id = s.tercero_id
         INNER JOIN propiedades p ON p.id = l.propiedad_id
         INNER JOIN periodos per ON per.id = l.periodo_id
         WHERE l.tenant_id = $1
           AND ($2::int IS NULL OR l.periodo_id = $2)
           AND ($3 = '' OR CAST(s.codigo_suscripcion AS TEXT) = $3 OR p.numero_medidor ILIKE '%' || $3 || '%'
                OR t.nombres ILIKE '%' || $3 || '%' OR t.apellidos ILIKE '%' || $3 || '%' OR t.documento ILIKE '%' || $3 || '%')
         ORDER BY per.numero_periodo DESC, s.codigo_suscripcion ASC
         LIMIT 300`,
        [req.tenantId, periodoId, q]
      );
      return r.rows;
    });
    return res.json(rows);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.put('/lecturas/:id', async (req, res) => {
  try {
    const { lectura_anterior, lectura_actual, novedad, limpieza_medidor, observaciones } = req.body;
    const updated = await withTenant(req.tenantId, async (client) => {
      const cur = await client.query(`SELECT * FROM lecturas WHERE id = $1 AND tenant_id = $2`, [req.params.id, req.tenantId]);
      if (cur.rows.length === 0) throw new Error('Lectura no encontrada');
      const l = cur.rows[0];
      if (l.estado === 'CERRADA') throw new Error('No se puede modificar una lectura de un período cerrado');

      const lAnt = lectura_anterior !== undefined ? Number(lectura_anterior) : Number(l.lectura_anterior);
      const lAct = lectura_actual !== undefined ? Number(lectura_actual) : Number(l.lectura_actual);
      const consumo = Math.max(0, (lAct - lAnt) * Number(l.factor_correccion || 1));
      const prom = Number(l.promedio_consumo || 0);
      const desviacion = prom > 0 ? Math.round(((consumo - prom) / prom) * 100) : 0;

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
          updated_at = NOW()
         WHERE id = $9 RETURNING *`,
        [lAnt, lAct, consumo, desviacion, novedad || null, limpieza_medidor, req.user.id, observaciones || null, l.id]
      );
      return r.rows[0];
    });
    return res.json(updated);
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
    const rows = await withTenant(req.tenantId, async (client) => {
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
         WHERE f.tenant_id = $1
           AND ($2::int IS NULL OR f.periodo_id = $2)
           AND ($3 = '' OR f.estado = $3)
           AND ($4 = '' OR CAST(f.numero_factura AS TEXT) = $4 OR CAST(s.codigo_suscripcion AS TEXT) = $4
                OR f.codigo_barras = $4 OR t.documento ILIKE '%' || $4 || '%'
                OR t.nombres ILIKE '%' || $4 || '%' OR t.apellidos ILIKE '%' || $4 || '%'
                OR (t.nombres || ' ' || t.apellidos) ILIKE '%' || $4 || '%'
                OR p.numero_medidor ILIKE '%' || $4 || '%' OR p.direccion ILIKE '%' || $4 || '%')
         ORDER BY f.id DESC LIMIT 100`,
        [req.tenantId, periodoId, estado, q]
      );
      return r.rows;
    });
    return res.json(rows);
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
          `SELECT id FROM periodos WHERE tenant_id = $1 AND ciclo_id = $2 AND estado = 'ACTIVO' LIMIT 1`,
          [req.tenantId, ciclo_id]
        );
        if (pRes.rows.length === 0) throw new Error('No hay período activo para el ciclo seleccionado');
        targetPeriodoId = pRes.rows[0].id;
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
        `SELECT n.*, b.nombre AS barrio_nombre, s.codigo_suscripcion
         FROM factura_notificaciones n
         LEFT JOIN barrios b ON b.id = n.barrio_id
         LEFT JOIN suscripciones s ON s.id = n.suscripcion_id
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
    const { alcance, barrio_id, suscripcion_id, mensaje } = req.body;
    const created = await withTenant(req.tenantId, async (client) => {
      const r = await client.query(
        `INSERT INTO factura_notificaciones (tenant_id, alcance, barrio_id, suscripcion_id, mensaje)
         VALUES ($1,$2,$3,$4,$5) RETURNING *`,
        [req.tenantId, alcance || 'TODOS', barrio_id || null, suscripcion_id || null, mensaje]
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
           AND ($2 = '' OR f.codigo_barras = $2 OR CAST(f.numero_factura AS TEXT) = $2
                OR CAST(s.codigo_suscripcion AS TEXT) = $2 OR t.documento ILIKE '%' || $2 || '%'
                OR t.nombres ILIKE '%' || $2 || '%' OR t.apellidos ILIKE '%' || $2 || '%'
                OR (t.nombres || ' ' || t.apellidos) ILIKE '%' || $2 || '%'
                OR p.numero_medidor ILIKE '%' || $2 || '%' OR p.direccion ILIKE '%' || $2 || '%')
         ORDER BY f.fecha_vencimiento ASC, f.id ASC LIMIT 30`,
        [req.tenantId, q]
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
    const rows = await withTenant(req.tenantId, async (client) => {
      const r = await client.query(
        `SELECT r.*, s.codigo_suscripcion, TRIM(t.nombres || ' ' || t.apellidos) AS tercero_nombre, t.documento,
                f.numero_factura
         FROM recaudos r
         INNER JOIN suscripciones s ON s.id = r.suscripcion_id
         INNER JOIN terceros t ON t.id = r.tercero_id
         LEFT JOIN facturas f ON f.id = r.factura_id
         WHERE r.tenant_id = $1
           AND ($2 = '' OR CAST(r.numero_recibo AS TEXT) = $2 OR CAST(s.codigo_suscripcion AS TEXT) = $2
                OR CAST(f.numero_factura AS TEXT) = $2 OR t.documento ILIKE '%' || $2 || '%'
                OR t.nombres ILIKE '%' || $2 || '%' OR t.apellidos ILIKE '%' || $2 || '%'
                OR (t.nombres || ' ' || t.apellidos) ILIKE '%' || $2 || '%')
         ORDER BY r.fecha_pago DESC, r.id DESC LIMIT 200`,
        [req.tenantId, q]
      );
      return r.rows;
    });
    return res.json(rows);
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
        const qStr = String(codigo_barras).trim();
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

// Carga masiva de pagos desde Excel o CSV (bancos no conectados)
router.post('/recaudos/cargar-excel', uploadMem.single('archivo'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Debe adjuntar un archivo Excel o CSV' });
    const wb = XLSX.read(req.file.buffer, { type: 'buffer' });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json(sheet);

    const resumen = await withSuperAdmin(async (client) => {
      let aplicados = 0;
      const errores = [];
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const numFac = row.numero_factura || row.FACTURA || row.factura;
        const codSus = row.codigo_suscripcion || row.SUSCRIPCION || row.suscripcion;
        const valor = Number(row.valor || row.VALOR || row.valor_pagado || 0);
        const ref = String(row.referencia || row.REFERENCIA || `LOTE-${i + 1}`);
        if (valor <= 0) {
          errores.push({ fila: i + 2, error: 'Valor inválido' });
          continue;
        }
        let fac = null;
        if (numFac) {
          const r = await client.query(`SELECT * FROM facturas WHERE tenant_id = $1 AND numero_factura = $2 AND saldo > 0`, [req.tenantId, Number(numFac)]);
          fac = r.rows[0];
        } else if (codSus) {
          const r = await client.query(
            `SELECT f.* FROM facturas f INNER JOIN suscripciones s ON s.id = f.suscripcion_id
             WHERE f.tenant_id = $1 AND s.codigo_suscripcion = $2 AND f.saldo > 0 ORDER BY f.id ASC LIMIT 1`,
            [req.tenantId, Number(codSus)]
          );
          fac = r.rows[0];
        }
        if (!fac) {
          errores.push({ fila: i + 2, error: `Factura/Suscripción no encontrada o sin saldo (${numFac || codSus})` });
          continue;
        }
        const monto = Math.min(valor, Number(fac.saldo));
        const consRes = await client.query(
          `UPDATE tenants SET configuracion = jsonb_set(configuracion, '{consecutivo_recaudo_actual}',
            to_jsonb(COALESCE((configuracion->>'consecutivo_recaudo_actual')::bigint, 100) + 1))
           WHERE id = $1 RETURNING (configuracion->>'consecutivo_recaudo_actual')::bigint AS num`,
          [req.tenantId]
        );
        const recRes = await client.query(
          `INSERT INTO recaudos (tenant_id, numero_recibo, suscripcion_id, factura_id, tercero_id, valor_pagado, valor_recibido, medio_pago, referencia_pago, usuario_id)
           VALUES ($1,$2,$3,$4,$5,$6,$6,'ARCHIVO_PLANO',$7,$8) RETURNING id`,
          [req.tenantId, Number(consRes.rows[0].num), fac.suscripcion_id, fac.id, fac.tercero_id, monto, ref, req.user.id]
        );
        await client.query(
          `INSERT INTO recaudo_detalles (tenant_id, recaudo_id, factura_id, valor_aplicado) VALUES ($1,$2,$3,$4)`,
          [req.tenantId, recRes.rows[0].id, fac.id, monto]
        );
        await client.query(`SELECT actualizar_saldos_factura($1)`, [fac.id]);
        aplicados++;
      }
      return { total_filas: rows.length, aplicados, errores };
    });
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
      const reglas = await client.query(`SELECT * FROM reglas_multas WHERE tenant_id = $1 ORDER BY dias_despues_vencimiento ASC`, [req.tenantId]);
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

router.post('/multas/reglas', async (req, res) => {
  try {
    const { nombre, dias_despues_vencimiento, valor_multa, porcentaje_multa, reemplaza_regla_id, ejecucion_automatica } = req.body;
    const created = await withTenant(req.tenantId, async (client) => {
      const r = await client.query(
        `INSERT INTO reglas_multas (tenant_id, nombre, dias_despues_vencimiento, valor_multa, porcentaje_multa, reemplaza_regla_id, ejecucion_automatica)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [req.tenantId, nombre, Number(dias_despues_vencimiento), Number(valor_multa || 0), Number(porcentaje_multa || 0), reemplaza_regla_id || null, ejecucion_automatica !== false]
      );
      return r.rows[0];
    });
    return res.status(201).json(created);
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
