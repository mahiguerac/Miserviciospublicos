let gpsSchemaReady = false;

export async function ensureGpsSchema(client) {
  if (gpsSchemaReady) return;
  await client.query(`
    ALTER TABLE propiedades ADD COLUMN IF NOT EXISTS latitud NUMERIC(10,7);
    ALTER TABLE propiedades ADD COLUMN IF NOT EXISTS longitud NUMERIC(10,7);
    ALTER TABLE propiedades ADD COLUMN IF NOT EXISTS precision_gps NUMERIC(8,2);
    ALTER TABLE propiedades ADD COLUMN IF NOT EXISTS gps_actualizado_at TIMESTAMPTZ;

    ALTER TABLE lecturas ADD COLUMN IF NOT EXISTS latitud NUMERIC(10,7);
    ALTER TABLE lecturas ADD COLUMN IF NOT EXISTS longitud NUMERIC(10,7);
    ALTER TABLE lecturas ADD COLUMN IF NOT EXISTS precision_gps NUMERIC(8,2);
  `);
  gpsSchemaReady = true;
}

export function parseCoordPair(latRaw, lngRaw, coordenadasStr = null) {
  let lat = latRaw !== undefined && latRaw !== null && latRaw !== '' ? Number(latRaw) : NaN;
  let lng = lngRaw !== undefined && lngRaw !== null && lngRaw !== '' ? Number(lngRaw) : NaN;

  if ((!Number.isFinite(lat) || !Number.isFinite(lng)) && typeof coordenadasStr === 'string' && coordenadasStr.includes(',')) {
    const parts = coordenadasStr.split(',').map((p) => Number(p.trim()));
    if (parts.length >= 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
      lat = parts[0];
      lng = parts[1];
    }
  }

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  if (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) return null;

  const rLat = Number(lat.toFixed(7));
  const rLng = Number(lng.toFixed(7));
  return {
    lat: rLat,
    lng: rLng,
    text: `${rLat}, ${rLng}`,
  };
}
