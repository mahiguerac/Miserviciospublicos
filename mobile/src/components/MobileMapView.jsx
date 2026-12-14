import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Crosshair, Layers, Navigation, ArrowRight } from 'lucide-react';
import { captureCurrentGps, isValidCoordPair, roundCoord } from '../services/gpsService';

function createPinIcon(color = '#0284c7', size = 28) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size + 8}" viewBox="0 0 28 36">
    <path d="M14 0C6.27 0 0 6.27 0 14c0 9.6 14 22 14 22s14-12.4 14-22C28 6.27 21.73 0 14 0z" fill="${color}" stroke="#ffffff" stroke-width="2"/>
    <circle cx="14" cy="14" r="5" fill="#ffffff"/>
  </svg>`;
  return L.divIcon({
    html: svg,
    className: 'msp-svg-pin',
    iconSize: [size, size + 8],
    iconAnchor: [size / 2, size + 8],
    popupAnchor: [0, -(size + 4)],
  });
}

const TILE_LAYERS = {
  CALLES: {
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
    attribution: '© Esri World Street Map',
    maxZoom: 19,
  },
  SAT: {
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    labelsUrl: 'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
    attribution: '© Esri World Imagery',
    maxZoom: 19,
  },
  TOPO: {
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
    attribution: '© Esri World Topo',
    maxZoom: 19,
  },
};

export default function MobileMapView({
  points = [],
  selectable = false,
  selectedPoint = null, // { latitud, longitud }
  onSelectPoint = null,
  onOpenSuscripcion = null,
  heightClass = 'h-[62vh]',
}) {
  const mapElRef = useRef(null);
  const mapRef = useRef(null);
  const tileGroupRef = useRef(null);
  const markersGroupRef = useRef(null);
  const canvasRef = useRef(null);
  const myLocMarkerRef = useRef(null);
  const fittedKeyRef = useRef('');

  const [layerMode, setLayerMode] = useState('CALLES');
  const [gpsBusy, setGpsBusy] = useState(false);
  const [gpsStatus, setGpsStatus] = useState('');
  const [activePoint, setActivePoint] = useState(null);

  useEffect(() => {
    if (!mapElRef.current || mapRef.current) return;

    const initialLat = isValidCoordPair(selectedPoint?.latitud, selectedPoint?.longitud)
      ? Number(selectedPoint.latitud)
      : 5.025;
    const initialLng = isValidCoordPair(selectedPoint?.latitud, selectedPoint?.longitud)
      ? Number(selectedPoint.longitud)
      : -73.998;

    const map = L.map(mapElRef.current, {
      center: [initialLat, initialLng],
      zoom: isValidCoordPair(selectedPoint?.latitud, selectedPoint?.longitud) ? 17 : 13,
      zoomControl: true,
      preferCanvas: true,
    });

    tileGroupRef.current = L.layerGroup().addTo(map);
    markersGroupRef.current = L.layerGroup().addTo(map);
    canvasRef.current = L.canvas({ padding: 0.5 });

    if (selectable && onSelectPoint) {
      map.on('click', (e) => {
        const lat = roundCoord(e.latlng.lat, 7);
        const lng = roundCoord(e.latlng.lng, 7);
        onSelectPoint({ latitud: lat, longitud: lng, precision_gps: null, origen: 'MAPA' });
      });
    }

    mapRef.current = map;
    setTimeout(() => map.invalidateSize(), 200);

    return () => {
      map.remove();
      mapRef.current = null;
      tileGroupRef.current = null;
      markersGroupRef.current = null;
      canvasRef.current = null;
      myLocMarkerRef.current = null;
    };
  }, []);

  // Cambio de capa Carto OSM / Satélite Esri + Etiquetas / Rural Topo
  useEffect(() => {
    const map = mapRef.current;
    const tileGroup = tileGroupRef.current;
    if (!map || !tileGroup) return;
    tileGroup.clearLayers();
    const cfg = TILE_LAYERS[layerMode] || TILE_LAYERS.CALLES;
    const opts = { attribution: cfg.attribution, maxZoom: cfg.maxZoom };
    if (cfg.subdomains) opts.subdomains = cfg.subdomains;
    L.tileLayer(cfg.url, opts).addTo(tileGroup);
    if (cfg.labelsUrl) {
      L.tileLayer(cfg.labelsUrl, { maxZoom: cfg.maxZoom, pane: 'overlayPane' }).addTo(tileGroup);
    }
  }, [layerMode]);

  // Pintar marcadores (Canvas fluido para >60 puntos, pines SVG para <=60 o seleccionado)
  useEffect(() => {
    const map = mapRef.current;
    const group = markersGroupRef.current;
    const canvasRenderer = canvasRef.current;
    if (!map || !group) return;
    group.clearLayers();

    const bounds = [];

    if (selectable && isValidCoordPair(selectedPoint?.latitud, selectedPoint?.longitud)) {
      const lat = Number(selectedPoint.latitud);
      const lng = Number(selectedPoint.longitud);
      const marker = L.marker([lat, lng], {
        icon: createPinIcon('#e11d48', 32),
        draggable: true,
      });
      marker.on('dragend', () => {
        const pos = marker.getLatLng();
        if (onSelectPoint) {
          onSelectPoint({
            latitud: roundCoord(pos.lat, 7),
            longitud: roundCoord(pos.lng, 7),
            precision_gps: null,
            origen: 'MAPA',
          });
        }
      });
      marker.addTo(group);
      bounds.push([lat, lng]);
    } else {
      const validPoints = points.filter((p) => isValidCoordPair(p.latitud, p.longitud));
      const useCanvasDots = validPoints.length > 60;

      for (const p of validPoints) {
        const lat = Number(p.latitud);
        const lng = Number(p.longitud);
        const isSelected = activePoint?.suscripcion_id === p.suscripcion_id;
        const color = p.facturada ? '#10b981' : '#0284c7';
        bounds.push([lat, lng]);

        if (useCanvasDots && !isSelected) {
          const dot = L.circleMarker([lat, lng], {
            renderer: canvasRenderer,
            radius: 6,
            fillColor: color,
            color: '#ffffff',
            weight: 1.5,
            fillOpacity: 0.92,
          });
          dot.on('click', () => setActivePoint(p));
          dot.addTo(group);
        } else {
          const marker = L.marker([lat, lng], {
            icon: createPinIcon(isSelected ? '#e11d48' : color, isSelected ? 34 : 26),
            zIndexOffset: isSelected ? 900 : 0,
          });
          marker.on('click', () => setActivePoint(p));
          marker.addTo(group);
        }
      }
    }

    const fitKey = `${points.length}:${points[0]?.suscripcion_id || ''}:${selectable ? 'S' : 'V'}`;
    if (bounds.length > 0 && fitKey !== fittedKeyRef.current) {
      fittedKeyRef.current = fitKey;
      if (bounds.length === 1) {
        map.setView(bounds[0], 17);
      } else {
        map.fitBounds(bounds, { padding: [32, 32], maxZoom: 17 });
      }
    }
  }, [points, selectable, selectedPoint?.latitud, selectedPoint?.longitud, activePoint?.suscripcion_id]);

  async function centerOnMyGps() {
    setGpsBusy(true);
    setGpsStatus('Buscando señal GPS...');
    try {
      const gps = await captureCurrentGps();
      const map = mapRef.current;
      if (map) {
        if (myLocMarkerRef.current) map.removeLayer(myLocMarkerRef.current);
        myLocMarkerRef.current = L.circleMarker([gps.latitud, gps.longitud], {
          radius: 8,
          fillColor: '#ef4444',
          color: '#ffffff',
          weight: 3,
          fillOpacity: 1,
        }).addTo(map);
        map.setView([gps.latitud, gps.longitud], 17);
      }
      if (selectable && onSelectPoint) {
        onSelectPoint({ ...gps, origen: 'GPS' });
      }
      setGpsStatus(`GPS OK: ${gps.latitud}, ${gps.longitud}${gps.precision_gps ? ` (±${gps.precision_gps}m)` : ''}`);
    } catch (err) {
      setGpsStatus(err.message);
    } finally {
      setGpsBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setLayerMode('CALLES')}
            className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border inline-flex items-center gap-1 ${
              layerMode === 'CALLES' ? 'bg-sky-600 text-white border-sky-600' : 'bg-white text-slate-700 border-slate-200'
            }`}
          >
            <Layers className="w-3.5 h-3.5" /> Calles
          </button>
          <button
            type="button"
            onClick={() => setLayerMode('SAT')}
            className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border inline-flex items-center gap-1 ${
              layerMode === 'SAT' ? 'bg-sky-600 text-white border-sky-600' : 'bg-white text-slate-700 border-slate-200'
            }`}
          >
            Satélite
          </button>
          <button
            type="button"
            onClick={() => setLayerMode('TOPO')}
            className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border inline-flex items-center gap-1 ${
              layerMode === 'TOPO' ? 'bg-sky-600 text-white border-sky-600' : 'bg-white text-slate-700 border-slate-200'
            }`}
          >
            Rural
          </button>
        </div>

        <button
          type="button"
          disabled={gpsBusy}
          onClick={centerOnMyGps}
          className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-[11px] font-bold inline-flex items-center gap-1.5 shadow-sm"
        >
          <Crosshair className={`w-3.5 h-3.5 ${gpsBusy ? 'animate-spin' : ''}`} />
          {gpsBusy ? 'Ubicando...' : selectable ? 'Capturar GPS' : 'Mi Ubicación'}
        </button>
      </div>

      {gpsStatus && <p className="text-[11px] text-slate-600 px-1">{gpsStatus}</p>}

      <div className={`w-full ${heightClass} rounded-2xl overflow-hidden border border-slate-300 shadow-sm relative bg-slate-200`}>
        <div ref={mapElRef} className="w-full h-full" />
      </div>

      {!selectable && (
        <div className="flex items-center justify-between text-[11px] text-slate-500 px-1">
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-sky-600 inline-block" /> Pendiente
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block" /> Facturada
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500 inline-block" /> Mi GPS
          </span>
        </div>
      )}

      {!selectable && activePoint && (
        <div className="m-card bg-white border-2 border-sky-500 space-y-2">
          <div className="flex justify-between items-start gap-2">
            <div>
              <span className="px-2 py-0.5 rounded-lg bg-sky-100 text-sky-800 font-extrabold text-xs">
                #{activePoint.codigo_suscripcion}
              </span>
              <span className="ml-2 text-xs font-mono text-slate-500">Med: {activePoint.numero_medidor}</span>
              <h4 className="font-bold text-sm text-slate-900 mt-1">{activePoint.tercero_nombre}</h4>
              <p className="text-xs text-slate-500">{activePoint.direccion} {activePoint.barrio_nombre ? `• ${activePoint.barrio_nombre}` : ''}</p>
              <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                GPS: {activePoint.latitud}, {activePoint.longitud}
              </p>
            </div>
            <button type="button" onClick={() => setActivePoint(null)} className="text-xs text-slate-400 font-bold px-2">
              ✕
            </button>
          </div>
          <div className="flex gap-2">
            {onOpenSuscripcion && !activePoint.facturada && (
              <button
                type="button"
                onClick={() => onOpenSuscripcion(activePoint)}
                className="m-btn-primary flex-1 py-2 text-xs"
              >
                <ArrowRight className="w-3.5 h-3.5" /> Tomar Lectura
              </button>
            )}
            <a
              href={`https://www.google.com/maps/dir/?api=1&destination=${activePoint.latitud},${activePoint.longitud}`}
              target="_blank"
              rel="noreferrer"
              className="m-btn-secondary flex-1 py-2 text-xs"
            >
              <Navigation className="w-3.5 h-3.5" /> Cómo Llegar
            </a>
          </div>
        </div>
      )}
    </div>
  );
}
