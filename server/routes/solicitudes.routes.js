import { Router } from 'express';
import { withTenant, withSuperAdmin } from '../db/pool.js';
import { requireAuth, requireTenant, requireRoles } from '../middleware/auth.js';
import { logAudit } from '../services/auditService.js';
import { buildMultiTokenSearch, sqlFold } from '../utils/searchHelper.js';

const router = Router();
router.use(requireAuth, requireTenant);

// Lista liviana de técnicos/usuarios del acueducto para asignar casos
router.get('/operadores', async (req, res) => {
  try {
    const rows = await withSuperAdmin(async (client) => {
      const r = await client.query(
        `SELECT id, nombre, username, rol FROM usuarios WHERE tenant_id = $1 AND activo = TRUE ORDER BY nombre ASC`,
        [req.tenantId]
      );
      return r.rows;
    });
    return res.json(rows);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Listar solicitudes de servicio / órdenes de trabajo
router.get('/', async (req, res) => {
  try {
    const estado = (req.query.estado || '').trim();
    const categoria = (req.query.categoria || '').trim();
    const q = (req.query.q || '').trim();

    const rows = await withTenant(req.tenantId, async (client) => {
      const params = [req.tenantId, estado, categoria];
      const search = buildMultiTokenSearch(
        [
          'CAST(sol.numero_ticket AS TEXT)',
          'CAST(s.codigo_suscripcion AS TEXT)',
          'sol.titulo',
          'sol.descripcion',
          'sol.ubicacion',
          'sol.categoria',
          't.documento',
          't.nombres',
          't.apellidos',
          'p.numero_medidor',
          'p.direccion',
          'ua.nombre',
        ],
        q,
        params.length + 1
      );
      let searchClause = '';
      let orderPrefix = '';
      if (search.clause) {
        params.push(...search.params);
        searchClause = `AND ${search.clause}`;
        params.push(search.folded);
        const exactIdx = params.length;
        orderPrefix = `CASE
            WHEN CAST(sol.numero_ticket AS TEXT) = $${exactIdx}
              OR CAST(s.codigo_suscripcion AS TEXT) = $${exactIdx} THEN 0
            WHEN ${sqlFold('t.documento')} = $${exactIdx}
              OR ${sqlFold('p.numero_medidor')} = $${exactIdx} THEN 1
            ELSE 2
          END ASC, `;
      }

      const r = await client.query(
        `SELECT sol.*,
                s.codigo_suscripcion,
                TRIM(t.nombres || ' ' || t.apellidos) AS tercero_nombre, t.documento AS tercero_documento,
                p.numero_medidor, p.direccion AS propiedad_direccion,
                ua.nombre AS asignado_nombre, uc.nombre AS creado_por_nombre,
                (SELECT COUNT(*)::int FROM solicitud_seguimientos ss WHERE ss.solicitud_id = sol.id) AS total_seguimientos
         FROM solicitudes_servicio sol
         LEFT JOIN suscripciones s ON s.id = sol.suscripcion_id
         LEFT JOIN terceros t ON t.id = s.tercero_id
         LEFT JOIN propiedades p ON p.id = s.propiedad_id
         LEFT JOIN usuarios ua ON ua.id = sol.asignado_a
         LEFT JOIN usuarios uc ON uc.id = sol.creado_por
         WHERE sol.tenant_id = $1
           AND ($2 = '' OR sol.estado = $2)
           AND ($3 = '' OR sol.categoria = $3)
           ${searchClause}
         ORDER BY ${orderPrefix}CASE sol.estado WHEN 'ABIERTA' THEN 1 WHEN 'EN_PROCESO' THEN 2 WHEN 'RESUELTA' THEN 3 ELSE 4 END,
                  sol.created_at DESC
         LIMIT 200`,
        params
      );
      return r.rows;
    });
    return res.json(rows);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Crear solicitud de servicio (permitido a TENANT_ADMIN, GESTOR y RECORREDOR)
router.post('/', async (req, res) => {
  try {
    const { suscripcion_id, categoria, prioridad, titulo, descripcion, ubicacion, asignado_a } = req.body;
    if (!titulo || !descripcion) {
      return res.status(400).json({ error: 'Título y descripción son obligatorios' });
    }
    const created = await withTenant(req.tenantId, async (client) => {
      const maxRes = await client.query(
        `SELECT COALESCE(MAX(numero_ticket), 0)::int + 1 AS next_num FROM solicitudes_servicio WHERE tenant_id = $1`,
        [req.tenantId]
      );
      const r = await client.query(
        `INSERT INTO solicitudes_servicio (
          tenant_id, numero_ticket, suscripcion_id, categoria, prioridad, titulo, descripcion, ubicacion, asignado_a, creado_por
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
        [
          req.tenantId,
          maxRes.rows[0].next_num,
          suscripcion_id || null,
          categoria || 'TUBERIA_ROTA',
          prioridad || 'MEDIA',
          titulo.trim(),
          descripcion.trim(),
          ubicacion || null,
          asignado_a || null,
          req.user.id,
        ]
      );
      return r.rows[0];
    });

    await logAudit(req, {
      accion: 'CREAR_SOLICITUD_SERVICIO',
      entidad: 'solicitudes_servicio',
      entidadId: created.id,
      resumen: `Creó solicitud #${created.numero_ticket} [${created.categoria}]: ${created.titulo}`,
      datosNuevos: created,
    });
    return res.status(201).json(created);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// Detalle de solicitud + bitácora de seguimientos
router.get('/:id', async (req, res) => {
  try {
    const data = await withTenant(req.tenantId, async (client) => {
      const sol = await client.query(
        `SELECT sol.*, s.codigo_suscripcion, TRIM(t.nombres || ' ' || t.apellidos) AS tercero_nombre,
                p.numero_medidor, p.direccion AS propiedad_direccion, ua.nombre AS asignado_nombre, uc.nombre AS creado_por_nombre
         FROM solicitudes_servicio sol
         LEFT JOIN suscripciones s ON s.id = sol.suscripcion_id
         LEFT JOIN terceros t ON t.id = s.tercero_id
         LEFT JOIN propiedades p ON p.id = s.propiedad_id
         LEFT JOIN usuarios ua ON ua.id = sol.asignado_a
         LEFT JOIN usuarios uc ON uc.id = sol.creado_por
         WHERE sol.id = $1 AND sol.tenant_id = $2`,
        [req.params.id, req.tenantId]
      );
      if (sol.rows.length === 0) throw new Error('Solicitud no encontrada');
      const segs = await client.query(
        `SELECT * FROM solicitud_seguimientos WHERE solicitud_id = $1 AND tenant_id = $2 ORDER BY created_at ASC`,
        [req.params.id, req.tenantId]
      );
      return { solicitud: sol.rows[0], seguimientos: segs.rows };
    });
    return res.json(data);
  } catch (err) {
    return res.status(404).json({ error: err.message });
  }
});

// Actualizar estado / prioridad / asignación (TENANT_ADMIN y GESTOR)
router.put('/:id', requireRoles('TENANT_ADMIN', 'GESTOR', 'OPERADOR_CAJA'), async (req, res) => {
  try {
    const { estado, prioridad, asignado_a, ubicacion } = req.body;
    const { before, after } = await withTenant(req.tenantId, async (client) => {
      const cur = await client.query(`SELECT * FROM solicitudes_servicio WHERE id = $1 AND tenant_id = $2`, [req.params.id, req.tenantId]);
      if (cur.rows.length === 0) throw new Error('Solicitud no encontrada');
      const r = await client.query(
        `UPDATE solicitudes_servicio SET
          estado = COALESCE($1::varchar, estado),
          prioridad = COALESCE($2::varchar, prioridad),
          asignado_a = CASE WHEN $3::int IS NOT NULL THEN $3::int ELSE asignado_a END,
          ubicacion = COALESCE($4::text, ubicacion),
          fecha_cierre = CASE WHEN $1::varchar IN ('RESUELTA', 'CERRADA') THEN COALESCE(fecha_cierre, NOW()) ELSE fecha_cierre END,
          updated_at = NOW()
         WHERE id = $5 AND tenant_id = $6 RETURNING *`,
        [estado || null, prioridad || null, asignado_a ? Number(asignado_a) : null, ubicacion || null, req.params.id, req.tenantId]
      );
      return { before: cur.rows[0], after: r.rows[0] };
    });

    await logAudit(req, {
      accion: 'ACTUALIZAR_SOLICITUD_SERVICIO',
      entidad: 'solicitudes_servicio',
      entidadId: after.id,
      resumen: `Actualizó solicitud #${after.numero_ticket} (${before.estado} -> ${after.estado})`,
      datosAnteriores: { estado: before.estado, prioridad: before.prioridad, asignado_a: before.asignado_a },
      datosNuevos: { estado: after.estado, prioridad: after.prioridad, asignado_a: after.asignado_a },
    });
    return res.json(after);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// Agregar avance / nota de campo a una solicitud (permitido a RECORREDOR, GESTOR y TENANT_ADMIN)
router.post('/:id/seguimientos', async (req, res) => {
  try {
    const { comentario, estado_nuevo } = req.body;
    if (!comentario || !comentario.trim()) {
      return res.status(400).json({ error: 'Debe ingresar un comentario o avance' });
    }
    const created = await withTenant(req.tenantId, async (client) => {
      const solRes = await client.query(`SELECT * FROM solicitudes_servicio WHERE id = $1 AND tenant_id = $2`, [req.params.id, req.tenantId]);
      if (solRes.rows.length === 0) throw new Error('Solicitud no encontrada');

      const segRes = await client.query(
        `INSERT INTO solicitud_seguimientos (tenant_id, solicitud_id, usuario_id, usuario_nombre, usuario_rol, comentario, estado_nuevo)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [req.tenantId, req.params.id, req.user.id, req.user.nombre || req.user.username, req.user.rol, comentario.trim(), estado_nuevo || null]
      );

      if (estado_nuevo) {
        await client.query(
          `UPDATE solicitudes_servicio SET estado = $1::varchar,
            fecha_cierre = CASE WHEN $1::varchar IN ('RESUELTA','CERRADA') THEN COALESCE(fecha_cierre, NOW()) ELSE fecha_cierre END,
            updated_at = NOW()
           WHERE id = $2`,
          [estado_nuevo, req.params.id]
        );
      }
      return { seg: segRes.rows[0], ticket: solRes.rows[0].numero_ticket };
    });

    await logAudit(req, {
      accion: 'SEGUIMIENTO_SOLICITUD',
      entidad: 'solicitudes_servicio',
      entidadId: req.params.id,
      resumen: `Agregó avance a solicitud #${created.ticket}${estado_nuevo ? ` (estado -> ${estado_nuevo})` : ''}`,
      datosNuevos: { comentario: comentario.trim(), estado_nuevo: estado_nuevo || null },
    });
    return res.status(201).json(created.seg);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

export default router;
