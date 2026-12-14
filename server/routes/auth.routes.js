import { Router } from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { withSuperAdmin } from '../db/pool.js';
import { signToken, signPasswordChangeToken, verifyTokenRaw, requireAuth, requireTenant, requireRoles, PLATFORM_ROLES } from '../middleware/auth.js';
import { logAudit } from '../services/auditService.js';
import { resolveApkFile, APK_VERSION, APK_FILENAME } from './public.routes.js';
import {
  ensureMailAndSecuritySchema,
  getMailConfig,
  sendPlatformEmail,
  buildSecurityCodeEmail,
  buildPasswordChangedEmail,
  maskEmail,
} from '../services/mailService.js';

const router = Router();

function hashOtpCode(code) {
  return crypto.createHash('sha256').update(String(code).trim()).digest('hex');
}

async function resolveUserForSecurityAction(client, req) {
  const header = req.headers.authorization || '';
  const bearer = header.startsWith('Bearer ') ? header.slice(7).trim() : null;
  if (bearer) {
    try {
      const decoded = verifyTokenRaw(bearer);
      const r = await client.query(
        `SELECT u.*, t.nombre AS tenant_nombre, t.codigo AS tenant_codigo, t.estado AS tenant_estado, t.configuracion AS tenant_config
         FROM usuarios u LEFT JOIN tenants t ON t.id = u.tenant_id WHERE u.id = $1`,
        [decoded.id]
      );
      if (r.rowCount === 0) throw new Error('Usuario no encontrado');
      return r.rows[0];
    } catch {
      throw new Error('Tu sesión temporal de validación expiró. Inicia sesión nuevamente.');
    }
  }
  const identifier = String(req.body?.identifier || req.body?.username || '').trim();
  if (!identifier) {
    throw new Error('Ingresa tu usuario o correo electrónico registrado.');
  }
  const r = await client.query(
    `SELECT u.*, t.nombre AS tenant_nombre, t.codigo AS tenant_codigo, t.estado AS tenant_estado, t.configuracion AS tenant_config
     FROM usuarios u LEFT JOIN tenants t ON t.id = u.tenant_id
     WHERE LOWER(u.username) = LOWER($1) OR LOWER(u.email) = LOWER($1)
     LIMIT 1`,
    [identifier]
  );
  if (r.rowCount === 0) throw new Error('No encontramos un usuario activo con ese usuario o correo.');
  return r.rows[0];
}

// Login unificado (Superadmin y usuarios de Acueducto)
router.post('/login', async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: 'Usuario y contraseña requeridos' });
    }

    const loginData = await withSuperAdmin(async (client) => {
      await ensureMailAndSecuritySchema(client);
      const mailCfg = await getMailConfig(client);

      const uRes = await client.query(
        `SELECT u.*, t.nombre AS tenant_nombre, t.codigo AS tenant_codigo, t.estado AS tenant_estado, t.configuracion AS tenant_config
         FROM usuarios u
         LEFT JOIN tenants t ON t.id = u.tenant_id
         WHERE (LOWER(u.username) = LOWER($1) OR LOWER(u.email) = LOWER($1))`,
        [username.trim()]
      );
      if (uRes.rows.length === 0) return null;
      const user = uRes.rows[0];
      if (!user.activo) throw new Error('Usuario inactivo. Contacte al administrador.');
      if (user.tenant_id && user.tenant_estado !== 'ACTIVO') {
        throw new Error('El acueducto se encuentra suspendido o inactivo.');
      }
      const ok = await bcrypt.compare(password, user.password_hash);
      if (!ok) return null;

      const isMobile = req.body?.client_type === 'mobile' || user.rol === 'RECORREDOR';
      const refDate = new Date(user.password_updated_at || user.created_at || Date.now());
      const diasTranscurridos = Math.max(0, Math.floor((Date.now() - refDate.getTime()) / (1000 * 60 * 60 * 24)));
      const diasPolitica = Number(mailCfg?.politica_cambio_clave_dias || 30);

      if (!isMobile && mailCfg?.politica_cambio_clave_activa && (user.debe_cambiar_clave || diasTranscurridos >= diasPolitica)) {
        return { requireChange: true, user, diasTranscurridos, diasPolitica };
      }

      await client.query(`UPDATE usuarios SET ultimo_acceso = NOW() WHERE id = $1`, [user.id]);
      return { requireChange: false, user, isMobile, diasTranscurridos, diasPolitica };
    });

    if (!loginData) {
      return res.status(401).json({ error: 'Credenciales inválidas' });
    }

    if (loginData.requireChange) {
      const { user, diasTranscurridos, diasPolitica } = loginData;
      return res.json({
        require_password_change: true,
        reason: user.debe_cambiar_clave ? 'FORZADA_ADMIN' : 'EXPIRADA_30_DIAS',
        dias_politica: diasPolitica,
        dias_transcurridos: diasTranscurridos,
        email_masked: maskEmail(user.email),
        change_token: signPasswordChangeToken(user),
        user: {
          id: user.id,
          nombre: user.nombre,
          username: user.username,
          rol: user.rol,
        },
      });
    }

    const { user: result, isMobile, diasTranscurridos, diasPolitica } = loginData;
    const token = signToken(result, { persistent: isMobile });
    return res.json({
      token,
      password_info: {
        dias_transcurridos: diasTranscurridos,
        dias_restantes: Math.max(0, diasPolitica - diasTranscurridos),
        dias_politica: diasPolitica,
      },
      user: {
        id: result.id,
        tenant_id: result.tenant_id,
        tenant_nombre: result.tenant_nombre,
        tenant_codigo: result.tenant_codigo,
        tenant_config: result.tenant_config,
        nombre: result.nombre,
        username: result.username,
        email: result.email,
        rol: result.rol,
      },
    });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// Solicitar código OTP de verificación al correo para cambio/recuperación de contraseña
router.post('/solicitar-codigo-clave', async (req, res) => {
  try {
    const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.ip || '';
    const proposito = req.body?.proposito || 'CAMBIO_CLAVE_30D';

    const out = await withSuperAdmin(async (client) => {
      await ensureMailAndSecuritySchema(client);
      const user = await resolveUserForSecurityAction(client, req);
      if (!user.activo) throw new Error('Usuario inactivo. Contacte al administrador.');
      if (!user.email || !user.email.includes('@')) {
        throw new Error('Este usuario no tiene un correo electrónico válido configurado. Solicite al administrador actualizar su correo.');
      }

      const recent = await client.query(
        `SELECT created_at FROM codigos_verificacion_seguridad
         WHERE usuario_id = $1 AND usado = FALSE AND created_at > NOW() - INTERVAL '45 seconds'
         ORDER BY id DESC LIMIT 1`,
        [user.id]
      );
      if (recent.rowCount > 0) {
        const err = new Error('Ya enviamos un código recientemente. Espera 45 segundos antes de solicitar uno nuevo.');
        err.status = 429;
        throw err;
      }

      const mailCfg = await getMailConfig(client);
      const minutos = Number(mailCfg?.minutos_vigencia_codigo || 15);
      const codigo = String(crypto.randomInt(100000, 1000000));
      const codigoHash = hashOtpCode(codigo);

      await client.query(
        `UPDATE codigos_verificacion_seguridad SET usado = TRUE WHERE usuario_id = $1 AND usado = FALSE`,
        [user.id]
      );

      const ins = await client.query(
        `INSERT INTO codigos_verificacion_seguridad (usuario_id, proposito, codigo_hash, email_destino, expira_en, ip_address)
         VALUES ($1, $2, $3, $4, NOW() + ($5 || ' minutes')::interval, $6)
         RETURNING id`,
        [user.id, proposito, codigoHash, user.email, String(minutos), ip]
      );

      try {
        const tpl = buildSecurityCodeEmail({
          nombre: user.nombre,
          username: user.username,
          codigo,
          minutos,
          proposito,
          ip,
        });
        await sendPlatformEmail(client, {
          to: user.email,
          subject: tpl.subject,
          text: tpl.text,
          html: tpl.html,
        });
      } catch (mailErr) {
        await client.query(`DELETE FROM codigos_verificacion_seguridad WHERE id = $1`, [ins.rows[0].id]);
        const err = new Error(mailErr.message || 'No se pudo enviar el correo de verificación.');
        err.status = 502;
        err.hint = mailErr.hint;
        throw err;
      }

      return { user, minutos };
    });

    await logAudit(
      { ...req, user: req.user || { id: out.user.id, nombre: out.user.nombre, rol: out.user.rol, tenant_id: out.user.tenant_id } },
      {
        tenantId: out.user.tenant_id || null,
        accion: 'SOLICITAR_CODIGO_SEGURIDAD',
        entidad: 'usuarios',
        entidadId: out.user.id,
        resumen: `Solicitó código de validación al correo (${maskEmail(out.user.email)}) para ${proposito}`,
      }
    );

    return res.json({
      ok: true,
      email_masked: maskEmail(out.user.email),
      expira_minutos: out.minutos,
      message: `Enviamos un código de 6 dígitos a ${maskEmail(out.user.email)}.`,
    });
  } catch (err) {
    return res.status(err.status || 400).json({ error: err.message, hint: err.hint || null });
  }
});

// Validar código OTP del correo y aplicar nueva contraseña
router.post('/confirmar-cambio-clave', async (req, res) => {
  try {
    const { codigo, newPassword } = req.body || {};
    const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.ip || '';
    if (!codigo || String(codigo).trim().length !== 6) {
      return res.status(400).json({ error: 'Ingresa el código de verificación de 6 dígitos enviado a tu correo.' });
    }
    if (!newPassword || String(newPassword).length < 8) {
      return res.status(400).json({ error: 'La nueva contraseña debe tener al menos 8 caracteres.' });
    }

    const result = await withSuperAdmin(async (client) => {
      await ensureMailAndSecuritySchema(client);
      const user = await resolveUserForSecurityAction(client, req);
      if (!user.activo) throw new Error('Usuario inactivo. Contacte al administrador.');

      const sameAsOld = await bcrypt.compare(String(newPassword), user.password_hash);
      if (sameAsOld) {
        throw new Error('Por seguridad, la nueva contraseña debe ser diferente a la contraseña actual.');
      }

      const codeRes = await client.query(
        `SELECT * FROM codigos_verificacion_seguridad
         WHERE usuario_id = $1 AND usado = FALSE AND expira_en > NOW()
         ORDER BY id DESC LIMIT 1`,
        [user.id]
      );
      if (codeRes.rowCount === 0) {
        throw new Error('No hay un código vigente o el código ya expiró. Solicita un código nuevo.');
      }
      const codeRow = codeRes.rows[0];
      if (codeRow.intentos >= 5) {
        await client.query(`UPDATE codigos_verificacion_seguridad SET usado = TRUE WHERE id = $1`, [codeRow.id]);
        throw new Error('Se superó el máximo de intentos para este código. Solicita uno nuevo.');
      }

      const providedHash = hashOtpCode(codigo);
      if (providedHash !== codeRow.codigo_hash) {
        await client.query(`UPDATE codigos_verificacion_seguridad SET intentos = intentos + 1 WHERE id = $1`, [codeRow.id]);
        const restantes = Math.max(0, 4 - Number(codeRow.intentos || 0));
        throw new Error(`Código incorrecto. Te quedan ${restantes} intento(s).`);
      }

      const newHash = await bcrypt.hash(String(newPassword), 10);
      await client.query(`UPDATE codigos_verificacion_seguridad SET usado = TRUE WHERE id = $1`, [codeRow.id]);
      await client.query(
        `UPDATE usuarios
         SET password_hash = $1, password_updated_at = NOW(), debe_cambiar_clave = FALSE, ultimo_acceso = NOW(), updated_at = NOW()
         WHERE id = $2`,
        [newHash, user.id]
      );

      let confirmacionEnviada = false;
      try {
        const tpl = buildPasswordChangedEmail({ nombre: user.nombre, username: user.username, ip });
        await sendPlatformEmail(client, {
          to: user.email,
          subject: tpl.subject,
          text: tpl.text,
          html: tpl.html,
        });
        confirmacionEnviada = true;
      } catch (mailErr) {
        console.error('[SMTP confirmacion cambio clave]', mailErr.message);
      }

      const mailCfg = await getMailConfig(client);
      return { user, confirmacionEnviada, diasPolitica: Number(mailCfg?.politica_cambio_clave_dias || 30) };
    });

    await logAudit(
      { ...req, user: { id: result.user.id, nombre: result.user.nombre, rol: result.user.rol, tenant_id: result.user.tenant_id } },
      {
        tenantId: result.user.tenant_id || null,
        accion: 'CAMBIO_CLAVE_VALIDADO_EMAIL',
        entidad: 'usuarios',
        entidadId: result.user.id,
        resumen: `Usuario ${result.user.username} actualizó su contraseña con validación al correo ${maskEmail(result.user.email)}`,
      }
    );

    const isMobile = req.body?.client_type === 'mobile' || result.user.rol === 'RECORREDOR';
    const token = signToken(result.user, { persistent: isMobile });
    return res.json({
      ok: true,
      token,
      email_confirmacion_enviado: result.confirmacionEnviada,
      password_info: {
        dias_transcurridos: 0,
        dias_restantes: result.diasPolitica,
        dias_politica: result.diasPolitica,
      },
      user: {
        id: result.user.id,
        tenant_id: result.user.tenant_id,
        tenant_nombre: result.user.tenant_nombre,
        tenant_codigo: result.user.tenant_codigo,
        tenant_config: result.user.tenant_config,
        nombre: result.user.nombre,
        username: result.user.username,
        email: result.user.email,
        rol: result.user.rol,
      },
      message: 'Contraseña actualizada y validada correctamente.',
    });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// Perfil actual
router.get('/me', requireAuth, async (req, res) => {
  try {
    const user = await withSuperAdmin(async (client) => {
      const r = await client.query(
        `SELECT u.id, u.tenant_id, u.nombre, u.username, u.email, u.rol, u.telefono,
                t.nombre AS tenant_nombre, t.codigo AS tenant_codigo, t.nit AS tenant_nit, t.configuracion AS tenant_config
         FROM usuarios u
         LEFT JOIN tenants t ON t.id = u.tenant_id
         WHERE u.id = $1`,
        [req.user.id]
      );
      return r.rows[0];
    });
    return res.json({ user });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Cambiar propia contraseña
router.post('/change-password', requireAuth, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!newPassword || newPassword.length < 6) {
      return res.status(400).json({ error: 'La nueva contraseña debe tener al menos 6 caracteres' });
    }
    await withSuperAdmin(async (client) => {
      const r = await client.query(`SELECT password_hash FROM usuarios WHERE id = $1`, [req.user.id]);
      const ok = await bcrypt.compare(currentPassword || '', r.rows[0].password_hash);
      if (!ok) throw new Error('La contraseña actual es incorrecta');
      const hash = await bcrypt.hash(newPassword, 10);
      await client.query(
        `UPDATE usuarios SET password_hash = $1, password_updated_at = NOW(), debe_cambiar_clave = FALSE, updated_at = NOW() WHERE id = $2`,
        [hash, req.user.id]
      );
    });
    await logAudit(req, {
      accion: 'CAMBIAR_PROPIA_CLAVE',
      entidad: 'usuarios',
      entidadId: req.user.id,
      resumen: `Usuario ${req.user.username} cambió su propia contraseña`,
    });
    return res.json({ ok: true, message: 'Contraseña actualizada correctamente' });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// GESTIÓN DE USUARIOS Y PERFILES DEL ACUEDUCTO (SOLO TENANT_ADMIN / SUPERADMIN)
// ============================================================================
const ALLOWED_TENANT_ROLES = ['TENANT_ADMIN', 'GESTOR', 'RECORREDOR', 'OPERADOR_CAJA', 'CONTADOR'];

router.get('/tenant-users', requireAuth, requireTenant, requireRoles('TENANT_ADMIN'), async (req, res) => {
  try {
    const rows = await withSuperAdmin(async (client) => {
      const r = await client.query(
        `SELECT id, nombre, username, email, rol, telefono, activo, ultimo_acceso, created_at
         FROM usuarios WHERE tenant_id = $1 ORDER BY id ASC`,
        [req.tenantId]
      );
      return r.rows;
    });
    return res.json(rows);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.post('/tenant-users', requireAuth, requireTenant, requireRoles('TENANT_ADMIN'), async (req, res) => {
  try {
    const { nombre, username, email, password, rol, telefono } = req.body;
    if (!ALLOWED_TENANT_ROLES.includes(rol)) {
      return res.status(400).json({ error: 'Perfil/Rol no permitido' });
    }
    if (!nombre || !username || !email) {
      return res.status(400).json({ error: 'Nombre, usuario y correo son obligatorios' });
    }
    const pwd = password && password.length >= 6 ? password : `Acue${Math.floor(1000 + Math.random() * 9000)}*`;
    const hash = await bcrypt.hash(pwd, 10);
    const created = await withSuperAdmin(async (client) => {
      const r = await client.query(
        `INSERT INTO usuarios (tenant_id, nombre, username, email, password_hash, rol, telefono)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         RETURNING id, nombre, username, email, rol, telefono, activo`,
        [req.tenantId, nombre.trim(), username.trim(), email.trim(), hash, rol, telefono || null]
      );
      return r.rows[0];
    });
    await logAudit(req, {
      accion: 'CREAR_USUARIO',
      entidad: 'usuarios',
      entidadId: created.id,
      resumen: `Creó usuario ${created.username} (${created.nombre}) con perfil ${created.rol}`,
      datosNuevos: created,
    });
    return res.status(201).json({ ...created, password_inicial: pwd });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.put('/tenant-users/:id', requireAuth, requireTenant, requireRoles('TENANT_ADMIN'), async (req, res) => {
  try {
    const { nombre, email, rol, telefono, activo } = req.body;
    if (rol && !ALLOWED_TENANT_ROLES.includes(rol)) {
      return res.status(400).json({ error: 'Perfil/Rol no permitido' });
    }
    const { before, after } = await withSuperAdmin(async (client) => {
      const cur = await client.query(
        `SELECT id, nombre, username, email, rol, telefono, activo FROM usuarios WHERE id = $1 AND tenant_id = $2`,
        [req.params.id, req.tenantId]
      );
      if (cur.rows.length === 0) throw new Error('Usuario no encontrado en este acueducto');
      const r = await client.query(
        `UPDATE usuarios SET
          nombre = COALESCE($1, nombre),
          email = COALESCE($2, email),
          rol = COALESCE($3, rol),
          telefono = COALESCE($4, telefono),
          activo = COALESCE($5, activo),
          updated_at = NOW()
         WHERE id = $6 AND tenant_id = $7
         RETURNING id, nombre, username, email, rol, telefono, activo`,
        [nombre, email, rol, telefono, activo, req.params.id, req.tenantId]
      );
      return { before: cur.rows[0], after: r.rows[0] };
    });
    await logAudit(req, {
      accion: 'EDITAR_USUARIO',
      entidad: 'usuarios',
      entidadId: after.id,
      resumen: `Modificó usuario ${after.username} (perfil: ${before.rol} -> ${after.rol}, activo: ${before.activo} -> ${after.activo})`,
      datosAnteriores: before,
      datosNuevos: after,
    });
    return res.json(after);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.put('/tenant-users/:id/password', requireAuth, requireTenant, requireRoles('TENANT_ADMIN'), async (req, res) => {
  try {
    const { password } = req.body;
    const pwd = password && password.length >= 6 ? password : `Acue${Math.floor(1000 + Math.random() * 9000)}*`;
    const hash = await bcrypt.hash(pwd, 10);
    const target = await withSuperAdmin(async (client) => {
      const r = await client.query(
        `UPDATE usuarios SET password_hash = $1, password_updated_at = NOW(), debe_cambiar_clave = FALSE, updated_at = NOW()
         WHERE id = $2 AND tenant_id = $3 RETURNING id, username, nombre`,
        [hash, req.params.id, req.tenantId]
      );
      if (r.rows.length === 0) throw new Error('Usuario no encontrado');
      return r.rows[0];
    });
    await logAudit(req, {
      accion: 'RESETEAR_CLAVE_USUARIO',
      entidad: 'usuarios',
      entidadId: target.id,
      resumen: `Reseteó/cambió la contraseña del usuario ${target.username} (${target.nombre})`,
    });
    return res.json({ ok: true, password_asignada: pwd });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// Descarga protegida de APK móvil Android (solo usuarios activos de acueductos validados o Superadmin)
router.get('/apk/download', requireAuth, async (req, res) => {
  try {
    const allowed = await withSuperAdmin(async (client) => {
      const r = await client.query(
        `SELECT u.id, u.username, u.rol, u.activo, u.tenant_id, t.estado AS tenant_estado, t.codigo AS tenant_codigo
         FROM usuarios u
         LEFT JOIN tenants t ON t.id = u.tenant_id
         WHERE u.id = $1`,
        [req.user.id]
      );
      if (r.rowCount === 0 || !r.rows[0].activo) {
        return { ok: false, status: 403, error: 'Usuario inactivo o no autorizado.' };
      }
      const u = r.rows[0];
      if (!PLATFORM_ROLES.includes(u.rol)) {
        if (!u.tenant_id || u.tenant_estado !== 'ACTIVO') {
          return {
            ok: false,
            status: 403,
            error: 'La descarga de la App Android solo está habilitada para acueductos registrados y aprobados en estado ACTIVO.',
          };
        }
      }
      return { ok: true, user: u };
    });

    if (!allowed.ok) {
      return res.status(allowed.status).json({ error: allowed.error });
    }

    const apkPath = resolveApkFile();
    if (!apkPath) {
      return res.status(404).json({ error: 'Archivo APK no disponible en el servidor.' });
    }

    await logAudit(req, {
      tenantId: allowed.user.tenant_id || null,
      accion: 'DESCARGAR_APK_MOVIL',
      entidad: 'apk',
      resumen: `Descargó App Móvil Android v${APK_VERSION} (${allowed.user.username})`,
    });

    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('Content-Disposition', `attachment; filename="${APK_FILENAME}"`);
    return res.sendFile(apkPath);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

export default router;
