import fs from 'fs';
import path from 'path';
import PDFDocument from 'pdfkit';
import bwipjs from 'bwip-js';

function fmtMoney(val) {
  return '$' + Number(val || 0).toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtDate(d) {
  if (!d) return '-';
  const dt = new Date(d);
  return dt.toLocaleDateString('es-CO', { day: '2-digit', month: 'short', year: 'numeric' });
}

function resolveUploadPath(urlOrPath) {
  if (!urlOrPath) return null;
  const clean = String(urlOrPath).replace(/^\/+/, '');
  const full = path.resolve(process.cwd(), clean);
  if (fs.existsSync(full)) return full;
  return null;
}

/**
 * Genera PDF de Factura en formato Carta (web/portal) o Tirilla Térmica (80mm / 105mm)
 * Incluye Logo del acueducto, Código de Barras y Código QR (Bancolombia / Bold / Pago electrónico).
 */
export async function generarFacturaPDF({ tenant, factura, suscripcion, tercero, propiedad, periodo, detalles, rangos = [], formato = 'CARTA' }) {
  const cfg = tenant.configuracion || {};

  // 1. Imagen PNG del código de barras Code128
  let barcodePng = null;
  if (factura.codigo_barras) {
    try {
      barcodePng = await bwipjs.toBuffer({
        bcid: 'code128',
        text: String(factura.codigo_barras),
        scale: 3,
        height: 14,
        includetext: true,
        textxalign: 'center',
      });
    } catch {
      barcodePng = null;
    }
  }

  // 2. Imagen Logo del acueducto (si existe local en uploads/)
  const logoPath = resolveUploadPath(tenant.logo_url || cfg.logo_url);

  // 3. Imagen Código QR de pago (imagen subida o generada dinámicamente desde qr_pago_texto)
  let qrBufferOrPath = null;
  if (cfg.qr_habilitado !== false) {
    const qrImgPath = resolveUploadPath(cfg.qr_pago_url);
    if (qrImgPath) {
      qrBufferOrPath = qrImgPath;
    } else if (cfg.qr_pago_texto) {
      try {
        const qrStr = String(cfg.qr_pago_texto);
        qrBufferOrPath = await bwipjs.toBuffer({
          bcid: 'qrcode',
          text: qrStr,
          scale: 8,
          eclevel: qrStr.length > 260 ? 'L' : 'M',
          paddingwidth: 4,
          paddingheight: 4,
        });
      } catch {
        qrBufferOrPath = null;
      }
    }
  }

  return new Promise((resolve, reject) => {
    const isThermal = formato === '80MM' || formato === '105MM';
    const pageWidth = formato === '80MM' ? 226 : formato === '105MM' ? 298 : 612;
    const thermalHeight = qrBufferOrPath ? 860 : 650;
    const doc = new PDFDocument({
      size: isThermal ? [pageWidth, thermalHeight] : 'LETTER',
      margin: isThermal ? 12 : 36,
    });

    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const totalPagar = Number(factura.saldo > 0 ? factura.saldo : factura.valor_actual) + Number(factura.saldo_anterior || 0);

    if (isThermal) {
      if (logoPath) {
        try {
          doc.image(logoPath, { fit: [64, 42], align: 'center' });
          doc.moveDown(0.2);
        } catch {
          // continuar sin logo si el formato no es compatible con pdfkit
        }
      }
      doc.fontSize(9).font('Helvetica-Bold').text(tenant.nombre, { align: 'center' });
      doc.fontSize(8).font('Helvetica').text(`NIT: ${tenant.nit}`, { align: 'center' });
      doc.moveDown(0.3);
      doc.text('------------------------------------------', { align: 'center' });
      doc.font('Helvetica-Bold').text(`FACTURA No. ${factura.numero_factura}`, { align: 'center' });
      doc.font('Helvetica').text(`Suscripción: ${suscripcion.codigo_suscripcion}  |  Medidor: ${propiedad.numero_medidor}`);
      doc.text(`Usuario: ${tercero.nombres} ${tercero.apellidos}`);
      doc.text(`Doc: ${tercero.documento}  |  Dir: ${propiedad.direccion}`);
      if (cfg.usa_estratos) doc.text(`Estrato: ${propiedad.estrato}`);
      doc.text(`Período: ${periodo.nombre}`);
      doc.text(`Pago Oportuno: ${fmtDate(factura.fecha_vencimiento)}`);
      doc.text('------------------------------------------', { align: 'center' });
      doc.text(`Lectura Ant: ${factura.lectura_anterior}  |  Act: ${factura.lectura_actual}`);
      doc.font('Helvetica-Bold').text(`Consumo: ${factura.consumo} m³  (Prom: ${factura.consumo_promedio} m³)`);
      doc.font('Helvetica').text('------------------------------------------', { align: 'center' });

      for (const d of detalles) {
        doc.text(`${d.descripcion}: ${fmtMoney(d.valor_actual)}`);
      }
      if (Number(factura.saldo_anterior) > 0) {
        doc.text(`Saldo Anterior: ${fmtMoney(factura.saldo_anterior)}`);
      }
      doc.text('------------------------------------------', { align: 'center' });
      doc.fontSize(11).font('Helvetica-Bold').text(`TOTAL A PAGAR: ${fmtMoney(totalPagar)}`, { align: 'center' });
      doc.moveDown(0.4);
      if (barcodePng) {
        doc.image(barcodePng, { fit: [pageWidth - 28, 45], align: 'center' });
      }
      if (qrBufferOrPath) {
        const qrThermalSize = formato === '105MM' ? 196 : 176;
        doc.moveDown(0.4);
        try {
          doc.image(qrBufferOrPath, { fit: [qrThermalSize, qrThermalSize], align: 'center' });
          doc.moveDown(0.15);
          doc.fontSize(8).font('Helvetica-Bold').text(cfg.qr_pago_etiqueta || 'Escanea para pagar (Bancolombia / Bold)', { align: 'center' });
        } catch {
          // ignorar si imagen QR no soportada
        }
      }
      doc.moveDown(0.4);
      doc.fontSize(7).font('Helvetica').text(factura.mensaje_notificacion || '', { align: 'center' });
      doc.end();
      return;
    }

    // FORMATO CARTA ESTÁNDAR
    const left = 36;
    const width = 540;

    // Caja encabezado con Logo opcional
    doc.rect(left, 36, width, 68).stroke('#334155');
    let titleX = left + 12;
    let titleW = 350;
    if (logoPath) {
      try {
        doc.image(logoPath, left + 10, 42, { fit: [56, 56] });
        titleX = left + 74;
        titleW = 288;
      } catch {
        // ignorar error de formato de logo
      }
    }
    doc.fontSize(11.5).font('Helvetica-Bold').fillColor('#0f172a').text(tenant.nombre, titleX, 46, { width: titleW });
    doc.fontSize(9).font('Helvetica').fillColor('#334155').text(`NIT: ${tenant.nit}`, titleX, 80);
    if (tenant.municipio) doc.text(`${tenant.municipio}${tenant.departamento ? ', ' + tenant.departamento : ''}`, titleX + 115, 80);

    doc.fontSize(13).font('Helvetica-Bold').fillColor('#0369a1').text(`Factura No. ${factura.numero_factura}`, left + 370, 46, { width: 158, align: 'right' });
    doc.fontSize(9).font('Helvetica').fillColor('#334155').text(`Expedida: ${fmtDate(factura.fecha_emision)}`, left + 370, 65, { width: 158, align: 'right' });
    doc.font('Helvetica-Bold').text(`Suscripción: ${suscripcion.codigo_suscripcion}`, left + 370, 79, { width: 158, align: 'right' });

    // Caja datos usuario + consumo + total
    const y2 = 112;
    doc.rect(left, y2, width, 92).stroke('#334155');
    doc.moveTo(left + 195, y2).lineTo(left + 195, y2 + 92).stroke('#94a3b8');

    doc.fontSize(9.5).font('Helvetica-Bold').fillColor('#0f172a').text(`${tercero.apellidos} ${tercero.nombres}`.trim(), left + 8, y2 + 8, { width: 180 });
    doc.fontSize(8.5).font('Helvetica').fillColor('#334155');
    doc.text(`Identificación: ${tercero.documento}`, left + 8, y2 + 30);
    doc.text(`Medidor: ${propiedad.numero_medidor}`, left + 8, y2 + 44);
    doc.text(`Dirección: ${propiedad.direccion}`, left + 8, y2 + 58, { width: 180 });
    if (propiedad.barrio_nombre) doc.text(`Sector/Vereda: ${propiedad.barrio_nombre}`, left + 8, y2 + 74);

    doc.fontSize(9).font('Helvetica-Bold').fillColor('#0f172a').text('INFORMACIÓN CONSUMO', left + 204, y2 + 8);
    doc.fontSize(8.5).font('Helvetica').fillColor('#334155');
    doc.text(`Período Facturado: ${fmtDate(periodo.fecha_inicial)} a ${fmtDate(periodo.fecha_final)}`, left + 204, y2 + 24);
    doc.text(`Lectura Actual: ${factura.lectura_actual} m³`, left + 204, y2 + 38);
    doc.text(`Lectura Anterior: ${factura.lectura_anterior} m³`, left + 204, y2 + 51);
    doc.font('Helvetica-Bold').text(`Consumo: ${factura.consumo} m³`, left + 204, y2 + 64);
    doc.font('Helvetica').text(`Consumo Promedio: ${factura.consumo_promedio} m³`, left + 204, y2 + 77);

    doc.fontSize(9).font('Helvetica-Bold').fillColor('#0f172a').text('Pago Oportuno', left + 415, y2 + 10, { width: 115, align: 'right' });
    doc.fontSize(9.5).fillColor('#b91c1c').text(fmtDate(factura.fecha_vencimiento), left + 415, y2 + 24, { width: 115, align: 'right' });
    doc.fontSize(8.5).fillColor('#0f172a').text('TOTAL POR PAGAR', left + 415, y2 + 48, { width: 115, align: 'right' });
    doc.fontSize(13).font('Helvetica-Bold').fillColor('#0369a1').text(fmtMoney(totalPagar), left + 400, y2 + 62, { width: 130, align: 'right' });

    // Caja Rangos de pago y Detalle Factura
    const y3 = 212;
    const h3 = 175;
    doc.rect(left, y3, 195, h3).stroke('#334155');
    doc.rect(left + 203, y3, width - 203, h3).stroke('#334155');

    doc.fontSize(9).font('Helvetica-Bold').fillColor('#0f172a').text('RANGOS DE PAGO', left + 8, y3 + 8);
    doc.fontSize(8).font('Helvetica-Bold').text('Rango', left + 8, y3 + 24);
    doc.text('Vlr. Unidad', left + 120, y3 + 24, { width: 65, align: 'right' });
    doc.moveTo(left + 8, y3 + 36).lineTo(left + 187, y3 + 36).stroke('#cbd5e1');

    let ry = y3 + 42;
    doc.font('Helvetica').fontSize(8);
    for (const r of rangos.slice(0, 7)) {
      doc.text(r.etiqueta || `${r.rango_desde} - ${r.rango_hasta} m³`, left + 8, ry, { width: 112 });
      doc.text(fmtMoney(r.valor_unitario || r.valor_fijo), left + 120, ry, { width: 65, align: 'right' });
      ry += 17;
    }

    const dx = left + 211;
    doc.fontSize(9).font('Helvetica-Bold').fillColor('#0f172a').text('DETALLE DE LA FACTURA', dx, y3 + 8);
    doc.fontSize(8).text('Concepto', dx, y3 + 24);
    doc.text('Valor', left + width - 95, y3 + 24, { width: 85, align: 'right' });
    doc.moveTo(dx, y3 + 36).lineTo(left + width - 8, y3 + 36).stroke('#cbd5e1');

    let dy = y3 + 42;
    doc.font('Helvetica').fontSize(8.5);
    for (const d of detalles) {
      doc.text(d.descripcion, dx, dy, { width: 230 });
      doc.text(fmtMoney(d.valor_actual), left + width - 95, dy, { width: 85, align: 'right' });
      dy += 17;
    }
    doc.text('Saldo anterior', dx, dy);
    doc.text(fmtMoney(factura.saldo_anterior), left + width - 95, dy, { width: 85, align: 'right' });

    doc.moveTo(dx, y3 + h3 - 28).lineTo(left + width - 8, y3 + h3 - 28).stroke('#334155');
    doc.fontSize(10).font('Helvetica-Bold').fillColor('#0f172a').text('TOTAL', dx, y3 + h3 - 21);
    doc.text(fmtMoney(totalPagar), left + width - 105, y3 + h3 - 21, { width: 95, align: 'right' });

    // Pie de página: Información para usted + QR de Pago + Código de barras
    const y4 = 395;
    const h4 = qrBufferOrPath ? 180 : 104;
    doc.rect(left, y4, width, h4).stroke('#334155');
    const infoColW = qrBufferOrPath ? 190 : 335;
    doc.moveTo(left + infoColW, y4).lineTo(left + infoColW, y4 + h4).stroke('#94a3b8');

    doc.fontSize(8.5).font('Helvetica-Bold').fillColor('#0f172a').text('Información Para Usted', left + 8, y4 + 8);
    doc.fontSize(7.6).font('Helvetica').fillColor('#334155').text(
      factura.mensaje_notificacion || cfg.cuentas_bancarias || '',
      left + 8,
      y4 + 22,
      { width: infoColW - 16 }
    );

    if (qrBufferOrPath) {
      // Columna 2 (QR): x = left + 190 .. left + 354 (ancho 164 pt) -> QR 144x144 pt (~5.1 cm)
      const qrColX = left + infoColW;
      try {
        doc.image(qrBufferOrPath, qrColX + 10, y4 + 8, { fit: [144, 144], align: 'center', valign: 'center' });
      } catch {
        // ignorar
      }
      doc.fontSize(7.5).font('Helvetica-Bold').fillColor('#0369a1').text(
        cfg.qr_pago_etiqueta || 'Paga con QR\nBancolombia / Bold',
        qrColX + 4,
        y4 + 155,
        { width: 156, align: 'center' }
      );
      const barColX = qrColX + 164;
      doc.moveTo(barColX, y4).lineTo(barColX, y4 + h4).stroke('#94a3b8');
      if (barcodePng) {
        doc.image(barcodePng, barColX + 6, y4 + 40, { fit: [174, 62], align: 'center' });
      }
      doc.fontSize(7).font('Helvetica').fillColor('#475569').text(
        'Consulte y descargue copia de su factura en www.miserviciospublicos.com',
        barColX + 6,
        y4 + 122,
        { width: 174, align: 'center' }
      );
    } else {
      if (barcodePng) {
        doc.image(barcodePng, left + 345, y4 + 14, { fit: [185, 50], align: 'center' });
      }
      doc.fontSize(7.5).fillColor('#475569').text(
        'Consulte y descargue copia de su factura en www.miserviciospublicos.com',
        left + 340,
        y4 + 72,
        { width: 192, align: 'center' }
      );
    }

    doc.end();
  });
}
