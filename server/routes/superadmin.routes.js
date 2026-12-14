import { Router } from 'express';
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import multer from 'multer';
import bcrypt from 'bcryptjs';
import * as XLSX from 'xlsx';
import { withSuperAdmin } from '../db/pool.js';
import { requireAuth, requireSuperAdmin, requirePlatformRoles, PLATFORM_ROLES } from '../middleware/auth.js';
import { generarBackupTenant } from '../services/backupService.js';
import { importarBackupPorro, findPgRestoreBinary } from '../services/porroImportService.js';
import { logAudit } from '../services/auditService.js';
import { ensureRegistroSchema, PRIVATE_REGISTROS_DIR } from './public.routes.js';
import {
  ensureMailAndSecuritySchema,
  getMailConfig,
  encryptSecret,
  sendPlatformEmail,
  createSmtpTransporter,
  buildSmtpErrorHint,
} from '../services/mailService.js';
import { limpiarDatosOperativosTenant } from '../services/tenantResetService.js';

const importDir = path.resolve(process.cwd(), 'backups', 'importar');
fs.mkdirSync(importDir, { recursive: true });

const backupStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    fs.mkdirSync(importDir, { recursive: true });
    cb(null, importDir);
  },
  filename: (_req, file, cb) => {
    const clean = path.basename(file.originalname || 'backup_subido').replace(/[^a-zA-Z0-9._-]/g, '_');
    cb(null, `${Date.now()}_${clean}`);
  },
});

const uploadBackup = multer({
  storage: backupStorage,
  limits: { fileSize: 150 * 1024 * 1024 },
});

const importJobs = new Map();

function saveImportJob(job) {
  importJobs.set(job.id, job);
  if (importJobs.size > 30) {
    const oldestKey = importJobs.keys().next().value;
    if (oldestKey) importJobs.delete(oldestKey);
  }
}

const router = Router();
router.use(requireAuth, requirePlatformRoles(...PLATFORM_ROLES));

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
               (SELECT COUNT(*)::int FROM terceros te WHERE te.tenant_id = t.id) AS total_terceros,
               (SELECT COUNT(*)::int FROM suscripciones s WHERE s.tenant_id = t.id) AS total_suscripciones,
               (SELECT COUNT(*)::int FROM facturas f WHERE f.tenant_id = t.id AND f.estado <> 'ANULADA') AS total_facturas,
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
router.post('/tenants', requirePlatformRoles('SUPERADMIN', 'SUPERADMIN_GESTOR'), async (req, res) => {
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

    await logAudit(req, {
      tenantId: result.id,
      accion: 'CREAR_TENANT',
      entidad: 'tenants',
      entidadId: result.id,
      resumen: `Creó cliente/acueducto ${result.codigo} (${result.nombre})`,
      datosNuevos: { codigo: result.codigo, nombre: result.nombre, plan_saas: result.plan_saas, valor_mensual_saas: result.valor_mensual_saas },
    });

    return res.status(201).json(result);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// Actualizar Cliente (Acueducto) y sus reglas de negocio
router.put('/tenants/:id', requirePlatformRoles('SUPERADMIN', 'SUPERADMIN_GESTOR'), async (req, res) => {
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
    if (updated) {
      await logAudit(req, {
        tenantId: updated.id,
        accion: 'EDITAR_TENANT',
        entidad: 'tenants',
        entidadId: updated.id,
        resumen: `Actualizó cliente ${updated.codigo} (estado: ${updated.estado}, plan: ${updated.plan_saas})`,
      });
    }
    return res.json(updated);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// Limpiar datos operativos de prueba de un acueducto (conserva el tenant, usuarios y auditoría)
router.post('/tenants/:id/limpiar-datos', requireSuperAdmin, async (req, res) => {
  try {
    const confirmCodigo = String(req.body?.confirmacion_codigo || '').trim().toUpperCase();
    const crearEstructuraBasica = Boolean(req.body?.crear_estructura_basica);

    const out = await withSuperAdmin(async (client) => {
      const tRes = await client.query(`SELECT id, codigo, nombre FROM tenants WHERE id = $1`, [req.params.id]);
      if (tRes.rowCount === 0) throw new Error('Acueducto no encontrado');
      const tenant = tRes.rows[0];
      if (!confirmCodigo || confirmCodigo !== String(tenant.codigo).toUpperCase()) {
        throw new Error(`Para confirmar la limpieza, escribe exactamente el código del acueducto (${tenant.codigo}).`);
      }
      const resLimpieza = await limpiarDatosOperativosTenant(client, tenant.id, { crearEstructuraBasica });
      return { tenant, ...resLimpieza };
    });

    await logAudit(req, {
      tenantId: out.tenant.id,
      accion: 'LIMPIAR_BD_TENANT',
      entidad: 'tenants',
      entidadId: out.tenant.id,
      resumen: `Limpió BD operativa de ${out.tenant.codigo} (${out.total_eliminados} registros eliminados; estructura_basica=${crearEstructuraBasica})`,
      datosNuevos: { total_eliminados: out.total_eliminados, estructura_basica: out.estructura_basica },
    });

    return res.json({
      ok: true,
      tenant: out.tenant,
      total_eliminados: out.total_eliminados,
      detalle: out.detalle,
      estructura_basica_creada: Boolean(out.estructura_basica),
    });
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
    await logAudit(req, {
      tenantId: Number(tenant_id),
      accion: 'CREAR_FACTURA_SAAS',
      entidad: 'saas_facturas',
      entidadId: created.id,
      resumen: `Creó factura SaaS ${created.numero_factura} por $${created.valor} (${created.periodo_label})`,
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
    await logAudit(req, {
      accion: 'GENERAR_FACTURACION_SAAS_MASIVA',
      entidad: 'saas_facturas',
      resumen: `Generó ${generadas.length} facturas SaaS masivas para período ${periodo_label}`,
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
    if (updated) {
      await logAudit(req, {
        tenantId: updated.tenant_id,
        accion: 'REGISTRAR_PAGO_SAAS',
        entidad: 'saas_facturas',
        entidadId: updated.id,
        resumen: `Registró pago de factura SaaS ${updated.numero_factura} (Ref: ${updated.referencia_pago})`,
      });
    }
    return res.json(updated);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// Limpiar datos operativos de prueba de un acueducto (conserva el tenant, usuarios y auditoría)
router.post('/tenants/:id/limpiar-datos', requireSuperAdmin, async (req, res) => {
  try {
    const confirmCodigo = String(req.body?.confirmacion_codigo || '').trim().toUpperCase();
    const crearEstructuraBasica = Boolean(req.body?.crear_estructura_basica);

    const out = await withSuperAdmin(async (client) => {
      const tRes = await client.query(`SELECT id, codigo, nombre FROM tenants WHERE id = $1`, [req.params.id]);
      if (tRes.rowCount === 0) throw new Error('Acueducto no encontrado');
      const tenant = tRes.rows[0];
      if (!confirmCodigo || confirmCodigo !== String(tenant.codigo).toUpperCase()) {
        throw new Error(`Para confirmar la limpieza, escribe exactamente el código del acueducto (${tenant.codigo}).`);
      }
      const resLimpieza = await limpiarDatosOperativosTenant(client, tenant.id, { crearEstructuraBasica });
      return { tenant, ...resLimpieza };
    });

    await logAudit(req, {
      tenantId: out.tenant.id,
      accion: 'LIMPIAR_BD_TENANT',
      entidad: 'tenants',
      entidadId: out.tenant.id,
      resumen: `Limpió BD operativa de ${out.tenant.codigo} (${out.total_eliminados} registros eliminados; estructura_basica=${crearEstructuraBasica})`,
      datosNuevos: { total_eliminados: out.total_eliminados, estructura_basica: out.estructura_basica },
    });

    return res.json({
      ok: true,
      tenant: out.tenant,
      total_eliminados: out.total_eliminados,
      detalle: out.detalle,
      estructura_basica_creada: Boolean(out.estructura_basica),
    });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// NOTIFICACIONES DE PLATAFORMA A ACUEDUCTOS (SUPERADMIN, GESTOR, FACTURACIÓN)
// ============================================================================
async function enviarYRegistrarNotificacion(client, req, { tenant_id, tipo, canal, asunto, mensaje }) {
  const targetTenantId = tenant_id ? Number(tenant_id) : null;
  const tenantsRes = targetTenantId
    ? await client.query(`SELECT id, codigo, nombre, email, whatsapp, telefono FROM tenants WHERE id = $1`, [targetTenantId])
    : await client.query(`SELECT id, codigo, nombre, email, whatsapp, telefono FROM tenants WHERE estado = 'ACTIVO' ORDER BY id ASC`);

  if (tenantsRes.rows.length === 0) {
    throw new Error('No hay acueductos destinatarios');
  }

  const tenantIds = tenantsRes.rows.map((t) => t.id);
  const adminsRes = await client.query(
    `SELECT tenant_id, email FROM usuarios WHERE tenant_id = ANY($1::int[]) AND rol = 'TENANT_ADMIN' AND activo = TRUE`,
    [tenantIds]
  );

  const emailsSet = new Set();
  for (const t of tenantsRes.rows) {
    if (t.email && t.email.includes('@')) emailsSet.add(t.email.trim());
  }
  for (const a of adminsRes.rows) {
    if (a.email && a.email.includes('@')) emailsSet.add(a.email.trim());
  }
  const emailList = Array.from(emailsSet);

  let estadoEnvio = 'REGISTRADA';
  if (emailList.length > 0 && (canal || 'PLATAFORMA_EMAIL').includes('EMAIL')) {
    try {
      await sendPlatformEmail(client, {
        bcc: emailList.join(', '),
        subject: `[MiServiciosPúblicos] ${asunto}`,
        text: mensaje,
      });
      estadoEnvio = 'ENVIADA_EMAIL';
    } catch (mailErr) {
      console.error('[SMTP SaaS Notif Error]', mailErr.message);
      estadoEnvio = 'ERROR_EMAIL';
    }
  }

  const destinatarios = emailList.length > 0
    ? emailList.join(', ')
    : tenantsRes.rows.map((t) => t.codigo).join(', ');

  const ins = await client.query(
    `INSERT INTO saas_notificaciones (tenant_id, tipo, canal, asunto, mensaje, destinatarios, estado_envio, enviado_por)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING *`,
    [targetTenantId, tipo || 'GENERAL', canal || 'PLATAFORMA_EMAIL', asunto.trim(), mensaje.trim(), destinatarios, estadoEnvio, req.user.id]
  );

  const whatsappLinks = tenantsRes.rows
    .map((t) => {
      const rawPhone = String(t.whatsapp || t.telefono || '').replace(/\D/g, '');
      if (rawPhone.length < 7) return null;
      const phone = rawPhone.startsWith('57') ? rawPhone : `57${rawPhone}`;
      const text = encodeURIComponent(`*MiServiciosPúblicos*\n*${asunto.trim()}*\n\n${mensaje.trim()}`);
      return { tenant_id: t.id, codigo: t.codigo, nombre: t.nombre, url: `https://wa.me/${phone}?text=${text}` };
    })
    .filter(Boolean);

  return { notif: ins.rows[0], whatsapp_links: whatsappLinks };
}

router.get('/notificaciones', async (req, res) => {
  try {
    const rows = await withSuperAdmin(async (client) => {
      const r = await client.query(`
        SELECT n.*, t.codigo AS tenant_codigo, t.nombre AS tenant_nombre, t.whatsapp AS tenant_whatsapp,
               u.nombre AS enviado_por_nombre, u.rol AS enviado_por_rol
        FROM saas_notificaciones n
        LEFT JOIN tenants t ON t.id = n.tenant_id
        LEFT JOIN usuarios u ON u.id = n.enviado_por
        ORDER BY n.created_at DESC
        LIMIT 100
      `);
      return r.rows;
    });
    return res.json(rows);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.post('/notificaciones', async (req, res) => {
  try {
    const { tenant_id, tipo, canal, asunto, mensaje } = req.body;
    if (!asunto || !mensaje) {
      return res.status(400).json({ error: 'Asunto y mensaje son obligatorios' });
    }
    const result = await withSuperAdmin((client) =>
      enviarYRegistrarNotificacion(client, req, { tenant_id, tipo, canal, asunto, mensaje })
    );
    await logAudit(req, {
      tenantId: tenant_id ? Number(tenant_id) : null,
      accion: 'ENVIAR_NOTIFICACION_SAAS',
      entidad: 'saas_notificaciones',
      entidadId: result.notif.id,
      resumen: `Envió notificación "${result.notif.asunto}" (${result.notif.estado_envio}) a ${tenant_id ? `tenant #${tenant_id}` : 'todos los acueductos'}`,
    });
    return res.status(201).json({ ...result.notif, whatsapp_links: result.whatsapp_links });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.post('/saas-facturas/:id/notificar', async (req, res) => {
  try {
    const result = await withSuperAdmin(async (client) => {
      const fRes = await client.query(
        `SELECT sf.*, t.codigo AS tenant_codigo, t.nombre AS tenant_nombre
         FROM saas_facturas sf
         INNER JOIN tenants t ON t.id = sf.tenant_id
         WHERE sf.id = $1`,
        [req.params.id]
      );
      if (fRes.rows.length === 0) throw new Error('Factura SaaS no encontrada');
      const f = fRes.rows[0];
      const asunto = `Recordatorio de Factura Plataforma ${f.numero_factura} (${f.periodo_label})`;
      const mensaje = `Estimado(a) administrador(a) de ${f.tenant_nombre}, le recordamos que la factura ${f.numero_factura} correspondiente a "${f.periodo_label}" por valor de $${Math.round(Number(f.valor)).toLocaleString('es-CO')} tiene vencimiento ${String(f.fecha_vencimiento).slice(0, 10)} (Estado actual: ${f.estado}).`;
      return enviarYRegistrarNotificacion(client, req, {
        tenant_id: f.tenant_id,
        tipo: 'COBRO_SAAS',
        canal: 'PLATAFORMA_EMAIL',
        asunto,
        mensaje,
      });
    });
    await logAudit(req, {
      tenantId: result.notif.tenant_id,
      accion: 'NOTIFICAR_FACTURA_SAAS',
      entidad: 'saas_notificaciones',
      entidadId: result.notif.id,
      resumen: `Notificó cobro factura SaaS: ${result.notif.asunto}`,
    });
    return res.status(201).json({ ...result.notif, whatsapp_links: result.whatsapp_links });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// EQUIPO INTERNO Y PERFILES PROPIOS DEL SUPERADMINISTRADOR (SOLO SUPERADMIN)
// ============================================================================
router.get('/staff', requireSuperAdmin, async (req, res) => {
  try {
    const rows = await withSuperAdmin(async (client) => {
      const r = await client.query(
        `SELECT id, nombre, username, email, rol, telefono, activo, ultimo_acceso, created_at
         FROM usuarios
         WHERE tenant_id IS NULL AND rol = ANY($1::text[])
         ORDER BY id ASC`,
        [PLATFORM_ROLES]
      );
      return r.rows;
    });
    return res.json(rows);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.post('/staff', requireSuperAdmin, async (req, res) => {
  try {
    const { nombre, username, email, password, rol, telefono } = req.body;
    if (!PLATFORM_ROLES.includes(rol)) {
      return res.status(400).json({ error: 'Perfil de plataforma no permitido' });
    }
    if (!nombre || !username || !email) {
      return res.status(400).json({ error: 'Nombre, usuario y correo son obligatorios' });
    }
    if (password && password.length < 6) {
      return res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres' });
    }
    const pwd = password && password.length >= 6 ? password : `Plat${Math.floor(1000 + Math.random() * 9000)}*`;
    const hash = await bcrypt.hash(pwd, 10);
    const created = await withSuperAdmin(async (client) => {
      const r = await client.query(
        `INSERT INTO usuarios (tenant_id, nombre, username, email, password_hash, rol, telefono)
         VALUES (NULL, $1, $2, $3, $4, $5, $6)
         RETURNING id, nombre, username, email, rol, telefono, activo, created_at`,
        [nombre.trim(), username.trim(), email.trim(), hash, rol, telefono || null]
      );
      return r.rows[0];
    });
    await logAudit(req, {
      accion: 'CREAR_USUARIO_PLATAFORMA',
      entidad: 'usuarios',
      entidadId: created.id,
      resumen: `Superadmin creó usuario de plataforma ${created.username} (${created.nombre}) con perfil ${created.rol}`,
      datosNuevos: created,
    });
    return res.status(201).json({ ...created, password_inicial: pwd });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.put('/staff/:id', requireSuperAdmin, async (req, res) => {
  try {
    const { nombre, email, rol, telefono, activo } = req.body;
    if (rol && !PLATFORM_ROLES.includes(rol)) {
      return res.status(400).json({ error: 'Perfil de plataforma no permitido' });
    }
    const targetId = Number(req.params.id);
    const { before, after } = await withSuperAdmin(async (client) => {
      const cur = await client.query(
        `SELECT id, nombre, username, email, rol, telefono, activo
         FROM usuarios
         WHERE id = $1 AND tenant_id IS NULL AND rol = ANY($2::text[])`,
        [targetId, PLATFORM_ROLES]
      );
      if (cur.rows.length === 0) throw new Error('Usuario de plataforma no encontrado');
      const current = cur.rows[0];

      if (targetId === Number(req.user.id)) {
        if (activo === false) throw new Error('No puedes desactivar tu propio usuario');
        if (rol && rol !== 'SUPERADMIN') throw new Error('No puedes degradar tu propio perfil de SUPERADMIN');
      }

      const nextRol = rol || current.rol;
      const nextActivo = typeof activo === 'boolean' ? activo : current.activo;
      if (current.rol === 'SUPERADMIN' && (nextRol !== 'SUPERADMIN' || !nextActivo)) {
        const others = await client.query(
          `SELECT COUNT(*)::int AS c FROM usuarios
           WHERE tenant_id IS NULL AND rol = 'SUPERADMIN' AND activo = TRUE AND id <> $1`,
          [targetId]
        );
        if (others.rows[0].c === 0) {
          throw new Error('Debe permanecer al menos un Superadministrador activo en la plataforma');
        }
      }

      const upd = await client.query(
        `UPDATE usuarios
         SET nombre = COALESCE($1, nombre),
             email = COALESCE($2, email),
             rol = COALESCE($3, rol),
             telefono = COALESCE($4, telefono),
             activo = COALESCE($5, activo),
             updated_at = NOW()
         WHERE id = $6 AND tenant_id IS NULL
         RETURNING id, nombre, username, email, rol, telefono, activo`,
        [nombre ?? null, email ?? null, rol ?? null, telefono ?? null, typeof activo === 'boolean' ? activo : null, targetId]
      );
      return { before: current, after: upd.rows[0] };
    });

    await logAudit(req, {
      accion: 'EDITAR_USUARIO_PLATAFORMA',
      entidad: 'usuarios',
      entidadId: after.id,
      resumen: `Superadmin actualizó usuario de plataforma ${after.username} (perfil: ${before.rol} -> ${after.rol}, activo: ${before.activo} -> ${after.activo})`,
      datosAnteriores: before,
      datosNuevos: after,
    });
    return res.json(after);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.put('/staff/:id/password', requireSuperAdmin, async (req, res) => {
  try {
    const { newPassword } = req.body;
    if (newPassword && newPassword.length < 6) {
      return res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres' });
    }
    const pwd = newPassword && newPassword.length >= 6 ? newPassword : `Plat${Math.floor(1000 + Math.random() * 9000)}*`;
    const hash = await bcrypt.hash(pwd, 10);
    const target = await withSuperAdmin(async (client) => {
      const r = await client.query(
        `UPDATE usuarios SET password_hash = $1, password_updated_at = NOW(), debe_cambiar_clave = FALSE, updated_at = NOW()
         WHERE id = $2 AND tenant_id IS NULL AND rol = ANY($3::text[])
         RETURNING id, username, nombre`,
        [hash, req.params.id, PLATFORM_ROLES]
      );
      if (r.rows.length === 0) throw new Error('Usuario de plataforma no encontrado');
      return r.rows[0];
    });
    await logAudit(req, {
      accion: 'RESETEAR_CLAVE_PLATAFORMA',
      entidad: 'usuarios',
      entidadId: target.id,
      resumen: `Superadmin cambió/reseteó contraseña del usuario de plataforma ${target.username}`,
    });
    return res.json({ ok: true, password_asignada: pwd });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// USUARIOS ADMINISTRADORES DE CADA ACUEDUCTO (SOLO TENANT_ADMIN; MÚLTIPLES POR TENANT)
// ============================================================================
router.get('/admins', requireSuperAdmin, async (req, res) => {
  try {
    const rows = await withSuperAdmin(async (client) => {
      const r = await client.query(`
        SELECT u.id, u.tenant_id, u.nombre, u.username, u.email, u.rol, u.telefono, u.activo, u.ultimo_acceso,
               t.nombre AS tenant_nombre, t.codigo AS tenant_codigo
        FROM usuarios u
        LEFT JOIN tenants t ON t.id = u.tenant_id
        WHERE u.rol = 'TENANT_ADMIN'
        ORDER BY t.nombre ASC, u.id ASC
      `);
      return r.rows;
    });
    return res.json(rows);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.post('/admins', requireSuperAdmin, async (req, res) => {
  try {
    const { tenant_id, nombre, username, email, password, telefono } = req.body;
    if (!tenant_id || !username || !email || !password) {
      return res.status(400).json({ error: 'Faltan campos obligatorios' });
    }
    const hash = await bcrypt.hash(password, 10);
    const created = await withSuperAdmin(async (client) => {
      const r = await client.query(
        `INSERT INTO usuarios (tenant_id, nombre, username, email, password_hash, rol, telefono)
         VALUES ($1,$2,$3,$4,$5,'TENANT_ADMIN',$6)
         RETURNING id, tenant_id, nombre, username, email, rol, telefono, activo`,
        [tenant_id, (nombre || username).trim(), username.trim(), email.trim(), hash, telefono || null]
      );
      return r.rows[0];
    });
    await logAudit(req, {
      tenantId: Number(tenant_id),
      accion: 'CREAR_ADMIN_TENANT',
      entidad: 'usuarios',
      entidadId: created.id,
      resumen: `Superadmin creó administrador ${created.username} (${created.nombre}) para tenant #${tenant_id}`,
      datosNuevos: created,
    });
    return res.status(201).json(created);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.put('/admins/:id/password', requireSuperAdmin, async (req, res) => {
  try {
    const { newPassword } = req.body;
    const pwd = newPassword && newPassword.length >= 6 ? newPassword : `Acue${Math.floor(1000 + Math.random() * 9000)}*`;
    const hash = await bcrypt.hash(pwd, 10);
    const target = await withSuperAdmin(async (client) => {
      const r = await client.query(
        `UPDATE usuarios SET password_hash = $1, password_updated_at = NOW(), debe_cambiar_clave = FALSE, updated_at = NOW()
         WHERE id = $2 AND rol = 'TENANT_ADMIN'
         RETURNING id, tenant_id, username, nombre`,
        [hash, req.params.id]
      );
      if (r.rows.length === 0) throw new Error('Administrador de acueducto no encontrado');
      return r.rows[0];
    });
    await logAudit(req, {
      tenantId: target.tenant_id,
      accion: 'RESETEAR_CLAVE_ADMIN',
      entidad: 'usuarios',
      entidadId: target.id,
      resumen: `Superadmin cambió/reseteó contraseña del administrador ${target.username}`,
    });
    return res.json({ ok: true, password_asignada: pwd });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.put('/admins/:id/toggle', requireSuperAdmin, async (req, res) => {
  try {
    const updated = await withSuperAdmin(async (client) => {
      const r = await client.query(
        `UPDATE usuarios SET activo = NOT activo, updated_at = NOW()
         WHERE id = $1 AND rol = 'TENANT_ADMIN'
         RETURNING id, tenant_id, username, activo`,
        [req.params.id]
      );
      if (r.rows.length === 0) throw new Error('Administrador de acueducto no encontrado');
      return r.rows[0];
    });
    await logAudit(req, {
      tenantId: updated.tenant_id,
      accion: 'TOGGLE_ADMIN_TENANT',
      entidad: 'usuarios',
      entidadId: updated.id,
      resumen: `Superadmin ${updated.activo ? 'activó' : 'desactivó'} al administrador ${updated.username}`,
      datosNuevos: { activo: updated.activo },
    });
    return res.json(updated);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// Limpiar datos operativos de prueba de un acueducto (conserva el tenant, usuarios y auditoría)
router.post('/tenants/:id/limpiar-datos', requireSuperAdmin, async (req, res) => {
  try {
    const confirmCodigo = String(req.body?.confirmacion_codigo || '').trim().toUpperCase();
    const crearEstructuraBasica = Boolean(req.body?.crear_estructura_basica);

    const out = await withSuperAdmin(async (client) => {
      const tRes = await client.query(`SELECT id, codigo, nombre FROM tenants WHERE id = $1`, [req.params.id]);
      if (tRes.rowCount === 0) throw new Error('Acueducto no encontrado');
      const tenant = tRes.rows[0];
      if (!confirmCodigo || confirmCodigo !== String(tenant.codigo).toUpperCase()) {
        throw new Error(`Para confirmar la limpieza, escribe exactamente el código del acueducto (${tenant.codigo}).`);
      }
      const resLimpieza = await limpiarDatosOperativosTenant(client, tenant.id, { crearEstructuraBasica });
      return { tenant, ...resLimpieza };
    });

    await logAudit(req, {
      tenantId: out.tenant.id,
      accion: 'LIMPIAR_BD_TENANT',
      entidad: 'tenants',
      entidadId: out.tenant.id,
      resumen: `Limpió BD operativa de ${out.tenant.codigo} (${out.total_eliminados} registros eliminados; estructura_basica=${crearEstructuraBasica})`,
      datosNuevos: { total_eliminados: out.total_eliminados, estructura_basica: out.estructura_basica },
    });

    return res.json({
      ok: true,
      tenant: out.tenant,
      total_eliminados: out.total_eliminados,
      detalle: out.detalle,
      estructura_basica_creada: Boolean(out.estructura_basica),
    });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// BACKUPS INDEPENDIENTES POR ACUEDUCTO + IMPORTACIÓN HISTÓRICA WEB
// ============================================================================
router.get('/backups/archivos-servidor', requireSuperAdmin, (_req, res) => {
  try {
    fs.mkdirSync(importDir, { recursive: true });
    const entries = fs.readdirSync(importDir)
      .filter((name) => name !== 'README.txt' && !name.startsWith('.'))
      .map((name) => {
        const st = fs.statSync(path.join(importDir, name));
        return st.isFile()
          ? { nombre: name, tamano_bytes: st.size, modificado: st.mtime.toISOString() }
          : null;
      })
      .filter(Boolean)
      .sort((a, b) => b.modificado.localeCompare(a.modificado));

    const pgBin = findPgRestoreBinary();
    const pgCheck = spawnSync(pgBin, ['--version'], { stdio: 'ignore' });
    const pg_restore_disponible = pgCheck.status === 0;

    return res.json({ directorio: 'backups/importar', pg_restore_disponible, archivos: entries });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.post('/backups/migrar-esquema', requireSuperAdmin, async (req, res) => {
  try {
    const schemaPath = path.resolve(process.cwd(), 'server', 'db', 'schema.sql');
    const sql = fs.readFileSync(schemaPath, 'utf8');
    await withSuperAdmin(async (client) => {
      await client.query(sql);
    });
    await logAudit(req, {
      accion: 'APLICAR_MIGRACION_BD',
      entidad: 'schema',
      resumen: `Superadmin ${req.user.username} ejecutó migración de estructura de base de datos desde la web`,
    });
    return res.json({ ok: true, message: 'Estructura e índices de base de datos actualizados correctamente.' });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.post('/backups/importar', requireSuperAdmin, uploadBackup.single('archivo'), async (req, res) => {
  try {
    const {
      tenant_codigo,
      server_file,
      admin_nombre,
      admin_username,
      admin_email,
      admin_password,
    } = req.body;

    if (!tenant_codigo || !String(tenant_codigo).trim()) {
      return res.status(400).json({ error: 'Debe indicar el código del acueducto destino (ej. SANJORGE, RIOFRIO o uno nuevo).' });
    }

    let filePath = null;
    let archivoNombre = '';
    if (req.file) {
      filePath = req.file.path;
      archivoNombre = req.file.originalname || req.file.filename;
    } else if (server_file) {
      const safeName = path.basename(String(server_file));
      const candidate = path.join(importDir, safeName);
      if (!fs.existsSync(candidate)) {
        return res.status(404).json({ error: `No se encontró "${safeName}" dentro de backups/importar/` });
      }
      filePath = candidate;
      archivoNombre = safeName;
    } else {
      return res.status(400).json({ error: 'Debe subir un archivo de backup o seleccionar uno del servidor.' });
    }

    const jobId = `imp_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    const codigoNorm = String(tenant_codigo).trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    const job = {
      id: jobId,
      tenant_codigo: codigoNorm,
      archivo: archivoNombre,
      status: 'RUNNING',
      fase: 'Iniciando lectura del respaldo...',
      progreso: 5,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      resumen: null,
      error: null,
    };
    saveImportJob(job);

    const adminPayload = admin_username && admin_email && admin_password
      ? { admin_nombre, admin_username, admin_email, admin_password }
      : null;

    setImmediate(async () => {
      try {
        const resumen = await importarBackupPorro(filePath, codigoNorm, {
          usuarioId: req.user.id,
          usuario: req.user.username || req.user.nombre || 'Superadmin Web',
          admin: adminPayload,
          onProgress: (fase, progreso) => {
            job.fase = fase;
            job.progreso = progreso;
          },
        });
        job.status = 'DONE';
        job.fase = 'Importación completada exitosamente';
        job.progreso = 100;
        job.finishedAt = new Date().toISOString();
        job.resumen = resumen;
      } catch (err) {
        job.status = 'ERROR';
        job.fase = 'Error durante la importación';
        job.error = err.message;
        job.finishedAt = new Date().toISOString();
      }
    });

    return res.status(202).json(job);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.get('/backups/importar/:jobId', requireSuperAdmin, (req, res) => {
  const job = importJobs.get(req.params.jobId);
  if (!job) {
    return res.status(404).json({ error: 'Trabajo de importación no encontrado o expirado' });
  }
  return res.json(job);
});

router.get('/backups', requireSuperAdmin, async (req, res) => {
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

router.post('/backups/:tenantId/download', requireSuperAdmin, async (req, res) => {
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
router.get('/auditoria', requireSuperAdmin, async (req, res) => {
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

router.get('/auditoria/excel', requireSuperAdmin, async (req, res) => {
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

// ============================================================================
// SOLICITUDES DE REGISTRO / PLAN GRATIS 30 DÍAS CON EVIDENCIAS
// ============================================================================
router.get('/solicitudes-trial', requirePlatformRoles('SUPERADMIN', 'SUPERADMIN_GESTOR'), async (_req, res) => {
  try {
    const data = await withSuperAdmin(async (client) => {
      await ensureRegistroSchema(client);
      const r = await client.query(`
        SELECT s.id, s.codigo_seguimiento, s.nombre_acueducto, s.nit, s.codigo_sugerido,
               s.tipo_entidad, s.departamento, s.municipio, s.direccion,
               s.representante_nombre, s.representante_documento, s.email, s.telefono, s.whatsapp,
               s.admin_username, s.suscriptores_estimados, s.servicios, s.evidencias,
               s.observaciones, s.estado, s.motivo_rechazo, s.tenant_id, s.revisado_por,
               s.fecha_revision, s.created_at, s.updated_at,
               t.codigo AS tenant_codigo, t.nombre AS tenant_nombre, t.plan_saas AS tenant_plan,
               u.nombre AS revisado_por_nombre
        FROM solicitudes_registro_acueducto s
        LEFT JOIN tenants t ON t.id = s.tenant_id
        LEFT JOIN usuarios u ON u.id = s.revisado_por
        ORDER BY CASE WHEN s.estado = 'PENDIENTE' THEN 0 ELSE 1 END, s.created_at DESC
      `);
      const resumen = {
        total: r.rows.length,
        pendientes: r.rows.filter((x) => x.estado === 'PENDIENTE').length,
        aprobadas: r.rows.filter((x) => x.estado === 'APROBADA').length,
        rechazadas: r.rows.filter((x) => x.estado === 'RECHAZADA').length,
      };
      return { resumen, solicitudes: r.rows };
    });
    return res.json(data);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.get('/solicitudes-trial/:id/evidencia/:filename', requirePlatformRoles('SUPERADMIN', 'SUPERADMIN_GESTOR'), async (req, res) => {
  try {
    const safeName = path.basename(req.params.filename || '');
    const sol = await withSuperAdmin(async (client) => {
      await ensureRegistroSchema(client);
      const r = await client.query(`SELECT id, evidencias FROM solicitudes_registro_acueducto WHERE id = $1`, [req.params.id]);
      return r.rows[0] || null;
    });
    if (!sol) return res.status(404).json({ error: 'Solicitud no encontrada' });

    const evidencias = Array.isArray(sol.evidencias) ? sol.evidencias : [];
    const found = evidencias.find((ev) => ev.filename === safeName);
    if (!found) return res.status(404).json({ error: 'Evidencia no registrada en esta solicitud' });

    const filePath = path.join(PRIVATE_REGISTROS_DIR, safeName);
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'Archivo de evidencia no encontrado en almacenamiento' });
    }
    if (found.mime_type) res.setHeader('Content-Type', found.mime_type);
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(found.original_name || safeName)}"`);
    return res.sendFile(filePath);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.post('/solicitudes-trial/:id/aprobar', requirePlatformRoles('SUPERADMIN', 'SUPERADMIN_GESTOR'), async (req, res) => {
  try {
    const diasTrial = Math.min(90, Math.max(1, Number(req.body?.dias_trial || 30)));
    const codigoCustom = (req.body?.codigo_tenant || '').trim();
    const obsAprobacion = (req.body?.observaciones_aprobacion || '').trim();

    const result = await withSuperAdmin(async (client) => {
      await ensureRegistroSchema(client);

      const sRes = await client.query(`SELECT * FROM solicitudes_registro_acueducto WHERE id = $1 FOR UPDATE`, [req.params.id]);
      if (sRes.rowCount === 0) throw new Error('Solicitud no encontrada');
      const sol = sRes.rows[0];
      if (sol.estado !== 'PENDIENTE') {
        throw new Error(`La solicitud ${sol.codigo_seguimiento} ya fue procesada (${sol.estado}).`);
      }

      const dupUser = await client.query(
        `SELECT id FROM usuarios WHERE LOWER(username) = LOWER($1) OR LOWER(email) = LOWER($2) LIMIT 1`,
        [sol.admin_username, sol.email]
      );
      if (dupUser.rowCount > 0) {
        throw new Error(`El usuario ${sol.admin_username} o correo ${sol.email} ya existe en la plataforma.`);
      }

      let baseCode = (codigoCustom || sol.codigo_sugerido || 'ACUEDUCTO')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase()
        .replace(/[^A-Z0-9_]/g, '_')
        .slice(0, 28) || 'ACUEDUCTO';

      let codigoFinal = baseCode;
      for (let i = 1; i <= 20; i += 1) {
        const chk = await client.query(`SELECT id FROM tenants WHERE codigo = $1 LIMIT 1`, [codigoFinal]);
        if (chk.rowCount === 0) break;
        codigoFinal = `${baseCode.slice(0, 22)}_${i}`;
      }

      const now = new Date();
      const trialFin = new Date(now.getTime() + diasTrial * 24 * 60 * 60 * 1000);
      const serviciosActivos = Array.isArray(sol.servicios) && sol.servicios.length > 0 ? sol.servicios : ['ACUEDUCTO'];

      const configTrial = {
        trial_activo: true,
        trial_dias: diasTrial,
        trial_inicio: now.toISOString().slice(0, 10),
        trial_fin: trialFin.toISOString().slice(0, 10),
        codigo_solicitud: sol.codigo_seguimiento,
        usa_estratos: true,
        servicios_activos: serviciosActivos,
        tipo_impresora: '80MM_GENERICA',
        tipo_codigo_barras: 'LOCAL',
        convenio_banco: '',
        cuentas_bancarias: '',
        mensaje_factura_default: 'Gracias por su pago oportuno.',
        cobra_limpieza_medidor: false,
        valor_limpieza_medidor: 0,
        pago_electronico_activo: false,
        pasarela_url: '',
        whatsapp_notificaciones: false,
        email_notificaciones: false,
        iot_habilitado: true,
        iot_api_key: '',
        consecutivo_factura_actual: 1000,
        consecutivo_recaudo_actual: 100,
      };

      const tRes = await client.query(
        `INSERT INTO tenants (
          codigo, nombre, nit, tipo_entidad, departamento, municipio, direccion,
          telefono, whatsapp, email, estado, plan_saas, valor_mensual_saas, dia_facturacion_saas, configuracion
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'ACTIVO','TRIAL_30_DIAS',0,1,$11::jsonb)
        RETURNING *`,
        [
          codigoFinal,
          sol.nombre_acueducto,
          sol.nit,
          sol.tipo_entidad || 'ACUEDUCTO_RURAL',
          sol.departamento || '',
          sol.municipio || '',
          sol.direccion || '',
          sol.telefono || '',
          sol.whatsapp || sol.telefono || '',
          sol.email || '',
          JSON.stringify(configTrial),
        ]
      );
      const tenant = tRes.rows[0];

      // 1. Ciclo inicial
      const cicloRes = await client.query(
        `INSERT INTO ciclos (tenant_id, nombre, frecuencia_meses, dia_inicio, dia_fin, dias_lectura, dias_vencimiento, dias_suspension, estado)
         VALUES ($1, 'Ciclo Único', 1, 1, 15, 15, 25, 35, 'ACTIVO') RETURNING *`,
        [tenant.id]
      );
      const ciclo = cicloRes.rows[0];

      // 2. Período #1 activo del mes en curso
      const year = now.getFullYear();
      const month = now.getMonth();
      const fIni = new Date(year, month, 1).toISOString().slice(0, 10);
      const fFin = new Date(year, month + 1, 0).toISOString().slice(0, 10);
      const fVenc = new Date(year, month, 25).toISOString().slice(0, 10);
      const fSusp = new Date(year, month + 1, 5).toISOString().slice(0, 10);
      const mesNombre = now.toLocaleDateString('es-CO', { month: 'long', year: 'numeric' });

      await client.query(
        `INSERT INTO periodos (tenant_id, ciclo_id, numero_periodo, nombre, fecha_inicial, fecha_final, fecha_vencimiento, fecha_suspension, estado)
         VALUES ($1, $2, 1, $3, $4, $5, $6, $7, 'ACTIVO')`,
        [tenant.id, ciclo.id, `Período 1 (${mesNombre})`, fIni, fFin, fVenc, fSusp]
      );

      // 3. Conceptos base y tramos iniciales
      const cBasica = await client.query(
        `INSERT INTO conceptos (tenant_id, codigo, nombre, servicio, tipo_calculo, operacion, usa_estrato, valor_fijo, orden_impresion, activo)
         VALUES ($1, 'TARIFA_BASICA', 'Tarifa Básica Acueducto', 'ACUEDUCTO', 'FIJO', 'SUMA', FALSE, 12000, 10, TRUE)
         RETURNING id`,
        [tenant.id]
      );
      const cConsumo = await client.query(
        `INSERT INTO conceptos (tenant_id, codigo, nombre, servicio, tipo_calculo, operacion, usa_estrato, valor_fijo, orden_impresion, activo)
         VALUES ($1, 'CONSUMO_AGUA', 'Consumo de Agua por Tramos', 'ACUEDUCTO', 'CONSUMO_TRAMOS', 'SUMA', FALSE, 0, 20, TRUE)
         RETURNING id`,
        [tenant.id]
      );

      await client.query(
        `INSERT INTO concepto_rangos (tenant_id, concepto_id, estrato, rango_desde, rango_hasta, valor_unitario, valor_fijo, etiqueta)
         VALUES
           ($1, $2, NULL, 0, 20, 800, 0, 'Consumo Básico 0-20 m3'),
           ($1, $2, NULL, 21, 999999, 1500, 0, 'Consumo Adicional >20 m3')`,
        [tenant.id, cConsumo.rows[0].id]
      );

      // 4. Plan de liquidación base
      const liqRes = await client.query(
        `INSERT INTO liquidaciones (tenant_id, nombre, descripcion, tipo_uso, activa)
         VALUES ($1, 'Tarifa Residencial General', 'Plan inicial automático (editable en Configuración > Tarifas)', 'RESIDENCIAL', TRUE)
         RETURNING id`,
        [tenant.id]
      );
      await client.query(
        `INSERT INTO liquidacion_conceptos (tenant_id, liquidacion_id, concepto_id, orden, obligatorio)
         VALUES ($1, $2, $3, 1, TRUE), ($1, $2, $4, 2, TRUE)`,
        [tenant.id, liqRes.rows[0].id, cBasica.rows[0].id, cConsumo.rows[0].id]
      );

      // 5. Usuario Administrador del acueducto
      await client.query(
        `INSERT INTO usuarios (tenant_id, nombre, username, email, password_hash, rol, telefono, activo)
         VALUES ($1, $2, $3, $4, $5, 'TENANT_ADMIN', $6, TRUE)`,
        [tenant.id, sol.representante_nombre, sol.admin_username, sol.email, sol.admin_password_hash, sol.telefono]
      );

      const updSol = await client.query(
        `UPDATE solicitudes_registro_acueducto
         SET estado = 'APROBADA',
             tenant_id = $1,
             revisado_por = $2,
             fecha_revision = NOW(),
             motivo_rechazo = NULL,
             observaciones = CASE WHEN $3 <> '' THEN COALESCE(observaciones || E'\\n', '') || 'Aprobación: ' || $3 ELSE observaciones END,
             updated_at = NOW()
         WHERE id = $4
         RETURNING id, codigo_seguimiento, estado, tenant_id`,
        [tenant.id, req.user.id, obsAprobacion, sol.id]
      );

      return {
        solicitud: updSol.rows[0],
        tenant,
        admin_username: sol.admin_username,
        trial_fin: configTrial.trial_fin,
        dias_trial: diasTrial,
      };
    });

    await logAudit(req, {
      tenantId: result.tenant.id,
      accion: 'APROBAR_TRIAL_ACUEDUCTO',
      entidad: 'solicitudes_registro_acueducto',
      entidadId: result.solicitud.id,
      resumen: `Aprobó Plan Gratis ${result.dias_trial} días para ${result.tenant.nombre} (${result.tenant.codigo}, admin: ${result.admin_username})`,
      datosNuevos: { tenant_id: result.tenant.id, codigo: result.tenant.codigo, trial_fin: result.trial_fin },
    });

    let emailNotifEnviado = false;
    if (result.tenant?.email && result.tenant.email.includes('@')) {
      try {
        await withSuperAdmin(async (c2) => {
          await sendPlatformEmail(c2, {
            to: result.tenant.email,
            subject: `[MiServiciosPúblicos] ¡Plan Gratis ${result.dias_trial} días aprobado para ${result.tenant.nombre}!`,
            text: [
              `Hola,`,
              ``,
              `Nos alegra confirmar que la solicitud para el acueducto "${result.tenant.nombre}" (Código: ${result.tenant.codigo}) fue APROBADA.`,
              `Tu Plan Gratis de ${result.dias_trial} días con todas las funciones habilitadas está activo hasta el ${result.trial_fin}.`,
              `Usuario Administrador: ${result.admin_username}`,
              ``,
              `Ingresa en la plataforma con el usuario y la contraseña que definiste en el registro.`,
              `Appfuture Group ${new Date().getFullYear()} • support@appfuture.net`,
            ].join('\n'),
          });
          emailNotifEnviado = true;
        });
      } catch (mailErr) {
        console.error('[SMTP Aprobacion Trial]', mailErr.message);
      }
    }

    return res.status(201).json({ ok: true, email_notificacion_enviado: emailNotifEnviado, ...result });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.post('/solicitudes-trial/:id/rechazar', requirePlatformRoles('SUPERADMIN', 'SUPERADMIN_GESTOR'), async (req, res) => {
  try {
    const motivo = (req.body?.motivo_rechazo || '').trim();
    if (!motivo) {
      return res.status(400).json({ error: 'Debes indicar el motivo del rechazo.' });
    }
    const updated = await withSuperAdmin(async (client) => {
      await ensureRegistroSchema(client);
      const r = await client.query(
        `UPDATE solicitudes_registro_acueducto
         SET estado = 'RECHAZADA',
             motivo_rechazo = $1,
             revisado_por = $2,
             fecha_revision = NOW(),
             updated_at = NOW()
         WHERE id = $3 AND estado = 'PENDIENTE'
         RETURNING id, codigo_seguimiento, nombre_acueducto, estado, motivo_rechazo`,
        [motivo, req.user.id, req.params.id]
      );
      if (r.rowCount === 0) throw new Error('Solicitud no encontrada o ya procesada');
      return r.rows[0];
    });

    await logAudit(req, {
      accion: 'RECHAZAR_TRIAL_ACUEDUCTO',
      entidad: 'solicitudes_registro_acueducto',
      entidadId: updated.id,
      resumen: `Rechazó solicitud ${updated.codigo_seguimiento} (${updated.nombre_acueducto}): ${motivo}`,
    });

    return res.json({ ok: true, solicitud: updated });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// CONFIGURACIÓN DE CORREO SMTP (MICROSOFT 365) Y POLÍTICA DE SEGURIDAD 30 DÍAS
// ============================================================================
router.get('/config-correo', requireSuperAdmin, async (_req, res) => {
  try {
    const cfg = await withSuperAdmin((client) => getMailConfig(client, { includeSecret: false }));
    return res.json(cfg);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.put('/config-correo', requireSuperAdmin, async (req, res) => {
  try {
    const {
      smtp_host,
      smtp_port,
      smtp_secure,
      smtp_user,
      smtp_pass,
      smtp_from_name,
      smtp_from_email,
      activo,
      politica_cambio_clave_activa,
      politica_cambio_clave_dias,
      minutos_vigencia_codigo,
    } = req.body || {};

    if (!smtp_host?.trim() || !smtp_user?.trim() || !smtp_from_email?.trim()) {
      return res.status(400).json({ error: 'Servidor SMTP, usuario y correo remitente son obligatorios.' });
    }

    const dias = Math.min(365, Math.max(7, Number(politica_cambio_clave_dias || 30)));
    const mins = Math.min(60, Math.max(5, Number(minutos_vigencia_codigo || 15)));

    const updated = await withSuperAdmin(async (client) => {
      await ensureMailAndSecuritySchema(client);
      const newPassEnc = smtp_pass && String(smtp_pass).trim() !== '' ? encryptSecret(String(smtp_pass)) : null;

      await client.query(
        `UPDATE plataforma_config_correo SET
          smtp_host = $1,
          smtp_port = $2,
          smtp_secure = $3,
          smtp_user = $4,
          smtp_pass_enc = COALESCE($5, smtp_pass_enc),
          smtp_from_name = $6,
          smtp_from_email = $7,
          activo = $8,
          politica_cambio_clave_activa = $9,
          politica_cambio_clave_dias = $10,
          minutos_vigencia_codigo = $11,
          updated_by = $12,
          updated_at = NOW()
         WHERE id = 1`,
        [
          smtp_host.trim(),
          Number(smtp_port || 587),
          Boolean(smtp_secure),
          smtp_user.trim(),
          newPassEnc,
          (smtp_from_name || 'MiServiciosPúblicos — Appfuture Group').trim(),
          smtp_from_email.trim(),
          activo !== false,
          politica_cambio_clave_activa !== false,
          dias,
          mins,
          req.user.id,
        ]
      );
      return getMailConfig(client, { includeSecret: false });
    });

    await logAudit(req, {
      accion: 'ACTUALIZAR_CONFIG_CORREO_SEGURIDAD',
      entidad: 'plataforma_config_correo',
      entidadId: 1,
      resumen: `Actualizó correo SMTP (${updated.smtp_host}:${updated.smtp_port}, usuario: ${updated.smtp_user}) y política de clave (${updated.politica_cambio_clave_dias}d, activa=${updated.politica_cambio_clave_activa})`,
    });

    return res.json({ ok: true, config: updated });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.post('/config-correo/probar', requireSuperAdmin, async (req, res) => {
  try {
    const {
      email_destino,
      smtp_host,
      smtp_port,
      smtp_secure,
      smtp_user,
      smtp_pass,
      smtp_from_name,
      smtp_from_email,
    } = req.body || {};

    const saved = await withSuperAdmin((client) => getMailConfig(client, { includeSecret: true }));
    const cfgToTest = {
      smtp_host: (smtp_host || saved.smtp_host || '').trim(),
      smtp_port: Number(smtp_port || saved.smtp_port || 587),
      smtp_secure: smtp_secure !== undefined ? Boolean(smtp_secure) : Boolean(saved.smtp_secure),
      smtp_user: (smtp_user || saved.smtp_user || '').trim(),
      smtp_pass: smtp_pass && String(smtp_pass).trim() !== '' ? String(smtp_pass) : saved.smtp_pass,
      smtp_from_name: (smtp_from_name || saved.smtp_from_name || 'MiServiciosPúblicos').trim(),
      smtp_from_email: (smtp_from_email || saved.smtp_from_email || smtp_user || saved.smtp_user || '').trim(),
    };

    const dest = (email_destino || req.user.email || cfgToTest.smtp_user || '').trim();
    if (!dest || !dest.includes('@')) {
      return res.status(400).json({ error: 'Indica un correo electrónico de destino válido para la prueba.' });
    }
    if (!cfgToTest.smtp_host || !cfgToTest.smtp_user || !cfgToTest.smtp_pass) {
      return res.status(400).json({ error: 'Faltan credenciales SMTP (host, usuario o contraseña).' });
    }

    const transporter = createSmtpTransporter(cfgToTest);
    try {
      await transporter.verify();
      const info = await transporter.sendMail({
        from: `"${cfgToTest.smtp_from_name}" <${cfgToTest.smtp_from_email}>`,
        to: dest,
        subject: '[MiServiciosPúblicos] Prueba exitosa de conexión Microsoft 365 SMTP',
        text: `Esta es una prueba de conexión SMTP desde MiServiciosPúblicos usando ${cfgToTest.smtp_user} (${cfgToTest.smtp_host}:${cfgToTest.smtp_port}).\nFecha: ${new Date().toISOString()}`,
      });
      return res.json({
        ok: true,
        message: `Conexión verificada y correo de prueba enviado a ${dest}.`,
        messageId: info.messageId,
      });
    } catch (mailErr) {
      return res.status(400).json({
        error: mailErr.message || 'Error conectando al servidor SMTP',
        smtp_code: mailErr.responseCode || mailErr.code || null,
        hint: buildSmtpErrorHint(mailErr),
      });
    }
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

export default router;
