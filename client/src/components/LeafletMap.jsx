import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Crosshair, Layers } from 'lucide-react';

function createPinIcon(color = '#0284c7', size = 28) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size + 8}" viewBox="0 0 28 36">
    <path d="M14 0C6.27 0 0 6.27 0 14c0 9.6 14 22 14 22s14-12.4 14-22C28 6.27 21.73 0 14 0z" fill="${color}" stroke="#ffffff" stroke-width="2"/>
    <circle cx="14" cy="14" r="5" fill="#ffffff"/>
  </svg>`;
  return L.divIcon({
    html: svg,
    className: 'msp-web-pin',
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

export function isValidCoord(lat, lng) {
  const nLat = Number(lat);
  const nLng = Number(lng);
  if (!Number.isFinite(nLat) || !Number.isFinite(nLng)) return false;
  if (nLat < -90 || nLat > 90 || nLng < -180 || nLng > 180) return false;
  if (Math.abs(nLat) < 0.0001 && Math.abs(nLng) < 0.0001) return false;
  return true;
}

export default function LeafletMap({
  markers = [], // [{ id, lat, lng, color, label, data, selected }]
  selectable = false,
  selectedPos = null, // { lat, lng }
  onPick = null, // ({ lat, lng, precision_gps })
  onMarkerClick = null,
  height = '520px',
  defaultLayer = 'CALLES',
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const tileGroupRef = useRef(null);
  const groupRef = useRef(null);
  const canvasRef = useRef(null);
  const fittedKeyRef = useRef('');

  const [layerMode, setLayerMode] = useState(defaultLayer);
  const [gpsBusy, setGpsBusy] = useState(false);
  const [gpsMsg, setGpsMsg] = useState('');

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const hasSel = isValidCoord(selectedPos?.lat, selectedPos?.lng);
    const center = hasSel ? [Number(selectedPos.lat), Number(selectedPos.lng)] : [5.02, -73.99];

    const map = L.map(containerRef.current, {
      center,
      zoom: hasSel ? 17 : 13,
      zoomControl: true,
      preferCanvas: true,
    });

    tileGroupRef.current = L.layerGroup().addTo(map);
    groupRef.current = L.layerGroup().addTo(map);
    canvasRef.current = L.canvas({ padding: 0.5 });

    mapRef.current = map;
    setTimeout(() => map.invalidateSize(), 200);

    return () => {
      map.remove();
      mapRef.current = null;
      tileGroupRef.current = null;
      groupRef.current = null;
      canvasRef.current = null;
    };
  }, []);

  // Registrar click cuando selectable cambia
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;
    const handler = (e) => {
      if (selectable && onPick) {
        onPick({
          lat: Number(e.latlng.lat.toFixed(7)),
          lng: Number(e.latlng.lng.toFixed(7)),
          precision_gps: null,
        });
      }
    };
    map.on('click', handler);
    return () => {
      map.off('click', handler);
    };
  }, [selectable, onPick]);

  // Cambiar capa (Carto Voyager / Esri Satélite + etiquetas / Esri Topográfico Rural)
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
    const group = groupRef.current;
    const canvasRenderer = canvasRef.current;
    if (!map || !group) return;
    group.clearLayers();

    const validMarkers = markers.filter((m) => isValidCoord(m.lat, m.lng));
    const useCanvasDots = validMarkers.length > 60;
    const bounds = [];

    for (const m of validMarkers) {
      const lat = Number(m.lat);
      const lng = Number(m.lng);
      bounds.push([lat, lng]);

      if (useCanvasDots && !m.selected) {
        const dot = L.circleMarker([lat, lng], {
          renderer: canvasRenderer,
          radius: 6,
          fillColor: m.color || '#0284c7',
          color: '#ffffff',
          weight: 1.5,
          fillOpacity: 0.92,
        });
        if (m.label) dot.bindTooltip(m.label, { direction: 'top', offset: [0, -6] });
        if (onMarkerClick) {
          dot.on('click', () => onMarkerClick(m.data || m));
        }
        dot.addTo(group);
      } else {
        const marker = L.marker([lat, lng], {
          icon: createPinIcon(m.selected ? '#e11d48' : (m.color || '#0284c7'), m.selected ? 34 : (m.size || 26)),
          zIndexOffset: m.selected ? 900 : 0,
        });
        if (m.label) marker.bindTooltip(m.label, { direction: 'top', offset: [0, -24] });
        if (onMarkerClick) {
          marker.on('click', () => onMarkerClick(m.data || m));
        }
        marker.addTo(group);
      }
    }

    if (selectable && isValidCoord(selectedPos?.lat, selectedPos?.lng)) {
      const lat = Number(selectedPos.lat);
      const lng = Number(selectedPos.lng);
      const selMarker = L.marker([lat, lng], {
        icon: createPinIcon('#e11d48', 34),
        draggable: true,
        zIndexOffset: 1000,
      });
      selMarker.on('dragend', () => {
        const p = selMarker.getLatLng();
        if (onPick) {
          onPick({
            lat: Number(p.lat.toFixed(7)),
            lng: Number(p.lng.toFixed(7)),
            precision_gps: null,
          });
        }
      });
      selMarker.addTo(group);
      bounds.push([lat, lng]);
    }

    // Solo auto-centrar cuando cambia la cantidad/primer punto para no resetear el zoom al hacer clic en un pin
    const fitKey = `${validMarkers.length}:${validMarkers[0]?.id || ''}:${selectable ? 'S' : 'V'}`;
    if (bounds.length > 0 && fitKey !== fittedKeyRef.current) {
      fittedKeyRef.current = fitKey;
      if (bounds.length === 1) {
        map.setView(bounds[0], 17);
      } else {
        map.fitBounds(bounds, { padding: [36, 36], maxZoom: 17 });
      }
    }
  }, [markers, selectable, selectedPos?.lat, selectedPos?.lng, onMarkerClick, onPick]);

  function captureBrowserGps() {
    if (!navigator.geolocation) {
      setGpsMsg('Tu navegador no soporta geolocalización.');
      return;
    }
    setGpsBusy(true);
    setGpsMsg('Obteniendo ubicación actual...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(7));
        const lng = Number(pos.coords.longitude.toFixed(7));
        const acc = pos.coords.accuracy ? Math.round(pos.coords.accuracy * 10) / 10 : null;
        if (mapRef.current) mapRef.current.setView([lat, lng], 17);
        if (selectable && onPick) {
          onPick({ lat, lng, precision_gps: acc });
        }
        setGpsMsg(`GPS: ${lat}, ${lng}${acc ? ` (±${acc}m)` : ''}`);
        setGpsBusy(false);
      },
      (err) => {
        setGpsMsg(`No se pudo obtener GPS: ${err.message}`);
        setGpsBusy(false);
      },
      { enableHighAccuracy: true, timeout: 12000 }
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setLayerMode('CALLES')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold border inline-flex items-center gap-1.5 transition ${
              layerMode === 'CALLES' ? 'bg-sky-600 text-white border-sky-600' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <Layers className="w-3.5 h-3.5" /> Calles (Esri Gratis)
          </button>
          <button
            type="button"
            onClick={() => setLayerMode('SAT')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold border inline-flex items-center gap-1.5 transition ${
              layerMode === 'SAT' ? 'bg-sky-600 text-white border-sky-600' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            Satélite (Esri Gratis)
          </button>
          <button
            type="button"
            onClick={() => setLayerMode('TOPO')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold border inline-flex items-center gap-1.5 transition ${
              layerMode === 'TOPO' ? 'bg-sky-600 text-white border-sky-600' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            Rural / Veredal
          </button>
        </div>

        <button
          type="button"
          onClick={captureBrowserGps}
          disabled={gpsBusy}
          className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 transition"
        >
          <Crosshair className={`w-3.5 h-3.5 ${gpsBusy ? 'animate-spin' : ''}`} />
          {gpsBusy ? 'Ubicando...' : selectable ? 'Capturar mi GPS actual' : 'Ir a mi GPS'}
        </button>
      </div>

      {gpsMsg && <p className="text-xs text-slate-600">{gpsMsg}</p>}

      <div
        className="w-full rounded-2xl overflow-hidden border border-slate-200 shadow-sm bg-slate-100 relative"
        style={{ height }}
      >
        <div ref={containerRef} className="w-full h-full z-0" />
      </div>
    </div>
  );
}
