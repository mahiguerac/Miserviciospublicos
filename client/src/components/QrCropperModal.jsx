import React, { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import QRCode from 'qrcode';
import { Crop, ZoomIn, CheckCircle2, AlertTriangle, Sparkles, X, ShieldCheck } from 'lucide-react';

/**
 * Modal interactivo para recortar, verificar con jsQR y regenerar en HD
 * códigos QR bancarios densos (Bancolombia Bre-B / Bold / Nequi / Daviplata).
 */
export default function QrCropperModal({ sourceFile, sourceUrl, onCancel, onConfirm }) {
  const previewRef = useRef(null);
  const [imgEl, setImgEl] = useState(null);
  const [loadErr, setLoadErr] = useState('');

  const [mode, setMode] = useState('ORIGINAL'); // 'REGENERADO_HD' | 'ORIGINAL'
  const [sourceDecodedText, setSourceDecodedText] = useState('');
  const [verifiedText, setVerifiedText] = useState('');

  // Centro (en px naturales) y zoom para recorte original
  const [center, setCenter] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [highContrast, setHighContrast] = useState(false);
  const [syncTextToo, setSyncTextToo] = useState(true);
  const [busy, setBusy] = useState(false);
  const dragRef = useRef(null);

  // Cargar imagen y auto-decodificar QR con jsQR / BarcodeDetector
  useEffect(() => {
    let revokeUrl = null;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = async () => {
      const w = img.naturalWidth;
      const h = img.naturalHeight;
      const minDim = Math.min(w, h);
      let nextCenter = { x: w / 2, y: h / 2 };
      let nextZoom = h > w * 1.25 ? 1.55 : 1.05;
      let foundText = '';

      // 1. Intentar jsQR sobre la imagen completa en resolución nativa
      try {
        const tmp = document.createElement('canvas');
        tmp.width = w;
        tmp.height = h;
        const tctx = tmp.getContext('2d', { willReadFrequently: true });
        tctx.drawImage(img, 0, 0);
        const imgData = tctx.getImageData(0, 0, w, h);
        const qr = jsQR(imgData.data, w, h, { inversionAttempts: 'dontInvert' });
        if (qr?.data) {
          foundText = qr.data;
          if (qr.location) {
            const pts = [
              qr.location.topLeftCorner,
              qr.location.topRightCorner,
              qr.location.bottomLeftCorner,
              qr.location.bottomRightCorner,
            ].filter(Boolean);
            if (pts.length === 4) {
              const xs = pts.map((p) => p.x);
              const ys = pts.map((p) => p.y);
              const x0 = Math.min(...xs);
              const x1 = Math.max(...xs);
              const y0 = Math.min(...ys);
              const y1 = Math.max(...ys);
              const qrSide = Math.max(x1 - x0, y1 - y0) * 1.14;
              nextCenter = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
              nextZoom = Math.max(1, Math.min(6, minDim / Math.max(20, qrSide)));
            }
          }
        }
      } catch {
        // continuar con fallback BarcodeDetector
      }

      // 2. Fallback a BarcodeDetector nativo si jsQR no detectó directamente
      if (!foundText && typeof window !== 'undefined' && 'BarcodeDetector' in window) {
        try {
          const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
          const results = await detector.detect(img);
          if (results && results.length > 0) {
            if (results[0].rawValue) foundText = results[0].rawValue;
            if (results[0].boundingBox) {
              const bb = results[0].boundingBox;
              const qrSide = Math.max(bb.width, bb.height) * 1.14;
              nextCenter = { x: bb.x + bb.width / 2, y: bb.y + bb.height / 2 };
              nextZoom = Math.max(1, Math.min(6, minDim / Math.max(20, qrSide)));
            }
          }
        } catch {
          // continuar con recorte manual
        }
      }

      setCenter(nextCenter);
      setZoom(Number(nextZoom.toFixed(2)));
      setSourceDecodedText(foundText);
      if (foundText) {
        setMode('REGENERADO_HD');
        setSyncTextToo(true);
      } else {
        setMode('ORIGINAL');
        setSyncTextToo(false);
      }
      setImgEl(img);
    };
    img.onerror = () => setLoadErr('No se pudo cargar la imagen del código QR.');

    if (sourceFile) {
      revokeUrl = URL.createObjectURL(sourceFile);
      img.src = revokeUrl;
    } else if (sourceUrl) {
      img.src = sourceUrl;
    }

    return () => {
      if (revokeUrl) URL.revokeObjectURL(revokeUrl);
    };
  }, [sourceFile, sourceUrl]);

  // Renderizar recorte original sin pérdida destructiva
  function drawOriginalCrop(canvas, img, targetSize, cx, cy, z, applyBW) {
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    const minDim = Math.min(w, h);
    const srcSide = minDim / Math.max(0.5, z);
    // En exportación sin B/N conservar resolución nativa para no deformar módulos finos
    const size = targetSize || Math.min(1000, Math.max(360, Math.round(srcSide * 1.08)));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    canvas.width = size;
    canvas.height = size;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, size, size);

    const pad = Math.round(size * 0.04);
    const destSide = size - pad * 2;
    const sx = cx - srcSide / 2;
    const sy = cy - srcSide / 2;

    const ix0 = Math.max(0, sx);
    const iy0 = Math.max(0, sy);
    const ix1 = Math.min(w, sx + srcSide);
    const iy1 = Math.min(h, sy + srcSide);

    if (ix1 > ix0 && iy1 > iy0) {
      const scale = destSide / srcSide;
      const dx = pad + (ix0 - sx) * scale;
      const dy = pad + (iy0 - sy) * scale;
      const dw = (ix1 - ix0) * scale;
      const dh = (iy1 - iy0) * scale;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, ix0, iy0, ix1 - ix0, iy1 - iy0, dx, dy, dw, dh);
    }

    if (applyBW) {
      const imgData = ctx.getImageData(pad, pad, destSide, destSide);
      const d = imgData.data;
      let minL = 255;
      let maxL = 0;
      for (let i = 0; i < d.length; i += 16) {
        const l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        if (l < minL) minL = l;
        if (l > maxL) maxL = l;
      }
      const threshold = Math.max(85, Math.min(185, minL + (maxL - minL) * 0.52));
      for (let i = 0; i < d.length; i += 4) {
        const l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        const v = l < threshold ? 0 : 255;
        d[i] = v;
        d[i + 1] = v;
        d[i + 2] = v;
        d[i + 3] = 255;
      }
      ctx.putImageData(imgData, pad, pad);
    }
  }

  // Renderizar vista previa y verificar lectura real en vivo con jsQR
  useEffect(() => {
    if (!imgEl || !previewRef.current) return;
    let cancelled = false;

    (async () => {
      const canvas = previewRef.current;
      if (mode === 'REGENERADO_HD' && sourceDecodedText) {
        const ecl = sourceDecodedText.length > 260 ? 'L' : 'M';
        await QRCode.toCanvas(canvas, sourceDecodedText, {
          errorCorrectionLevel: ecl,
          margin: 4,
          width: 280,
          color: { dark: '#000000', light: '#FFFFFF' },
        });
      } else {
        drawOriginalCrop(canvas, imgEl, 280, center.x, center.y, zoom, highContrast);
      }

      if (cancelled || !previewRef.current) return;
      try {
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const decoded = jsQR(imgData.data, canvas.width, canvas.height, { inversionAttempts: 'attemptBoth' });
        if (!cancelled) {
          setVerifiedText(decoded?.data || '');
          if (decoded?.data && !sourceDecodedText) {
            setSourceDecodedText(decoded.data);
          }
        }
      } catch {
        if (!cancelled) setVerifiedText('');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [imgEl, mode, sourceDecodedText, center, zoom, highContrast]);

  function onPointerDown(e) {
    if (!imgEl || mode === 'REGENERADO_HD') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { x: e.clientX, y: e.clientY, cx: center.x, cy: center.y };
  }

  function onPointerMove(e) {
    if (!dragRef.current || !imgEl || mode === 'REGENERADO_HD') return;
    const minDim = Math.min(imgEl.naturalWidth, imgEl.naturalHeight);
    const srcSide = minDim / Math.max(0.5, zoom);
    const ratio = srcSide / 280;
    const dx = e.clientX - dragRef.current.x;
    const dy = e.clientY - dragRef.current.y;
    setCenter({
      x: Math.max(0, Math.min(imgEl.naturalWidth, dragRef.current.cx - dx * ratio)),
      y: Math.max(0, Math.min(imgEl.naturalHeight, dragRef.current.cy - dy * ratio)),
    });
  }

  function onPointerUp() {
    dragRef.current = null;
  }

  async function exportar() {
    if (!imgEl) return;
    setBusy(true);
    try {
      const outCanvas = document.createElement('canvas');
      if (mode === 'REGENERADO_HD' && sourceDecodedText) {
        const ecl = sourceDecodedText.length > 260 ? 'L' : 'M';
        await QRCode.toCanvas(outCanvas, sourceDecodedText, {
          errorCorrectionLevel: ecl,
          margin: 4,
          width: 1000,
          color: { dark: '#000000', light: '#FFFFFF' },
        });
      } else {
        drawOriginalCrop(outCanvas, imgEl, null, center.x, center.y, zoom, highContrast);
      }

      const blob = await new Promise((resolve) => outCanvas.toBlob(resolve, 'image/png', 1.0));
      const file = new File([blob], 'qr_pago_nitido.png', { type: 'image/png' });
      const textToSync = syncTextToo ? (verifiedText || sourceDecodedText || null) : null;
      await onConfirm(file, textToSync);
    } finally {
      setBusy(false);
    }
  }

  const activeText = verifiedText || '';

  return (
    <div className="fixed inset-0 bg-slate-900/65 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Crop className="w-5 h-5 text-sky-600" />
            <h3 className="font-bold text-lg text-slate-900">Optimizar Código QR de Pago</h3>
          </div>
          <button type="button" onClick={onCancel} className="p-1 text-slate-400 hover:text-slate-700">
            <X className="w-5 h-5" />
          </button>
        </div>

        {sourceDecodedText && (
          <div className="grid grid-cols-2 gap-2 bg-slate-100 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => setMode('REGENERADO_HD')}
              className={`py-2 px-3 rounded-lg text-xs font-bold transition flex items-center justify-center gap-1.5 ${
                mode === 'REGENERADO_HD' ? 'bg-sky-600 text-white shadow' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ShieldCheck className="w-4 h-4" /> Regenerar QR HD (Recomendado)
            </button>
            <button
              type="button"
              onClick={() => setMode('ORIGINAL')}
              className={`py-2 px-3 rounded-lg text-xs font-bold transition flex items-center justify-center gap-1.5 ${
                mode === 'ORIGINAL' ? 'bg-sky-600 text-white shadow' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Crop className="w-4 h-4" /> Recorte Original
            </button>
          </div>
        )}

        <p className="text-xs text-slate-500">
          {mode === 'REGENERADO_HD'
            ? 'Se leyó el código bancario exacto y se regeneró en alta definición (1000×1000 px) sin logo central ni compresión JPEG, conservando intacta tu llave/cuenta para que la cámara lo lea al instante.'
            : 'Encuadra únicamente el cuadrado del QR arrastrando la imagen o ajustando el zoom. Se exportará en resolución nativa sin distorsión.'}
        </p>

        {loadErr ? (
          <div className="p-4 rounded-xl bg-rose-50 text-rose-700 text-xs font-semibold">{loadErr}</div>
        ) : (
          <>
            <div className="flex flex-col items-center gap-2">
              <div
                className={`relative rounded-2xl border-2 border-sky-500 overflow-hidden shadow-inner bg-white ${
                  mode === 'ORIGINAL' ? 'cursor-move touch-none' : ''
                }`}
              >
                <canvas
                  ref={previewRef}
                  width={280}
                  height={280}
                  onPointerDown={onPointerDown}
                  onPointerMove={onPointerMove}
                  onPointerUp={onPointerUp}
                  onPointerCancel={onPointerUp}
                  className="block w-[280px] h-[280px]"
                />
              </div>

              {activeText ? (
                <div className="w-full p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                  <div className="min-w-0">
                    <p>QR verificado y 100% legible ({activeText.length} caracteres EMVCo/URL)</p>
                    <p className="text-[10px] font-mono text-emerald-700 truncate">{activeText}</p>
                  </div>
                </div>
              ) : (
                imgEl && (
                  <div className="w-full p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>No se pudo verificar lectura en este encuadre. Acerca el zoom solo al cuadro QR y desactiva Alto Contraste si está activo.</span>
                  </div>
                )
              )}
            </div>

            {mode === 'ORIGINAL' && (
              <div className="space-y-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                <div className="flex items-center gap-3">
                  <ZoomIn className="w-4 h-4 text-slate-500 shrink-0" />
                  <span className="text-xs font-bold text-slate-700 w-16">Zoom ({zoom.toFixed(2)}x)</span>
                  <input
                    type="range"
                    min="1"
                    max="6"
                    step="0.05"
                    value={zoom}
                    onChange={(e) => setZoom(Number(e.target.value))}
                    className="flex-1 accent-sky-600"
                  />
                </div>

                <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    className="accent-sky-600"
                    checked={highContrast}
                    onChange={(e) => setHighContrast(e.target.checked)}
                  />
                  <Sparkles className="w-3.5 h-3.5 text-sky-600" />
                  <span>Forzar Blanco/Negro (desactivar en QRs bancarios densos como Bancolombia)</span>
                </label>
              </div>
            )}

            {(activeText || sourceDecodedText) && (
              <div className="bg-indigo-50/70 p-3 rounded-xl border border-indigo-200">
                <label className="flex items-center gap-2 text-xs font-semibold text-indigo-900 cursor-pointer">
                  <input
                    type="checkbox"
                    className="accent-indigo-600"
                    checked={syncTextToo}
                    onChange={(e) => setSyncTextToo(e.target.checked)}
                  />
                  <span>Guardar también el texto bancario leído para imprimir QR vectorial nativo en impresora térmica Bluetooth</span>
                </label>
              </div>
            )}
          </>
        )}

        <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
          <button type="button" onClick={onCancel} className="btn-secondary">Cancelar</button>
          <button type="button" disabled={!imgEl || busy} onClick={exportar} className="btn-primary">
            {busy ? 'Procesando...' : 'Aplicar y Subir QR Nítido'}
          </button>
        </div>
      </div>
    </div>
  );
}
