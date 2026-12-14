import { Router } from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import multer from 'multer';
import bcrypt from 'bcryptjs';
import { withSuperAdmin } from '../db/pool.js';

export const PRIVATE_REGISTROS_DIR = path.resolve(process.cwd(), 'server', 'private_uploads', 'registros');
fs.mkdirSync(PRIVATE_REGISTROS_DIR, { recursive: true });

let registroSchemaReady = false;

export async function ensureRegistroSchema(client) {
  if (registroSchemaReady) return;
  await client.query(`
    CREATE TABLE IF NOT EXISTS solicitudes_registro_acueducto (
      id SERIAL PRIMARY KEY,
      codigo_seguimiento VARCHAR(30) UNIQUE NOT NULL,
      nombre_acueducto VARCHAR(200) NOT NULL,
      nit VARCHAR(40) NOT NULL,
      codigo_sugerido VARCHAR(40) NOT NULL,
      tipo_entidad VARCHAR(30) NOT NULL DEFAULT 'ACUEDUCTO_RURAL',
      departamento VARCHAR(100),
      municipio VARCHAR(100),
      direccion TEXT,
      representante_nombre VARCHAR(150) NOT NULL,
      representante_documento VARCHAR(50) NOT NULL,
      email VARCHAR(150) NOT NULL,
      telefono VARCHAR(50) NOT NULL,
      whatsapp VARCHAR(50),
      admin_username VARCHAR(80) NOT NULL,
      admin_password_hash VARCHAR(255) NOT NULL,
      suscriptores_estimados INTEGER DEFAULT 0,
      servicios JSONB NOT NULL DEFAULT '["ACUEDUCTO"]'::jsonb,
      evidencias JSONB NOT NULL DEFAULT '[]'::jsonb,
      observaciones TEXT,
      estado VARCHAR(20) NOT NULL DEFAULT 'PENDIENTE',
      motivo_rechazo TEXT,
      tenant_id INTEGER REFERENCES tenants(id) ON DELETE SET NULL,
      revisado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
      fecha_revision TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_solicitudes_registro_estado ON solicitudes_registro_acueducto(estado, created_at DESC);
  `);
  registroSchemaReady = true;
}

const ALLOWED_MIMES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
]);

const ALLOWED_EXTS = new Set(['.pdf', '.jpg', '.jpeg', '.png', '.webp']);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    fs.mkdirSync(PRIVATE_REGISTROS_DIR, { recursive: true });
    cb(null, PRIVATE_REGISTROS_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase() || '.bin';
    const base = path.basename(file.originalname || 'evidencia', ext).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 50);
    const rnd = crypto.randomBytes(4).toString('hex');
    cb(null, `${Date.now()}_${rnd}_${base}${ext}`);
  },
});

const uploadEvidencias = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024, files: 5 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (ALLOWED_MIMES.has(file.mimetype) || ALLOWED_EXTS.has(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Solo se permiten evidencias en formato PDF, JPG, PNG o WEBP (máximo 10 MB por archivo).'));
    }
  },
});

function cleanupUploadedFiles(files) {
  if (!Array.isArray(files)) return;
  for (const f of files) {
    try {
      if (f?.path && fs.existsSync(f.path)) fs.unlinkSync(f.path);
    } catch (_) {
      // ignore cleanup error
    }
  }
}

export const APK_VERSION = '2.1';
export const APK_FILENAME = 'MiServiciosPublicos-v2.1.apk';

export function resolveApkFile() {
  const candidates = [
    path.resolve(process.cwd(), 'server', 'downloads', APK_FILENAME),
    path.resolve(process.cwd(), 'mobile', 'releases', `MiServiciosPublicos-v${APK_VERSION}-debug.apk`),
    path.resolve(process.cwd(), 'server', 'downloads', 'MiServiciosPublicos-v1.9.apk'),
    path.resolve(process.cwd(), 'mobile', 'releases', 'MiServiciosPublicos-v1.9-debug.apk'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

const router = Router();

// Info pública de la APK móvil Android (solo metadatos; la descarga requiere sesión validada)
router.get('/apk/info', (_req, res) => {
  const apkPath = resolveApkFile();
  if (!apkPath) {
    return res.json({ available: false, version: APK_VERSION, filename: APK_FILENAME, size_bytes: 0, requires_auth: true });
  }
  const st = fs.statSync(apkPath);
  return res.json({
    available: true,
    version: APK_VERSION,
    filename: APK_FILENAME,
    size_bytes: st.size,
    requires_auth: true,
    updated_at: st.mtime.toISOString(),
  });
});

// Descarga pública bloqueada: solo acueductos registrados y aprobados con sesión iniciada
router.get('/apk', (_req, res) => {
  return res.status(401).json({
    error: 'La descarga de la App Android está disponible únicamente para acueductos registrados y validados. Inicia sesión en la plataforma para descargarla.',
  });
});

// Registro público de nuevo acueducto para Plan Gratis 30 días (con cargue obligatorio de evidencias)
router.post('/registro-acueducto', (req, res) => {
  uploadEvidencias.array('evidencias', 5)(req, res, async (uploadErr) => {
    if (uploadErr) {
      cleanupUploadedFiles(req.files);
      return res.status(400).json({ error: uploadErr.message || 'Error al subir evidencias' });
    }

    try {
      const files = req.files || [];
      const {
        nombre_acueducto,
        nit,
        codigo_sugerido,
        tipo_entidad,
        departamento,
        municipio,
        direccion,
        representante_nombre,
        representante_documento,
        email,
        telefono,
        whatsapp,
        admin_username,
        admin_password,
        suscriptores_estimados,
        servicios,
        observaciones,
        tipos_evidencia,
      } = req.body || {};

      if (!nombre_acueducto?.trim() || !nit?.trim()) {
        cleanupUploadedFiles(files);
        return res.status(400).json({ error: 'El nombre del acueducto y el NIT son obligatorios.' });
      }
      if (!representante_nombre?.trim() || !representante_documento?.trim() || !email?.trim() || !telefono?.trim()) {
        cleanupUploadedFiles(files);
        return res.status(400).json({ error: 'Los datos del representante (nombre, documento, correo y teléfono) son obligatorios.' });
      }
      if (!admin_username?.trim() || !admin_password || admin_password.length < 6) {
        cleanupUploadedFiles(files);
        return res.status(400).json({ error: 'Debes definir un usuario administrador y una contraseña de al menos 6 caracteres.' });
      }
      if (files.length === 0) {
        cleanupUploadedFiles(files);
        return res.status(400).json({ error: 'Debes adjuntar al menos un archivo de evidencia (RUT, Personería Jurídica, Cámara de Comercio o factura/foto del acueducto).' });
      }

      const cleanUsername = admin_username.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
      if (cleanUsername.length < 4) {
        cleanupUploadedFiles(files);
        return res.status(400).json({ error: 'El usuario administrador debe tener al menos 4 caracteres alfanuméricos.' });
      }

      const cleanEmail = email.trim().toLowerCase();
      if (!cleanEmail.includes('@') || !cleanEmail.includes('.')) {
        cleanupUploadedFiles(files);
        return res.status(400).json({ error: 'Ingresa un correo electrónico válido.' });
      }

      const rawCode = (codigo_sugerido || nombre_acueducto || 'ACUEDUCTO')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 24) || 'ACUEDUCTO';

      let parsedServicios = ['ACUEDUCTO'];
      if (servicios) {
        try {
          const arr = typeof servicios === 'string' && servicios.trim().startsWith('[')
            ? JSON.parse(servicios)
            : String(servicios).split(',').map((s) => s.trim()).filter(Boolean);
          if (Array.isArray(arr) && arr.length > 0) parsedServicios = arr;
        } catch (_) {
          parsedServicios = ['ACUEDUCTO'];
        }
      }

      let tiposList = [];
      if (tipos_evidencia) {
        try {
          tiposList = typeof tipos_evidencia === 'string' && tipos_evidencia.trim().startsWith('[')
            ? JSON.parse(tipos_evidencia)
            : [String(tipos_evidencia)];
        } catch (_) {
          tiposList = [];
        }
      }

      const evidenciasJson = files.map((f, idx) => ({
        filename: f.filename,
        original_name: f.originalname,
        mime_type: f.mimetype,
        size_bytes: f.size,
        tipo_evidencia: tiposList[idx] || 'DOCUMENTO_ACUEDUCTO',
      }));

      const passwordHash = await bcrypt.hash(admin_password, 10);

      const created = await withSuperAdmin(async (client) => {
        await ensureRegistroSchema(client);

        const userDup = await client.query(
          `SELECT id, username, email FROM usuarios WHERE LOWER(username) = $1 OR LOWER(email) = $2 LIMIT 1`,
          [cleanUsername, cleanEmail]
        );
        if (userDup.rowCount > 0) {
          throw new Error('El usuario administrador o correo electrónico ya está registrado en la plataforma.');
        }

        const solDup = await client.query(
          `SELECT id, codigo_seguimiento FROM solicitudes_registro_acueducto
           WHERE estado = 'PENDIENTE' AND (LOWER(admin_username) = $1 OR LOWER(email) = $2) LIMIT 1`,
          [cleanUsername, cleanEmail]
        );
        if (solDup.rowCount > 0) {
          throw new Error(`Ya existe una solicitud pendiente (${solDup.rows[0].codigo_seguimiento}) con ese usuario o correo.`);
        }

        const year = new Date().getFullYear();
        const rndCode = crypto.randomBytes(2).toString('hex').toUpperCase();
        const codigoSeguimiento = `TRIAL-${year}-${rndCode}`;

        const ins = await client.query(
          `INSERT INTO solicitudes_registro_acueducto (
            codigo_seguimiento, nombre_acueducto, nit, codigo_sugerido, tipo_entidad,
            departamento, municipio, direccion, representante_nombre, representante_documento,
            email, telefono, whatsapp, admin_username, admin_password_hash,
            suscriptores_estimados, servicios, evidencias, observaciones
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17::jsonb,$18::jsonb,$19)
          RETURNING id, codigo_seguimiento, nombre_acueducto, nit, admin_username, estado, created_at`,
          [
            codigoSeguimiento,
            nombre_acueducto.trim(),
            nit.trim(),
            rawCode,
            tipo_entidad || 'ACUEDUCTO_RURAL',
            (departamento || '').trim(),
            (municipio || '').trim(),
            (direccion || '').trim(),
            representante_nombre.trim(),
            representante_documento.trim(),
            cleanEmail,
            telefono.trim(),
            (whatsapp || telefono).trim(),
            cleanUsername,
            passwordHash,
            Math.max(0, Number(suscriptores_estimados || 0)),
            JSON.stringify(parsedServicios),
            JSON.stringify(evidenciasJson),
            (observaciones || '').trim() || null,
          ]
        );
        return ins.rows[0];
      });

      return res.status(201).json({
        ok: true,
        solicitud: created,
        evidencias_count: evidenciasJson.length,
        mensaje: 'Solicitud recibida. El equipo Superadministrador verificará tus evidencias para habilitar tu plan gratis de 30 días.',
      });
    } catch (err) {
      cleanupUploadedFiles(req.files);
      return res.status(400).json({ error: err.message || 'No se pudo procesar la solicitud' });
    }
  });
});

export default router;
