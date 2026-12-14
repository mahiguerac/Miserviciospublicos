import { Router } from 'express';
import fs from 'fs';
import path from 'path';
import multer from 'multer';
import { withSuperAdmin } from '../db/pool.js';
import { generarFacturaPDF } from '../services/pdfInvoice.js';
import bwipjs from 'bwip-js';

const router = Router();

const uploadsDir = path.resolve(process.cwd(), 'uploads', 'soportes');
fs.mkdirSync(uploadsDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadsDir),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '.jpg');
    cb(null, `soporte_${Date.now()}_${Math.floor(Math.random() * 1000)}${ext}`);
  },
});
const upload = multer({ storage, limits: { fileSize: 8 * 1024 * 1024 } });

// Listar acueductos activos para el selector del portal público
router.get('/acueductos', async (_req, res) => {
  try {
    const rows = await withSuperAdmin(async (client) => {
      const r = await client.query(
        `SELECT id, codigo, nombre, municipio, departamento,
                configuracion->>'pago_electronico_activo' AS pago_electronico_activo,
                configuracion->>'pasarela_url' AS pasarela_url,
                configuracion->>'cuentas_bancarias' AS cuentas_bancarias
         FROM tenants WHERE estado = 'ACTIVO' ORDER BY nombre ASC`
      );
      return r.rows;
    });
    return res.json(rows);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Consultar facturas con mínimo 2 datos: documento + codigo_suscripcion (+ tenant_id)
router.post('/consultar', async (req, res) => {
  try {
    const { tenant_id, documento, codigo_suscripcion } = req.body;
    if (!tenant_id || !documento || !codigo_suscripcion) {
      return res.status(400).json({ error: 'Debe seleccionar el acueducto e ingresar su documento y número de suscripción' });
    }

    const data = await withSuperAdmin(async (client) => {
      const tRes = await client.query(`SELECT id, nombre, nit, municipio, logo_url, configuracion FROM tenants WHERE id = $1 AND estado = 'ACTIVO'`, [tenant_id]);
      if (tRes.rows.length === 0) throw new Error('Acueducto no encontrado');

      const sRes = await client.query(
        `SELECT s.id, s.codigo_suscripcion, s.estado,
                t.documento, TRIM(t.nombres || ' ' || t.apellidos) AS tercero_nombre,
                p.numero_medidor, p.direccion, b.nombre AS barrio_nombre
         FROM suscripciones s
         INNER JOIN terceros t ON t.id = s.tercero_id
         INNER JOIN propiedades p ON p.id = s.propiedad_id
         LEFT JOIN barrios b ON b.id = p.barrio_id
         WHERE s.tenant_id = $1 AND s.codigo_suscripcion = $2 AND TRIM(t.documento) = TRIM($3)
         LIMIT 1`,
        [tenant_id, Number(codigo_suscripcion), String(documento)]
      );
      if (sRes.rows.length === 0) {
        throw new Error('No se encontró ninguna suscripción que coincida con ese documento y número de suscripción');
      }
      const sus = sRes.rows[0];

      const fRes = await client.query(
        `SELECT f.id, f.numero_factura, f.fecha_emision, f.fecha_vencimiento, f.consumo,
                f.valor_actual, f.valor_pagado, f.saldo, f.estado, per.nombre AS periodo_nombre
         FROM facturas f
         INNER JOIN periodos per ON per.id = f.periodo_id
         WHERE f.tenant_id = $1 AND f.suscripcion_id = $2 AND f.estado <> 'ANULADA'
         ORDER BY f.id DESC LIMIT 12`,
        [tenant_id, sus.id]
      );

      const cpRes = await client.query(
        `SELECT id, banco, referencia, fecha_consignacion, valor_reportado, estado, observaciones_admin, created_at
         FROM comprobantes_pago_portal
         WHERE tenant_id = $1 AND suscripcion_id = $2 ORDER BY created_at DESC LIMIT 10`,
        [tenant_id, sus.id]
      );

      const cfg = tRes.rows[0].configuracion || {};
      return {
        tenant: {
          id: tRes.rows[0].id,
          nombre: tRes.rows[0].nombre,
          nit: tRes.rows[0].nit,
          logo_url: tRes.rows[0].logo_url || cfg.logo_url || '',
          pago_electronico_activo: Boolean(cfg.pago_electronico_activo),
          pasarela_url: cfg.pasarela_url || '',
          cuentas_bancarias: cfg.cuentas_bancarias || '',
          qr_habilitado: Boolean(cfg.qr_habilitado !== false && (cfg.qr_pago_url || cfg.qr_pago_texto)),
          qr_pago_url: cfg.qr_pago_url || '',
          qr_pago_texto: cfg.qr_pago_texto || '',
          qr_pago_etiqueta: cfg.qr_pago_etiqueta || 'Escanea para pagar (Bancolombia / Bold)',
        },
        suscripcion: sus,
        facturas: fRes.rows,
        comprobantes: cpRes.rows,
      };
    });

    return res.json(data);
  } catch (err) {
    return res.status(404).json({ error: err.message });
  }
});

// Descargar copia PDF de factura desde portal público (validando documento + suscripción)
router.get('/factura/:id/pdf', async (req, res) => {
  try {
    const { documento, codigo_suscripcion } = req.query;
    if (!documento || !codigo_suscripcion) {
      return res.status(400).json({ error: 'Validación requerida' });
    }

    const pdfBuf = await withSuperAdmin(async (client) => {
      const fRes = await client.query(
        `SELECT f.* FROM facturas f
         INNER JOIN suscripciones s ON s.id = f.suscripcion_id
         INNER JOIN terceros t ON t.id = s.tercero_id
         WHERE f.id = $1 AND s.codigo_suscripcion = $2 AND TRIM(t.documento) = TRIM($3)`,
        [req.params.id, Number(codigo_suscripcion), String(documento)]
      );
      if (fRes.rows.length === 0) throw new Error('Factura no autorizada');
      const factura = fRes.rows[0];

      const tRes = await client.query(`SELECT * FROM tenants WHERE id = $1`, [factura.tenant_id]);
      const susRes = await client.query(`SELECT * FROM suscripciones WHERE id = $1`, [factura.suscripcion_id]);
      const terRes = await client.query(`SELECT * FROM terceros WHERE id = $1`, [factura.tercero_id]);
      const propRes = await client.query(
        `SELECT p.*, b.nombre AS barrio_nombre FROM propiedades p LEFT JOIN barrios b ON b.id = p.barrio_id WHERE p.id = $1`,
        [susRes.rows[0].propiedad_id]
      );
      const perRes = await client.query(`SELECT * FROM periodos WHERE id = $1`, [factura.periodo_id]);
      const detRes = await client.query(`SELECT * FROM factura_detalles WHERE factura_id = $1 ORDER BY id ASC`, [factura.id]);
      const rangosRes = await client.query(
        `SELECT cr.* FROM concepto_rangos cr INNER JOIN conceptos c ON c.id = cr.concepto_id
         WHERE c.tenant_id = $1 AND c.tipo_calculo = 'CONSUMO_TRAMOS' AND (cr.estrato IS NULL OR cr.estrato = $2)
         ORDER BY cr.rango_desde ASC`,
        [factura.tenant_id, propRes.rows[0].estrato || 1]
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
        formato: 'CARTA',
      });
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="copia_factura_${req.params.id}.pdf"`);
    return res.send(pdfBuf);
  } catch (err) {
    return res.status(403).json({ error: err.message });
  }
});

// Imagen PNG del QR de pago del acueducto (generado dinámicamente desde qr_pago_texto)
router.get('/qr/:tenantId', async (req, res) => {
  try {
    const tRes = await withSuperAdmin((client) =>
      client.query(`SELECT configuracion FROM tenants WHERE id = $1`, [req.params.tenantId])
    );
    const cfg = tRes.rows[0]?.configuracion || {};
    if (!cfg.qr_pago_texto) return res.status(404).send('Sin QR configurado');
    const png = await bwipjs.toBuffer({ bcid: 'qrcode', text: String(cfg.qr_pago_texto), scale: 4 });
    res.setHeader('Content-Type', 'image/png');
    return res.send(png);
  } catch (err) {
    return res.status(400).send(err.message);
  }
});

// Enviar soporte / evidencia de consignación bancaria desde el portal público
router.post('/comprobante', upload.single('archivo'), async (req, res) => {
  try {
    const { tenant_id, suscripcion_id, factura_id, banco, referencia, fecha_consignacion, valor_reportado, observaciones_usuario } = req.body;
    const archivoUrl = req.file ? `/uploads/soportes/${req.file.filename}` : null;

    const created = await withSuperAdmin(async (client) => {
      const r = await client.query(
        `INSERT INTO comprobantes_pago_portal (tenant_id, suscripcion_id, factura_id, banco, referencia, fecha_consignacion, valor_reportado, archivo_url, observaciones_usuario)
         VALUES ($1,$2,$3,$4,$5,COALESCE($6::date, CURRENT_DATE),$7,$8,$9) RETURNING *`,
        [tenant_id, suscripcion_id, factura_id || null, banco || 'Consignación Bancaria', referencia || '', fecha_consignacion || null, Number(valor_reportado || 0), archivoUrl, observaciones_usuario || null]
      );
      return r.rows[0];
    });
    return res.status(201).json(created);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

export default router;
