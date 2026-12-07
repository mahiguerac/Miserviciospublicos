import { Router } from 'express';
import { withTenant, withSuperAdmin } from '../db/pool.js';
import { requireAuth, requireTenant, requireRoles } from '../middleware/auth.js';
import { logAudit } from '../services/auditService.js';

const router = Router();
router.use(requireAuth, requireTenant);

const ADMIN_ONLY = requireRoles('TENANT_ADMIN');
const ADMIN_OR_GESTOR = requireRoles('TENANT_ADMIN', 'GESTOR', 'OPERADOR_CAJA', 'CONTADOR');

// ============================================================================
// CONFIGURACIÓN DEL ACUEDUCTO ACTUAL
// ============================================================================
router.get('/config', async (req, res) => {
  try {
    const tenant = await withSuperAdmin(async (client) => {
      const r = await client.query(`SELECT * FROM tenants WHERE id = $1`, [req.tenantId]);
      return r.rows[0];
    });
    return res.json(tenant);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.put('/config', ADMIN_ONLY, async (req, res) => {
  try {
    const { nombre, nit, direccion, telefono, whatsapp, email, municipio, departamento, configuracion } = req.body;
    const updated = await withSuperAdmin(async (client) => {
      const r = await client.query(
        `UPDATE tenants SET
          nombre = COALESCE($1, nombre),
          nit = COALESCE($2, nit),
          direccion = COALESCE($3, direccion),
          telefono = COALESCE($4, telefono),
          whatsapp = COALESCE($5, whatsapp),
          email = COALESCE($6, email),
          municipio = COALESCE($7, municipio),
          departamento = COALESCE($8, departamento),
          configuracion = CASE WHEN $9::jsonb IS NOT NULL THEN configuracion || $9::jsonb ELSE configuracion END,
          updated_at = NOW()
         WHERE id = $10 RETURNING *`,
        [nombre, nit, direccion, telefono, whatsapp, email, municipio, departamento, configuracion ? JSON.stringify(configuracion) : null, req.tenantId]
      );
      return r.rows[0];
    });
    await logAudit(req, {
      accion: 'ACTUALIZAR_CONFIGURACION',
      entidad: 'tenants',
      entidadId: req.tenantId,
      resumen: `Actualizó la parametrización del acueducto ${updated.nombre}`,
      datosNuevos: configuracion || null,
    });
    return res.json(updated);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// BARRIOS / VEREDAS / SECTORES
// ============================================================================
router.get('/barrios', async (req, res) => {
  try {
    const rows = await withTenant(req.tenantId, async (client) => {
      const r = await client.query(`SELECT * FROM barrios WHERE tenant_id = $1 ORDER BY nombre ASC`, [req.tenantId]);
      return r.rows;
    });
    return res.json(rows);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.post('/barrios', async (req, res) => {
  try {
    const { nombre, tipo, codigo } = req.body;
    const created = await withTenant(req.tenantId, async (client) => {
      const r = await client.query(
        `INSERT INTO barrios (tenant_id, codigo, nombre, tipo) VALUES ($1,$2,$3,$4) RETURNING *`,
        [req.tenantId, codigo || null, nombre.trim(), tipo || 'VEREDA']
      );
      return r.rows[0];
    });
    return res.status(201).json(created);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// TERCEROS (PROPIETARIOS / USUARIOS)
// ============================================================================
router.get('/terceros', async (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    const rows = await withTenant(req.tenantId, async (client) => {
      const r = await client.query(
        `SELECT t.*,
                (SELECT COUNT(*)::int FROM propiedades p WHERE p.propietario_id = t.id) AS total_propiedades,
                (SELECT COUNT(*)::int FROM suscripciones s WHERE s.tercero_id = t.id) AS total_suscripciones
         FROM terceros t
         WHERE t.tenant_id = $1
           AND ($2 = '' OR t.documento ILIKE '%' || $2 || '%' OR t.nombres ILIKE '%' || $2 || '%'
                OR t.apellidos ILIKE '%' || $2 || '%' OR (t.nombres || ' ' || t.apellidos) ILIKE '%' || $2 || '%'
                OR COALESCE(t.direccion,'') ILIKE '%' || $2 || '%' OR COALESCE(t.telefono,'') ILIKE '%' || $2 || '%')
         ORDER BY t.nombres ASC, t.apellidos ASC
         LIMIT 50`,
        [req.tenantId, q]
      );
      return r.rows;
    });
    return res.json(rows);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.post('/terceros', async (req, res) => {
  try {
    const { tipo_documento, documento, nombres, apellidos, codigo, correo, telefono, whatsapp, direccion, clasificacion } = req.body;
    const created = await withTenant(req.tenantId, async (client) => {
      const r = await client.query(
        `INSERT INTO terceros (tenant_id, tipo_documento, documento, nombres, apellidos, codigo, correo, telefono, whatsapp, direccion, clasificacion)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
        [req.tenantId, tipo_documento || 'CC', documento.trim(), nombres.trim(), (apellidos || '').trim(), codigo || null, correo || null, telefono || null, whatsapp || telefono || null, direccion || null, clasificacion || 'PROPIETARIO']
      );
      return r.rows[0];
    });
    return res.status(201).json(created);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.put('/terceros/:id', async (req, res) => {
  try {
    const { tipo_documento, documento, nombres, apellidos, codigo, correo, telefono, whatsapp, direccion, clasificacion } = req.body;
    const updated = await withTenant(req.tenantId, async (client) => {
      const r = await client.query(
        `UPDATE terceros SET
          tipo_documento = COALESCE($1, tipo_documento),
          documento = COALESCE($2, documento),
          nombres = COALESCE($3, nombres),
          apellidos = COALESCE($4, apellidos),
          codigo = $5, correo = $6, telefono = $7, whatsapp = $8, direccion = $9, clasificacion = $10, updated_at = NOW()
         WHERE id = $11 AND tenant_id = $12 RETURNING *`,
        [tipo_documento, documento, nombres, apellidos, codigo || null, correo || null, telefono || null, whatsapp || null, direccion || null, clasificacion || 'PROPIETARIO', req.params.id, req.tenantId]
      );
      return r.rows[0];
    });
    return res.json(updated);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// PROPIEDADES + CAMBIO DE PROPIETARIO + CAMBIO DE MEDIDOR
// ============================================================================
router.get('/propiedades', async (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    const rows = await withTenant(req.tenantId, async (client) => {
      const r = await client.query(
        `SELECT p.*, b.nombre AS barrio_nombre,
                t.documento AS propietario_documento,
                TRIM(t.nombres || ' ' || t.apellidos) AS propietario_nombre
         FROM propiedades p
         INNER JOIN terceros t ON t.id = p.propietario_id
         LEFT JOIN barrios b ON b.id = p.barrio_id
         WHERE p.tenant_id = $1
           AND ($2 = '' OR p.numero_medidor ILIKE '%' || $2 || '%' OR p.direccion ILIKE '%' || $2 || '%'
                OR t.documento ILIKE '%' || $2 || '%' OR t.nombres ILIKE '%' || $2 || '%'
                OR t.apellidos ILIKE '%' || $2 || '%' OR (t.nombres || ' ' || t.apellidos) ILIKE '%' || $2 || '%'
                OR COALESCE(b.nombre,'') ILIKE '%' || $2 || '%')
         ORDER BY p.id DESC LIMIT 50`,
        [req.tenantId, q]
      );
      return r.rows;
    });
    return res.json(rows);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.post('/propiedades', async (req, res) => {
  try {
    const { barrio_id, propietario_id, numero_medidor, digitos_medidor, direccion, estrato, alto_riesgo, coordenadas, observaciones } = req.body;
    const created = await withTenant(req.tenantId, async (client) => {
      const r = await client.query(
        `INSERT INTO propiedades (tenant_id, barrio_id, propietario_id, numero_medidor, digitos_medidor, direccion, estrato, alto_riesgo, coordenadas, observaciones)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
        [req.tenantId, barrio_id || null, propietario_id, numero_medidor.trim(), Number(digitos_medidor || 5), direccion.trim(), Number(estrato || 1), Boolean(alto_riesgo), coordenadas || null, observaciones || null]
      );
      return r.rows[0];
    });
    return res.status(201).json(created);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.put('/propiedades/:id', async (req, res) => {
  try {
    const { barrio_id, direccion, estrato, alto_riesgo, digitos_medidor, estado, observaciones } = req.body;
    const updated = await withTenant(req.tenantId, async (client) => {
      const r = await client.query(
        `UPDATE propiedades SET
          barrio_id = COALESCE($1, barrio_id),
          direccion = COALESCE($2, direccion),
          estrato = COALESCE($3, estrato),
          alto_riesgo = COALESCE($4, alto_riesgo),
          digitos_medidor = COALESCE($5, digitos_medidor),
          estado = COALESCE($6, estado),
          observaciones = $7, updated_at = NOW()
         WHERE id = $8 AND tenant_id = $9 RETURNING *`,
        [barrio_id, direccion, estrato, alto_riesgo, digitos_medidor, estado, observaciones || null, req.params.id, req.tenantId]
      );
      return r.rows[0];
    });
    return res.json(updated);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// Cambio de propietario con historial y actualización de suscripciones activas
router.post('/propiedades/:id/cambiar-propietario', ADMIN_OR_GESTOR, async (req, res) => {
  try {
    const { nuevo_propietario_id, observaciones } = req.body;
    const result = await withTenant(req.tenantId, async (client) => {
      const cur = await client.query(`SELECT * FROM propiedades WHERE id = $1 AND tenant_id = $2`, [req.params.id, req.tenantId]);
      if (cur.rows.length === 0) throw new Error('Propiedad no encontrada');
      const prop = cur.rows[0];

      await client.query(`UPDATE propiedades SET propietario_id = $1, updated_at = NOW() WHERE id = $2`, [nuevo_propietario_id, prop.id]);
      await client.query(`UPDATE suscripciones SET tercero_id = $1, updated_at = NOW() WHERE propiedad_id = $2 AND estado = 'ACTIVA'`, [nuevo_propietario_id, prop.id]);

      await client.query(
        `INSERT INTO propiedad_historial (tenant_id, propiedad_id, tipo_evento, valor_anterior, valor_nuevo, observaciones, usuario_id)
         VALUES ($1,$2,'CAMBIO_PROPIETARIO',$3::jsonb,$4::jsonb,$5,$6)`,
        [req.tenantId, prop.id, JSON.stringify({ propietario_id: prop.propietario_id }), JSON.stringify({ propietario_id: nuevo_propietario_id }), observaciones || null, req.user.id]
      );
      return { ok: true, prop };
    });
    await logAudit(req, {
      accion: 'CAMBIO_PROPIETARIO',
      entidad: 'propiedades',
      entidadId: req.params.id,
      resumen: `Cambió propietario del predio ${result.prop.direccion} (Med: ${result.prop.numero_medidor})`,
      datosAnteriores: { propietario_id: result.prop.propietario_id },
      datosNuevos: { propietario_id: nuevo_propietario_id, observaciones },
    });
    return res.json({ ok: true });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// Cambio de medidor (con consumo de cierre, lectura inicial del nuevo medidor y cobro opcional)
router.post('/propiedades/:id/cambiar-medidor', ADMIN_OR_GESTOR, async (req, res) => {
  try {
    const { nuevo_numero_medidor, digitos_medidor, lectura_final_anterior, lectura_inicial_nuevo, facturar_cambio, valor_cambio, observaciones } = req.body;
    const result = await withTenant(req.tenantId, async (client) => {
      const cur = await client.query(`SELECT * FROM propiedades WHERE id = $1 AND tenant_id = $2`, [req.params.id, req.tenantId]);
      if (cur.rows.length === 0) throw new Error('Propiedad no encontrada');
      const prop = cur.rows[0];

      // Buscar suscripción y lectura activa
      const susRes = await client.query(`SELECT id FROM suscripciones WHERE propiedad_id = $1 AND estado = 'ACTIVA' LIMIT 1`, [prop.id]);
      const susId = susRes.rows[0]?.id || null;

      let consumoCierre = 0;
      if (susId) {
        const lecRes = await client.query(
          `SELECT * FROM lecturas WHERE suscripcion_id = $1 AND estado = 'ACTIVA' ORDER BY id DESC LIMIT 1`,
          [susId]
        );
        if (lecRes.rows.length > 0) {
          const lec = lecRes.rows[0];
          consumoCierre = Math.max(0, Number(lectura_final_anterior || 0) - Number(lec.lectura_anterior || 0));
          await client.query(
            `UPDATE lecturas
             SET numero_medidor = $1,
                 lectura_anterior = $2,
                 consumo_medidor_anterior = COALESCE(consumo_medidor_anterior, 0) + $3,
                 observaciones = COALESCE(observaciones, '') || ' | Cambio medidor: ' || $4,
                 updated_at = NOW()
             WHERE id = $5`,
            [nuevo_numero_medidor.trim(), Number(lectura_inicial_nuevo || 0), consumoCierre, `${prop.numero_medidor} -> ${nuevo_numero_medidor}`, lec.id]
          );
        }

        // Si el acueducto cobra el cambio de medidor, crear cargo pendiente
        if (facturar_cambio && Number(valor_cambio) > 0) {
          await client.query(
            `INSERT INTO suscripcion_cargos (tenant_id, suscripcion_id, descripcion, valor, tipo, estado)
             VALUES ($1,$2,$3,$4,'CAMBIO_MEDIDOR','PENDIENTE')`,
            [req.tenantId, susId, `Cambio de medidor (${nuevo_numero_medidor})`, Number(valor_cambio)]
          );
        }
      }

      await client.query(
        `UPDATE propiedades SET numero_medidor = $1, digitos_medidor = COALESCE($2, digitos_medidor), updated_at = NOW() WHERE id = $3`,
        [nuevo_numero_medidor.trim(), digitos_medidor || prop.digitos_medidor, prop.id]
      );

      await client.query(
        `INSERT INTO propiedad_historial (tenant_id, propiedad_id, tipo_evento, valor_anterior, valor_nuevo, lectura_medidor_anterior, consumo_cierre, lectura_medidor_nuevo, cobro_generado, observaciones, usuario_id)
         VALUES ($1,$2,'CAMBIO_MEDIDOR',$3::jsonb,$4::jsonb,$5,$6,$7,$8,$9,$10)`,
        [
          req.tenantId, prop.id,
          JSON.stringify({ numero_medidor: prop.numero_medidor }),
          JSON.stringify({ numero_medidor: nuevo_numero_medidor.trim() }),
          Number(lectura_final_anterior || 0), consumoCierre, Number(lectura_inicial_nuevo || 0),
          facturar_cambio ? Number(valor_cambio || 0) : 0, observaciones || null, req.user.id,
        ]
      );

      return { ok: true, consumo_cierre: consumoCierre, medidor_anterior: prop.numero_medidor };
    });
    await logAudit(req, {
      accion: 'CAMBIO_MEDIDOR',
      entidad: 'propiedades',
      entidadId: req.params.id,
      resumen: `Cambió medidor ${result.medidor_anterior} -> ${nuevo_numero_medidor} (consumo cierre: ${result.consumo_cierre} m³)`,
      datosAnteriores: { numero_medidor: result.medidor_anterior },
      datosNuevos: { numero_medidor: nuevo_numero_medidor, lectura_final_anterior, lectura_inicial_nuevo, facturar_cambio, valor_cambio },
    });
    return res.json({ ok: true, consumo_cierre: result.consumo_cierre });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// SUSCRIPCIONES + SEGUIMIENTO 360°
// ============================================================================
router.get('/suscripciones', async (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    const rows = await withTenant(req.tenantId, async (client) => {
      const r = await client.query(
        `SELECT s.*,
                t.documento AS tercero_documento, TRIM(t.nombres || ' ' || t.apellidos) AS tercero_nombre, t.telefono, t.correo,
                p.numero_medidor, p.direccion, p.estrato, b.nombre AS barrio_nombre,
                c.nombre AS ciclo_nombre, l.nombre AS liquidacion_nombre,
                (SELECT COALESCE(SUM(f.saldo), 0)::numeric FROM facturas f WHERE f.suscripcion_id = s.id AND f.estado IN ('EMITIDA','PARCIAL','VENCIDA')) AS saldo_total
         FROM suscripciones s
         INNER JOIN terceros t ON t.id = s.tercero_id
         INNER JOIN propiedades p ON p.id = s.propiedad_id
         LEFT JOIN barrios b ON b.id = p.barrio_id
         INNER JOIN ciclos c ON c.id = s.ciclo_id
         INNER JOIN liquidaciones l ON l.id = s.liquidacion_id
         WHERE s.tenant_id = $1
           AND ($2 = '' OR CAST(s.codigo_suscripcion AS TEXT) = $2 OR p.numero_medidor ILIKE '%' || $2 || '%'
                OR t.documento ILIKE '%' || $2 || '%' OR t.nombres ILIKE '%' || $2 || '%'
                OR t.apellidos ILIKE '%' || $2 || '%' OR (t.nombres || ' ' || t.apellidos) ILIKE '%' || $2 || '%'
                OR p.direccion ILIKE '%' || $2 || '%' OR COALESCE(b.nombre,'') ILIKE '%' || $2 || '%')
         ORDER BY s.codigo_suscripcion ASC LIMIT 50`,
        [req.tenantId, q]
      );
      return r.rows;
    });
    return res.json(rows);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.post('/suscripciones', async (req, res) => {
  try {
    const { tercero_id, propiedad_id, ciclo_id, liquidacion_id, tipo_uso, factor_correccion, ruta_id, lectura_inicial } = req.body;
    const created = await withTenant(req.tenantId, async (client) => {
      const maxRes = await client.query(
        `SELECT COALESCE(MAX(codigo_suscripcion), 0)::int + 1 AS next_cod FROM suscripciones WHERE tenant_id = $1`,
        [req.tenantId]
      );
      const cod = maxRes.rows[0].next_cod;

      const sRes = await client.query(
        `INSERT INTO suscripciones (tenant_id, codigo_suscripcion, tercero_id, propiedad_id, ciclo_id, liquidacion_id, tipo_uso, factor_correccion)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [req.tenantId, cod, tercero_id, propiedad_id, ciclo_id, liquidacion_id, tipo_uso || 'RESIDENCIAL', Number(factor_correccion || 1)]
      );
      const sus = sRes.rows[0];

      // Agregar a ruta si se seleccionó
      if (ruta_id) {
        const ordRes = await client.query(`SELECT COALESCE(MAX(orden), 0)::int + 1 AS next_ord FROM ruta_detalle WHERE ruta_id = $1`, [ruta_id]);
        await client.query(
          `INSERT INTO ruta_detalle (tenant_id, ruta_id, suscripcion_id, orden) VALUES ($1,$2,$3,$4)`,
          [req.tenantId, ruta_id, sus.id, ordRes.rows[0].next_ord]
        );
      }

      // Crear lectura inicial en el período activo si existe
      const perRes = await client.query(
        `SELECT id FROM periodos WHERE tenant_id = $1 AND ciclo_id = $2 AND estado = 'ACTIVO' LIMIT 1`,
        [req.tenantId, ciclo_id]
      );
      if (perRes.rows.length > 0) {
        const propRes = await client.query(`SELECT numero_medidor FROM propiedades WHERE id = $1`, [propiedad_id]);
        await client.query(
          `INSERT INTO lecturas (tenant_id, suscripcion_id, propiedad_id, ciclo_id, periodo_id, numero_medidor, lectura_anterior, lectura_actual, consumo, realizada, estado)
           VALUES ($1,$2,$3,$4,$5,$6,$7,0,0,FALSE,'ACTIVA')`,
          [req.tenantId, sus.id, propiedad_id, ciclo_id, perRes.rows[0].id, propRes.rows[0]?.numero_medidor || '', Number(lectura_inicial || 0)]
        );
      }

      return sus;
    });
    return res.status(201).json(created);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.put('/suscripciones/:id', async (req, res) => {
  try {
    const { ciclo_id, liquidacion_id, tipo_uso, estado, factor_correccion } = req.body;
    const updated = await withTenant(req.tenantId, async (client) => {
      const r = await client.query(
        `UPDATE suscripciones SET
          ciclo_id = COALESCE($1, ciclo_id),
          liquidacion_id = COALESCE($2, liquidacion_id),
          tipo_uso = COALESCE($3, tipo_uso),
          estado = COALESCE($4, estado),
          factor_correccion = COALESCE($5, factor_correccion),
          updated_at = NOW()
         WHERE id = $6 AND tenant_id = $7 RETURNING *`,
        [ciclo_id, liquidacion_id, tipo_uso, estado, factor_correccion, req.params.id, req.tenantId]
      );
      return r.rows[0];
    });
    return res.json(updated);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// Seguimiento 360° de una suscripción
router.get('/suscripciones/:id/seguimiento', async (req, res) => {
  try {
    const data = await withTenant(req.tenantId, async (client) => {
      const sus = await client.query(
        `SELECT s.*, t.documento, TRIM(t.nombres || ' ' || t.apellidos) AS tercero_nombre, t.correo, t.telefono,
                p.numero_medidor, p.direccion, p.estrato, b.nombre AS barrio_nombre
         FROM suscripciones s
         INNER JOIN terceros t ON t.id = s.tercero_id
         INNER JOIN propiedades p ON p.id = s.propiedad_id
         LEFT JOIN barrios b ON b.id = p.barrio_id
         WHERE s.id = $1 AND s.tenant_id = $2`,
        [req.params.id, req.tenantId]
      );
      if (sus.rows.length === 0) throw new Error('Suscripción no encontrada');
      const lecturas = await client.query(
        `SELECT l.*, per.nombre AS periodo_nombre FROM lecturas l INNER JOIN periodos per ON per.id = l.periodo_id
         WHERE l.suscripcion_id = $1 ORDER BY l.id DESC LIMIT 20`,
        [req.params.id]
      );
      const facturas = await client.query(
        `SELECT f.*, per.nombre AS periodo_nombre FROM facturas f INNER JOIN periodos per ON per.id = f.periodo_id
         WHERE f.suscripcion_id = $1 ORDER BY f.id DESC LIMIT 20`,
        [req.params.id]
      );
      const recaudos = await client.query(
        `SELECT * FROM recaudos WHERE suscripcion_id = $1 ORDER BY fecha_pago DESC LIMIT 20`,
        [req.params.id]
      );
      const cargos = await client.query(
        `SELECT * FROM suscripcion_cargos WHERE suscripcion_id = $1 ORDER BY created_at DESC LIMIT 20`,
        [req.params.id]
      );
      return {
        suscripcion: sus.rows[0],
        lecturas: lecturas.rows,
        facturas: facturas.rows,
        recaudos: recaudos.rows,
        cargos: cargos.rows,
      };
    });
    return res.json(data);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// RUTAS DE LECTURA Y REORGANIZACIÓN DE ORDEN
// ============================================================================
router.get('/rutas', async (req, res) => {
  try {
    const rows = await withTenant(req.tenantId, async (client) => {
      const r = await client.query(
        `SELECT r.*, c.nombre AS ciclo_nombre, u.nombre AS operador_nombre,
                (SELECT COUNT(*)::int FROM ruta_detalle rd WHERE rd.ruta_id = r.id) AS cant_suscripciones
         FROM rutas r
         INNER JOIN ciclos c ON c.id = r.ciclo_id
         LEFT JOIN usuarios u ON u.id = r.operador_id
         WHERE r.tenant_id = $1 ORDER BY r.id ASC`,
        [req.tenantId]
      );
      return r.rows;
    });
    return res.json(rows);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.post('/rutas', async (req, res) => {
  try {
    const { ciclo_id, nombre, operador_id } = req.body;
    const created = await withTenant(req.tenantId, async (client) => {
      const r = await client.query(
        `INSERT INTO rutas (tenant_id, ciclo_id, nombre, operador_id) VALUES ($1,$2,$3,$4) RETURNING *`,
        [req.tenantId, ciclo_id, nombre.trim(), operador_id || null]
      );
      return r.rows[0];
    });
    return res.status(201).json(created);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.get('/rutas/:id/detalle', async (req, res) => {
  try {
    const rows = await withTenant(req.tenantId, async (client) => {
      const r = await client.query(
        `SELECT rd.id, rd.orden, rd.suscripcion_id, s.codigo_suscripcion,
                TRIM(t.nombres || ' ' || t.apellidos) AS tercero_nombre,
                p.direccion, p.numero_medidor, b.nombre AS barrio_nombre
         FROM ruta_detalle rd
         INNER JOIN suscripciones s ON s.id = rd.suscripcion_id
         INNER JOIN terceros t ON t.id = s.tercero_id
         INNER JOIN propiedades p ON p.id = s.propiedad_id
         LEFT JOIN barrios b ON b.id = p.barrio_id
         WHERE rd.ruta_id = $1 AND rd.tenant_id = $2
         ORDER BY rd.orden ASC`,
        [req.params.id, req.tenantId]
      );
      return r.rows;
    });
    return res.json(rows);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Insertar o reordenar suscripciones en una ruta
router.put('/rutas/:id/orden', async (req, res) => {
  try {
    const { items } = req.body; // [{ suscripcion_id, orden }]
    await withTenant(req.tenantId, async (client) => {
      await client.query(`DELETE FROM ruta_detalle WHERE ruta_id = $1 AND tenant_id = $2`, [req.params.id, req.tenantId]);
      for (let i = 0; i < items.length; i++) {
        await client.query(
          `INSERT INTO ruta_detalle (tenant_id, ruta_id, suscripcion_id, orden) VALUES ($1,$2,$3,$4)`,
          [req.tenantId, req.params.id, items[i].suscripcion_id, i + 1]
        );
      }
    });
    return res.json({ ok: true, total: items.length });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// CICLOS Y PERÍODOS (CIERRE DE LECTURAS Y CIERRE DE CICLO)
// ============================================================================
router.get('/ciclos', async (req, res) => {
  try {
    const data = await withTenant(req.tenantId, async (client) => {
      const ciclos = await client.query(`SELECT * FROM ciclos WHERE tenant_id = $1 ORDER BY id ASC`, [req.tenantId]);
      const periodos = await client.query(
        `SELECT p.*, c.nombre AS ciclo_nombre FROM periodos p INNER JOIN ciclos c ON c.id = p.ciclo_id
         WHERE p.tenant_id = $1 ORDER BY p.numero_periodo DESC`,
        [req.tenantId]
      );
      return { ciclos: ciclos.rows, periodos: periodos.rows };
    });
    return res.json(data);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.post('/ciclos', ADMIN_ONLY, async (req, res) => {
  try {
    const { nombre, frecuencia_meses, dia_inicio, dia_fin, dias_vencimiento, dias_suspension } = req.body;
    const created = await withTenant(req.tenantId, async (client) => {
      const r = await client.query(
        `INSERT INTO ciclos (tenant_id, nombre, frecuencia_meses, dia_inicio, dia_fin, dias_vencimiento, dias_suspension)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [req.tenantId, nombre, Number(frecuencia_meses || 2), Number(dia_inicio || 1), Number(dia_fin || 15), Number(dias_vencimiento || 30), Number(dias_suspension || 40)]
      );
      return r.rows[0];
    });
    return res.status(201).json(created);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.post('/periodos', async (req, res) => {
  try {
    const { ciclo_id, nombre, fecha_inicial, fecha_final, fecha_vencimiento, fecha_suspension, activar } = req.body;
    const created = await withTenant(req.tenantId, async (client) => {
      const maxRes = await client.query(
        `SELECT COALESCE(MAX(numero_periodo), 0)::int + 1 AS next_num FROM periodos WHERE tenant_id = $1 AND ciclo_id = $2`,
        [req.tenantId, ciclo_id]
      );
      const nextNum = maxRes.rows[0].next_num;
      if (activar) {
        await client.query(`UPDATE periodos SET estado = 'CERRADO' WHERE tenant_id = $1 AND ciclo_id = $2 AND estado = 'ACTIVO'`, [req.tenantId, ciclo_id]);
      }
      const r = await client.query(
        `INSERT INTO periodos (tenant_id, ciclo_id, numero_periodo, nombre, fecha_inicial, fecha_final, fecha_vencimiento, fecha_suspension, estado)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [req.tenantId, ciclo_id, nextNum, nombre || `Período ${nextNum}`, fecha_inicial, fecha_final, fecha_vencimiento, fecha_suspension, activar ? 'ACTIVO' : 'PROGRAMADO']
      );
      return r.rows[0];
    });
    return res.status(201).json(created);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// Cerrar lecturas del ciclo (llama a función PL/pgSQL cerrar_lecturas_ciclo)
router.post('/ciclos/:cicloId/cerrar-lecturas', ADMIN_ONLY, async (req, res) => {
  try {
    const result = await withTenant(req.tenantId, async (client) => {
      const r = await client.query(`SELECT * FROM cerrar_lecturas_ciclo($1, $2, $3)`, [req.tenantId, Number(req.params.cicloId), req.user.id]);
      return r.rows[0];
    });
    await logAudit(req, {
      accion: 'CERRAR_LECTURAS',
      entidad: 'ciclos',
      entidadId: req.params.cicloId,
      resumen: `Cerró lecturas del ciclo #${req.params.cicloId} (cerradas: ${result.lecturas_cerradas}, nuevas: ${result.lecturas_creadas})`,
      datosNuevos: result,
    });
    return res.json({ ok: true, ...result });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// Cerrar ciclo (cierra definitivamente el período actual y activa el siguiente)
router.post('/ciclos/:cicloId/cerrar-ciclo', ADMIN_ONLY, async (req, res) => {
  try {
    const result = await withTenant(req.tenantId, async (client) => {
      const cur = await client.query(
        `SELECT * FROM periodos WHERE tenant_id = $1 AND ciclo_id = $2 AND estado IN ('ACTIVO', 'LECTURAS_CERRADAS')
         ORDER BY numero_periodo DESC LIMIT 1`,
        [req.tenantId, req.params.cicloId]
      );
      if (cur.rows.length === 0) throw new Error('No hay período activo para cerrar');
      const perActual = cur.rows[0];

      // Si las lecturas no se habían cerrado, cerrarlas primero
      if (perActual.estado === 'ACTIVO') {
        await client.query(`SELECT * FROM cerrar_lecturas_ciclo($1, $2, $3)`, [req.tenantId, Number(req.params.cicloId), req.user.id]);
      }

      // Cerrar definitivamente el período actual
      await client.query(`UPDATE periodos SET estado = 'CERRADO', updated_at = NOW() WHERE id = $1`, [perActual.id]);

      // Activar el siguiente período programado
      const next = await client.query(
        `UPDATE periodos SET estado = 'ACTIVO', updated_at = NOW()
         WHERE id = (
           SELECT id FROM periodos WHERE tenant_id = $1 AND ciclo_id = $2 AND estado = 'PROGRAMADO' ORDER BY numero_periodo ASC LIMIT 1
         ) RETURNING *`,
        [req.tenantId, req.params.cicloId]
      );
      return { periodo_cerrado: perActual.nombre, periodo_activado: next.rows[0] || null };
    });
    await logAudit(req, {
      accion: 'CERRAR_CICLO',
      entidad: 'ciclos',
      entidadId: req.params.cicloId,
      resumen: `Cerró período "${result.periodo_cerrado}" y activó "${result.periodo_activado?.nombre || 'Ninguno'}"`,
      datosNuevos: result,
    });
    return res.json({ ok: true, ...result });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// TARIFAS: CONCEPTOS, RANGOS Y LIQUIDACIONES
// ============================================================================
router.get('/tarifas', async (req, res) => {
  try {
    const data = await withTenant(req.tenantId, async (client) => {
      const conceptos = await client.query(`SELECT * FROM conceptos WHERE tenant_id = $1 ORDER BY orden_impresion ASC, id ASC`, [req.tenantId]);
      const rangos = await client.query(`SELECT * FROM concepto_rangos WHERE tenant_id = $1 ORDER BY concepto_id, estrato NULLS FIRST, rango_desde ASC`, [req.tenantId]);
      const liquidaciones = await client.query(`SELECT * FROM liquidaciones WHERE tenant_id = $1 ORDER BY id ASC`, [req.tenantId]);
      const liqConceptos = await client.query(`SELECT * FROM liquidacion_conceptos WHERE tenant_id = $1 ORDER BY orden ASC`, [req.tenantId]);

      const conceptosConRangos = conceptos.rows.map((c) => ({
        ...c,
        rangos: rangos.rows.filter((r) => r.concepto_id === c.id),
      }));
      const liqsConConceptos = liquidaciones.rows.map((l) => ({
        ...l,
        concepto_ids: liqConceptos.rows.filter((lc) => lc.liquidacion_id === l.id).map((lc) => lc.concepto_id),
      }));
      return { conceptos: conceptosConRangos, liquidaciones: liqsConConceptos };
    });
    return res.json(data);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.post('/conceptos', ADMIN_ONLY, async (req, res) => {
  try {
    const { codigo, nombre, servicio, tipo_calculo, operacion, usa_estrato, valor_fijo, porcentaje, cuenta_puc_ingreso, orden_impresion, rangos } = req.body;
    const created = await withTenant(req.tenantId, async (client) => {
      const cRes = await client.query(
        `INSERT INTO conceptos (tenant_id, codigo, nombre, servicio, tipo_calculo, operacion, usa_estrato, valor_fijo, porcentaje, cuenta_puc_ingreso, orden_impresion)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
        [req.tenantId, codigo.toUpperCase().trim(), nombre.trim(), servicio || 'ACUEDUCTO', tipo_calculo || 'FIJO', operacion || 'SUMA', Boolean(usa_estrato), Number(valor_fijo || 0), Number(porcentaje || 0), cuenta_puc_ingreso || '414505', Number(orden_impresion || 10)]
      );
      const con = cRes.rows[0];
      if (Array.isArray(rangos)) {
        for (const r of rangos) {
          await client.query(
            `INSERT INTO concepto_rangos (tenant_id, concepto_id, estrato, rango_desde, rango_hasta, valor_unitario, valor_fijo, etiqueta)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
            [req.tenantId, con.id, r.estrato || null, Number(r.rango_desde || 0), Number(r.rango_hasta || 999999), Number(r.valor_unitario || 0), Number(r.valor_fijo || 0), r.etiqueta || '']
          );
        }
      }
      return con;
    });
    return res.status(201).json(created);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.put('/conceptos/:id', ADMIN_OR_GESTOR, async (req, res) => {
  try {
    const { nombre, valor_fijo, porcentaje, cuenta_puc_ingreso, activo, rangos } = req.body;
    const { before, after } = await withTenant(req.tenantId, async (client) => {
      const cur = await client.query(`SELECT * FROM conceptos WHERE id = $1 AND tenant_id = $2`, [req.params.id, req.tenantId]);
      const cRes = await client.query(
        `UPDATE conceptos SET
          nombre = COALESCE($1, nombre),
          valor_fijo = COALESCE($2, valor_fijo),
          porcentaje = COALESCE($3, porcentaje),
          cuenta_puc_ingreso = COALESCE($4, cuenta_puc_ingreso),
          activo = COALESCE($5, activo)
         WHERE id = $6 AND tenant_id = $7 RETURNING *`,
        [nombre, valor_fijo, porcentaje, cuenta_puc_ingreso, activo, req.params.id, req.tenantId]
      );
      if (Array.isArray(rangos)) {
        await client.query(`DELETE FROM concepto_rangos WHERE concepto_id = $1 AND tenant_id = $2`, [req.params.id, req.tenantId]);
        for (const r of rangos) {
          await client.query(
            `INSERT INTO concepto_rangos (tenant_id, concepto_id, estrato, rango_desde, rango_hasta, valor_unitario, valor_fijo, etiqueta)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
            [req.tenantId, req.params.id, r.estrato || null, Number(r.rango_desde || 0), Number(r.rango_hasta || 999999), Number(r.valor_unitario || 0), Number(r.valor_fijo || 0), r.etiqueta || '']
          );
        }
      }
      return { before: cur.rows[0], after: cRes.rows[0] };
    });
    await logAudit(req, {
      accion: 'ACTUALIZAR_TARIFA',
      entidad: 'conceptos',
      entidadId: req.params.id,
      resumen: `Actualizó tarifa del concepto ${after?.nombre || req.params.id}`,
      datosAnteriores: before,
      datosNuevos: { valor_fijo, porcentaje, rangos },
    });
    return res.json(after);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.post('/liquidaciones', async (req, res) => {
  try {
    const { nombre, descripcion, tipo_uso, concepto_ids } = req.body;
    const created = await withTenant(req.tenantId, async (client) => {
      const lRes = await client.query(
        `INSERT INTO liquidaciones (tenant_id, nombre, descripcion, tipo_uso) VALUES ($1,$2,$3,$4) RETURNING *`,
        [req.tenantId, nombre.trim(), descripcion || '', tipo_uso || 'RESIDENCIAL']
      );
      const liq = lRes.rows[0];
      if (Array.isArray(concepto_ids)) {
        for (let i = 0; i < concepto_ids.length; i++) {
          await client.query(
            `INSERT INTO liquidacion_conceptos (tenant_id, liquidacion_id, concepto_id, orden) VALUES ($1,$2,$3,$4)`,
            [req.tenantId, liq.id, concepto_ids[i], i + 1]
          );
        }
      }
      return liq;
    });
    return res.status(201).json(created);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

export default router;
