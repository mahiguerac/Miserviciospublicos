import crypto from 'crypto';
import nodemailer from 'nodemailer';

const DEFAULT_SMTP_USER = 'miserviciospublicos@appfuture.net';
const DEFAULT_SMTP_PASS = 'Progredi2050@**';
const DEFAULT_SMTP_HOST = 'smtp.office365.com';
const DEFAULT_SMTP_PORT = 587;
const DEFAULT_FROM_NAME = 'MiServiciosPúblicos — Appfuture Group';

let mailSchemaReady = false;

function getEncryptionKey() {
  const seed = process.env.MAIL_ENC_KEY || process.env.JWT_SECRET || 'msp_default_secret_change_me';
  return crypto.createHash('sha256').update(String(seed)).digest();
}

export function encryptSecret(plain) {
  if (!plain) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecret(payload) {
  if (!payload || typeof payload !== 'string') return '';
  const parts = payload.split(':');
  if (parts.length !== 3) return payload; // fallback si viniera en texto plano
  try {
    const iv = Buffer.from(parts[0], 'hex');
    const tag = Buffer.from(parts[1], 'hex');
    const encrypted = Buffer.from(parts[2], 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', getEncryptionKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

export function maskEmail(email) {
  if (!email || !email.includes('@')) return '***';
  const [local, domain] = email.trim().split('@');
  if (local.length <= 2) return `${local[0] || '*'}***@${domain}`;
  return `${local.slice(0, 2)}${'*'.repeat(Math.min(6, Math.max(2, local.length - 2)))}@${domain}`;
}

export async function ensureMailAndSecuritySchema(client) {
  if (mailSchemaReady) return;
  await client.query(`
    ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS password_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
    ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS debe_cambiar_clave BOOLEAN NOT NULL DEFAULT FALSE;

    CREATE TABLE IF NOT EXISTS plataforma_config_correo (
      id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
      smtp_host VARCHAR(150) NOT NULL DEFAULT 'smtp.office365.com',
      smtp_port INTEGER NOT NULL DEFAULT 587,
      smtp_secure BOOLEAN NOT NULL DEFAULT FALSE,
      smtp_user VARCHAR(150) NOT NULL DEFAULT 'miserviciospublicos@appfuture.net',
      smtp_pass_enc TEXT NOT NULL DEFAULT '',
      smtp_from_name VARCHAR(150) NOT NULL DEFAULT 'MiServiciosPúblicos — Appfuture Group',
      smtp_from_email VARCHAR(150) NOT NULL DEFAULT 'miserviciospublicos@appfuture.net',
      activo BOOLEAN NOT NULL DEFAULT TRUE,
      politica_cambio_clave_activa BOOLEAN NOT NULL DEFAULT TRUE,
      politica_cambio_clave_dias INTEGER NOT NULL DEFAULT 30,
      minutos_vigencia_codigo INTEGER NOT NULL DEFAULT 15,
      updated_by INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS codigos_verificacion_seguridad (
      id SERIAL PRIMARY KEY,
      usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
      proposito VARCHAR(40) NOT NULL,
      codigo_hash VARCHAR(255) NOT NULL,
      email_destino VARCHAR(150) NOT NULL,
      intentos INTEGER NOT NULL DEFAULT 0,
      usado BOOLEAN NOT NULL DEFAULT FALSE,
      expira_en TIMESTAMPTZ NOT NULL,
      ip_address VARCHAR(64),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_codigos_verif_usuario ON codigos_verificacion_seguridad(usuario_id, usado, expira_en DESC);
  `);

  const existing = await client.query(`SELECT id, smtp_pass_enc FROM plataforma_config_correo WHERE id = 1`);
  if (existing.rowCount === 0) {
    const initHost = process.env.SMTP_HOST || DEFAULT_SMTP_HOST;
    const initPort = Number(process.env.SMTP_PORT || DEFAULT_SMTP_PORT);
    const initSecure = process.env.SMTP_SECURE === 'true';
    const initUser = process.env.SMTP_USER || DEFAULT_SMTP_USER;
    const initPass = process.env.SMTP_PASS || DEFAULT_SMTP_PASS;
    const initFromEmail = process.env.SMTP_FROM || initUser;

    await client.query(
      `INSERT INTO plataforma_config_correo (
        id, smtp_host, smtp_port, smtp_secure, smtp_user, smtp_pass_enc,
        smtp_from_name, smtp_from_email, activo,
        politica_cambio_clave_activa, politica_cambio_clave_dias, minutos_vigencia_codigo
      ) VALUES (1, $1, $2, $3, $4, $5, $6, $7, TRUE, TRUE, 30, 15)`,
      [initHost, initPort, initSecure, initUser, encryptSecret(initPass), DEFAULT_FROM_NAME, initFromEmail]
    );
  } else if (!existing.rows[0].smtp_pass_enc) {
    await client.query(
      `UPDATE plataforma_config_correo SET smtp_pass_enc = $1, updated_at = NOW() WHERE id = 1`,
      [encryptSecret(process.env.SMTP_PASS || DEFAULT_SMTP_PASS)]
    );
  }

  mailSchemaReady = true;
}

export async function getMailConfig(client, { includeSecret = false } = {}) {
  await ensureMailAndSecuritySchema(client);
  const r = await client.query(`SELECT * FROM plataforma_config_correo WHERE id = 1`);
  const row = r.rows[0];
  if (!row) return null;
  const decrypted = row.smtp_pass_enc ? decryptSecret(row.smtp_pass_enc) : (process.env.SMTP_PASS || '');
  const base = {
    id: row.id,
    smtp_host: row.smtp_host,
    smtp_port: Number(row.smtp_port || 587),
    smtp_secure: Boolean(row.smtp_secure),
    smtp_user: row.smtp_user,
    smtp_from_name: row.smtp_from_name,
    smtp_from_email: row.smtp_from_email,
    activo: Boolean(row.activo),
    politica_cambio_clave_activa: Boolean(row.politica_cambio_clave_activa),
    politica_cambio_clave_dias: Number(row.politica_cambio_clave_dias || 30),
    minutos_vigencia_codigo: Number(row.minutos_vigencia_codigo || 15),
    has_password: Boolean(row.smtp_pass_enc || process.env.SMTP_PASS),
    updated_at: row.updated_at,
  };
  if (includeSecret) {
    base.smtp_pass = decrypted;
  }
  return base;
}

export function createSmtpTransporter(cfg) {
  const secure = Boolean(cfg.smtp_secure);
  return nodemailer.createTransport({
    host: cfg.smtp_host,
    port: Number(cfg.smtp_port || 587),
    secure,
    requireTLS: !secure,
    auth: {
      user: cfg.smtp_user,
      pass: cfg.smtp_pass,
    },
    tls: {
      minVersion: 'TLSv1.2',
    },
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 20000,
  });
}

export function buildSmtpErrorHint(err) {
  const msg = String(err?.message || '').toLowerCase();
  if (msg.includes('5.7.139') || msg.includes('smtpclientauthentication is disabled')) {
    return 'Microsoft 365 tiene deshabilitado "Authenticated SMTP" para este buzón. Activa "SMTP autenticado" en Centro de Administración de Microsoft 365 > Usuarios activos > Correo > Administrar aplicaciones de correo electrónico.';
  }
  if (msg.includes('5.7.3') || msg.includes('authentication unsuccessful')) {
    return 'Microsoft 365 rechazó usuario/contraseña. Verifica la clave, si el buzón tiene MFA activo (usa Contraseña de Aplicación) o si las Políticas de Seguridad Predeterminadas de Microsoft 365 bloquean SMTP AUTH.';
  }
  if (msg.includes('timeout') || msg.includes('econnrefused') || msg.includes('enotfound')) {
    return 'No se pudo conectar al servidor SMTP. Verifica host, puerto (587 con STARTTLS) o restricciones de salida del firewall/cPanel.';
  }
  return null;
}

export async function sendPlatformEmail(client, { to, bcc, subject, text, html }) {
  const cfg = await getMailConfig(client, { includeSecret: true });
  if (!cfg || !cfg.activo) {
    const err = new Error('El envío de correos SMTP de la plataforma está desactivado por el Superadministrador.');
    err.hint = 'Actívalo desde Consola Superadmin > Correo SMTP y Seguridad.';
    throw err;
  }
  if (!cfg.smtp_host || !cfg.smtp_user || !cfg.smtp_pass) {
    const err = new Error('Las credenciales SMTP de envío no están configuradas.');
    err.hint = 'Configúralas desde Consola Superadmin > Correo SMTP y Seguridad.';
    throw err;
  }

  const transporter = createSmtpTransporter(cfg);
  const fromName = cfg.smtp_from_name || DEFAULT_FROM_NAME;
  const fromEmail = cfg.smtp_from_email || cfg.smtp_user;

  try {
    const info = await transporter.sendMail({
      from: `"${fromName}" <${fromEmail}>`,
      to: to || undefined,
      bcc: bcc || undefined,
      subject,
      text,
      html,
    });
    return { ok: true, messageId: info.messageId, from: fromEmail };
  } catch (mailErr) {
    const hint = buildSmtpErrorHint(mailErr);
    const wrapped = new Error(mailErr.message || 'Error enviando correo SMTP');
    wrapped.smtpCode = mailErr.responseCode || mailErr.code;
    if (hint) wrapped.hint = hint;
    throw wrapped;
  }
}

export function buildSecurityCodeEmail({ nombre, username, codigo, minutos = 15, proposito = 'CAMBIO_CLAVE_30D', ip = '' }) {
  const motivoTexto =
    proposito === 'CAMBIO_CLAVE_30D'
      ? 'Actualización obligatoria de contraseña (política de seguridad cada 30 días)'
      : proposito === 'RECUPERAR_CLAVE'
      ? 'Solicitud de recuperación / cambio de contraseña'
      : 'Confirmación de cambio de contraseña por seguridad';

  const text = [
    `Hola ${nombre || username},`,
    '',
    `${motivoTexto} en MiServiciosPúblicos.`,
    `Usuario: ${username}`,
    `Código de verificación: ${codigo}`,
    `Vigencia: ${minutos} minutos.`,
    ip ? `IP de origen: ${ip}` : '',
    '',
    'Si no solicitaste este código, por favor ignora este mensaje y reporta al administrador de tu acueducto o a support@appfuture.net.',
    '',
    `Appfuture Group ${new Date().getFullYear()} • MiServiciosPúblicos`,
  ]
    .filter(Boolean)
    .join('\n');

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 16px; overflow: hidden;">
      <div style="background: linear-gradient(90deg, #0284c7, #1d4ed8); padding: 20px 24px; color: #ffffff;">
        <h2 style="margin: 0; font-size: 18px;">MiServiciosPúblicos — Validación de Seguridad</h2>
        <p style="margin: 4px 0 0; font-size: 12px; opacity: 0.9;">Appfuture Group</p>
      </div>
      <div style="padding: 24px; color: #1e293b; font-size: 14px; line-height: 1.5;">
        <p>Hola <strong>${nombre || username}</strong>,</p>
        <p>${motivoTexto} para el usuario <strong>${username}</strong>.</p>
        <p style="margin: 16px 0 8px; font-weight: bold;">Tu código de verificación de seguridad es:</p>
        <div style="background: #f1f5f9; border: 1px dashed #0284c7; border-radius: 12px; padding: 16px; text-align: center; font-size: 28px; font-weight: bold; letter-spacing: 6px; color: #0f172a;">
          ${codigo}
        </div>
        <p style="font-size: 12px; color: #475569; margin-top: 14px;">
          Este código es válido por <strong>${minutos} minutos</strong> y es de un solo uso.${ip ? ` Solicitud registrada desde IP: ${ip}.` : ''}
        </p>
        <p style="font-size: 12px; color: #64748b;">
          Si no realizaste esta solicitud, no compartas este código y comunícate con soporte en <a href="mailto:support@appfuture.net">support@appfuture.net</a>.
        </p>
      </div>
      <div style="background: #f8fafc; padding: 12px 24px; text-align: center; font-size: 11px; color: #64748b;">
        Appfuture Group ${new Date().getFullYear()} • support@appfuture.net
      </div>
    </div>
  `;

  return {
    subject: `[MiServiciosPúblicos] Código de validación de seguridad: ${codigo}`,
    text,
    html,
  };
}

export function buildPasswordChangedEmail({ nombre, username, ip = '' }) {
  const fecha = new Date().toLocaleString('es-CO', { timeZone: 'America/Bogota' });
  const text = [
    `Hola ${nombre || username},`,
    '',
    `Te confirmamos que la contraseña del usuario "${username}" en MiServiciosPúblicos fue actualizada exitosamente el ${fecha}.`,
    ip ? `IP registrada: ${ip}` : '',
    '',
    'Si no reconoces este cambio, contacta inmediatamente al administrador de tu acueducto o a support@appfuture.net.',
    '',
    `Appfuture Group ${new Date().getFullYear()} • MiServiciosPúblicos`,
  ]
    .filter(Boolean)
    .join('\n');

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 16px; overflow: hidden;">
      <div style="background: #0f172a; padding: 18px 24px; color: #ffffff;">
        <h2 style="margin: 0; font-size: 17px;">Contraseña Actualizada — MiServiciosPúblicos</h2>
      </div>
      <div style="padding: 24px; color: #1e293b; font-size: 14px; line-height: 1.5;">
        <p>Hola <strong>${nombre || username}</strong>,</p>
        <p>Confirmamos que la contraseña de tu cuenta <strong>${username}</strong> fue actualizada correctamente el <strong>${fecha}</strong>.</p>
        ${ip ? `<p style="font-size: 12px; color: #475569;">IP registrada: ${ip}</p>` : ''}
        <p style="font-size: 12px; color: #b91c1c; background: #fef2f2; padding: 10px 12px; border-radius: 8px; border: 1px solid #fecaca;">
          Si no autorizaste este cambio, informa de inmediato a <a href="mailto:support@appfuture.net">support@appfuture.net</a>.
        </p>
      </div>
      <div style="background: #f8fafc; padding: 12px 24px; text-align: center; font-size: 11px; color: #64748b;">
        Appfuture Group ${new Date().getFullYear()} • support@appfuture.net
      </div>
    </div>
  `;

  return {
    subject: `[MiServiciosPúblicos] Confirmación de cambio de contraseña (${username})`,
    text,
    html,
  };
}
