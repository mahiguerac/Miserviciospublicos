import initSqlJs from 'sql.js';
import wasmUrl from 'sql.js/dist/sql-wasm-browser.wasm?url';

const IDB_NAME = 'miservicios_sqlite_store';
const IDB_KEY = 'db_binary';

let dbInstance = null;
let sqlReadyPromise = null;

function isValidWasmHeader(bytes) {
  return (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x00 &&
    bytes[1] === 0x61 &&
    bytes[2] === 0x73 &&
    bytes[3] === 0x6d
  );
}

async function loadWasmBinary() {
  const candidates = [...new Set([
    wasmUrl,
    './sql-wasm-browser.wasm',
    '/sql-wasm-browser.wasm',
    './sql-wasm.wasm',
    '/sql-wasm.wasm',
  ].filter(Boolean))];

  const errors = [];
  for (const url of candidates) {
    try {
      const res = await fetch(url);
      if (!res.ok) {
        errors.push(`${url}: HTTP ${res.status}`);
        continue;
      }
      const buf = await res.arrayBuffer();
      const bytes = new Uint8Array(buf);
      if (!isValidWasmHeader(bytes)) {
        errors.push(`${url}: archivo no es WASM válido (${bytes.byteLength} B)`);
        continue;
      }
      return bytes;
    } catch (err) {
      errors.push(`${url}: ${err?.message || 'Error de red'}`);
    }
  }
  throw new Error(`No se pudo cargar sql-wasm WebAssembly (${errors.join(' | ')})`);
}

function openIDB() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      return reject(new Error('IndexedDB no disponible'));
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains('files')) {
        req.result.createObjectStore('files');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Error abriendo IndexedDB'));
    req.onblocked = () => reject(new Error('IndexedDB bloqueado'));
  });
}

async function loadBinary() {
  try {
    const readPromise = (async () => {
      const idb = await openIDB();
      return await new Promise((resolve) => {
        const tx = idb.transaction('files', 'readonly');
        const req = tx.objectStore('files').get(IDB_KEY);
        req.onsuccess = () => resolve(req.result ? new Uint8Array(req.result) : null);
        req.onerror = () => resolve(null);
      });
    })();
    const timeoutPromise = new Promise((resolve) => setTimeout(() => resolve(null), 4000));
    return await Promise.race([readPromise, timeoutPromise]);
  } catch {
    return null;
  }
}

async function saveBinary(uint8) {
  try {
    const idb = await openIDB();
    const copy = new Uint8Array(uint8);
    await new Promise((resolve) => {
      const tx = idb.transaction('files', 'readwrite');
      tx.objectStore('files').put(copy.buffer, IDB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // fallback silencioso
  }
}

export async function getDb() {
  if (dbInstance) return dbInstance;
  if (!sqlReadyPromise) {
    sqlReadyPromise = (async () => {
      try {
        const wasmBinary = await loadWasmBinary();
        const SQL = await initSqlJs({
          wasmBinary,
          locateFile: () => wasmUrl,
        });
        const saved = await loadBinary();
        let db;
        if (saved && saved.byteLength > 0) {
          try {
            db = new SQL.Database(saved);
          } catch {
            db = new SQL.Database();
          }
        } else {
          db = new SQL.Database();
        }
        initSchema(db);
        dbInstance = db;
        return db;
      } catch (err) {
        sqlReadyPromise = null;
        throw err;
      }
    })();
  }
  return sqlReadyPromise;
}

export async function resetLocalDb() {
  dbInstance = null;
  sqlReadyPromise = null;
  try {
    const idb = await Promise.race([
      openIDB(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout IDB')), 3000)),
    ]);
    await new Promise((resolve) => {
      const tx = idb.transaction('files', 'readwrite');
      tx.objectStore('files').delete(IDB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // fallback silencioso
  }
}

function initSchema(db) {
  db.run(`
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT
    );
    CREATE TABLE IF NOT EXISTS rutas (
      id INTEGER PRIMARY KEY,
      nombre TEXT NOT NULL,
      ciclo_id INTEGER
    );
    CREATE TABLE IF NOT EXISTS suscripciones (
      suscripcion_id INTEGER PRIMARY KEY,
      codigo_suscripcion INTEGER NOT NULL,
      liquidacion_id INTEGER,
      ciclo_id INTEGER,
      factor_correccion REAL DEFAULT 1,
      tercero_nombre TEXT NOT NULL,
      documento TEXT,
      numero_medidor TEXT,
      digitos_medidor INTEGER DEFAULT 5,
      direccion TEXT,
      estrato INTEGER DEFAULT 1,
      barrio_nombre TEXT,
      ruta_id INTEGER,
      orden_ruta INTEGER DEFAULT 9999,
      lectura_id INTEGER,
      lectura_anterior REAL DEFAULT 0,
      lectura_actual REAL DEFAULT 0,
      promedio_consumo REAL DEFAULT 0,
      consumo_medidor_anterior REAL DEFAULT 0,
      saldo_anterior REAL DEFAULT 0,
      cargos_pendientes REAL DEFAULT 0,
      cargos_detalle_json TEXT,
      facturada INTEGER DEFAULT 0,
      latitud REAL,
      longitud REAL,
      precision_gps REAL
    );
    CREATE TABLE IF NOT EXISTS conceptos (
      id INTEGER PRIMARY KEY,
      codigo TEXT,
      nombre TEXT,
      servicio TEXT,
      tipo_calculo TEXT,
      operacion TEXT,
      usa_estrato INTEGER DEFAULT 0,
      valor_fijo REAL DEFAULT 0,
      porcentaje REAL DEFAULT 0,
      orden_impresion INTEGER DEFAULT 10
    );
    CREATE TABLE IF NOT EXISTS concepto_rangos (
      id INTEGER PRIMARY KEY,
      concepto_id INTEGER,
      estrato INTEGER,
      rango_desde REAL DEFAULT 0,
      rango_hasta REAL DEFAULT 999999,
      valor_unitario REAL DEFAULT 0,
      valor_fijo REAL DEFAULT 0,
      etiqueta TEXT
    );
    CREATE TABLE IF NOT EXISTS liquidacion_conceptos (
      liquidacion_id INTEGER,
      concepto_id INTEGER,
      orden INTEGER DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS facturas_locales (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      suscripcion_id INTEGER NOT NULL,
      codigo_suscripcion INTEGER NOT NULL,
      numero_factura_ref TEXT,
      tercero_nombre TEXT NOT NULL,
      documento TEXT,
      direccion TEXT,
      barrio_nombre TEXT,
      numero_medidor TEXT,
      estrato INTEGER DEFAULT 1,
      lectura_anterior REAL NOT NULL,
      lectura_actual REAL NOT NULL,
      consumo REAL NOT NULL,
      promedio_consumo REAL DEFAULT 0,
      limpieza_medidor INTEGER DEFAULT 0,
      novedad TEXT,
      detalles_json TEXT NOT NULL,
      valor_periodo REAL NOT NULL,
      saldo_anterior REAL DEFAULT 0,
      total_pagar REAL NOT NULL,
      codigo_barras TEXT,
      mensaje_notificacion TEXT,
      fecha_generacion TEXT NOT NULL,
      synced INTEGER DEFAULT 0,
      server_synced_at TEXT,
      latitud REAL,
      longitud REAL,
      precision_gps REAL
    );
  `);

  // Migración segura para bases SQLite preexistentes en dispositivos móviles
  const alterCols = [
    `ALTER TABLE suscripciones ADD COLUMN latitud REAL`,
    `ALTER TABLE suscripciones ADD COLUMN longitud REAL`,
    `ALTER TABLE suscripciones ADD COLUMN precision_gps REAL`,
    `ALTER TABLE suscripciones ADD COLUMN cargos_detalle_json TEXT`,
    `ALTER TABLE facturas_locales ADD COLUMN latitud REAL`,
    `ALTER TABLE facturas_locales ADD COLUMN longitud REAL`,
    `ALTER TABLE facturas_locales ADD COLUMN precision_gps REAL`,
  ];
  for (const stmt of alterCols) {
    try {
      db.run(stmt);
    } catch {
      // columna ya existe
    }
  }
}

export async function persistDb() {
  if (!dbInstance) return;
  const data = dbInstance.export();
  await saveBinary(data);
}

export function queryAll(db, sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject());
  }
  stmt.free();
  return rows;
}

export function queryOne(db, sql, params = []) {
  const rows = queryAll(db, sql, params);
  return rows[0] || null;
}

export async function setMeta(key, value) {
  const db = await getDb();
  const str = typeof value === 'string' ? value : JSON.stringify(value);
  db.run(`INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, [key, str]);
  await persistDb();
}

export async function getMeta(key, fallback = null) {
  const db = await getDb();
  const row = queryOne(db, `SELECT value FROM meta WHERE key = ?`, [key]);
  if (!row) return fallback;
  try {
    return JSON.parse(row.value);
  } catch {
    return row.value;
  }
}
