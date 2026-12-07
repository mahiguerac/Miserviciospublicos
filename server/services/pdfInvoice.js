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

/**
 * Genera PDF de Factura en formato Carta (web) o Tirilla Térmica (80mm / 105mm)
 */
export async function generarFacturaPDF({ tenant, factura, suscripcion, tercero, propiedad, periodo, detalles, rangos = [], formato = 'CARTA' }) {
  // Generar imagen PNG del código de barras
  let barcodePng = null;
  if (factura.codigo_barras) {
    try {
      barcodePng = await bwipjs.toBuffer({
        bcid: 'code128',
        text: String(factura.codigo_barras),
        scale: 2,
        height: 12,
        includetext: true,
        textxalign: 'center',
      });
    } catch {
      barcodePng = null;
    }
  }

  return new Promise((resolve, reject) => {
    const isThermal = formato === '80MM' || formato === '105MM';
    const pageWidth = formato === '80MM' ? 226 : formato === '105MM' ? 298 : 612;
    const doc = new PDFDocument({
      size: isThermal ? [pageWidth, 620] : 'LETTER',
      margin: isThermal ? 12 : 36,
    });

    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const totalPagar = Number(factura.saldo > 0 ? factura.saldo : factura.valor_actual) + Number(factura.saldo_anterior || 0);

    if (isThermal) {
      // FORMATO TIRILLA TÉRMICA (80MM / 105MM)
      doc.fontSize(9).font('Helvetica-Bold').text(tenant.nombre, { align: 'center' });
      doc.fontSize(8).font('Helvetica').text(`NIT: ${tenant.nit}`, { align: 'center' });
      doc.moveDown(0.3);
      doc.text('------------------------------------------', { align: 'center' });
      doc.font('Helvetica-Bold').text(`FACTURA No. ${factura.numero_factura}`, { align: 'center' });
      doc.font('Helvetica').text(`Suscripción: ${suscripcion.codigo_suscripcion}  |  Medidor: ${propiedad.numero_medidor}`);
      doc.text(`Usuario: ${tercero.nombres} ${tercero.apellidos}`);
      doc.text(`Doc: ${tercero.documento}  |  Dir: ${propiedad.direccion}`);
      if (tenant.configuracion?.usa_estratos) doc.text(`Estrato: ${propiedad.estrato}`);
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
      doc.moveDown(0.5);
      if (barcodePng) {
        doc.image(barcodePng, { fit: [pageWidth - 28, 45], align: 'center' });
      }
      doc.moveDown(0.4);
      doc.fontSize(7).font('Helvetica').text(factura.mensaje_notificacion || '', { align: 'center' });
      doc.end();
      return;
    }

    // FORMATO CARTA ESTÁNDAR (similar al diseño real de Vereda San Jorge)
    const left = 36;
    const width = 540;

    // Caja encabezado
    doc.rect(left, 36, width, 68).stroke('#334155');
    doc.fontSize(12).font('Helvetica-Bold').fillColor('#0f172a').text(tenant.nombre, left + 12, 46, { width: 350 });
    doc.fontSize(9).font('Helvetica').fillColor('#334155').text(`NIT: ${tenant.nit}`, left + 12, 78);
    if (tenant.municipio) doc.text(`${tenant.municipio}${tenant.departamento ? ', ' + tenant.departamento : ''}`, left + 150, 78);

    doc.fontSize(13).font('Helvetica-Bold').fillColor('#0369a1').text(`Factura No. ${factura.numero_factura}`, left + 370, 46, { width: 158, align: 'right' });
    doc.fontSize(9).font('Helvetica').fillColor('#334155').text(`Expedida: ${fmtDate(factura.fecha_emision)}`, left + 370, 65, { width: 158, align: 'right' });
    doc.font('Helvetica-Bold').text(`Suscripción: ${suscripcion.codigo_suscripcion}`, left + 370, 79, { width: 158, align: 'right' });

    // Caja datos usuario + consumo + total
    const y2 = 112;
    doc.rect(left, y2, width, 92).stroke('#334155');
    doc.moveTo(left + 195, y2).lineTo(left + 195, y2 + 92).stroke('#94a3b8');

    // Columna 1: Suscriptor
    doc.fontSize(9.5).font('Helvetica-Bold').fillColor('#0f172a').text(`${tercero.apellidos} ${tercero.nombres}`.trim(), left + 8, y2 + 8, { width: 180 });
    doc.fontSize(8.5).font('Helvetica').fillColor('#334155');
    doc.text(`Identificación: ${tercero.documento}`, left + 8, y2 + 30);
    doc.text(`Medidor: ${propiedad.numero_medidor}`, left + 8, y2 + 44);
    doc.text(`Dirección: ${propiedad.direccion}`, left + 8, y2 + 58, { width: 180 });
    if (propiedad.barrio_nombre) doc.text(`Sector/Vereda: ${propiedad.barrio_nombre}`, left + 8, y2 + 74);

    // Columna 2: Consumo
    doc.fontSize(9).font('Helvetica-Bold').fillColor('#0f172a').text('INFORMACIÓN CONSUMO', left + 204, y2 + 8);
    doc.fontSize(8.5).font('Helvetica').fillColor('#334155');
    doc.text(`Período Facturado: ${fmtDate(periodo.fecha_inicial)} a ${fmtDate(periodo.fecha_final)}`, left + 204, y2 + 24);
    doc.text(`Lectura Actual: ${factura.lectura_actual} m³`, left + 204, y2 + 38);
    doc.text(`Lectura Anterior: ${factura.lectura_anterior} m³`, left + 204, y2 + 51);
    doc.font('Helvetica-Bold').text(`Consumo: ${factura.consumo} m³`, left + 204, y2 + 64);
    doc.font('Helvetica').text(`Consumo Promedio: ${factura.consumo_promedio} m³`, left + 204, y2 + 77);

    // Columna 3: Pago oportuno y Total
    doc.fontSize(9).font('Helvetica-Bold').fillColor('#0f172a').text('Pago Oportuno', left + 415, y2 + 10, { width: 115, align: 'right' });
    doc.fontSize(9.5).fillColor('#b91c1c').text(fmtDate(factura.fecha_vencimiento), left + 415, y2 + 24, { width: 115, align: 'right' });
    doc.fontSize(8.5).fillColor('#0f172a').text('TOTAL POR PAGAR', left + 415, y2 + 48, { width: 115, align: 'right' });
    doc.fontSize(13).font('Helvetica-Bold').fillColor('#0369a1').text(fmtMoney(totalPagar), left + 400, y2 + 62, { width: 130, align: 'right' });

    // Caja Rangos de pago (izquierda) y Detalle Factura (derecha)
    const y3 = 212;
    const h3 = 175;
    doc.rect(left, y3, 195, h3).stroke('#334155');
    doc.rect(left + 203, y3, width - 203, h3).stroke('#334155');

    // Rangos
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

    // Detalle de la factura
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

    // Pie de página: Información para usted + Código de barras
    const y4 = 395;
    doc.rect(left, y4, width, 86).stroke('#334155');
    doc.moveTo(left + 335, y4).lineTo(left + 335, y4 + 86).stroke('#94a3b8');

    doc.fontSize(8.5).font('Helvetica-Bold').fillColor('#0f172a').text('Información Para Usted', left + 8, y4 + 8);
    doc.fontSize(7.8).font('Helvetica').fillColor('#334155').text(
      factura.mensaje_notificacion || tenant.configuracion?.cuentas_bancarias || '',
      left + 8,
      y4 + 22,
      { width: 320 }
    );

    if (barcodePng) {
      doc.image(barcodePng, left + 345, y4 + 10, { fit: [185, 48], align: 'center' });
    }
    doc.fontSize(7.5).fillColor('#475569').text('Consulte y descargue copia de su factura en www.miserviciospublicos.com', left + 340, y4 + 62, {
      width: 192,
      align: 'center',
    });

    doc.end();
  });
}
