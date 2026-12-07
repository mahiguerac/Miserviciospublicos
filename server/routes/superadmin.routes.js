import { Router } from 'express';
import bcrypt from 'bcryptjs';
import * as XLSX from 'xlsx';
import { withSuperAdmin } from '../db/pool.js';
import { requireAuth, requireSuperAdmin } from '../middleware/auth.js';
import { generarBackupTenant } from '../services/backupService.js';
import { logAudit } from '../services/auditService.js';

const router = Router();
router.use(requireAuth, requireSuperAdmin);

// Dashboard Global SaaS
router.get('/dashboard', async (req, res) => {
  try {
    const data = await withSuperAdmin(async (client) => {
      const tenantsRes = await client.query(`
        SELECT
          COUNT(*)::int AS total_clientes,
          COUNT(*) FILTER (WHERE estado = 'ACTIVO')::int AS activos,
          COALESCE(SUM(valor_mensual_saas) FILTER (WHERE estado = 'ACTIVO'), 0)::numeric AS mrr_mensual
        FROM tenants
      `);
      const susRes = await client.query(`SELECT COUNT(*)::int AS total_suscripciones FROM suscripciones WHERE estado = 'ACTIVA'`);
      const saasRes = await client.query(`
        SELECT
          COALESCE(SUM(valor) FILTER (WHERE estado = 'PAGADA'), 0)::numeric AS recaudado_saas,
          COALESCE(SUM(valor) FILTER (WHERE estado IN ('PENDIENTE', 'VENCIDA')), 0)::numeric AS pendiente_saas,
          COUNT(*) FILTER (WHERE estado = 'VENCIDA')::int AS facturas_vencidas
        FROM saas_facturas
      `);
      const porTenant = await client.query(`
        SELECT t.id, t.codigo, t.nombre, t.tipo_entidad, t.estado, t.plan_saas, t.valor_mensual_saas,
               (SELECT COUNT(*)::int FROM suscripciones s WHERE s.tenant_id = t.id) AS suscripciones,
               (SELECT COUNT(*)::int FROM facturas f WHERE f.tenant_id = t.id AND f.estado <> 'ANULADA') AS facturas_emitidas,
               (SELECT COALESCE(SUM(valor),0)::numeric FROM saas_facturas sf WHERE sf.tenant_id = t.id AND sf.estado IN ('PENDIENTE','VENCIDA')) AS deuda_saas
        FROM tenants t ORDER BY t.id ASC
      `);
      return {
        kpis: {
          ...tenantsRes.rows[0],
          ...susRes.rows[0],
          ...saasRes.rows[0],
        },
        clientes: porTenant.rows,
      };
    });
    return res.json(data);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Listar Clientes (Acueductos / Tenants)
router.get('/tenants', async (req, res) => {
  try {
    const rows = await withSuperAdmin(async (client) => {
      const r = await client.query(`
        SELECT t.*,
               (SELECT COUNT(*)::int FROM suscripciones s WHERE s.tenant_id = t.id) AS total_suscripciones,
               (SELECT COUNT(*)::int FROM usuarios u WHERE u.tenant_id = t.id AND u.rol = 'TENANT_ADMIN') AS total_admins
        FROM tenants t ORDER BY t.id ASC
      `);
      return r.rows;
    });
    return res.json(rows);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Crear Cliente (Acueducto) + Admin inicial opcional
router.post('/tenants', async (req, res) => {
  try {
    const {
      codigo, nombre, nit, tipo_entidad, departamento, municipio, direccion,
      telefono, whatsapp, email, plan_saas, valor_mensual_saas, dia_facturacion_saas,
      configuracion, admin_nombre, admin_username, admin_email, admin_password,
    } = req.body;

    const result = await withSuperAdmin(async (client) => {
      const tRes = await client.query(
        `INSERT INTO tenants (
          codigo, nombre, nit, tipo_entidad, departamento, municipio, direccion,
          telefono, whatsapp, email, plan_saas, valor_mensual_saas, dia_facturacion_saas, configuracion
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13, COALESCE($14::jsonb, '{}'::jsonb))
        RETURNING *`,
        [
          codigo.toUpperCase().trim(), nombre, nit, tipo_entidad || 'ACUEDUCTO_RURAL',
          departamento || '', municipio || '', direccion || '', telefono || '', whatsapp || '',
          email || '', plan_saas || 'BASICO', Number(valor_mensual_saas || 0),
          Number(dia_facturacion_saas || 1),
          configuracion ? JSON.stringify(configuracion) : null,
        ]
      );
      const tenant = tRes.rows[0];

      // Crear ciclo inicial por defecto
      await client.query(
        `INSERT INTO ciclos (tenant_id, nombre, frecuencia_meses, dia_inicio, dia_fin)
         VALUES ($1, 'Ciclo Único', 2, 1, 15)`,
        [tenant.id]
      );

      // Si se suministran datos de administrador inicial, crearlo
      if (admin_username && admin_email && admin_password) {
        const hash = await bcrypt.hash(admin_password, 10);
        await client.query(
          `INSERT INTO usuarios (tenant_id, nombre, username, email, password_hash, rol)
           VALUES ($1,$2,$3,$4,$5,'TENANT_ADMIN')`,
          [tenant.id, admin_nombre || `Admin ${nombre}`, admin_username.trim(), admin_email.trim(), hash]
        );
      }
      return tenant;
    });

    return res.status(201).json(result);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// Actualizar Cliente (Acueducto) y sus reglas de negocio
router.put('/tenants/:id', async (req, res) => {
  try {
    const {
      nombre, nit, tipo_entidad, departamento, municipio, direccion,
      telefono, whatsapp, email, estado, plan_saas, valor_mensual_saas,
      dia_facturacion_saas, configuracion,
    } = req.body;

    const updated = await withSuperAdmin(async (client) => {
      const r = await client.query(
        `UPDATE tenants SET
          nombre = COALESCE($1, nombre),
          nit = COALESCE($2, nit),
          tipo_entidad = COALESCE($3, tipo_entidad),
          departamento = COALESCE($4, departamento),
          municipio = COALESCE($5, municipio),
          direccion = COALESCE($6, direccion),
          telefono = COALESCE($7, telefono),
          whatsapp = COALESCE($8, whatsapp),
          email = COALESCE($9, email),
          estado = COALESCE($10, estado),
          plan_saas = COALESCE($11, plan_saas),
          valor_mensual_saas = COALESCE($12, valor_mensual_saas),
          dia_facturacion_saas = COALESCE($13, dia_facturacion_saas),
          configuracion = CASE WHEN $14::jsonb IS NOT NULL THEN configuracion || $14::jsonb ELSE configuracion END,
          updated_at = NOW()
         WHERE id = $15 RETURNING *`,
        [
          nombre, nit, tipo_entidad, departamento, municipio, direccion,
          telefono, whatsapp, email, estado, plan_saas, valor_mensual_saas,
          dia_facturacion_saas, configuracion ? JSON.stringify(configuracion) : null, req.params.id,
        ]
      );
      return r.rows[0];
    });
    return res.json(updated);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// FACTURACIÓN SAAS (LO QUE PAGA CADA ACUEDUCTO POR LA PLATAFORMA)
// ============================================================================
router.get('/saas-facturas', async (req, res) => {
  try {
    const rows = await withSuperAdmin(async (client) => {
      const r = await client.query(`
        SELECT sf.*, t.nombre AS tenant_nombre, t.codigo AS tenant_codigo, t.nit AS tenant_nit
        FROM saas_facturas sf
        INNER JOIN tenants t ON t.id = sf.tenant_id
        ORDER BY sf.fecha_emision DESC, sf.id DESC
      `);
      return r.rows;
    });
    return res.json(rows);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.post('/saas-facturas', async (req, res) => {
  try {
    const { tenant_id, periodo_label, concepto, valor, fecha_vencimiento, observaciones } = req.body;
    const created = await withSuperAdmin(async (client) => {
      const countRes = await client.query(`SELECT COUNT(*)::int AS c FROM saas_facturas`);
      const num = `MSP-${new Date().getFullYear()}-${String(countRes.rows[0].c + 1).padStart(4, '0')}`;
      const r = await client.query(
        `INSERT INTO saas_facturas (tenant_id, numero_factura, periodo_label, concepto, valor, fecha_vencimiento, observaciones)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [tenant_id, num, periodo_label, concepto || 'Suscripción mensual plataforma MiServiciosPúblicos', valor, fecha_vencimiento, observaciones || null]
      );
      return r.rows[0];
    });
    return res.status(201).json(created);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// Generación masiva de facturación mensual SaaS para todos los acueductos activos
router.post('/saas-facturas/generar-masivo', async (req, res) => {
  try {
    const { periodo_label, fecha_vencimiento } = req.body;
    const generadas = await withSuperAdmin(async (client) => {
      const tRes = await client.query(`SELECT * FROM tenants WHERE estado = 'ACTIVO' AND valor_mensual_saas > 0`);
      const countRes = await client.query(`SELECT COUNT(*)::int AS c FROM saas_facturas`);
      let seq = countRes.rows[0].c;
      const list = [];
      for (const t of tRes.rows) {
        const dup = await client.query(
          `SELECT id FROM saas_facturas WHERE tenant_id = $1 AND periodo_label = $2 AND estado <> 'ANULADA'`,
          [t.id, periodo_label]
        );
        if (dup.rows.length > 0) continue;
        seq++;
        const num = `MSP-${new Date().getFullYear()}-${String(seq).padStart(4, '0')}`;
        const r = await client.query(
          `INSERT INTO saas_facturas (tenant_id, numero_factura, periodo_label, concepto, valor, fecha_vencimiento)
           VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
          [t.id, num, periodo_label, `Suscripción Plan ${t.plan_saas} - ${periodo_label}`, t.valor_mensual_saas, fecha_vencimiento]
        );
        list.push(r.rows[0]);
      }
      return list;
    });
    return res.json({ generadas: generadas.length, facturas: generadas });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.put('/saas-facturas/:id/pagar', async (req, res) => {
  try {
    const { referencia_pago, fecha_pago, observaciones } = req.body;
    const updated = await withSuperAdmin(async (client) => {
      const r = await client.query(
        `UPDATE saas_facturas
         SET estado = 'PAGADA', fecha_pago = COALESCE($1::date, CURRENT_DATE), referencia_pago = $2, observaciones = COALESCE($3, observaciones), updated_at = NOW()
         WHERE id = $4 RETURNING *`,
        [fecha_pago || null, referencia_pago || 'PAGO-REGISTRADO', observaciones || null, req.params.id]
      );
      return r.rows[0];
    });
    return res.json(updated);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// USUARIOS ADMINISTRADORES DE CADA ACUEDUCTO (CREAR, RESETEAR Y CAMBIAR CLAVE)
// ============================================================================
router.get('/admins', async (req, res) => {
  try {
    const rows = await withSuperAdmin(async (client) => {
      const r = await client.query(`
        SELECT u.id, u.tenant_id, u.nombre, u.username, u.email, u.rol, u.telefono, u.activo, u.ultimo_acceso,
               t.nombre AS tenant_nombre, t.codigo AS tenant_codigo
        FROM usuarios u
        LEFT JOIN tenants t ON t.id = u.tenant_id
        WHERE u.rol <> 'SUPERADMIN'
        ORDER BY t.nombre ASC, u.rol ASC, u.id ASC
      `);
      return r.rows;
    });
    return res.json(rows);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.post('/admins', async (req, res) => {
  try {
    const { tenant_id, nombre, username, email, password, rol, telefono } = req.body;
    if (!tenant_id || !username || !email || !password) {
      return res.status(400).json({ error: 'Faltan campos obligatorios' });
    }
    const hash = await bcrypt.hash(password, 10);
    const created = await withSuperAdmin(async (client) => {
      const r = await client.query(
        `INSERT INTO usuarios (tenant_id, nombre, username, email, password_hash, rol, telefono)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         RETURNING id, tenant_id, nombre, username, email, rol, telefono, activo`,
        [tenant_id, nombre, username.trim(), email.trim(), hash, rol || 'TENANT_ADMIN', telefono || null]
      );
      return r.rows[0];
    });
    return res.status(201).json(created);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.put('/admins/:id/password', async (req, res) => {
  try {
    const { newPassword } = req.body;
    const pwd = newPassword && newPassword.length >= 6 ? newPassword : `Acue${Math.floor(1000 + Math.random() * 9000)}*`;
    const hash = await bcrypt.hash(pwd, 10);
    await withSuperAdmin(async (client) => {
      await client.query(`UPDATE usuarios SET password_hash = $1, updated_at = NOW() WHERE id = $2`, [hash, req.params.id]);
    });
    return res.json({ ok: true, password_asignada: pwd });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.put('/admins/:id/toggle', async (req, res) => {
  try {
    const updated = await withSuperAdmin(async (client) => {
      const r = await client.query(
        `UPDATE usuarios SET activo = NOT activo, updated_at = NOW() WHERE id = $1 RETURNING id, activo`,
        [req.params.id]
      );
      return r.rows[0];
    });
    return res.json(updated);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// BACKUPS INDEPENDIENTES POR ACUEDUCTO
// ============================================================================
router.get('/backups', async (req, res) => {
  try {
    const rows = await withSuperAdmin(async (client) => {
      const r = await client.query(`
        SELECT b.*, t.nombre AS tenant_nombre, t.codigo AS tenant_codigo, u.nombre AS creado_por_nombre
        FROM tenant_backups b
        INNER JOIN tenants t ON t.id = b.tenant_id
        LEFT JOIN usuarios u ON u.id = b.creado_por
        ORDER BY b.created_at DESC LIMIT 50
      `);
      return r.rows;
    });
    return res.json(rows);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.post('/backups/:tenantId/download', async (req, res) => {
  try {
    const { nombreArchivo, jsonString } = await generarBackupTenant(Number(req.params.tenantId), req.user.id);
    await logAudit(req, {
      tenantId: Number(req.params.tenantId),
      accion: 'DESCARGAR_BACKUP',
      entidad: 'tenant_backups',
      entidadId: req.params.tenantId,
      resumen: `Generó y descargó backup ${nombreArchivo}`,
    });
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${nombreArchivo}"`);
    return res.send(jsonString);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// AUDITORÍA GLOBAL (SOLO SUPERADMINISTRADOR)
// ============================================================================
router.get('/auditoria', async (req, res) => {
  try {
    const tenantId = req.query.tenant_id ? Number(req.query.tenant_id) : null;
    const accion = (req.query.accion || '').trim();
    const entidad = (req.query.entidad || '').trim();
    const q = (req.query.q || '').trim();

    const rows = await withSuperAdmin(async (client) => {
      const r = await client.query(
        `SELECT a.*, t.codigo AS tenant_codigo, t.nombre AS tenant_nombre
         FROM audit_logs a
         LEFT JOIN tenants t ON t.id = a.tenant_id
         WHERE ($1::int IS NULL OR a.tenant_id = $1)
           AND ($2 = '' OR a.accion = $2)
           AND ($3 = '' OR a.entidad = $3)
           AND ($4 = '' OR a.resumen ILIKE '%' || $4 || '%' OR COALESCE(a.usuario_nombre,'') ILIKE '%' || $4 || '%'
                OR COALESCE(a.accion,'') ILIKE '%' || $4 || '%' OR COALESCE(a.entidad_id,'') = $4)
         ORDER BY a.created_at DESC
         LIMIT 300`,
        [tenantId, accion, entidad, q]
      );
      return r.rows;
    });
    return res.json(rows);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.get('/auditoria/excel', async (req, res) => {
  try {
    const tenantId = req.query.tenant_id ? Number(req.query.tenant_id) : null;
    const rows = await withSuperAdmin(async (client) => {
      const r = await client.query(
        `SELECT a.created_at AS "Fecha", COALESCE(t.codigo, 'GLOBAL') AS "Acueducto",
                a.usuario_nombre AS "Usuario", a.usuario_rol AS "Perfil",
                a.accion AS "Accion", a.entidad AS "Entidad", a.entidad_id AS "ID_Registro",
                a.resumen AS "Detalle", a.ip_address AS "IP"
         FROM audit_logs a
         LEFT JOIN tenants t ON t.id = a.tenant_id
         WHERE ($1::int IS NULL OR a.tenant_id = $1)
         ORDER BY a.created_at DESC LIMIT 2000`,
        [tenantId]
      );
      return r.rows;
    });
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(rows.length > 0 ? rows : [{ Mensaje: 'Sin registros de auditoría' }]);
    XLSX.utils.book_append_sheet(wb, ws, 'AUDITORIA');
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="auditoria_plataforma.xlsx"');
    return res.send(buf);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

export default router;
