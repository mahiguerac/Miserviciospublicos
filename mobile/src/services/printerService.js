import { Capacitor, registerPlugin } from '@capacitor/core';

const BluetoothPrinter = registerPlugin('BluetoothPrinter');

function cleanAscii(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E\n]/g, ' ');
}

function fmtMoney(val) {
  return '$' + Math.round(Number(val || 0)).toLocaleString('es-CO');
}

export function parseDetallesFactura(factura) {
  let detalles = [];
  try {
    if (Array.isArray(factura?.detalles)) {
      detalles = factura.detalles;
    } else if (typeof factura?.detalles_json === 'string' && factura.detalles_json.trim()) {
      const parsed = JSON.parse(factura.detalles_json);
      if (Array.isArray(parsed)) detalles = parsed;
    } else if (Array.isArray(factura?.detalles_json)) {
      detalles = factura.detalles_json;
    }
  } catch {
    detalles = [];
  }
  const norm = detalles.map((d) => ({
    descripcion: String(d?.descripcion || 'Concepto servicio'),
    cantidad: Number(d?.cantidad ?? 1),
    valor_unitario: Number(d?.valor_unitario ?? d?.valor_actual ?? d?.valor_total ?? 0),
    valor_actual: Number(d?.valor_actual ?? d?.valor_total ?? 0),
    servicio: d?.servicio || 'ACUEDUCTO',
  }));
  if (norm.length === 0 && Number(factura?.valor_periodo || 0) > 0) {
    norm.push({
      descripcion: 'Servicio acueducto período',
      cantidad: 1,
      valor_unitario: Number(factura.valor_periodo),
      valor_actual: Number(factura.valor_periodo),
      servicio: 'ACUEDUCTO',
    });
  }
  return norm;
}

function formatEscPosPair(leftText, rightText, maxWidth = 42) {
  const left = cleanAscii(leftText).trim();
  const right = cleanAscii(rightText).trim();
  if (left.length + 1 + right.length <= maxWidth) {
    const spaces = maxWidth - left.length - right.length;
    return `${left}${' '.repeat(Math.max(1, spaces))}${right}\n`;
  }
  const chunkLen = Math.max(16, maxWidth - right.length - 1);
  const firstLine = left.slice(0, maxWidth);
  const rest = left.slice(maxWidth).trim();
  if (!rest) {
    const pad = Math.max(1, maxWidth - right.length);
    return `${firstLine}\n${' '.repeat(pad)}${right}\n`;
  }
  const secondTrim = rest.slice(0, chunkLen);
  const spaces = Math.max(1, maxWidth - secondTrim.length - right.length);
  return `${firstLine}\n${secondTrim}${' '.repeat(spaces)}${right}\n`;
}

function toBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

/**
 * Convierte un Data URL PNG/JPG a bitmap monocromo MSB-first para ESC/POS (GS v 0) o ZPL (^GFA).
 */
export async function imageDataUrlToMonoBitmap(dataUrl, targetSize = 480) {
  if (!dataUrl || typeof document === 'undefined' || typeof Image === 'undefined') return null;
  const size = Math.ceil(targetSize / 8) * 8;
  const img = await new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('No se pudo decodificar imagen QR'));
    el.src = dataUrl;
  });

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, size, size);

  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  const scale = Math.min(size / iw, size / ih);
  const dw = Math.round(iw * scale);
  const dh = Math.round(ih * scale);
  const dx = Math.floor((size - dw) / 2);
  const dy = Math.floor((size - dh) / 2);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, dx, dy, dw, dh);

  const rgba = ctx.getImageData(0, 0, size, size).data;
  const bytesPerRow = size / 8;
  const bytes = new Uint8Array(bytesPerRow * size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const lum = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
      if (lum < 150) {
        bytes[y * bytesPerRow + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
  }

  return { width: size, height: size, bytesPerRow, bytes };
}

/**
 * Construye buffer ESC/POS (80mm térmica genérica) incluyendo código de barras Code128
 * y QR nativo grande o imagen QR rasterizada (GS v 0).
 */
export async function buildEscPosReceipt({ tenant, factura, periodo, qrConfig }) {
  const bytes = [];
  const pushStr = (s) => {
    const clean = cleanAscii(s);
    for (let i = 0; i < clean.length; i++) bytes.push(clean.charCodeAt(i));
  };
  const pushArr = (arr) => arr.forEach((b) => bytes.push(b));

  // ESC @ (Init), Centro, Negrita
  pushArr([0x1b, 0x40]);
  pushArr([0x1b, 0x61, 0x01, 0x1b, 0x45, 0x01]);
  pushStr(`${tenant?.nombre || 'ACUEDUCTO'}\n`);
  pushArr([0x1b, 0x45, 0x00]);
  pushStr(`NIT: ${tenant?.nit || ''}\n`);
  pushStr('------------------------------------------\n');
  pushArr([0x1b, 0x45, 0x01]);
  pushStr(`FACTURA ${factura.numero_factura_ref || 'EN SITIO'}\n`);
  pushArr([0x1b, 0x45, 0x00, 0x1b, 0x61, 0x00]); // Izquierda

  pushStr(`Suscripcion: ${factura.codigo_suscripcion}  Med: ${factura.numero_medidor}\n`);
  pushStr(`Usuario: ${factura.tercero_nombre}\n`);
  pushStr(`Doc: ${factura.documento || '-'}  Dir: ${factura.direccion}\n`);
  if (tenant?.configuracion?.usa_estratos) pushStr(`Estrato: ${factura.estrato || 1}\n`);
  if (periodo?.nombre) pushStr(`Periodo: ${periodo.nombre}\n`);
  if (periodo?.fecha_vencimiento) pushStr(`Pago Oportuno: ${String(periodo.fecha_vencimiento).slice(0, 10)}\n`);
  pushStr('------------------------------------------\n');
  pushStr(`Lectura Ant: ${factura.lectura_anterior}   Act: ${factura.lectura_actual}\n`);
  pushArr([0x1b, 0x45, 0x01]);
  pushStr(`Consumo: ${factura.consumo} m3 (Prom: ${factura.promedio_consumo || 0})\n`);
  pushArr([0x1b, 0x45, 0x00]);
  pushStr('------------------------------------------\n');

  pushArr([0x1b, 0x45, 0x01]);
  pushStr('DETALLE DE LA FACTURA\n');
  pushArr([0x1b, 0x45, 0x00]);
  const detalles = parseDetallesFactura(factura);
  for (const d of detalles) {
    pushStr(formatEscPosPair(d.descripcion, fmtMoney(d.valor_actual)));
    if (Number(d.cantidad) > 1 && Number(d.valor_unitario) > 0) {
      pushStr(`  ${d.cantidad} m3 x ${fmtMoney(d.valor_unitario)}\n`);
    }
  }
  pushStr('------------------------------------------\n');
  pushStr(formatEscPosPair('Subtotal Periodo', fmtMoney(factura.valor_periodo ?? detalles.reduce((a, b) => a + Number(b.valor_actual || 0), 0))));
  pushStr(formatEscPosPair('Saldo Anterior', fmtMoney(factura.saldo_anterior || 0)));
  pushStr('------------------------------------------\n');
  pushArr([0x1b, 0x61, 0x01, 0x1b, 0x45, 0x01, 0x1d, 0x21, 0x11]); // Doble alto/ancho
  pushStr(`TOTAL: ${fmtMoney(factura.total_pagar)}\n`);
  pushArr([0x1d, 0x21, 0x00, 0x1b, 0x45, 0x00]);

  // Código de barras Code128 si existe
  if (factura.codigo_barras) {
    const bc = cleanAscii(factura.codigo_barras);
    pushStr('\n');
    pushArr([0x1d, 0x48, 0x02]); // HRI abajo
    pushArr([0x1d, 0x68, 55]);   // Alto
    pushArr([0x1d, 0x77, 2]);    // Ancho
    pushArr([0x1d, 0x6b, 73, bc.length]);
    pushStr(bc);
    pushStr('\n');
  }

  // Código QR nativo ESC/POS (módulo adaptativo y EC L/M) o bitmap rasterizado GS v 0 (480x480 dots)
  if (qrConfig?.habilitado && qrConfig?.texto) {
    const qr = cleanAscii(qrConfig.texto);
    const modSize = qr.length <= 80 ? 7 : qr.length <= 160 ? 6 : qr.length <= 280 ? 5 : 4;
    const ecLevel = qr.length > 220 ? 48 : 49; // 48=L para payloads largos Bre-B, 49=M para cortos
    const len = qr.length + 3;
    const pL = len & 0xff;
    const pH = (len >> 8) & 0xff;
    pushStr('\n');
    pushArr([0x1b, 0x61, 0x01]);                              // Centrado
    pushArr([0x1d, 0x28, 0x6b, 4, 0, 49, 65, 50, 0]);         // Model 2
    pushArr([0x1d, 0x28, 0x6b, 3, 0, 49, 67, modSize]);       // Module size 4-7
    pushArr([0x1d, 0x28, 0x6b, 3, 0, 49, 69, ecLevel]);       // Error correction L/M
    pushArr([0x1d, 0x28, 0x6b, pL, pH, 49, 80, 48]);          // Store data
    pushStr(qr);
    pushArr([0x1d, 0x28, 0x6b, 3, 0, 49, 81, 48]);            // Print QR
    pushStr(`\n${qrConfig.etiqueta || 'Escanea para pagar'}\n`);
  } else if (qrConfig?.habilitado && qrConfig?.image_base64) {
    try {
      const bmp = await imageDataUrlToMonoBitmap(qrConfig.image_base64, 480);
      if (bmp) {
        const xL = bmp.bytesPerRow & 0xff;
        const xH = (bmp.bytesPerRow >> 8) & 0xff;
        const yL = bmp.height & 0xff;
        const yH = (bmp.height >> 8) & 0xff;
        pushStr('\n');
        pushArr([0x1b, 0x61, 0x01]); // Centrado
        pushArr([0x1d, 0x76, 0x30, 0x00, xL, xH, yL, yH]); // GS v 0
        for (let i = 0; i < bmp.bytes.length; i++) bytes.push(bmp.bytes[i]);
        pushStr(`\n${qrConfig.etiqueta || 'Escanea para pagar'}\n`);
      }
    } catch {
      // continuar si falla rasterizado
    }
  }

  if (factura.mensaje_notificacion) {
    pushStr(`\n${factura.mensaje_notificacion}\n`);
  }
  pushStr('\n\n\n');
  pushArr([0x1d, 0x56, 0x41, 0x10]); // Corte parcial si soporta
  return new Uint8Array(bytes);
}

/**
 * Construye etiqueta ZPL para impresoras Zebra 105mm (incluye Code128 y QR grande centrado o bitmap ^GFA).
 */
export async function buildZplReceipt({ tenant, factura, periodo, qrConfig }) {
  const detalles = parseDetallesFactura(factura);
  let y = 30;
  let body = '';
  body += `^FO30,${y}^A0N,28,28^FD${cleanAscii(tenant?.nombre)}^FS\n`; y += 36;
  body += `^FO30,${y}^A0N,22,22^FDNIT: ${cleanAscii(tenant?.nit)} | FACTURA ${cleanAscii(factura.numero_factura_ref || 'EN SITIO')}^FS\n`; y += 30;
  if (periodo?.nombre) {
    body += `^FO30,${y}^A0N,20,20^FDPeriodo: ${cleanAscii(periodo.nombre)}${periodo?.fecha_vencimiento ? ` | Pago Oportuno: ${String(periodo.fecha_vencimiento).slice(0, 10)}` : ''}^FS\n`;
    y += 28;
  }
  body += `^FO30,${y}^A0N,22,22^FDSuscr: #${factura.codigo_suscripcion} - ${cleanAscii(factura.tercero_nombre)}^FS\n`; y += 28;
  body += `^FO30,${y}^A0N,20,20^FDMed: ${cleanAscii(factura.numero_medidor)}${tenant?.configuracion?.usa_estratos ? ` | Est: ${factura.estrato || 1}` : ''} | Dir: ${cleanAscii(factura.direccion)}^FS\n`; y += 28;
  body += `^FO30,${y}^A0N,20,20^FDLect Ant: ${factura.lectura_anterior} | Act: ${factura.lectura_actual} | Cons: ${factura.consumo} m3 (Prom: ${factura.promedio_consumo || 0})^FS\n`; y += 30;
  body += `^FO30,${y}^GB740,2,2^FS\n`; y += 12;
  body += `^FO30,${y}^A0N,22,22^FDDETALLE DE LA FACTURA^FS\n`;
  body += `^FO550,${y}^FB220,1,0,R^A0N,22,22^FDVALOR^FS\n`; y += 28;
  for (const d of detalles) {
    const desc = cleanAscii(d.descripcion);
    const valStr = cleanAscii(fmtMoney(d.valor_actual));
    body += `^FO30,${y}^FB510,2,0,L^A0N,20,20^FD${desc}^FS\n`;
    body += `^FO550,${y}^FB220,1,0,R^A0N,20,20^FD${valStr}^FS\n`;
    y += desc.length > 38 ? 48 : 26;
    if (Number(d.cantidad) > 1 && Number(d.valor_unitario) > 0) {
      body += `^FO45,${y}^A0N,18,18^FD(${d.cantidad} m3 x ${cleanAscii(fmtMoney(d.valor_unitario))})^FS\n`;
      y += 22;
    }
  }
  body += `^FO30,${y}^GB740,2,2^FS\n`; y += 10;
  const subtotalPer = factura.valor_periodo ?? detalles.reduce((a, b) => a + Number(b.valor_actual || 0), 0);
  body += `^FO30,${y}^A0N,20,20^FDSubtotal Periodo^FS\n^FO550,${y}^FB220,1,0,R^A0N,20,20^FD${cleanAscii(fmtMoney(subtotalPer))}^FS\n`; y += 26;
  body += `^FO30,${y}^A0N,20,20^FDSaldo Anterior^FS\n^FO550,${y}^FB220,1,0,R^A0N,20,20^FD${cleanAscii(fmtMoney(factura.saldo_anterior || 0))}^FS\n`; y += 30;
  body += `^FO30,${y}^A0N,32,32^FDTOTAL A PAGAR: ${cleanAscii(fmtMoney(factura.total_pagar))}^FS\n`; y += 48;
  if (factura.codigo_barras) {
    body += `^FO30,${y}^BY2^BCN,70,Y,N,N^FD${cleanAscii(factura.codigo_barras)}^FS\n`; y += 120;
  }

  if (qrConfig?.habilitado && qrConfig?.texto) {
    const qrTxt = cleanAscii(qrConfig.texto);
    const mag = qrTxt.length <= 100 ? 7 : qrTxt.length <= 240 ? 6 : 5;
    const ecZpl = qrTxt.length > 220 ? 'LA' : 'MA';
    body += `^FO210,${y}^BQN,2,${mag}^FD${ecZpl},${qrTxt}^FS\n`;
    y += 330;
    body += `^FO30,${y}^FB740,1,0,C^A0N,22,22^FD${cleanAscii(qrConfig.etiqueta || 'Escanea para pagar')}^FS\n`;
    y += 36;
  } else if (qrConfig?.habilitado && qrConfig?.image_base64) {
    try {
      const bmp = await imageDataUrlToMonoBitmap(qrConfig.image_base64, 480);
      if (bmp) {
        const hex = Array.from(bmp.bytes, (b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');
        body += `^FO160,${y}^GFA,${bmp.bytes.length},${bmp.bytes.length},${bmp.bytesPerRow},${hex}^FS\n`;
        y += bmp.height + 16;
        body += `^FO30,${y}^FB740,1,0,C^A0N,22,22^FD${cleanAscii(qrConfig.etiqueta || 'Escanea para pagar')}^FS\n`;
        y += 36;
      }
    } catch {
      // continuar si falla rasterizado
    }
  }

  if (factura.mensaje_notificacion) {
    body += `^FO30,${y}^FB740,3,0,C^A0N,18,18^FD${cleanAscii(factura.mensaje_notificacion)}^FS\n`;
    y += 64;
  }

  const zpl = `^XA^PW800^LL${y + 40}\n${body}^XZ\n`;
  return new TextEncoder().encode(zpl);
}

export async function listPairedPrinters() {
  if (!Capacitor.isNativePlatform()) {
    return [{ name: 'Vista Previa Navegador (Simulador)', address: 'WEB-PREVIEW' }];
  }
  const res = await BluetoothPrinter.listPairedDevices();
  return res.devices || [];
}

export async function printFacturaBluetooth({ printerAddress, printerType, tenant, factura, periodo, qrConfig }) {
  const bytes = printerType === '105MM_ZEBRA'
    ? await buildZplReceipt({ tenant, factura, periodo, qrConfig })
    : await buildEscPosReceipt({ tenant, factura, periodo, qrConfig });

  if (!Capacitor.isNativePlatform() || printerAddress === 'WEB-PREVIEW') {
    return { mode: 'WEB_PREVIEW', bytesLength: bytes.length };
  }
  await BluetoothPrinter.printRaw({ address: printerAddress, base64Data: toBase64(bytes) });
  return { mode: 'BLUETOOTH_OK', bytesLength: bytes.length };
}
