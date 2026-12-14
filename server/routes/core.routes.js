import { Router } from 'express';
import fs from 'fs';
import path from 'path';
import multer from 'multer';
import * as XLSX from 'xlsx';
import { withTenant, withSuperAdmin } from '../db/pool.js';
import { requireAuth, requireTenant, requireRoles } from '../middleware/auth.js';
import { logAudit } from '../services/auditService.js';
import { ejecutarCierresProgramados } from '../services/cycleScheduler.js';
import { buildMultiTokenSearch, sqlFold } from '../utils/searchHelper.js';
import { ensureGpsSchema, parseCoordPair } from '../services/gpsSchema.js';

const router = Router();
router.use(requireAuth, requireTenant);

const ADMIN_ONLY = requireRoles('TENANT_ADMIN');
const ADMIN_OR_GESTOR = requireRoles('TENANT_ADMIN', 'GESTOR', 'OPERADOR_CAJA', 'CONTADOR');

const tenantUploadsDir = path.resolve(process.cwd(), 'uploads', 'tenants');
fs.mkdirSync(tenantUploadsDir, { recursive: true });
const uploadAsset = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, tenantUploadsDir),
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname || '.png').toLowerCase() || '.png';
      cb(null, `tenant_${req.tenantId}_${Date.now()}${ext}`);
    },
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
});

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

// Subir Logo del Acueducto
router.post('/config/logo', ADMIN_ONLY, uploadAsset.single('archivo'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Debe adjuntar una imagen PNG o JPG' });
    const url = `/uploads/tenants/${req.file.filename}`;
    const updated = await withSuperAdmin(async (client) => {
      const r = await client.query(
        `UPDATE tenants SET
          logo_url = $1,
          configuracion = jsonb_set(configuracion, '{logo_url}', to_jsonb($1::text)),
          updated_at = NOW()
         WHERE id = $2 RETURNING *`,
        [url, req.tenantId]
      );
      return r.rows[0];
    });
    await logAudit(req, {
      accion: 'ACTUALIZAR_LOGO',
      entidad: 'tenants',
      entidadId: req.tenantId,
      resumen: `Actualizó logo del acueducto (${url})`,
      datosNuevos: { logo_url: url },
    });
    return res.json({ ok: true, logo_url: url, tenant: updated });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// Subir Imagen QR de Pago (Bancolombia, Bold, Nequi, etc.)
router.post('/config/qr-pago', ADMIN_ONLY, uploadAsset.single('archivo'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Debe adjuntar la imagen del código QR' });
    const url = `/uploads/tenants/${req.file.filename}`;
    const updated = await withSuperAdmin(async (client) => {
      const r = await client.query(
        `UPDATE tenants SET
          configuracion = configuracion || jsonb_build_object('qr_pago_url', $1::text, 'qr_habilitado', true),
          updated_at = NOW()
         WHERE id = $2 RETURNING *`,
        [url, req.tenantId]
      );
      return r.rows[0];
    });
    await logAudit(req, {
      accion: 'ACTUALIZAR_QR_PAGO',
      entidad: 'tenants',
      entidadId: req.tenantId,
      resumen: `Actualizó imagen QR de pago del acueducto (${url})`,
      datosNuevos: { qr_pago_url: url },
    });
    return res.json({ ok: true, qr_pago_url: url, tenant: updated });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// ESTRATOS SOCIOECONÓMICOS / CATEGORÍAS TARIFARIAS POR ACUEDUCTO
// ============================================================================
const DEFAULT_ESTRATOS = [
  { codigo: 1, nombre: 'Estrato 1 - Bajo-Bajo', tipo_uso: 'RESIDENCIAL', subsidio_pct: 0 },
  { codigo: 2, nombre: 'Estrato 2 - Bajo', tipo_uso: 'RESIDENCIAL', subsidio_pct: 0 },
  { codigo: 3, nombre: 'Estrato 3 - Medio-Bajo', tipo_uso: 'RESIDENCIAL', subsidio_pct: 0 },
  { codigo: 4, nombre: 'Estrato 4 - Medio', tipo_uso: 'RESIDENCIAL', subsidio_pct: 0 },
  { codigo: 5, nombre: 'Estrato 5 - Medio-Alto', tipo_uso: 'RESIDENCIAL', subsidio_pct: 0 },
  { codigo: 6, nombre: 'Estrato 6 - Alto', tipo_uso: 'RESIDENCIAL', subsidio_pct: 0 },
];

function buildEstratosConfig(cfg, propRows = [], rangoRows = []) {
  const propMap = new Map(propRows.map((r) => [Number(r.estrato), Number(r.cnt)]));
  const rangoMap = new Map(rangoRows.map((r) => [Number(r.estrato), Number(r.cnt)]));
  const saved = Array.isArray(cfg?.estratos_config) && cfg.estratos_config.length > 0 ? cfg.estratos_config : null;
  const anyCounts = propMap.size > 0 || rangoMap.size > 0;

  const baseList = saved
    ? saved.map((e) => ({
        codigo: Number(e.codigo),
        nombre: String(e.nombre || `Estrato ${e.codigo}`).trim(),
        tipo_uso: e.tipo_uso || 'RESIDENCIAL',
        subsidio_pct: Number(e.subsidio_pct || 0),
        activo: e.activo !== false,
      }))
    : DEFAULT_ESTRATOS.map((d) => ({
        ...d,
        activo: anyCounts ? propMap.has(d.codigo) || rangoMap.has(d.codigo) : d.codigo <= 3,
      }));

  const seen = new Set(baseList.map((e) => e.codigo));
  for (const cod of new Set([...propMap.keys(), ...rangoMap.keys()])) {
    if (Number.isInteger(cod) && cod > 0 && !seen.has(cod)) {
      seen.add(cod);
      baseList.push({
        codigo: cod,
        nombre: `Estrato / Categoría ${cod}`,
        tipo_uso: 'ESPECIAL',
        subsidio_pct: 0,
        activo: true,
      });
    }
  }

  return baseList
    .sort((a, b) => a.codigo - b.codigo)
    .map((e) => ({
      ...e,
      predios_count: propMap.get(e.codigo) || 0,
      rangos_count: rangoMap.get(e.codigo) || 0,
    }));
}

async function fetchTenantEstratos(client, tenantId) {
  const tRes = await client.query(`SELECT configuracion FROM tenants WHERE id = $1`, [tenantId]);
  const cfg = tRes.rows[0]?.configuracion || {};
  const pRes = await client.query(
    `SELECT COALESCE(estrato, 1)::int AS estrato, COUNT(*)::int AS cnt FROM propiedades WHERE tenant_id = $1 GROUP BY 1`,
    [tenantId]
  );
  const rRes = await client.query(
    `SELECT estrato::int AS estrato, COUNT(*)::int AS cnt FROM concepto_rangos WHERE tenant_id = $1 AND estrato IS NOT NULL GROUP BY 1`,
    [tenantId]
  );
  const estratos = buildEstratosConfig(cfg, pRes.rows, rRes.rows);
  const total_propiedades = pRes.rows.reduce((acc, r) => acc + Number(r.cnt || 0), 0);
  return { usa_estratos: Boolean(cfg.usa_estratos), estratos, total_propiedades };
}

router.get('/estratos', async (req, res) => {
  try {
    const data = await withSuperAdmin((client) => fetchTenantEstratos(client, req.tenantId));
    return res.json(data);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.put('/estratos', ADMIN_OR_GESTOR, async (req, res) => {
  try {
    const { usa_estratos, estratos } = req.body;
    if (!Array.isArray(estratos) || estratos.length === 0) {
      return res.status(400).json({ error: 'Debe configurar al menos un estrato o categoría' });
    }
    const seen = new Set();
    const cleaned = [];
    for (const item of estratos) {
      const codigo = parseInt(item.codigo, 10);
      const nombre = String(item.nombre || '').trim();
      if (!Number.isInteger(codigo) || codigo < 1 || codigo > 99) {
        return res.status(400).json({ error: `Código de estrato inválido: ${item.codigo} (use entero 1–99)` });
      }
      if (seen.has(codigo)) {
        return res.status(400).json({ error: `Código de estrato duplicado: ${codigo}` });
      }
      if (!nombre) {
        return res.status(400).json({ error: `El estrato #${codigo} requiere un nombre o descripción` });
      }
      seen.add(codigo);
      cleaned.push({
        codigo,
        nombre,
        tipo_uso: item.tipo_uso || 'RESIDENCIAL',
        subsidio_pct: Number(item.subsidio_pct || 0),
        activo: item.activo !== false,
      });
    }
    cleaned.sort((a, b) => a.codigo - b.codigo);

    const data = await withSuperAdmin(async (client) => {
      await client.query(
        `UPDATE tenants SET
           configuracion = configuracion || jsonb_build_object('usa_estratos', $1::boolean, 'estratos_config', $2::jsonb),
           updated_at = NOW()
         WHERE id = $3`,
        [Boolean(usa_estratos), JSON.stringify(cleaned), req.tenantId]
      );
      return fetchTenantEstratos(client, req.tenantId);
    });

    await logAudit(req, {
      accion: 'CONFIGURAR_ESTRATOS',
      entidad: 'tenants',
      entidadId: req.tenantId,
      resumen: `Configuró estratos del acueducto (usa_estratos=${Boolean(usa_estratos)}, ${cleaned.filter((e) => e.activo).length} activos)`,
      datosNuevos: { usa_estratos: Boolean(usa_estratos), estratos: cleaned },
    });
    return res.json({ ok: true, ...data });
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

function parsePagination(query, defaultLimit = 50) {
  const paginated = query.paginated === '1';
  const page = Math.max(1, parseInt(query.page, 10) || 1);
  const limit = Math.min(200, Math.max(1, parseInt(query.limit, 10) || defaultLimit));
  return { paginated, page, limit, offset: (page - 1) * limit };
}

// ============================================================================
// TERCEROS (PROPIETARIOS / USUARIOS)
// ============================================================================
router.get('/terceros', async (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    const { paginated, page, limit, offset } = parsePagination(req.query, 50);
    const data = await withTenant(req.tenantId, async (client) => {
      const params = [req.tenantId];
      const search = buildMultiTokenSearch(
        [
          't.documento',
          't.codigo',
          't.nombres',
          't.apellidos',
          't.telefono',
          't.whatsapp',
          't.correo',
          't.direccion',
          't.clasificacion',
          `(SELECT string_agg(CAST(s.codigo_suscripcion AS TEXT), ' ') FROM suscripciones s WHERE s.tenant_id = $1 AND s.tercero_id = t.id)`,
          `(SELECT string_agg(concat_ws(' ', p.numero_medidor, p.direccion, b.nombre), ' ') FROM propiedades p LEFT JOIN barrios b ON b.id = p.barrio_id WHERE p.tenant_id = $1 AND p.propietario_id = t.id)`,
        ],
        q,
        params.length + 1
      );
      let searchClause = '';
      if (search.clause) {
        params.push(...search.params);
        searchClause = `AND ${search.clause}`;
      }

      let total = null;
      if (paginated) {
        const cntRes = await client.query(
          `SELECT COUNT(*)::int AS total FROM terceros t WHERE t.tenant_id = $1 ${searchClause}`,
          params
        );
        total = cntRes.rows[0].total;
      }

      const mainParams = [...params];
      let orderSql = 't.nombres ASC, t.apellidos ASC';
      if (search.clause) {
        mainParams.push(search.folded);
        const exactIdx = mainParams.length;
        orderSql = `CASE
            WHEN ${sqlFold('t.documento')} = $${exactIdx}
              OR ${sqlFold('t.codigo')} = $${exactIdx}
              OR EXISTS (SELECT 1 FROM suscripciones s WHERE s.tenant_id = $1 AND s.tercero_id = t.id AND CAST(s.codigo_suscripcion AS TEXT) = $${exactIdx}) THEN 0
            WHEN EXISTS (SELECT 1 FROM propiedades p WHERE p.tenant_id = $1 AND p.propietario_id = t.id AND ${sqlFold('p.numero_medidor')} = $${exactIdx}) THEN 1
            WHEN ${sqlFold('t.documento')} LIKE $${exactIdx} || '%'
              OR ${sqlFold('t.nombres')} LIKE $${exactIdx} || '%'
              OR ${sqlFold('t.apellidos')} LIKE $${exactIdx} || '%' THEN 2
            ELSE 3
          END ASC, t.nombres ASC, t.apellidos ASC`;
      }

      const limitIdx = mainParams.length + 1;
      const offsetIdx = mainParams.length + 2;
      const r = await client.query(
        `SELECT t.*,
                (SELECT COUNT(*)::int FROM propiedades p WHERE p.tenant_id = $1 AND p.propietario_id = t.id) AS total_propiedades,
                (SELECT COUNT(*)::int FROM suscripciones s WHERE s.tenant_id = $1 AND s.tercero_id = t.id) AS total_suscripciones
         FROM terceros t
         WHERE t.tenant_id = $1 ${searchClause}
         ORDER BY ${orderSql}
         LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
        [...mainParams, limit, offset]
      );
      if (!paginated) return r.rows;
      return { items: r.rows, total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
    });
    return res.json(data);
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
    const { paginated, page, limit, offset } = parsePagination(req.query, 50);
    const data = await withTenant(req.tenantId, async (client) => {
      await ensureGpsSchema(client);
      const params = [req.tenantId];
      const search = buildMultiTokenSearch(
        [
          'p.numero_medidor',
          'p.direccion',
          'p.observaciones',
          'b.nombre',
          't.documento',
          't.nombres',
          't.apellidos',
          't.telefono',
          `(SELECT string_agg(CAST(s.codigo_suscripcion AS TEXT), ' ') FROM suscripciones s WHERE s.tenant_id = $1 AND s.propiedad_id = p.id)`,
        ],
        q,
        params.length + 1
      );
      let searchClause = '';
      if (search.clause) {
        params.push(...search.params);
        searchClause = `AND ${search.clause}`;
      }

      let total = null;
      if (paginated) {
        const cntSql = search.clause
          ? `SELECT COUNT(*)::int AS total FROM propiedades p
             INNER JOIN terceros t ON t.id = p.propietario_id
             LEFT JOIN barrios b ON b.id = p.barrio_id
             WHERE p.tenant_id = $1 ${searchClause}`
          : `SELECT COUNT(*)::int AS total FROM propiedades p WHERE p.tenant_id = $1`;
        const cntRes = await client.query(cntSql, params);
        total = cntRes.rows[0].total;
      }

      const mainParams = [...params];
      let orderSql = 'p.id DESC';
      if (search.clause) {
        mainParams.push(search.folded);
        const exactIdx = mainParams.length;
        orderSql = `CASE
            WHEN ${sqlFold('p.numero_medidor')} = $${exactIdx}
              OR EXISTS (SELECT 1 FROM suscripciones s WHERE s.tenant_id = $1 AND s.propiedad_id = p.id AND CAST(s.codigo_suscripcion AS TEXT) = $${exactIdx}) THEN 0
            WHEN ${sqlFold('t.documento')} = $${exactIdx} THEN 1
            WHEN ${sqlFold('p.numero_medidor')} LIKE $${exactIdx} || '%' OR ${sqlFold('t.documento')} LIKE $${exactIdx} || '%' THEN 2
            WHEN ${sqlFold('t.nombres')} LIKE $${exactIdx} || '%' OR ${sqlFold('t.apellidos')} LIKE $${exactIdx} || '%' OR ${sqlFold('p.direccion')} LIKE $${exactIdx} || '%' THEN 3
            ELSE 4
          END ASC, p.id DESC`;
      }

      const limitIdx = mainParams.length + 1;
      const offsetIdx = mainParams.length + 2;
      const exactIdxForSel = search.clause ? params.length + 1 : null;
      const codSusExpr = exactIdxForSel
        ? `COALESCE((SELECT s.codigo_suscripcion FROM suscripciones s WHERE s.tenant_id = $1 AND s.propiedad_id = p.id AND CAST(s.codigo_suscripcion AS TEXT) = $${exactIdxForSel} LIMIT 1), (SELECT MIN(s.codigo_suscripcion) FROM suscripciones s WHERE s.tenant_id = $1 AND s.propiedad_id = p.id))`
        : `(SELECT MIN(s.codigo_suscripcion) FROM suscripciones s WHERE s.tenant_id = $1 AND s.propiedad_id = p.id)`;
      const r = await client.query(
        `SELECT p.*, b.nombre AS barrio_nombre,
                t.documento AS propietario_documento,
                TRIM(t.nombres || ' ' || t.apellidos) AS propietario_nombre,
                ${codSusExpr} AS codigo_suscripcion,
                (SELECT string_agg(CAST(s.codigo_suscripcion AS TEXT), ', ' ORDER BY s.codigo_suscripcion) FROM suscripciones s WHERE s.tenant_id = $1 AND s.propiedad_id = p.id) AS suscripciones_codigos
         FROM propiedades p
         INNER JOIN terceros t ON t.id = p.propietario_id
         LEFT JOIN barrios b ON b.id = p.barrio_id
         WHERE p.tenant_id = $1 ${searchClause}
         ORDER BY ${orderSql}
         LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
        [...mainParams, limit, offset]
      );
      if (!paginated) return r.rows;
      return { items: r.rows, total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
    });
    return res.json(data);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.post('/propiedades', async (req, res) => {
  try {
    const { barrio_id, propietario_id, numero_medidor, digitos_medidor, direccion, estrato, alto_riesgo, coordenadas, latitud, longitud, precision_gps, observaciones } = req.body;
    const coords = parseCoordPair(latitud, longitud, coordenadas);
    const precGps = precision_gps !== undefined && precision_gps !== null && precision_gps !== '' ? Number(Number(precision_gps).toFixed(2)) : null;
    const created = await withTenant(req.tenantId, async (client) => {
      await ensureGpsSchema(client);
      const r = await client.query(
        `INSERT INTO propiedades (tenant_id, barrio_id, propietario_id, numero_medidor, digitos_medidor, direccion, estrato, alto_riesgo, coordenadas, latitud, longitud, precision_gps, gps_actualizado_at, observaciones)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
        [
          req.tenantId, barrio_id || null, propietario_id, numero_medidor.trim(), Number(digitos_medidor || 5),
          direccion.trim(), Number(estrato || 1), Boolean(alto_riesgo),
          coords ? coords.text : (coordenadas || null),
          coords ? coords.lat : null,
          coords ? coords.lng : null,
          precGps,
          coords ? new Date() : null,
          observaciones || null,
        ]
      );
      return r.rows[0];
    });
    return res.status(201).json(created);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.put('/propiedades/:id', ADMIN_OR_GESTOR, async (req, res) => {
  try {
    const { barrio_id, direccion, estrato, alto_riesgo, digitos_medidor, estado, observaciones, latitud, longitud, precision_gps, coordenadas } = req.body;
    const coords = parseCoordPair(latitud, longitud, coordenadas);
    const precGps = precision_gps !== undefined && precision_gps !== null && precision_gps !== '' ? Number(Number(precision_gps).toFixed(2)) : null;

    const { before, after } = await withTenant(req.tenantId, async (client) => {
      await ensureGpsSchema(client);
      const cur = await client.query(`SELECT * FROM propiedades WHERE id = $1 AND tenant_id = $2`, [req.params.id, req.tenantId]);
      if (cur.rows.length === 0) throw new Error('Propiedad no encontrada');
      const prev = cur.rows[0];
      const nextEstrato = estrato !== undefined && estrato !== null && estrato !== '' ? Number(estrato) : null;
      const nextObs = observaciones !== undefined ? (observaciones || null) : prev.observaciones;

      const r = await client.query(
        `UPDATE propiedades SET
          barrio_id = COALESCE($1, barrio_id),
          direccion = COALESCE($2, direccion),
          estrato = COALESCE($3, estrato),
          alto_riesgo = COALESCE($4, alto_riesgo),
          digitos_medidor = COALESCE($5, digitos_medidor),
          estado = COALESCE($6, estado),
          observaciones = $7,
          latitud = COALESCE($8, latitud),
          longitud = COALESCE($9, longitud),
          precision_gps = COALESCE($10, precision_gps),
          coordenadas = COALESCE($11, coordenadas),
          gps_actualizado_at = CASE WHEN $8 IS NOT NULL THEN NOW() ELSE gps_actualizado_at END,
          updated_at = NOW()
         WHERE id = $12 AND tenant_id = $13 RETURNING *`,
        [
          barrio_id ?? null, direccion ?? null, nextEstrato, alto_riesgo ?? null,
          digitos_medidor ?? null, estado ?? null, nextObs,
          coords ? coords.lat : null, coords ? coords.lng : null, precGps, coords ? coords.text : null,
          req.params.id, req.tenantId,
        ]
      );
      const upd = r.rows[0];
      if (nextEstrato !== null && nextEstrato !== Number(prev.estrato)) {
        await client.query(
          `INSERT INTO propiedad_historial (tenant_id, propiedad_id, tipo_evento, valor_anterior, valor_nuevo, observaciones, usuario_id)
           VALUES ($1,$2,'CAMBIO_ESTRATO',$3::jsonb,$4::jsonb,$5,$6)`,
          [req.tenantId, prev.id, JSON.stringify({ estrato: prev.estrato }), JSON.stringify({ estrato: nextEstrato }), observaciones || 'Actualización de estrato desde Propiedades', req.user.id]
        );
      }
      return { before: prev, after: upd };
    });
    if (Number(before.estrato) !== Number(after.estrato)) {
      await logAudit(req, {
        accion: 'CAMBIO_ESTRATO',
        entidad: 'propiedades',
        entidadId: req.params.id,
        resumen: `Cambió estrato del predio ${after.direccion} (Med: ${after.numero_medidor}): Est. ${before.estrato} -> Est. ${after.estrato}`,
        datosAnteriores: { estrato: before.estrato },
        datosNuevos: { estrato: after.estrato },
      });
    }
    if (coords && (Number(before.latitud || 0) !== Number(after.latitud || 0) || Number(before.longitud || 0) !== Number(after.longitud || 0))) {
      await logAudit(req, {
        accion: 'ACTUALIZAR_GPS_PROPIEDAD',
        entidad: 'propiedades',
        entidadId: req.params.id,
        resumen: `Actualizó coordenadas GPS del predio ${after.direccion} (Med: ${after.numero_medidor}) a ${after.latitud}, ${after.longitud}`,
        datosAnteriores: { latitud: before.latitud, longitud: before.longitud },
        datosNuevos: { latitud: after.latitud, longitud: after.longitud, precision_gps: after.precision_gps },
      });
    }
    return res.json(after);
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

// Obtener última lectura registrada y valor de medidor desde Tarifas para el formulario de Cambio de Medidor
router.get('/propiedades/:id/cambio-medidor-info', ADMIN_OR_GESTOR, async (req, res) => {
  try {
    const info = await withTenant(req.tenantId, async (client) => {
      const pRes = await client.query(`SELECT * FROM propiedades WHERE id = $1 AND tenant_id = $2`, [req.params.id, req.tenantId]);
      if (pRes.rows.length === 0) throw new Error('Propiedad no encontrada');
      const prop = pRes.rows[0];

      const susRes = await client.query(
        `SELECT id, codigo_suscripcion FROM suscripciones WHERE propiedad_id = $1 AND tenant_id = $2 AND estado = 'ACTIVA' ORDER BY id ASC LIMIT 1`,
        [prop.id, req.tenantId]
      );
      const sus = susRes.rows[0] || null;

      let ultimaLectura = {
        valor: 0,
        lectura_anterior_activa: 0,
        periodo_nombre: '',
        fecha_lectura: null,
        tiene_lectura_activa: false,
      };

      const filterField = sus ? 'l.suscripcion_id = $2' : 'l.propiedad_id = $2';
      const filterId = sus ? sus.id : prop.id;

      const lecActRes = await client.query(
        `SELECT l.lectura_anterior, l.lectura_actual, l.realizada, l.fecha_lectura, per.nombre AS periodo_nombre
         FROM lecturas l
         LEFT JOIN periodos per ON per.id = l.periodo_id
         WHERE l.tenant_id = $1 AND ${filterField} AND l.estado = 'ACTIVA'
         ORDER BY l.id DESC LIMIT 1`,
        [req.tenantId, filterId]
      );
      const lecAct = lecActRes.rows[0] || null;

      const lecHistRes = await client.query(
        `SELECT l.lectura_anterior, l.lectura_actual, l.realizada, l.fecha_lectura, per.nombre AS periodo_nombre
         FROM lecturas l
         LEFT JOIN periodos per ON per.id = l.periodo_id
         WHERE l.tenant_id = $1 AND ${filterField} AND l.estado <> 'ANULADA'
           AND (l.realizada = TRUE OR l.lectura_actual > 0)
         ORDER BY COALESCE(per.numero_periodo, 0) DESC, l.id DESC LIMIT 1`,
        [req.tenantId, filterId]
      );
      const lecHist = lecHistRes.rows[0] || null;

      if (lecAct) {
        const valAct = lecAct.realizada && Number(lecAct.lectura_actual) > 0
          ? Number(lecAct.lectura_actual)
          : Number(lecAct.lectura_anterior || 0) > 0
          ? Number(lecAct.lectura_anterior)
          : Number(lecHist?.lectura_actual || 0);
        ultimaLectura = {
          valor: valAct,
          lectura_anterior_activa: Number(lecAct.lectura_anterior || 0),
          periodo_nombre: lecAct.periodo_nombre || lecHist?.periodo_nombre || '',
          fecha_lectura: lecAct.fecha_lectura || lecHist?.fecha_lectura || null,
          tiene_lectura_activa: true,
        };
      } else if (lecHist) {
        ultimaLectura = {
          valor: Number(lecHist.lectura_actual || 0),
          lectura_anterior_activa: Number(lecHist.lectura_actual || 0),
          periodo_nombre: lecHist.periodo_nombre || '',
          fecha_lectura: lecHist.fecha_lectura || null,
          tiene_lectura_activa: false,
        };
      }

      const conRes = await client.query(
        `SELECT id, codigo, nombre, tipo_calculo, valor_fijo, activo
         FROM conceptos
         WHERE tenant_id = $1 AND COALESCE(valor_fijo, 0) > 0
           AND tipo_calculo IN ('FIJO', 'MANUAL')
         ORDER BY
           CASE
             WHEN (UPPER(COALESCE(codigo,'') || ' ' || COALESCE(nombre,'')) ~ '(MEDIDOR|CONTADOR)')
              AND UPPER(COALESCE(codigo,'') || ' ' || COALESCE(nombre,'')) NOT LIKE '%LIMPIEZA%'
             THEN 0 ELSE 1
           END ASC,
           activo DESC,
           orden_impresion ASC,
           id ASC`,
        [req.tenantId]
      );

      const conceptosTarifa = conRes.rows.map((c) => ({
        concepto_id: c.id,
        codigo: c.codigo,
        nombre: c.nombre,
        valor: Number(c.valor_fijo || 0),
        activo: Boolean(c.activo),
        es_medidor:
          /(MEDIDOR|CONTADOR)/i.test(`${c.codigo || ''} ${c.nombre || ''}`) &&
          !/LIMPIEZA/i.test(`${c.codigo || ''} ${c.nombre || ''}`),
      }));

      const tarifaMedidor = conceptosTarifa.find((c) => c.es_medidor) || null;

      return {
        propiedad_id: prop.id,
        numero_medidor: prop.numero_medidor,
        suscripcion_id: sus?.id || null,
        codigo_suscripcion: sus?.codigo_suscripcion || null,
        ultima_lectura: ultimaLectura,
        tarifa_medidor: tarifaMedidor,
        conceptos_tarifa: conceptosTarifa,
      };
    });
    return res.json(info);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// Cambio de medidor (con consumo de cierre, lectura inicial del nuevo medidor y cobro opcional)
router.post('/propiedades/:id/cambiar-medidor', ADMIN_OR_GESTOR, async (req, res) => {
  try {
    const { nuevo_numero_medidor, digitos_medidor, lectura_final_anterior, lectura_inicial_nuevo, facturar_cambio, valor_cambio, concepto_id, concepto_nombre, observaciones } = req.body;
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
          let validConceptoId = null;
          if (concepto_id) {
            const cChk = await client.query(`SELECT id FROM conceptos WHERE id = $1 AND tenant_id = $2`, [Number(concepto_id), req.tenantId]);
            if (cChk.rows.length > 0) validConceptoId = cChk.rows[0].id;
          }
          const descCargo = `${concepto_nombre || 'Cambio de medidor'} (Med. ${nuevo_numero_medidor.trim()})`;
          await client.query(
            `INSERT INTO suscripcion_cargos (tenant_id, suscripcion_id, concepto_id, descripcion, valor, tipo, estado, observaciones)
             VALUES ($1,$2,$3,$4,$5,'CAMBIO_MEDIDOR','PENDIENTE',$6)`,
            [req.tenantId, susId, validConceptoId, descCargo, Number(valor_cambio), observaciones || null]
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
    const { paginated, page, limit, offset } = parsePagination(req.query, 50);
    const data = await withTenant(req.tenantId, async (client) => {
      const params = [req.tenantId];
      const search = buildMultiTokenSearch(
        [
          'CAST(s.codigo_suscripcion AS TEXT)',
          'p.numero_medidor',
          't.documento',
          't.codigo',
          't.nombres',
          't.apellidos',
          't.telefono',
          't.whatsapp',
          't.correo',
          'p.direccion',
          'b.nombre',
          'c.nombre',
          'l.nombre',
          's.estado',
        ],
        q,
        params.length + 1
      );
      let searchClause = '';
      if (search.clause) {
        params.push(...search.params);
        searchClause = `AND ${search.clause}`;
      }

      let total = null;
      if (paginated) {
        const cntSql = search.clause
          ? `SELECT COUNT(*)::int AS total
             FROM suscripciones s
             INNER JOIN terceros t ON t.id = s.tercero_id
             INNER JOIN propiedades p ON p.id = s.propiedad_id
             LEFT JOIN barrios b ON b.id = p.barrio_id
             INNER JOIN ciclos c ON c.id = s.ciclo_id
             INNER JOIN liquidaciones l ON l.id = s.liquidacion_id
             WHERE s.tenant_id = $1 ${searchClause}`
          : `SELECT COUNT(*)::int AS total FROM suscripciones s WHERE s.tenant_id = $1`;
        const cntRes = await client.query(cntSql, params);
        total = cntRes.rows[0].total;
      }

      const mainParams = [...params];
      let orderSql = 's.codigo_suscripcion ASC';
      if (search.clause) {
        mainParams.push(search.folded);
        const exactIdx = mainParams.length;
        orderSql = `CASE
            WHEN CAST(s.codigo_suscripcion AS TEXT) = $${exactIdx} THEN 0
            WHEN ${sqlFold('p.numero_medidor')} = $${exactIdx} OR ${sqlFold('t.documento')} = $${exactIdx} THEN 1
            WHEN CAST(s.codigo_suscripcion AS TEXT) LIKE $${exactIdx} || '%' THEN 2
            WHEN ${sqlFold('p.numero_medidor')} LIKE $${exactIdx} || '%' OR ${sqlFold('t.documento')} LIKE $${exactIdx} || '%' THEN 3
            WHEN ${sqlFold('t.nombres')} LIKE $${exactIdx} || '%' OR ${sqlFold('t.apellidos')} LIKE $${exactIdx} || '%' OR ${sqlFold('p.direccion')} LIKE $${exactIdx} || '%' THEN 4
            ELSE 5
          END ASC, s.codigo_suscripcion ASC`;
      }

      const limitIdx = mainParams.length + 1;
      const offsetIdx = mainParams.length + 2;
      const r = await client.query(
        `SELECT s.*,
                t.documento AS tercero_documento, TRIM(t.nombres || ' ' || t.apellidos) AS tercero_nombre, t.telefono, t.correo,
                p.numero_medidor, p.direccion, p.estrato, b.nombre AS barrio_nombre,
                c.nombre AS ciclo_nombre, l.nombre AS liquidacion_nombre,
                (SELECT COALESCE(SUM(f.saldo), 0)::numeric FROM facturas f
                 WHERE f.tenant_id = $1 AND f.suscripcion_id = s.id AND f.estado IN ('EMITIDA','PARCIAL','VENCIDA')) AS saldo_total
         FROM suscripciones s
         INNER JOIN terceros t ON t.id = s.tercero_id
         INNER JOIN propiedades p ON p.id = s.propiedad_id
         LEFT JOIN barrios b ON b.id = p.barrio_id
         INNER JOIN ciclos c ON c.id = s.ciclo_id
         INNER JOIN liquidaciones l ON l.id = s.liquidacion_id
         WHERE s.tenant_id = $1 ${searchClause}
         ORDER BY ${orderSql}
         LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
        [...mainParams, limit, offset]
      );
      if (!paginated) return r.rows;
      return { items: r.rows, total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
    });
    return res.json(data);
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

      const resumenPorCiclo = {};
      for (const c of ciclos.rows) {
        const persCiclo = periodos.rows.filter((p) => p.ciclo_id === c.id);
        const perActivo = persCiclo.find((p) => p.estado === 'ACTIVO') || null;
        const perLecCerr = persCiclo.find((p) => p.estado === 'LECTURAS_CERRADAS') || null;
        const perCerradoReciente = persCiclo.find((p) => p.estado === 'CERRADO') || null;

        const susRes = await client.query(
          `SELECT COUNT(*)::int AS c FROM suscripciones WHERE tenant_id = $1 AND ciclo_id = $2 AND estado = 'ACTIVA'`,
          [req.tenantId, c.id]
        );
        const susActivas = susRes.rows[0].c;

        let statsActivo = {
          facturas_emitidas: 0,
          facturas_borrador: 0,
          facturas_pagadas: 0,
          lecturas_totales: 0,
          lecturas_realizadas: 0,
          pendientes_app_movil: 0,
        };

        if (perActivo) {
          const fRes = await client.query(
            `SELECT
               COUNT(*) FILTER (WHERE estado <> 'ANULADA')::int AS vigentes,
               COUNT(*) FILTER (WHERE estado = 'BORRADOR')::int AS borrador,
               COUNT(*) FILTER (WHERE estado <> 'ANULADA' AND (valor_pagado > 0 OR estado IN ('PAGADA','PARCIAL')))::int AS con_pago,
               COUNT(DISTINCT suscripcion_id) FILTER (WHERE estado <> 'ANULADA')::int AS sus_facturadas
             FROM facturas
             WHERE tenant_id = $1 AND periodo_id = $2`,
            [req.tenantId, perActivo.id]
          );
          const lRes = await client.query(
            `SELECT
               COUNT(*)::int AS totales,
               COUNT(*) FILTER (WHERE realizada = TRUE)::int AS realizadas
             FROM lecturas
             WHERE tenant_id = $1 AND periodo_id = $2 AND estado <> 'ANULADA'`,
            [req.tenantId, perActivo.id]
          );
          const f = fRes.rows[0];
          const l = lRes.rows[0];
          statsActivo = {
            facturas_vigentes: f.vigentes,
            facturas_borrador: f.borrador,
            facturas_con_pago: f.con_pago,
            lecturas_totales: l.totales,
            lecturas_realizadas: l.realizadas,
            pendientes_app_movil: Math.max(0, susActivas - f.sus_facturadas),
          };
        }

        resumenPorCiclo[c.id] = {
          suscripciones_activas: susActivas,
          periodo_activo: perActivo,
          periodo_lecturas_cerradas: perLecCerr,
          periodo_cerrado_reciente: perCerradoReciente,
          puede_reversar: Boolean(perLecCerr || (perActivo && perCerradoReciente)),
          ...statsActivo,
        };
      }

      return { ciclos: ciclos.rows, periodos: periodos.rows, resumen_ciclos: resumenPorCiclo };
    });
    return res.json(data);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.post('/ciclos', ADMIN_ONLY, async (req, res) => {
  try {
    const {
      nombre, frecuencia_meses, dia_inicio, dia_fin, dias_lectura,
      dias_vencimiento, dias_suspension, dias_gracia_multa, cierre_automatico, mensaje_factura,
    } = req.body;
    const created = await withTenant(req.tenantId, async (client) => {
      const r = await client.query(
        `INSERT INTO ciclos (
          tenant_id, nombre, frecuencia_meses, dia_inicio, dia_fin, dias_lectura,
          dias_vencimiento, dias_suspension, dias_gracia_multa, cierre_automatico, mensaje_factura
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
        [
          req.tenantId, nombre, Number(frecuencia_meses || 2), Number(dia_inicio || 1),
          Number(dia_fin || 15), Number(dias_lectura || 15), Number(dias_vencimiento || 30),
          Number(dias_suspension || 40), Number(dias_gracia_multa || 1),
          Boolean(cierre_automatico), mensaje_factura || null,
        ]
      );
      return r.rows[0];
    });
    await logAudit(req, {
      accion: 'CREAR_CICLO',
      entidad: 'ciclos',
      entidadId: created.id,
      resumen: `Creó ciclo "${created.nombre}" (frecuencia ${created.frecuencia_meses}m, cierre_auto=${created.cierre_automatico})`,
      datosNuevos: created,
    });
    return res.status(201).json(created);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.put('/ciclos/:id', ADMIN_ONLY, async (req, res) => {
  try {
    const {
      nombre, frecuencia_meses, dia_inicio, dia_fin, dias_lectura,
      dias_vencimiento, dias_suspension, dias_gracia_multa, cierre_automatico, mensaje_factura,
    } = req.body;
    const { before, after } = await withTenant(req.tenantId, async (client) => {
      const cur = await client.query(`SELECT * FROM ciclos WHERE id = $1 AND tenant_id = $2`, [req.params.id, req.tenantId]);
      if (cur.rows.length === 0) throw new Error('Ciclo no encontrado');
      const r = await client.query(
        `UPDATE ciclos SET
          nombre = COALESCE($1, nombre),
          frecuencia_meses = COALESCE($2, frecuencia_meses),
          dia_inicio = COALESCE($3, dia_inicio),
          dia_fin = COALESCE($4, dia_fin),
          dias_lectura = COALESCE($5, dias_lectura),
          dias_vencimiento = COALESCE($6, dias_vencimiento),
          dias_suspension = COALESCE($7, dias_suspension),
          dias_gracia_multa = COALESCE($8, dias_gracia_multa),
          cierre_automatico = COALESCE($9, cierre_automatico),
          mensaje_factura = $10
         WHERE id = $11 AND tenant_id = $12 RETURNING *`,
        [
          nombre, frecuencia_meses !== undefined ? Number(frecuencia_meses) : null,
          dia_inicio !== undefined ? Number(dia_inicio) : null,
          dia_fin !== undefined ? Number(dia_fin) : null,
          dias_lectura !== undefined ? Number(dias_lectura) : null,
          dias_vencimiento !== undefined ? Number(dias_vencimiento) : null,
          dias_suspension !== undefined ? Number(dias_suspension) : null,
          dias_gracia_multa !== undefined ? Number(dias_gracia_multa) : null,
          cierre_automatico !== undefined ? Boolean(cierre_automatico) : null,
          mensaje_factura !== undefined ? mensaje_factura : cur.rows[0].mensaje_factura,
          req.params.id, req.tenantId,
        ]
      );
      return { before: cur.rows[0], after: r.rows[0] };
    });
    await logAudit(req, {
      accion: 'EDITAR_CICLO',
      entidad: 'ciclos',
      entidadId: after.id,
      resumen: `Configuró ciclo "${after.nombre}" (cierre_automatico=${after.cierre_automatico}, plazo pago=${after.dias_vencimiento}d)`,
      datosAnteriores: before,
      datosNuevos: after,
    });
    return res.json(after);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.post('/ciclos/ejecutar-cierres-programados', ADMIN_ONLY, async (req, res) => {
  try {
    const resultados = await ejecutarCierresProgramados(req.tenantId, req.user.id);
    return res.json({ ok: true, cerrados: resultados.length, resultados });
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

// Reversar último cierre de lecturas o cierre de período del ciclo (para corregir errores de operación)
router.post('/ciclos/:cicloId/reversar-cierre', ADMIN_ONLY, async (req, res) => {
  try {
    const cicloId = Number(req.params.cicloId);
    const eliminarFacturasSinPago = Boolean(req.body?.eliminar_facturas_sin_pago);

    const result = await withSuperAdmin(async (client) => {
      const lecCerrRes = await client.query(
        `SELECT * FROM periodos WHERE tenant_id = $1 AND ciclo_id = $2 AND estado = 'LECTURAS_CERRADAS'
         ORDER BY numero_periodo DESC LIMIT 1`,
        [req.tenantId, cicloId]
      );

      // Escenario A: Solo se ejecutó "Cerrar Lecturas" (el período actual aún está en LECTURAS_CERRADAS)
      if (lecCerrRes.rowCount > 0) {
        const perCerradoLec = lecCerrRes.rows[0];
        const perSigRes = await client.query(
          `SELECT * FROM periodos WHERE tenant_id = $1 AND ciclo_id = $2 AND numero_periodo > $3 AND estado = 'PROGRAMADO'
           ORDER BY numero_periodo ASC LIMIT 1`,
          [req.tenantId, cicloId, perCerradoLec.numero_periodo]
        );
        let lecturasEliminadas = 0;
        if (perSigRes.rowCount > 0) {
          const perSig = perSigRes.rows[0];
          const facChk = await client.query(
            `SELECT COUNT(*)::int AS c FROM facturas WHERE tenant_id = $1 AND periodo_id = $2 AND estado <> 'ANULADA'`,
            [req.tenantId, perSig.id]
          );
          if (facChk.rows[0].c > 0) {
            throw new Error(`El período programado "${perSig.nombre}" ya tiene facturas emitidas.`);
          }
          const delLec = await client.query(
            `DELETE FROM lecturas WHERE tenant_id = $1 AND periodo_id = $2`,
            [req.tenantId, perSig.id]
          );
          lecturasEliminadas = delLec.rowCount || 0;
        }

        // Reabrir lecturas del período que estaba en LECTURAS_CERRADAS
        const updLec = await client.query(
          `UPDATE lecturas l
           SET estado = CASE
             WHEN EXISTS (SELECT 1 FROM facturas f WHERE f.lectura_id = l.id AND f.estado <> 'ANULADA') THEN 'FACTURADA'
             ELSE 'ACTIVA'
           END,
           updated_at = NOW()
           WHERE l.tenant_id = $1 AND l.periodo_id = $2 AND l.estado = 'CERRADA'`,
          [req.tenantId, perCerradoLec.id]
        );
        await client.query(`UPDATE periodos SET estado = 'ACTIVO', updated_at = NOW() WHERE id = $1`, [perCerradoLec.id]);

        return {
          tipo: 'REVERSION_CIERRE_LECTURAS',
          periodo_reabierto: perCerradoLec,
          lecturas_reabiertas: updLec.rowCount || 0,
          lecturas_siguientes_eliminadas: lecturasEliminadas,
          facturas_eliminadas: 0,
        };
      }

      // Escenario B: Ya se ejecutó "Cerrar Período" -> hay un nuevo período ACTIVO y un período anterior CERRADO
      const actRes = await client.query(
        `SELECT * FROM periodos WHERE tenant_id = $1 AND ciclo_id = $2 AND estado = 'ACTIVO'
         ORDER BY numero_periodo DESC LIMIT 1`,
        [req.tenantId, cicloId]
      );
      if (actRes.rowCount === 0) {
        throw new Error('No hay ningún período ACTIVO o en LECTURAS_CERRADAS en este ciclo para reversar.');
      }
      const perNuevo = actRes.rows[0];

      const prevRes = await client.query(
        `SELECT * FROM periodos WHERE tenant_id = $1 AND ciclo_id = $2 AND numero_periodo < $3 AND estado = 'CERRADO'
         ORDER BY numero_periodo DESC LIMIT 1`,
        [req.tenantId, cicloId, perNuevo.numero_periodo]
      );
      if (prevRes.rowCount === 0) {
        throw new Error('No existe un período anterior CERRADO al cual reversar.');
      }
      const perAnterior = prevRes.rows[0];

      // Proteger pagos/recaudos existentes en el período nuevo
      const pagChk = await client.query(
        `SELECT COUNT(*)::int AS c
         FROM facturas f
         LEFT JOIN recaudo_detalles rd ON rd.factura_id = f.id
         LEFT JOIN recaudos r ON r.id = rd.recaudo_id AND r.estado = 'ACTIVO'
         WHERE f.tenant_id = $1 AND f.periodo_id = $2 AND (f.valor_pagado > 0 OR r.id IS NOT NULL)`,
        [req.tenantId, perNuevo.id]
      );
      if (pagChk.rows[0].c > 0) {
        throw new Error(`No se puede reversar: el período "${perNuevo.nombre}" ya tiene recaudos/pagos aplicados.`);
      }

      const facCntRes = await client.query(
        `SELECT COUNT(*)::int AS c FROM facturas WHERE tenant_id = $1 AND periodo_id = $2 AND estado <> 'ANULADA'`,
        [req.tenantId, perNuevo.id]
      );
      const cantFacturas = facCntRes.rows[0].c;
      if (cantFacturas > 0 && !eliminarFacturasSinPago) {
        throw new Error(
          `El período actual "${perNuevo.nombre}" tiene ${cantFacturas} factura(s) sin pago. Primero usa "Reversar Facturación del Período" o confirma la reversión eliminando facturas sin pago.`
        );
      }

      let facturasEliminadas = 0;
      if (cantFacturas > 0 || (await client.query(`SELECT COUNT(*)::int AS c FROM facturas WHERE tenant_id = $1 AND periodo_id = $2`, [req.tenantId, perNuevo.id])).rows[0].c > 0) {
        await client.query(
          `UPDATE suscripcion_cargos SET estado = 'PENDIENTE'
           WHERE tenant_id = $1 AND estado = 'FACTURADO'
             AND suscripcion_id IN (SELECT DISTINCT suscripcion_id FROM facturas WHERE tenant_id = $1 AND periodo_id = $2)`,
          [req.tenantId, perNuevo.id]
        );
        await client.query(`DELETE FROM notas WHERE tenant_id = $1 AND factura_id IN (SELECT id FROM facturas WHERE tenant_id = $1 AND periodo_id = $2)`, [req.tenantId, perNuevo.id]);
        const delFac = await client.query(`DELETE FROM facturas WHERE tenant_id = $1 AND periodo_id = $2`, [req.tenantId, perNuevo.id]);
        facturasEliminadas = delFac.rowCount || 0;
      }

      const delLec = await client.query(
        `DELETE FROM lecturas WHERE tenant_id = $1 AND periodo_id = $2`,
        [req.tenantId, perNuevo.id]
      );
      await client.query(`UPDATE periodos SET estado = 'PROGRAMADO', updated_at = NOW() WHERE id = $1`, [perNuevo.id]);

      const updLecAnt = await client.query(
        `UPDATE lecturas l
         SET estado = CASE
           WHEN EXISTS (SELECT 1 FROM facturas f WHERE f.lectura_id = l.id AND f.estado <> 'ANULADA') THEN 'FACTURADA'
           ELSE 'ACTIVA'
         END,
         updated_at = NOW()
         WHERE l.tenant_id = $1 AND l.periodo_id = $2 AND l.estado = 'CERRADA'`,
        [req.tenantId, perAnterior.id]
      );
      await client.query(`UPDATE periodos SET estado = 'ACTIVO', updated_at = NOW() WHERE id = $1`, [perAnterior.id]);

      const maxFacRes = await client.query(
        `SELECT COALESCE(MAX(numero_factura), 1000)::int AS max_num FROM facturas WHERE tenant_id = $1`,
        [req.tenantId]
      );
      await client.query(
        `UPDATE tenants SET configuracion = COALESCE(configuracion, '{}'::jsonb) || jsonb_build_object('consecutivo_factura_actual', $2::int), updated_at = NOW() WHERE id = $1`,
        [req.tenantId, maxFacRes.rows[0].max_num]
      );

      return {
        tipo: 'REVERSION_CIERRE_PERIODO',
        periodo_devuelto_a_programado: perNuevo,
        periodo_reabierto: perAnterior,
        facturas_eliminadas: facturasEliminadas,
        lecturas_nuevas_eliminadas: delLec.rowCount || 0,
        lecturas_reabiertas: updLecAnt.rowCount || 0,
      };
    });

    await logAudit(req, {
      accion: 'REVERSAR_CIERRE_PERIODO',
      entidad: 'ciclos',
      entidadId: cicloId,
      resumen: `Reversó cierre del ciclo #${cicloId} (${result.tipo}): reabrió "${result.periodo_reabierto.nombre}"`,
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
    const data = await withSuperAdmin(async (client) => {
      const conceptos = await client.query(`SELECT * FROM conceptos WHERE tenant_id = $1 ORDER BY activo DESC, orden_impresion ASC, id ASC`, [req.tenantId]);
      const rangos = await client.query(`SELECT * FROM concepto_rangos WHERE tenant_id = $1 ORDER BY concepto_id, estrato NULLS FIRST, rango_desde ASC`, [req.tenantId]);
      const liquidaciones = await client.query(
        `SELECT l.*,
                (SELECT COUNT(*)::int FROM suscripciones s WHERE s.tenant_id = $1 AND s.liquidacion_id = l.id) AS cant_suscripciones
         FROM liquidaciones l
         WHERE l.tenant_id = $1 ORDER BY l.activa DESC, l.id ASC`,
        [req.tenantId]
      );
      const liqConceptos = await client.query(`SELECT * FROM liquidacion_conceptos WHERE tenant_id = $1 ORDER BY orden ASC`, [req.tenantId]);
      const estrInfo = await fetchTenantEstratos(client, req.tenantId);

      const conceptosConRangos = conceptos.rows.map((c) => ({
        ...c,
        rangos: rangos.rows.filter((r) => r.concepto_id === c.id),
      }));
      const liqsConConceptos = liquidaciones.rows.map((l) => ({
        ...l,
        concepto_ids: liqConceptos.rows.filter((lc) => lc.liquidacion_id === l.id).map((lc) => lc.concepto_id),
      }));
      return {
        conceptos: conceptosConRangos,
        liquidaciones: liqsConConceptos,
        usa_estratos: estrInfo.usa_estratos,
        estratos: estrInfo.estratos,
      };
    });
    return res.json(data);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.post('/conceptos', ADMIN_OR_GESTOR, async (req, res) => {
  try {
    const { codigo, nombre, servicio, tipo_calculo, operacion, usa_estrato, valor_fijo, porcentaje, cuenta_puc_ingreso, orden_impresion, rangos } = req.body;
    const usaEst = Boolean(usa_estrato);
    const created = await withTenant(req.tenantId, async (client) => {
      const cRes = await client.query(
        `INSERT INTO conceptos (tenant_id, codigo, nombre, servicio, tipo_calculo, operacion, usa_estrato, valor_fijo, porcentaje, cuenta_puc_ingreso, orden_impresion)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
        [req.tenantId, codigo.toUpperCase().trim(), nombre.trim(), servicio || 'ACUEDUCTO', tipo_calculo || 'FIJO', operacion || 'SUMA', usaEst, Number(valor_fijo || 0), Number(porcentaje || 0), cuenta_puc_ingreso || '414505', Number(orden_impresion || 10)]
      );
      const con = cRes.rows[0];
      if (Array.isArray(rangos)) {
        for (const r of rangos) {
          await client.query(
            `INSERT INTO concepto_rangos (tenant_id, concepto_id, estrato, rango_desde, rango_hasta, valor_unitario, valor_fijo, etiqueta)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
            [req.tenantId, con.id, usaEst && r.estrato ? Number(r.estrato) : null, Number(r.rango_desde || 0), Number(r.rango_hasta || 999999), Number(r.valor_unitario || 0), Number(r.valor_fijo || 0), r.etiqueta || '']
          );
        }
      }
      return con;
    });
    await logAudit(req, {
      accion: 'CREAR_CONCEPTO',
      entidad: 'conceptos',
      entidadId: created.id,
      resumen: `Creó concepto tarifario "${created.nombre}" (${created.codigo}, ${created.tipo_calculo})`,
      datosNuevos: { ...created, rangos_count: Array.isArray(rangos) ? rangos.length : 0 },
    });
    return res.status(201).json(created);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.put('/conceptos/:id', ADMIN_OR_GESTOR, async (req, res) => {
  try {
    const { nombre, servicio, tipo_calculo, operacion, usa_estrato, orden_impresion, valor_fijo, porcentaje, cuenta_puc_ingreso, activo, rangos } = req.body;
    const { before, after } = await withTenant(req.tenantId, async (client) => {
      const cur = await client.query(`SELECT * FROM conceptos WHERE id = $1 AND tenant_id = $2`, [req.params.id, req.tenantId]);
      if (cur.rows.length === 0) throw new Error('Concepto no encontrado');
      const prev = cur.rows[0];
      const nextUsaEst = usa_estrato !== undefined ? Boolean(usa_estrato) : prev.usa_estrato;
      const cRes = await client.query(
        `UPDATE conceptos SET
          nombre = COALESCE($1, nombre),
          servicio = COALESCE($2, servicio),
          tipo_calculo = COALESCE($3, tipo_calculo),
          operacion = COALESCE($4, operacion),
          usa_estrato = COALESCE($5, usa_estrato),
          orden_impresion = COALESCE($6, orden_impresion),
          valor_fijo = COALESCE($7, valor_fijo),
          porcentaje = COALESCE($8, porcentaje),
          cuenta_puc_ingreso = COALESCE($9, cuenta_puc_ingreso),
          activo = COALESCE($10, activo)
         WHERE id = $11 AND tenant_id = $12 RETURNING *`,
        [
          nombre ?? null,
          servicio ?? null,
          tipo_calculo ?? null,
          operacion ?? null,
          usa_estrato !== undefined ? Boolean(usa_estrato) : null,
          orden_impresion !== undefined ? Number(orden_impresion) : null,
          valor_fijo !== undefined ? Number(valor_fijo) : null,
          porcentaje !== undefined ? Number(porcentaje) : null,
          cuenta_puc_ingreso ?? null,
          activo !== undefined ? Boolean(activo) : null,
          req.params.id,
          req.tenantId,
        ]
      );
      if (Array.isArray(rangos)) {
        await client.query(`DELETE FROM concepto_rangos WHERE concepto_id = $1 AND tenant_id = $2`, [req.params.id, req.tenantId]);
        for (const r of rangos) {
          await client.query(
            `INSERT INTO concepto_rangos (tenant_id, concepto_id, estrato, rango_desde, rango_hasta, valor_unitario, valor_fijo, etiqueta)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
            [req.tenantId, req.params.id, nextUsaEst && r.estrato ? Number(r.estrato) : null, Number(r.rango_desde || 0), Number(r.rango_hasta || 999999), Number(r.valor_unitario || 0), Number(r.valor_fijo || 0), r.etiqueta || '']
          );
        }
      }
      return { before: prev, after: cRes.rows[0] };
    });
    await logAudit(req, {
      accion: 'ACTUALIZAR_TARIFA',
      entidad: 'conceptos',
      entidadId: req.params.id,
      resumen: `Actualizó tarifa del concepto ${after?.nombre || req.params.id}`,
      datosAnteriores: before,
      datosNuevos: { nombre, servicio, tipo_calculo, usa_estrato, valor_fijo, porcentaje, activo, rangos },
    });
    return res.json(after);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.post('/liquidaciones', ADMIN_OR_GESTOR, async (req, res) => {
  try {
    const { nombre, descripcion, tipo_uso, activa, concepto_ids } = req.body;
    const created = await withTenant(req.tenantId, async (client) => {
      const lRes = await client.query(
        `INSERT INTO liquidaciones (tenant_id, nombre, descripcion, tipo_uso, activa) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
        [req.tenantId, nombre.trim(), descripcion || '', tipo_uso || 'RESIDENCIAL', activa !== false]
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
    await logAudit(req, {
      accion: 'CREAR_LIQUIDACION',
      entidad: 'liquidaciones',
      entidadId: created.id,
      resumen: `Creó plan de liquidación "${created.nombre}"`,
      datosNuevos: { ...created, concepto_ids },
    });
    return res.status(201).json(created);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.put('/liquidaciones/:id', ADMIN_OR_GESTOR, async (req, res) => {
  try {
    const { nombre, descripcion, tipo_uso, activa, concepto_ids } = req.body;
    const { before, after } = await withTenant(req.tenantId, async (client) => {
      const cur = await client.query(`SELECT * FROM liquidaciones WHERE id = $1 AND tenant_id = $2`, [req.params.id, req.tenantId]);
      if (cur.rows.length === 0) throw new Error('Liquidación no encontrada');
      const lRes = await client.query(
        `UPDATE liquidaciones SET
          nombre = COALESCE($1, nombre),
          descripcion = COALESCE($2, descripcion),
          tipo_uso = COALESCE($3, tipo_uso),
          activa = COALESCE($4, activa)
         WHERE id = $5 AND tenant_id = $6 RETURNING *`,
        [nombre ? nombre.trim() : null, descripcion ?? null, tipo_uso ?? null, activa !== undefined ? Boolean(activa) : null, req.params.id, req.tenantId]
      );
      if (Array.isArray(concepto_ids)) {
        await client.query(`DELETE FROM liquidacion_conceptos WHERE liquidacion_id = $1 AND tenant_id = $2`, [req.params.id, req.tenantId]);
        for (let i = 0; i < concepto_ids.length; i++) {
          await client.query(
            `INSERT INTO liquidacion_conceptos (tenant_id, liquidacion_id, concepto_id, orden) VALUES ($1,$2,$3,$4)`,
            [req.tenantId, req.params.id, concepto_ids[i], i + 1]
          );
        }
      }
      return { before: cur.rows[0], after: lRes.rows[0] };
    });
    await logAudit(req, {
      accion: 'ACTUALIZAR_LIQUIDACION',
      entidad: 'liquidaciones',
      entidadId: req.params.id,
      resumen: `Actualizó plan de liquidación "${after.nombre}"`,
      datosAnteriores: before,
      datosNuevos: { ...after, concepto_ids },
    });
    return res.json(after);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// MAPA INTERACTIVO GPS (GEORREFERENCIACIÓN DE PUNTOS DE LECTURA Y PREDIOS)
// ============================================================================
async function queryMapaData(client, tenantId, query = {}) {
  await ensureGpsSchema(client);

  const rutaId = query.ruta_id ? Number(query.ruta_id) : null;
  const barrioId = query.barrio_id ? Number(query.barrio_id) : null;
  const estado = (query.estado || 'TODOS').toUpperCase();
  const q = (query.q || '').trim();

  const perRes = await client.query(
    `SELECT id, nombre, numero_periodo FROM periodos WHERE tenant_id = $1 AND estado = 'ACTIVO' ORDER BY numero_periodo DESC LIMIT 1`,
    [tenantId]
  );
  const periodoActivo = perRes.rows[0] || null;
  const periodoId = periodoActivo?.id || -1;

  const params = [tenantId, periodoId];
  const clauses = [`s.tenant_id = $1`, `s.estado = 'ACTIVA'`];

  if (rutaId) {
    params.push(rutaId);
    clauses.push(`rd.ruta_id = $${params.length}`);
  }
  if (barrioId) {
    params.push(barrioId);
    clauses.push(`p.barrio_id = $${params.length}`);
  }
  if (estado === 'FACTURADAS') {
    clauses.push(`fp.suscripcion_id IS NOT NULL`);
  } else if (estado === 'PENDIENTES') {
    clauses.push(`fp.suscripcion_id IS NULL`);
  }

  const search = buildMultiTokenSearch(
    ['CAST(s.codigo_suscripcion AS TEXT)', 't.documento', 't.nombres', 't.apellidos', 'p.numero_medidor', 'p.direccion', 'b.nombre'],
    q,
    params.length + 1
  );
  if (search.clause) {
    params.push(...search.params);
    clauses.push(search.clause);
  }

  const r = await client.query(
    `SELECT s.id AS suscripcion_id, s.codigo_suscripcion,
            p.id AS propiedad_id, p.numero_medidor, p.direccion, p.estrato,
            p.latitud, p.longitud, p.precision_gps, p.coordenadas, p.gps_actualizado_at,
            b.id AS barrio_id, b.nombre AS barrio_nombre,
            TRIM(t.nombres || ' ' || t.apellidos) AS tercero_nombre, t.documento, t.telefono,
            rd.ruta_id, ru.nombre AS ruta_nombre,
            l.id AS lectura_id, l.lectura_anterior, l.lectura_actual, l.consumo,
            l.realizada AS lectura_realizada, l.fecha_lectura,
            l.latitud AS lectura_latitud, l.longitud AS lectura_longitud, l.precision_gps AS lectura_precision_gps,
            (fp.suscripcion_id IS NOT NULL) AS facturada_en_periodo
     FROM suscripciones s
     INNER JOIN terceros t ON t.id = s.tercero_id
     INNER JOIN propiedades p ON p.id = s.propiedad_id
     LEFT JOIN barrios b ON b.id = p.barrio_id
     LEFT JOIN ruta_detalle rd ON rd.tenant_id = $1 AND rd.suscripcion_id = s.id
     LEFT JOIN rutas ru ON ru.id = rd.ruta_id
     LEFT JOIN lecturas l ON l.tenant_id = $1 AND l.suscripcion_id = s.id AND l.periodo_id = $2 AND l.estado <> 'ANULADA'
     LEFT JOIN (
       SELECT DISTINCT fa.suscripcion_id
       FROM facturas fa
       WHERE fa.tenant_id = $1 AND fa.periodo_id = $2 AND fa.estado <> 'ANULADA'
     ) fp ON fp.suscripcion_id = s.id
     WHERE ${clauses.join(' AND ')}
     ORDER BY s.codigo_suscripcion ASC`,
    params
  );

  const puntos = [];
  const sinGps = [];
  let lecturasConGpsPeriodo = 0;

  for (const row of r.rows) {
    if (row.lectura_latitud != null && row.lectura_longitud != null) lecturasConGpsPeriodo++;
    const pair = parseCoordPair(
      row.latitud ?? row.lectura_latitud,
      row.longitud ?? row.lectura_longitud,
      row.coordenadas
    );
    if (pair) {
      puntos.push({
        ...row,
        latitud: pair.lat,
        longitud: pair.lng,
      });
    } else {
      sinGps.push(row);
    }
  }

  return {
    resumen: {
      total_suscripciones: r.rows.length,
      georreferenciadas: puntos.length,
      pendientes_gps: sinGps.length,
      lecturas_con_gps_periodo: lecturasConGpsPeriodo,
      periodo_activo: periodoActivo,
    },
    puntos,
    sinGps,
  };
}

router.get('/mapa/puntos', async (req, res) => {
  try {
    const data = await withTenant(req.tenantId, (client) => queryMapaData(client, req.tenantId, req.query));
    return res.json({
      resumen: data.resumen,
      puntos: data.puntos,
      sin_gps: data.sinGps.slice(0, 150),
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.get('/mapa/excel', async (req, res) => {
  try {
    const data = await withTenant(req.tenantId, (client) => queryMapaData(client, req.tenantId, req.query));
    const allRows = [
      ...data.puntos.map((p) => ({ ...p, _has_gps: true })),
      ...data.sinGps.map((p) => ({ ...p, _has_gps: false })),
    ].sort((a, b) => Number(a.codigo_suscripcion) - Number(b.codigo_suscripcion));

    const excelRows = allRows.map((p) => ({
      Suscripcion: p.codigo_suscripcion,
      Suscriptor: p.tercero_nombre,
      Documento: p.documento || '',
      Medidor: p.numero_medidor || '',
      Predio_Direccion: p.direccion || '',
      Vereda_Barrio: p.barrio_nombre || '',
      Ruta: p.ruta_nombre || '',
      Latitud: p._has_gps ? Number(p.latitud) : '',
      Longitud: p._has_gps ? Number(p.longitud) : '',
      Precision_GPS_m: p.precision_gps ?? p.lectura_precision_gps ?? '',
      Google_Maps_URL: p._has_gps ? `https://www.google.com/maps/search/?api=1&query=${p.latitud},${p.longitud}` : '',
      Estado_Periodo: p.facturada_en_periodo ? 'FACTURADA' : 'PENDIENTE',
      Ultima_Lectura: p.lectura_actual ?? '',
      Consumo_m3: p.consumo ?? '',
    }));

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(excelRows.length > 0 ? excelRows : [{ Mensaje: 'Sin registros para los filtros seleccionados' }]);
    XLSX.utils.book_append_sheet(wb, ws, 'COORDENADAS_GPS');
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="coordenadas_gps_acueducto.xlsx"');
    return res.send(buf);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

export default router;
