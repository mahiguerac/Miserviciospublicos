import { Geolocation } from '@capacitor/geolocation';

export function roundCoord(val, decimals = 7) {
  const num = Number(val);
  if (!Number.isFinite(num)) return null;
  return Number(num.toFixed(decimals));
}

export function isValidCoordPair(lat, lng) {
  const nLat = Number(lat);
  const nLng = Number(lng);
  if (!Number.isFinite(nLat) || !Number.isFinite(nLng)) return false;
  if (nLat < -90 || nLat > 90 || nLng < -180 || nLng > 180) return false;
  if (Math.abs(nLat) < 0.0001 && Math.abs(nLng) < 0.0001) return false;
  return true;
}

/**
 * Captura coordenadas GPS actuales usando Capacitor Geolocation (nativo Android)
 * con fallback a navigator.geolocation en navegador.
 */
export async function captureCurrentGps() {
  try {
    try {
      const perm = await Geolocation.checkPermissions();
      if (perm?.location !== 'granted' && perm?.coarseLocation !== 'granted') {
        await Geolocation.requestPermissions();
      }
    } catch {
      // en navegador web checkPermissions/requestPermissions puede no aplicar
    }

    const pos = await Geolocation.getCurrentPosition({
      enableHighAccuracy: true,
      timeout: 12000,
      maximumAge: 15000,
    });

    if (pos?.coords && isValidCoordPair(pos.coords.latitude, pos.coords.longitude)) {
      return {
        latitud: roundCoord(pos.coords.latitude, 7),
        longitud: roundCoord(pos.coords.longitude, 7),
        precision_gps: pos.coords.accuracy ? Math.round(pos.coords.accuracy * 10) / 10 : null,
      };
    }
    throw new Error('Lectura GPS sin coordenadas válidas');
  } catch (capErr) {
    if (typeof navigator !== 'undefined' && navigator.geolocation) {
      return await new Promise((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            if (!pos?.coords || !isValidCoordPair(pos.coords.latitude, pos.coords.longitude)) {
              return reject(new Error('Coordenadas GPS no válidas'));
            }
            return resolve({
              latitud: roundCoord(pos.coords.latitude, 7),
              longitud: roundCoord(pos.coords.longitude, 7),
              precision_gps: pos.coords.accuracy ? Math.round(pos.coords.accuracy * 10) / 10 : null,
            });
          },
          (geoErr) => reject(new Error(geoErr?.message || capErr?.message || 'Activa el GPS del dispositivo')),
          { enableHighAccuracy: true, timeout: 12000, maximumAge: 15000 }
        );
      });
    }
    throw new Error(capErr?.message || 'No se pudo obtener ubicación GPS');
  }
}
