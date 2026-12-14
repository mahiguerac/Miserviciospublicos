import fs from 'fs';
import path from 'path';
import readline from 'readline';
import zlib from 'zlib';
import bcrypt from 'bcryptjs';
import { spawn } from 'child_process';
import { withSuperAdmin } from '../db/pool.js';
import { limpiarDatosOperativosTenant } from './tenantResetService.js';

const TARGET_TABLES = new Set([
  'parametro',
  'empresa',
  'barrio',
  'tercero',
  'cliente',
  'propiedad',
  'ciclo',
  'periodo',
  'liquidacion',
  'concepto',
  'concepto_rango',
  'liquidacion_concepto',
  'suscripcion',
  'suscripcion_concepto',
  'suscripcion_informacion',
  'ruta',
  'ruta_detalle',
  'lectura',
  'factura',
  'factura_detalle_suma',
  'recaudo',
  'recaudo_distribucion',
  'recaudo_detalle',
  'recaudo_forma',
  'reunion',
  'consecutivo_factura',
]);

export function findPgRestoreBinary() {
  if (process.platform === 'win32') {
    const bases = ['C:\\Program Files\\PostgreSQL', 'C:\\Program Files (x86)\\PostgreSQL'];
    for (const base of bases) {
      if (!fs.existsSync(base)) continue;
      const versions = fs.readdirSync(base).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      for (const ver of versions) {
        const candidate = path.join(base, ver, 'bin', 'pg_restore.exe');
        if (fs.existsSync(candidate)) return candidate;
      }
    }
    return 'pg_restore.exe';
  }
  const linuxCandidates = ['/usr/bin/pg_restore', '/usr/local/bin/pg_restore'];
  if (fs.existsSync('/usr')) {
    try {
      const pgsqlDirs = fs.readdirSync('/usr').filter((d) => d.startsWith('pgsql-')).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      for (const d of pgsqlDirs) {
        linuxCandidates.unshift(path.join('/usr', d, 'bin', 'pg_restore'));
      }
    } catch {
      // ignore
    }
  }
  for (const c of linuxCandidates) {
    if (fs.existsSync(c)) return c;
  }
  return 'pg_restore';
}

function unescapeCopyField(val) {
  if (val === '\\N') return null;
  if (!val.includes('\\')) return val;
  let out = '';
  for (let i = 0; i < val.length; i++) {
    const ch = val[i];
    if (ch !== '\\' || i + 1 >= val.length) {
      out += ch;
      continue;
    }
    const next = val[++i];
    switch (next) {
      case 'n': out += '\n'; break;
      case 'r': out += '\r'; break;
      case 't': out += '\t'; break;
      case 'b': out += '\b'; break;
      case 'f': out += '\f'; break;
      case 'v': out += '\v'; break;
      case '\\': out += '\\'; break;
      default: out += next; break;
    }
  }
  return out;
}

function parsePorroJsonText(val) {
  if (!val) return '';
  const trimmed = String(val).trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed
          .map((item) => item?.informacion || item?.valor || item?.numero || '')
          .map((s) => String(s).trim())
          .filter(Boolean)
          .join(' / ');
      }
      if (parsed && typeof parsed === 'object') {
        return String(parsed.informacion || parsed.valor || '').trim();
      }
    } catch {
      // keep raw text when invalid json
    }
  }
  return trimmed;
}

function parseCoordenadas(val) {
  if (!val) return null;
  try {
    const parsed = JSON.parse(String(val));
    if (parsed && parsed.latitud !== undefined && parsed.longitud !== undefined) {
      return `${Number(parsed.latitud).toFixed(6)}, ${Number(parsed.longitud).toFixed(6)}`;
    }
  } catch {
    // ignore malformed json
  }
  return String(val).slice(0, 100);
}

function toDateStr(val, fallback = null) {
  if (!val) return fallback;
  const s = String(val).trim();
  if (s.length >= 10 && /^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return fallback;
  return d.toISOString().slice(0, 10);
}

function toTimestampStr(val, fallback = null) {
  if (!val) return fallback;
  const s = String(val).trim();
  if (!s) return fallback;
  const d = new Date(s.replace(' ', 'T'));
  if (Number.isNaN(d.getTime())) return fallback;
  return d.toISOString();
}

function mapTipoDocumento(paramNombre) {
  const n = (paramNombre || '').toUpperCase();
  if (n.includes('NIT')) return 'NIT';
  if (n.includes('TARJETA')) return 'TI';
  if (n.includes('EXTRANJ')) return 'CE';
  if (n.includes('PASAPORTE')) return 'PASAPORTE';
  return 'CC';
}

function extractNumeroPeriodo(nombre, fallbackIndex) {
  const m = /(\d+)/.exec(String(nombre || ''));
  return m ? parseInt(m[1], 10) : fallbackIndex;
}

function normalizeText(val) {
  return String(val || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function detectMainMunicipio(tables, paramMap) {
  const barrioFreq = new Map();
  for (const pr of tables.propiedad.rows) {
    if (pr.id_barrio) {
      barrioFreq.set(pr.id_barrio, (barrioFreq.get(pr.id_barrio) || 0) + 1);
    }
  }
  let topBarrio = null;
  let topCount = -1;
  for (const b of tables.barrio.rows) {
    const cnt = barrioFreq.get(b.id_barrio) || 0;
    if (cnt > topCount) {
      topCount = cnt;
      topBarrio = b;
    }
  }
  const mun = topBarrio ? (paramMap.get(topBarrio.id_param_municipio) || '').trim() : '';
  return mun && !normalizeText(mun).includes('vereda') ? mun : null;
}

function clampNumeric12(val, label = null, warnings = null) {
  const n = Number(val) || 0;
  if (!Number.isFinite(n)) return 0;
  if (Math.abs(n) >= 10000000000) {
    const capped = n < 0 ? -9999999999.99 : 9999999999.99;
    if (label && warnings) {
      warnings.push(`Valor atípico en ${label} (${n}) ajustado a límite NUMERIC(12,2): ${capped}`);
    }
    return capped;
  }
  return Math.round(n * 100) / 100;
}

function readPgdmpNative(absPath, tables, onProgress = null) {
  const buf = fs.readFileSync(absPath);
  if (buf.length < 16 || buf.subarray(0, 5).toString('ascii') !== 'PGDMP') return false;

  let pos = 5;
  const vmaj = buf[pos++];
  const vmin = buf[pos++];
  const vrev = buf[pos++];
  const intSize = buf[pos++];
  const offSize = buf[pos++];
  const format = buf[pos++];

  // Solo formato custom PGDMP v1.12..1.14 con zlib; v1.15+ (zstd/lz4) usa fallback pg_restore
  if (format !== 1 || vmaj > 1 || (vmaj === 1 && vmin >= 15)) {
    return false;
  }

  function readIntAt(pObj) {
    const sign = buf[pObj.p++];
    let v = 0;
    for (let i = 0; i < intSize; i++) {
      v += buf[pObj.p++] * Math.pow(256, i);
    }
    return sign ? -v : v;
  }
  function readInt() {
    const sign = buf[pos++];
    let v = 0;
    for (let i = 0; i < intSize; i++) {
      v += buf[pos++] * Math.pow(256, i);
    }
    return sign ? -v : v;
  }
  function readStr() {
    const len = readInt();
    if (len <= 0) return null;
    const s = buf.subarray(pos, pos + len).toString('utf8');
    pos += len;
    return s;
  }
  function readOffset() {
    const dataState = buf[pos++];
    let off = 0n;
    for (let i = 0; i < offSize; i++) {
      off += BigInt(buf[pos++]) << BigInt(8 * i);
    }
    return { dataState, off: Number(off) };
  }

  const compression = readInt();
  for (let i = 0; i < 7; i++) readInt(); // timestamp fields
  readStr(); // dbname
  readStr(); // remoteVersion
  readStr(); // pgdumpVersion
  const tocCount = readInt();

  const targetEntries = [];
  for (let i = 0; i < tocCount; i++) {
    const dumpId = readInt();
    const hadDumper = readInt();
    readStr(); // tableOid
    readStr(); // oid
    const tag = readStr();
    const desc = readStr();
    readInt(); // section
    readStr(); // defn
    readStr(); // dropStmt
    const copyStmt = readStr();
    readStr(); // namespace
    readStr(); // tablespace
    if (vmaj > 1 || (vmaj === 1 && vmin >= 14)) readStr(); // tableam
    readStr(); // owner
    readStr(); // withOids
    while (true) {
      if (readStr() === null) break;
    }
    const { dataState, off } = readOffset();

    if (desc === 'TABLE DATA' && hadDumper && copyStmt) {
      const m = /^COPY\s+(?:[a-z0-9_]+\.)?([a-z0-9_]+)\s*\(([^)]+)\)\s*FROM\s+stdin;/i.exec(copyStmt.trim());
      const tblName = m ? m[1] : tag;
      if (TARGET_TABLES.has(tblName)) {
        if (dataState !== 2 || off <= 0) {
          return false; // sin offsets directos -> fallback pg_restore
        }
        const cols = m ? m[2].split(',').map((c) => c.trim()) : [];
        targetEntries.push({ dumpId, tblName, cols, off });
      }
    }
  }

  onProgress?.(`Descomprimiendo ${targetEntries.length} tablas en lector nativo PGDMP v${vmaj}.${vmin}.${vrev}...`, 12);

  for (const entry of targetEntries) {
    const pObj = { p: entry.off };
    pObj.p++; // blkType
    readIntAt(pObj); // blkDumpId
    const chunks = [];
    while (pObj.p < buf.length) {
      const clen = readIntAt(pObj);
      if (clen <= 0) break;
      chunks.push(buf.subarray(pObj.p, pObj.p + clen));
      pObj.p += clen;
    }
    const raw = Buffer.concat(chunks);
    const data = compression !== 0 ? zlib.inflateSync(raw) : raw;
    const text = data.toString('utf8');
    const lines = text.split('\n');
    tables[entry.tblName].cols = entry.cols;
    for (let i = 0; i < lines.length; i++) {
      let line = lines[i];
      if (line.endsWith('\r')) line = line.slice(0, -1);
      if (!line || line === '\\.') continue;
      const rawParts = line.split('\t');
      const row = {};
      for (let j = 0; j < entry.cols.length; j++) {
        row[entry.cols[j]] = unescapeCopyField(rawParts[j] ?? '\\N');
      }
      tables[entry.tblName].rows.push(row);
    }
  }

  return true;
}

async function readDumpTables(filePath, onProgress = null) {
  const absPath = path.resolve(filePath);
  if (!fs.existsSync(absPath)) {
    throw new Error(`No existe el archivo de backup: ${absPath}`);
  }

  onProgress?.('Leyendo y descomprimiendo archivo de respaldo...', 8);
  const stat = fs.statSync(absPath);
  const fd = fs.openSync(absPath, 'r');
  const headerBuf = Buffer.alloc(5);
  fs.readSync(fd, headerBuf, 0, 5, 0);
  fs.closeSync(fd);
  const isCustomDump = headerBuf.toString('ascii') === 'PGDMP';
  const isGzip = headerBuf[0] === 0x1f && headerBuf[1] === 0x8b;

  const tables = {};
  for (const name of TARGET_TABLES) {
    tables[name] = { cols: [], rows: [] };
  }

  if (isCustomDump) {
    const parsedNative = readPgdmpNative(absPath, tables, onProgress);
    if (parsedNative) {
      return {
        isCustomDump: true,
        formatoOrigen: 'PGDMP_NATIVE',
        fileSizeBytes: stat.size,
        tables,
      };
    }
  }

  let child = null;
  let stream = null;
  let stderrText = '';
  let spawnErr = null;

  if (isCustomDump) {
    const pgRestore = findPgRestoreBinary();
    child = spawn(pgRestore, ['-f', '-', absPath], { stdio: ['ignore', 'pipe', 'pipe'] });
    stream = child.stdout;
    child.on('error', (err) => {
      spawnErr = err;
    });
    child.stderr.on('data', (chunk) => {
      stderrText += chunk.toString('utf8');
    });
  } else if (isGzip) {
    stream = fs.createReadStream(absPath).pipe(zlib.createGunzip());
  } else {
    stream = fs.createReadStream(absPath, { encoding: 'utf8' });
  }

  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  let currentTable = null;
  let currentCols = [];

  for await (const line of rl) {
    if (currentTable) {
      if (line === '\\.') {
        currentTable = null;
        currentCols = [];
        continue;
      }
      const rawParts = line.split('\t');
      const row = {};
      for (let i = 0; i < currentCols.length; i++) {
        row[currentCols[i]] = unescapeCopyField(rawParts[i] ?? '\\N');
      }
      tables[currentTable].rows.push(row);
      continue;
    }

    const m = /^COPY public\.([a-z0-9_]+) \(([^)]+)\) FROM stdin;$/.exec(line);
    if (m && TARGET_TABLES.has(m[1])) {
      currentTable = m[1];
      currentCols = m[2].split(',').map((c) => c.trim());
      tables[currentTable].cols = currentCols;
    }
  }

  if (child) {
    const exitCode = await new Promise((resolve) => child.on('close', resolve));
    if (spawnErr) {
      throw new Error(
        `No se encontró pg_restore en este servidor (${spawnErr.message}). Convierta el backup a .sql/.sql.gz o instale postgresql-client.`
      );
    }
    if (exitCode !== 0) {
      throw new Error(`pg_restore terminó con código ${exitCode}: ${stderrText}`);
    }
  }

  return {
    isCustomDump,
    formatoOrigen: isCustomDump ? 'PGDMP' : isGzip ? 'SQL_GZIP' : 'SQL_COPY',
    fileSizeBytes: stat.size,
    tables,
  };
}

async function runBatch(items, batchSize, handler) {
  for (let i = 0; i < items.length; i += batchSize) {
    await handler(items.slice(i, i + batchSize));
  }
}

/**
 * Valida e importa un backup histórico del sistema legado Porro / AppFuture (.backup PGDMP, .sql o .sql.gz)
 * dentro de un tenant específico de MiServiciosPúblicos.
 */
export async function importarBackupPorro(filePath, tenantCodigo, options = {}) {
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;
  const { isCustomDump, formatoOrigen, fileSizeBytes, tables } = await readDumpTables(filePath, onProgress);
  const warnings = [];

  if (tables.suscripcion.rows.length === 0) {
    throw new Error('El backup no contiene registros en la tabla public.suscripcion.');
  }

  const paramMap = new Map();
  for (const p of tables.parametro.rows) {
    paramMap.set(p.id_parametro, p.nombre || '');
  }

  const clienteToTercero = new Map();
  for (const c of tables.cliente.rows) {
    clienteToTercero.set(c.id_cliente, c.id_tercero);
  }

  const propOwnerMap = new Map();
  for (const pr of tables.propiedad.rows) {
    propOwnerMap.set(pr.id_propiedad, pr.id_tercero_propietario);
  }

  const empresaRow = tables.empresa.rows.find((e) => Number(e.id_empresa) > 0) || tables.empresa.rows[0];
  const empTercero = tables.tercero.rows.find((t) => t.id_tercero === empresaRow?.id_tercero) || tables.tercero.rows[0];
  const consecRow = tables.consecutivo_factura.rows[0];
  const detectedMunicipio = detectMainMunicipio(tables, paramMap);

  const codigoFinal = String(tenantCodigo || 'SANJORGE').trim().toUpperCase();

  const summary = await withSuperAdmin(async (client) => {
    // 1. Buscar o crear tenant destino
    let tRes = await client.query(`SELECT * FROM tenants WHERE UPPER(codigo) = $1 LIMIT 1`, [codigoFinal]);
    if (tRes.rows.length === 0) {
      const empNombre = `${empTercero?.nombres || codigoFinal} ${empTercero?.apellidos || ''}`.trim();
      const empDir = parsePorroJsonText(empTercero?.direccion) || '';
      tRes = await client.query(
        `INSERT INTO tenants (codigo, nombre, nit, tipo_entidad, departamento, municipio, direccion, estado)
         VALUES ($1, $2, $3, 'ACUEDUCTO_RURAL', 'Cundinamarca', 'Zipaquirá', $4, 'ACTIVO')
         RETURNING *`,
        [codigoFinal, empNombre, empTercero?.identificacion || '000000000-0', empDir]
      );
    }
    const tenant = tRes.rows[0];
    const tenantId = tenant.id;

    if (options.admin?.admin_username && options.admin?.admin_email && options.admin?.admin_password) {
      const admHash = await bcrypt.hash(options.admin.admin_password, 10);
      await client.query(
        `INSERT INTO usuarios (tenant_id, nombre, username, email, password_hash, rol)
         VALUES ($1, $2, $3, $4, $5, 'TENANT_ADMIN')
         ON CONFLICT DO NOTHING`,
        [
          tenantId,
          (options.admin.admin_nombre || `Admin ${codigoFinal}`).trim(),
          options.admin.admin_username.trim(),
          options.admin.admin_email.trim(),
          admHash,
        ]
      );
    }

    onProgress?.('Limpiando 100% de los datos operativos previos del acueducto...', 18);

    // 2. Limpiar todos los datos operativos previos de este tenant (sin tocar usuarios, tenants, saas_facturas, audit_logs)
    await limpiarDatosOperativosTenant(client, tenantId, { crearEstructuraBasica: false });

    onProgress?.('Importando terceros y propiedades...', 28);
    // 3. Barrios / Veredas
    const barrioMap = new Map();
    const seenBarrioNames = new Set();
    for (const b of tables.barrio.rows) {
      let nombre = (paramMap.get(b.id_param_barrio) || `Sector ${b.id_barrio}`).trim();
      if (seenBarrioNames.has(nombre.toUpperCase())) {
        nombre = `${nombre} (${b.id_barrio})`;
      }
      seenBarrioNames.add(nombre.toUpperCase());
      const tipo = b.zona === 'R' ? 'VEREDA' : 'BARRIO';
      const ins = await client.query(
        `INSERT INTO barrios (tenant_id, codigo, nombre, tipo, activo) VALUES ($1, $2, $3, $4, TRUE) RETURNING id`,
        [tenantId, String(b.id_barrio), nombre, tipo]
      );
      barrioMap.set(b.id_barrio, ins.rows[0].id);
    }

    // 4. Terceros
    const terceroMap = new Map();
    const usedDocs = new Set();
    const terceroRows = tables.tercero.rows.map((t) => {
      let doc = String(t.identificacion || '').trim();
      if (!doc) doc = `SIN-DOC-${t.id_tercero}`;
      if (usedDocs.has(doc)) {
        doc = `${doc}-${t.id_tercero}`;
        warnings.push(`Documento duplicado en tercero ${t.id_tercero}, normalizado a ${doc}`);
      }
      usedDocs.add(doc);
      return {
        legacyId: t.id_tercero,
        tipo_documento: mapTipoDocumento(paramMap.get(t.id_param_tipo_documento)),
        documento: doc.slice(0, 40),
        nombres: (t.nombres || 'SIN NOMBRE').trim().slice(0, 150),
        apellidos: (t.apellidos || '').trim().slice(0, 150),
        codigo: t.codigo ? String(t.codigo).slice(0, 40) : String(t.id_tercero),
        correo: parsePorroJsonText(t.correo).slice(0, 150) || null,
        telefono: parsePorroJsonText(t.telefono).slice(0, 50) || null,
        direccion: parsePorroJsonText(t.direccion) || null,
      };
    });

    await runBatch(terceroRows, 1000, async (batch) => {
      const res = await client.query(
        `INSERT INTO terceros (tenant_id, tipo_documento, documento, nombres, apellidos, codigo, correo, telefono, direccion)
         SELECT $1, u.tipo_doc, u.doc, u.nom, u.ape, u.cod, u.mail, u.tel, u.dir
         FROM UNNEST($2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[], $9::text[])
           AS u(tipo_doc, doc, nom, ape, cod, mail, tel, dir)
         RETURNING id`,
        [
          tenantId,
          batch.map((r) => r.tipo_documento),
          batch.map((r) => r.documento),
          batch.map((r) => r.nombres),
          batch.map((r) => r.apellidos),
          batch.map((r) => r.codigo),
          batch.map((r) => r.correo),
          batch.map((r) => r.telefono),
          batch.map((r) => r.direccion),
        ]
      );
      batch.forEach((item, idx) => terceroMap.set(item.legacyId, res.rows[idx].id));
    });

    const fallbackTerceroId = Array.from(terceroMap.values())[0];

    // 5. Propiedades
    const propiedadMap = new Map();
    const propMetaMap = new Map();
    const usedMedidores = new Set();
    let normalizedMedidores = 0;

    const propRows = tables.propiedad.rows.map((pr) => {
      let med = String(pr.numero || '').trim();
      if (!med) med = `SM-${pr.id_propiedad}`;
      if (usedMedidores.has(med)) {
        med = `${med}-${pr.id_propiedad}`;
        normalizedMedidores++;
      }
      usedMedidores.add(med);

      const propTerceroId = terceroMap.get(pr.id_tercero_propietario) || fallbackTerceroId;
      const barrioId = barrioMap.get(pr.id_barrio) || null;
      const estado = pr.id_param_estado === '1183' ? 'INACTIVA' : 'ACTIVA';
      return {
        legacyId: pr.id_propiedad,
        barrio_id: barrioId,
        propietario_id: propTerceroId,
        numero_medidor: med.slice(0, 60),
        digitos_medidor: parseInt(pr.numero_digitos, 10) || 5,
        direccion: parsePorroJsonText(pr.direccion) || 'Sin dirección',
        estrato: parseInt(pr.estrato, 10) || 1,
        alto_riesgo: pr.alto_riesgo === 'S',
        coordenadas: parseCoordenadas(pr.coordenadas),
        estado,
        observaciones: pr.observaciones && pr.observaciones !== 'N/A' ? pr.observaciones : null,
      };
    });

    if (normalizedMedidores > 0) {
      warnings.push(`${normalizedMedidores} medidores duplicados en propiedad normalizados con sufijo "-<id_propiedad>".`);
    }

    await runBatch(propRows, 1000, async (batch) => {
      const res = await client.query(
        `INSERT INTO propiedades (
           tenant_id, barrio_id, propietario_id, numero_medidor, digitos_medidor,
           direccion, estrato, alto_riesgo, coordenadas, estado, observaciones
         )
         SELECT $1, u.barrio_id, u.prop_id, u.med, u.dig, u.dir, u.est, u.ar, u.coord, u.state, u.obs
         FROM UNNEST($2::int[], $3::int[], $4::text[], $5::int[], $6::text[], $7::int[], $8::boolean[], $9::text[], $10::text[], $11::text[])
           AS u(barrio_id, prop_id, med, dig, dir, est, ar, coord, state, obs)
         RETURNING id, numero_medidor, propietario_id`,
        [
          tenantId,
          batch.map((r) => r.barrio_id),
          batch.map((r) => r.propietario_id),
          batch.map((r) => r.numero_medidor),
          batch.map((r) => r.digitos_medidor),
          batch.map((r) => r.direccion),
          batch.map((r) => r.estrato),
          batch.map((r) => r.alto_riesgo),
          batch.map((r) => r.coordenadas),
          batch.map((r) => r.estado),
          batch.map((r) => r.observaciones),
        ]
      );
      batch.forEach((item, idx) => {
        propiedadMap.set(item.legacyId, res.rows[idx].id);
        propMetaMap.set(item.legacyId, {
          newId: res.rows[idx].id,
          numero_medidor: res.rows[idx].numero_medidor,
          propietario_id: res.rows[idx].propietario_id,
        });
      });
    });

    // 6. Ciclos
    const cicloMap = new Map();
    for (const c of tables.ciclo.rows) {
      const nombre = (paramMap.get(c.id_param_ciclo) || `Ciclo ${c.id_ciclo}`).trim();
      const freq = parseInt(c.frecuencia, 10) || 2;
      const ins = await client.query(
        `INSERT INTO ciclos (
           tenant_id, nombre, frecuencia_meses, dia_inicio, dia_fin,
           dias_lectura, dias_vencimiento, dias_suspension, dias_gracia_multa,
           cierre_automatico, estado
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1, TRUE, $9)
         RETURNING id`,
        [
          tenantId,
          nombre,
          freq,
          parseInt(c.dia_inicia, 10) || 1,
          parseInt(c.dia_finaliza, 10) || 15,
          parseInt(c.dia_finaliza, 10) || 15,
          freq >= 4 ? 33 : 30,
          freq >= 4 ? 45 : 40,
          c.id_param_estado === '1189' ? 'ACTIVO' : 'INACTIVO',
        ]
      );
      cicloMap.set(c.id_ciclo, ins.rows[0].id);
    }

    // 7. Períodos
    const periodoMap = new Map();
    const sortedPeriodos = [...tables.periodo.rows].sort((a, b) => Number(a.id_periodo) - Number(b.id_periodo));
    const usedNumsByCiclo = new Map();
    for (let i = 0; i < sortedPeriodos.length; i++) {
      const p = sortedPeriodos[i];
      const rawNom = (paramMap.get(p.id_param_periodo) || `Período ${p.id_periodo}`).trim();
      const fecIni = toDateStr(p.fecha_inicial, '2017-07-01');
      const fecFin = toDateStr(p.fecha_final, fecIni);
      let fecVenc = toDateStr(p.fecha_vencimiento, fecFin);
      const fecSusp = toDateStr(p.fecha_suspension, fecVenc);

      // Si el nombre no incluye año ni número (ej. "Marzo - Abril"), anexar año de inicio
      const periodoNombre = /\d/.test(rawNom) ? rawNom : `${rawNom} ${fecIni.slice(0, 4)}`;

      const cicloNewId = cicloMap.get(p.id_ciclo);
      if (!usedNumsByCiclo.has(cicloNewId)) usedNumsByCiclo.set(cicloNewId, new Set());
      const usedSet = usedNumsByCiclo.get(cicloNewId);
      let numPeriodo = extractNumeroPeriodo(rawNom, i + 1);
      while (usedSet.has(numPeriodo)) numPeriodo++;
      usedSet.add(numPeriodo);

      // Corrección de inconsistencia de año detectada en períodos legados (ej. Período 49)
      if (fecVenc < fecIni && fecSusp >= fecFin) {
        const fixedVenc = `${fecSusp.slice(0, 4)}${fecVenc.slice(4)}`;
        warnings.push(`Período "${periodoNombre}" tenía vencimiento (${fecVenc}) menor a fecha inicial (${fecIni}); normalizado a ${fixedVenc}.`);
        fecVenc = fixedVenc;
      }

      let estado = 'CERRADO';
      if (p.id_param_estado === '1189') estado = 'ACTIVO';
      else if (p.id_param_estado === '1192') estado = 'PROGRAMADO';

      const ins = await client.query(
        `INSERT INTO periodos (
           tenant_id, ciclo_id, numero_periodo, nombre,
           fecha_inicial, fecha_final, fecha_vencimiento, fecha_suspension, estado
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id`,
        [
          tenantId,
          cicloNewId,
          numPeriodo,
          periodoNombre,
          fecIni,
          fecFin,
          fecVenc,
          fecSusp,
          estado,
        ]
      );
      periodoMap.set(p.id_periodo, ins.rows[0].id);
    }

    // 8. Liquidaciones
    const liqMap = new Map();
    for (const l of tables.liquidacion.rows) {
      const nombre = (paramMap.get(l.id_param_liquidacion) || `Liquidación ${l.id_liquidacion}`).trim();
      const ins = await client.query(
        `INSERT INTO liquidaciones (tenant_id, nombre, tipo_uso, activa)
         VALUES ($1, $2, 'RESIDENCIAL', $3) RETURNING id`,
        [tenantId, nombre, l.id_param_estado === '1189']
      );
      liqMap.set(l.id_liquidacion, ins.rows[0].id);
    }

    // 9. Conceptos dinámicos (soporta tarifa única o por estratos, con o sin limpieza de medidor)
    const conceptoMap = new Map();
    const conceptoInfoMap = new Map();
    const legacyConceptsById = new Map();
    const legacyConceptByNormName = new Map();
    const rangosByConcepto = new Map();

    for (const rg of tables.concepto_rango.rows) {
      if (!rangosByConcepto.has(rg.id_concepto)) rangosByConcepto.set(rg.id_concepto, []);
      rangosByConcepto.get(rg.id_concepto).push(rg);
    }

    let tarifaFijaNewId = null;
    let limpiezaConcepto = null;
    let normalM3Concepto = null;
    let suntuarioM3Concepto = null;
    let totalNormalConcepto = null;
    let sancion1Concepto = null;
    let sancion2Concepto = null;
    let inasistenciaConcepto = null;

    for (const c of tables.concepto.rows) {
      legacyConceptsById.set(c.id_concepto, c);
      const nom = (paramMap.get(c.id_param_concepto) || `Concepto ${c.id_concepto}`).trim();
      const norm = normalizeText(nom);
      legacyConceptByNormName.set(norm, c);

      let codigo = `LEG_${c.id_concepto}`;
      let tipoCalculo = 'FIJO';
      let operacion = c.operacion === 'S' ? 'SUMA' : 'INFORMATIVO';
      let usaEstratoConcepto = false;
      let obligatorio = false;
      let activo = false;
      let ordenImpresion = 50 + (parseInt(c.id_concepto, 10) || 0);
      let servicio = 'ACUEDUCTO';

      const rangosCon = rangosByConcepto.get(c.id_concepto) || [];
      const isTarifaFija = norm === 'tarifa basica' || norm === 'cargo fijo';
      const isLimpieza = norm.includes('limpieza') && norm.includes('medidor');

      if (isTarifaFija) {
        codigo = rangosCon.length > 0 ? 'CARGO_FIJO' : 'TARIFA_BASICA';
        tipoCalculo = 'FIJO';
        operacion = 'SUMA';
        usaEstratoConcepto = rangosCon.length > 0;
        obligatorio = true;
        activo = true;
        ordenImpresion = 1;
      } else if (isLimpieza) {
        codigo = 'LIMPIEZA_MEDIDOR';
        tipoCalculo = 'MANUAL';
        operacion = 'SUMA';
        obligatorio = false;
        activo = true;
        ordenImpresion = 15;
        limpiezaConcepto = c;
      } else if (norm.includes('multa') || norm.includes('sanci') || norm.includes('interes')) {
        servicio = 'MULTA';
      }

      if (norm === 'valor m3 normal') normalM3Concepto = c;
      if (norm === 'valor m3 suntuario') suntuarioM3Concepto = c;
      if (norm.includes('total cons') && norm.includes('normal')) totalNormalConcepto = c;
      if (norm === 'valor sancion 1') sancion1Concepto = c;
      if (norm === 'valor sancion 2') sancion2Concepto = c;
      if (norm.includes('sancion') && norm.includes('inasistencia')) inasistenciaConcepto = c;

      const ins = await client.query(
        `INSERT INTO conceptos (
           tenant_id, codigo, nombre, servicio, tipo_calculo, operacion, usa_estrato,
           valor_fijo, obligatorio, orden_impresion, activo
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         RETURNING id, nombre, servicio, operacion`,
        [
          tenantId,
          codigo,
          nom,
          servicio,
          tipoCalculo,
          operacion,
          usaEstratoConcepto,
          Number(c.valor) || 0,
          obligatorio,
          ordenImpresion,
          activo,
        ]
      );
      conceptoMap.set(c.id_concepto, ins.rows[0].id);
      conceptoInfoMap.set(c.id_concepto, ins.rows[0]);

      if (isTarifaFija) {
        tarifaFijaNewId = ins.rows[0].id;
        for (const rg of rangosCon) {
          const estratoNum = parseInt(rg.valor_inicial, 10) || 1;
          await client.query(
            `INSERT INTO concepto_rangos (tenant_id, concepto_id, estrato, rango_desde, rango_hasta, valor_unitario, valor_fijo, etiqueta)
             VALUES ($1, $2, $3, 0, 999999, 0, $4, $5)`,
            [tenantId, tarifaFijaNewId, estratoNum, Number(rg.valor) || 0, `Cargo Fijo Estrato ${estratoNum}`]
          );
        }
      }
    }

    const normalRangos = normalM3Concepto ? (rangosByConcepto.get(normalM3Concepto.id_concepto) || []) : [];
    const suntuarioRangos = suntuarioM3Concepto ? (rangosByConcepto.get(suntuarioM3Concepto.id_concepto) || []) : [];
    const usaEstratos = Boolean(normalM3Concepto && normalRangos.length > 0);
    const cobraLimpieza = Boolean(limpiezaConcepto);
    const valorLimpieza = limpiezaConcepto ? (Number(limpiezaConcepto.valor) || 0) : 0;

    // Concepto unificado de consumo por tramos (por estrato o global)
    const consumoIns = await client.query(
      `INSERT INTO conceptos (
         tenant_id, codigo, nombre, servicio, tipo_calculo, operacion, usa_estrato,
         valor_fijo, obligatorio, orden_impresion, activo
       ) VALUES ($1, 'CONSUMO_AGUA', 'Consumo de Agua por Tramos', 'ACUEDUCTO', 'CONSUMO_TRAMOS', 'SUMA', $2, 0, TRUE, 2, TRUE)
       RETURNING id`,
      [tenantId, usaEstratos]
    );
    const consumoConceptoId = consumoIns.rows[0].id;

    if (usaEstratos) {
      let umbralNormal = 40;
      if (totalNormalConcepto) {
        const tNormRangos = rangosByConcepto.get(totalNormalConcepto.id_concepto) || [];
        const rangoConCap = tNormRangos.find((r) => Number(r.valor) > 0);
        if (rangoConCap) umbralNormal = Number(rangoConCap.valor);
      }
      const normalByEstrato = new Map(normalRangos.map((r) => [parseInt(r.valor_inicial, 10) || 1, Number(r.valor) || 0]));
      const suntuarioByEstrato = new Map(suntuarioRangos.map((r) => [parseInt(r.valor_inicial, 10) || 1, Number(r.valor) || 0]));
      const estratosList = Array.from(new Set([...normalByEstrato.keys(), ...suntuarioByEstrato.keys()])).sort((a, b) => a - b);

      for (const est of estratosList) {
        const vNorm = normalByEstrato.get(est) ?? 0;
        await client.query(
          `INSERT INTO concepto_rangos (tenant_id, concepto_id, estrato, rango_desde, rango_hasta, valor_unitario, valor_fijo, etiqueta)
           VALUES ($1, $2, $3, 0, $4, $5, 0, $6)`,
          [tenantId, consumoConceptoId, est, umbralNormal, vNorm, `Consumo Normal Estrato ${est} (0-${umbralNormal} m3)`]
        );
        if (suntuarioByEstrato.has(est)) {
          await client.query(
            `INSERT INTO concepto_rangos (tenant_id, concepto_id, estrato, rango_desde, rango_hasta, valor_unitario, valor_fijo, etiqueta)
             VALUES ($1, $2, $3, $4, 999999, $5, 0, $6)`,
            [tenantId, consumoConceptoId, est, umbralNormal + 1, suntuarioByEstrato.get(est), `Consumo Suntuario Estrato ${est} (${umbralNormal + 1}+ m3)`]
          );
        }
      }
    } else {
      const r0 = legacyConceptByNormName.get('valor metro 0 - 80');
      const r1 = legacyConceptByNormName.get('valor metro 81 - 160');
      const r2 = legacyConceptByNormName.get('valor metro 161 - 320');
      const r3 = legacyConceptByNormName.get('valor metro 321 - adelante');
      const rangoDefs = [
        { desde: 0, hasta: 80, valor: Number(r0?.valor) || 480, label: 'Tramo 0 - 80 m3' },
        { desde: 81, hasta: 160, valor: Number(r1?.valor) || 650, label: 'Tramo 81 - 160 m3' },
        { desde: 161, hasta: 320, valor: Number(r2?.valor) || 1000, label: 'Tramo 161 - 320 m3' },
        { desde: 321, hasta: 999999, valor: Number(r3?.valor) || 2000, label: 'Tramo 321+ m3' },
      ];
      for (const rg of rangoDefs) {
        await client.query(
          `INSERT INTO concepto_rangos (tenant_id, concepto_id, estrato, rango_desde, rango_hasta, valor_unitario, valor_fijo, etiqueta)
           VALUES ($1, $2, NULL, $3, $4, $5, 0, $6)`,
          [tenantId, consumoConceptoId, rg.desde, rg.hasta, rg.valor, rg.label]
        );
      }
    }

    // Enlazar Cargo/Tarifa Fija y Consumo por Tramos a las liquidaciones
    for (const [, newLiqId] of liqMap.entries()) {
      if (tarifaFijaNewId) {
        await client.query(
          `INSERT INTO liquidacion_conceptos (tenant_id, liquidacion_id, concepto_id, orden, obligatorio)
           VALUES ($1, $2, $3, 1, TRUE) ON CONFLICT DO NOTHING`,
          [tenantId, newLiqId, tarifaFijaNewId]
        );
      }
      await client.query(
        `INSERT INTO liquidacion_conceptos (tenant_id, liquidacion_id, concepto_id, orden, obligatorio)
         VALUES ($1, $2, $3, 2, TRUE) ON CONFLICT DO NOTHING`,
        [tenantId, newLiqId, consumoConceptoId]
      );
    }

    onProgress?.('Importando suscripciones, tarifas y rutas...', 42);
    // 10. Suscripciones
    const susMap = new Map();
    const susMetaMap = new Map();
    const defaultCicloId = Array.from(cicloMap.values())[0];
    const defaultLiqId = Array.from(liqMap.values())[0];

    const susRows = tables.suscripcion.rows.map((s) => {
      const legacyTer = clienteToTercero.get(s.id_cliente) || propOwnerMap.get(s.id_propiedad);
      const terceroId = terceroMap.get(legacyTer) || fallbackTerceroId;
      const propId = propiedadMap.get(s.id_propiedad);
      const estado = s.id_param_estado === '1189' ? 'ACTIVA' : 'INACTIVA';
      const fc = Number(s.factor_correccion);
      return {
        legacyId: s.id_suscripcion,
        codigo_suscripcion: parseInt(s.id_suscripcion, 10),
        tercero_id: terceroId,
        propiedad_id: propId,
        ciclo_id: cicloMap.get(s.id_ciclo) || defaultCicloId,
        liquidacion_id: liqMap.get(s.id_liquidacion) || defaultLiqId,
        tipo_suscripcion: paramMap.get(s.id_param_tipo_suscripcion) || 'Agua',
        tipo_uso: paramMap.get(s.id_param_tipo_uso)?.toUpperCase().includes('COMERC') ? 'COMERCIAL' : 'RESIDENCIAL',
        estado,
        factor_correccion: fc > 0 ? fc : 1,
        fecha_inicio: toDateStr(s.fecha_inicio, '2017-10-01'),
        fecha_fin: toDateStr(s.fecha_fin, null),
        observaciones: s.descripcion || null,
      };
    });

    await runBatch(susRows, 1000, async (batch) => {
      const res = await client.query(
        `INSERT INTO suscripciones (
           tenant_id, codigo_suscripcion, tercero_id, propiedad_id, ciclo_id, liquidacion_id,
           tipo_suscripcion, tipo_uso, estado, factor_correccion, fecha_inicio, fecha_fin, observaciones
         )
         SELECT $1, u.cod, u.ter_id, u.prop_id, u.cic_id, u.liq_id, u.tsus, u.tuso, u.est, u.fc, u.fini, u.ffin, u.obs
         FROM UNNEST($2::int[], $3::int[], $4::int[], $5::int[], $6::int[], $7::text[], $8::text[], $9::text[], $10::numeric[], $11::date[], $12::date[], $13::text[])
           AS u(cod, ter_id, prop_id, cic_id, liq_id, tsus, tuso, est, fc, fini, ffin, obs)
         RETURNING id, tercero_id, propiedad_id`,
        [
          tenantId,
          batch.map((r) => r.codigo_suscripcion),
          batch.map((r) => r.tercero_id),
          batch.map((r) => r.propiedad_id),
          batch.map((r) => r.ciclo_id),
          batch.map((r) => r.liquidacion_id),
          batch.map((r) => r.tipo_suscripcion),
          batch.map((r) => r.tipo_uso),
          batch.map((r) => r.estado),
          batch.map((r) => r.factor_correccion),
          batch.map((r) => r.fecha_inicio),
          batch.map((r) => r.fecha_fin),
          batch.map((r) => r.observaciones),
        ]
      );
      batch.forEach((item, idx) => {
        susMap.set(item.legacyId, res.rows[idx].id);
        susMetaMap.set(item.legacyId, {
          newId: res.rows[idx].id,
          tercero_id: res.rows[idx].tercero_id,
          propiedad_id: res.rows[idx].propiedad_id,
        });
      });
    });

    // 11. Rutas y Ruta Detalle
    const rutaMap = new Map();
    for (const r of tables.ruta.rows) {
      const nom = (paramMap.get(r.id_param_ruta) || `Ruta ${r.id_ruta}`).trim();
      const ins = await client.query(
        `INSERT INTO rutas (tenant_id, ciclo_id, nombre, activa) VALUES ($1, $2, $3, TRUE) RETURNING id`,
        [tenantId, cicloMap.get(r.id_ciclo) || defaultCicloId, nom]
      );
      rutaMap.set(r.id_ruta, ins.rows[0].id);
    }

    const rutaDetRows = tables.ruta_detalle.rows
      .map((rd) => ({
        ruta_id: rutaMap.get(rd.id_ruta),
        suscripcion_id: susMap.get(rd.id_suscripcion),
        orden: parseInt(rd.orden, 10) || 1,
      }))
      .filter((rd) => rd.ruta_id && rd.suscripcion_id);

    await runBatch(rutaDetRows, 1000, async (batch) => {
      await client.query(
        `INSERT INTO ruta_detalle (tenant_id, ruta_id, suscripcion_id, orden)
         SELECT $1, u.ruta_id, u.sus_id, u.orden
         FROM UNNEST($2::int[], $3::int[], $4::int[]) AS u(ruta_id, sus_id, orden)
         ON CONFLICT (ruta_id, suscripcion_id) DO NOTHING`,
        [
          tenantId,
          batch.map((r) => r.ruta_id),
          batch.map((r) => r.suscripcion_id),
          batch.map((r) => r.orden),
        ]
      );
    });

    onProgress?.('Importando historial de lecturas...', 56);
    // 12. Lecturas (28,529+)
    const lecturaLookup = new Map(); // `${newSusId}_${newPerId}` -> info
    const lecRows = tables.lectura.rows
      .map((l) => {
        const susId = susMap.get(l.id_suscripcion);
        const perId = periodoMap.get(l.id_periodo);
        if (!susId || !perId) return null;
        const propMeta = propMetaMap.get(l.id_propiedad) || propMetaMap.get(String(susMetaMap.get(l.id_suscripcion)?.propiedad_id));
        const propId = propMeta?.newId || susMetaMap.get(l.id_suscripcion)?.propiedad_id;
        let estado = 'CERRADA';
        let novedad = 'Sin novedad';
        if (l.id_param_estado === '1189') estado = 'ACTIVA';
        else if (l.id_param_estado === '1242') {
          estado = 'CERRADA';
          novedad = 'Cambio de Medidor';
        }
        const fc = Number(l.factor_correccion);
        return {
          suscripcion_id: susId,
          propiedad_id: propId,
          ciclo_id: cicloMap.get(l.id_ciclo) || defaultCicloId,
          periodo_id: perId,
          numero_medidor: propMeta?.numero_medidor || null,
          lectura_anterior: Number(l.lectura_anterior) || 0,
          lectura_actual: Number(l.lectura_actual) || 0,
          consumo: Number(l.consumo) || 0,
          promedio_consumo: Number(l.promedio_consumo) || 0,
          desviacion: Math.min(999999, Math.max(-999999, Number(l.desviacion) || 0)),
          factor_correccion: fc > 0 ? fc : 1,
          novedad,
          realizada: l.realizada === 'S',
          fecha_lectura: toTimestampStr(l.fecha_lectura, toTimestampStr(l.fecha_registro, new Date().toISOString())),
          estado,
        };
      })
      .filter(Boolean);

    await runBatch(lecRows, 2000, async (batch) => {
      const res = await client.query(
        `INSERT INTO lecturas (
           tenant_id, suscripcion_id, propiedad_id, ciclo_id, periodo_id,
           numero_medidor, lectura_anterior, lectura_actual, consumo, promedio_consumo,
           desviacion, factor_correccion, novedad, realizada, origen, fecha_lectura, estado
         )
         SELECT $1, u.sus_id, u.prop_id, u.cic_id, u.per_id,
                u.med, u.la_ant, u.la_act, u.cons, u.prom,
                u.desv, u.fc, u.nov, u.real, 'WEB', u.flec, u.est
         FROM UNNEST(
           $2::int[], $3::int[], $4::int[], $5::int[],
           $6::text[], $7::numeric[], $8::numeric[], $9::numeric[], $10::numeric[],
           $11::numeric[], $12::numeric[], $13::text[], $14::boolean[], $15::timestamptz[], $16::text[]
         ) AS u(sus_id, prop_id, cic_id, per_id, med, la_ant, la_act, cons, prom, desv, fc, nov, real, flec, est)
         RETURNING id, suscripcion_id, periodo_id, lectura_anterior, lectura_actual, consumo, promedio_consumo`,
        [
          tenantId,
          batch.map((r) => r.suscripcion_id),
          batch.map((r) => r.propiedad_id),
          batch.map((r) => r.ciclo_id),
          batch.map((r) => r.periodo_id),
          batch.map((r) => r.numero_medidor),
          batch.map((r) => r.lectura_anterior),
          batch.map((r) => r.lectura_actual),
          batch.map((r) => r.consumo),
          batch.map((r) => r.promedio_consumo),
          batch.map((r) => r.desviacion),
          batch.map((r) => r.factor_correccion),
          batch.map((r) => r.novedad),
          batch.map((r) => r.realizada),
          batch.map((r) => r.fecha_lectura),
          batch.map((r) => r.estado),
        ]
      );
      for (const row of res.rows) {
        const key = `${row.suscripcion_id}_${row.periodo_id}`;
        if (!lecturaLookup.has(key) || Number(row.lectura_actual) > 0) {
          lecturaLookup.set(key, row);
        }
      }
    });

    onProgress?.('Importando facturas y detalles históricos...', 70);
    // 13. Facturas (30,716+)
    const facMap = new Map(); // legacy id_factura -> new id
    const facMetaMap = new Map(); // legacy id_factura -> { newId, susId, numero_factura }
    const usedFacNums = new Set();
    let maxFacNum = 0;
    let fixedNullFacNums = 0;
    const todayStr = new Date().toISOString().slice(0, 10);

    const facRows = tables.factura.rows
      .map((f) => {
        const susMeta = susMetaMap.get(f.id_suscripcion);
        const perId = periodoMap.get(f.id_periodo);
        if (!susMeta || !perId) return null;

        let num = parseInt(f.numero, 10);
        if (!num || Number.isNaN(num)) {
          num = 9000000 + (parseInt(f.id_factura, 10) || 0);
          fixedNullFacNums++;
        }
        while (usedFacNums.has(num)) {
          num++;
        }
        usedFacNums.add(num);
        if (num < 9000000 && num > maxFacNum) maxFacNum = num;

        const lec = lecturaLookup.get(`${susMeta.newId}_${perId}`);
        const valIni = clampNumeric12(f.valor_inicial, `factura #${f.id_factura} valor_inicial`, warnings);
        const valAct = clampNumeric12(f.valor_actual, `factura #${f.id_factura} valor_actual`, warnings);
        const valPag = clampNumeric12(f.valor_pagado);
        const saldo = clampNumeric12(f.saldo);
        const fecEmi = toDateStr(f.fecha_registro, todayStr);
        const fecVenc = toDateStr(f.fecha_vencimiento, fecEmi);
        const fecSusp = toDateStr(f.fecha_suspension, fecVenc);

        let estado = 'EMITIDA';
        if (f.id_param_estado === '1185') estado = 'ANULADA';
        else if (saldo <= 0) estado = 'PAGADA';
        else if (valPag > 0 && saldo > 0) estado = 'PARCIAL';
        else if (fecVenc < todayStr && saldo > 0) estado = 'VENCIDA';

        return {
          legacyId: f.id_factura,
          legacySusId: f.id_suscripcion,
          numero_factura: num,
          suscripcion_id: susMeta.newId,
          tercero_id: terceroMap.get(f.id_tercero_propietario) || susMeta.tercero_id,
          ciclo_id: cicloMap.get(f.id_ciclo) || defaultCicloId,
          periodo_id: perId,
          liquidacion_id: liqMap.get(f.id_liquidacion) || null,
          lectura_id: lec?.id || null,
          fecha_emision: fecEmi,
          fecha_vencimiento: fecVenc,
          fecha_suspension: fecSusp,
          lectura_anterior: Number(lec?.lectura_anterior) || 0,
          lectura_actual: Number(lec?.lectura_actual) || 0,
          consumo: Number(lec?.consumo) || 0,
          consumo_promedio: Number(lec?.promedio_consumo) || 0,
          valor_periodo: valIni,
          valor_inicial: valIni,
          valor_notas: valAct - valIni,
          valor_actual: valAct,
          valor_pagado: valPag,
          saldo,
          estado,
          codigo_barras: String(num),
          version_registro: parseInt(f.version_registro, 10) || 1,
        };
      })
      .filter(Boolean);

    if (fixedNullFacNums > 0) {
      warnings.push(`${fixedNullFacNums} factura(s) sin consecutivo en el backup recibieron número temporal 9000000+.`);
    }

    await runBatch(facRows, 2000, async (batch) => {
      const res = await client.query(
        `INSERT INTO facturas (
           tenant_id, numero_factura, suscripcion_id, tercero_id, ciclo_id, periodo_id,
           liquidacion_id, lectura_id, fecha_emision, fecha_vencimiento, fecha_suspension,
           lectura_anterior, lectura_actual, consumo, consumo_promedio,
           saldo_anterior, valor_periodo, valor_inicial, valor_notas, valor_actual,
           valor_pagado, saldo, estado, codigo_barras, origen, version_registro
         )
         SELECT $1, u.num, u.sus_id, u.ter_id, u.cic_id, u.per_id,
                u.liq_id, u.lec_id, u.femi, u.fvenc, u.fsusp,
                u.lant, u.lact, u.cons, u.cprom,
                0, u.vper, u.vini, u.vnot, u.vact,
                u.vpag, u.saldo, u.est, u.cbar, 'WEB', u.ver
         FROM UNNEST(
           $2::bigint[], $3::int[], $4::int[], $5::int[], $6::int[],
           $7::int[], $8::int[], $9::date[], $10::date[], $11::date[],
           $12::numeric[], $13::numeric[], $14::numeric[], $15::numeric[],
           $16::numeric[], $17::numeric[], $18::numeric[], $19::numeric[],
           $20::numeric[], $21::numeric[], $22::text[], $23::text[], $24::int[]
         ) AS u(num, sus_id, ter_id, cic_id, per_id, liq_id, lec_id, femi, fvenc, fsusp,
                lant, lact, cons, cprom, vper, vini, vnot, vact, vpag, saldo, est, cbar, ver)
         RETURNING id, numero_factura`,
        [
          tenantId,
          batch.map((r) => r.numero_factura),
          batch.map((r) => r.suscripcion_id),
          batch.map((r) => r.tercero_id),
          batch.map((r) => r.ciclo_id),
          batch.map((r) => r.periodo_id),
          batch.map((r) => r.liquidacion_id),
          batch.map((r) => r.lectura_id),
          batch.map((r) => r.fecha_emision),
          batch.map((r) => r.fecha_vencimiento),
          batch.map((r) => r.fecha_suspension),
          batch.map((r) => r.lectura_anterior),
          batch.map((r) => r.lectura_actual),
          batch.map((r) => r.consumo),
          batch.map((r) => r.consumo_promedio),
          batch.map((r) => r.valor_periodo),
          batch.map((r) => r.valor_inicial),
          batch.map((r) => r.valor_notas),
          batch.map((r) => r.valor_actual),
          batch.map((r) => r.valor_pagado),
          batch.map((r) => r.saldo),
          batch.map((r) => r.estado),
          batch.map((r) => r.codigo_barras),
          batch.map((r) => r.version_registro),
        ]
      );
      batch.forEach((item, idx) => {
        facMap.set(item.legacyId, res.rows[idx].id);
        facMetaMap.set(item.legacyId, {
          newId: res.rows[idx].id,
          susId: item.suscripcion_id,
          terceroId: item.tercero_id,
          numero_factura: res.rows[idx].numero_factura,
        });
      });
    });

    // 14. Detalles de Factura (factura_detalle_suma)
    const detSumaToFacLegacy = new Map();
    const facDetalleRows = [];

    for (const d of tables.factura_detalle_suma.rows) {
      detSumaToFacLegacy.set(d.id_detalle_suma, d.id_factura);
      const newFacId = facMap.get(d.id_factura);
      if (!newFacId) continue;
      const valIni = clampNumeric12(d.valor_inicial);
      const valAct = clampNumeric12(d.valor_actual);
      const valPag = clampNumeric12(d.valor_pagado);
      if (valIni === 0 && valAct === 0 && valPag === 0) continue;

      const cInfo = conceptoInfoMap.get(d.id_concepto);
      facDetalleRows.push({
        factura_id: newFacId,
        concepto_id: cInfo?.id || null,
        descripcion: (cInfo?.nombre || `Concepto ${d.id_concepto}`).slice(0, 200),
        servicio: cInfo?.servicio || 'ACUEDUCTO',
        tipo: cInfo?.operacion || 'SUMA',
        cantidad: clampNumeric12(d.cantidad) || 1,
        valor_unitario: clampNumeric12(d.valor_unitario),
        valor_inicial: valIni,
        valor_actual: valAct,
        valor_pagado: valPag,
        saldo: clampNumeric12(d.saldo),
      });
    }

    await runBatch(facDetalleRows, 4000, async (batch) => {
      await client.query(
        `INSERT INTO factura_detalles (
           tenant_id, factura_id, concepto_id, descripcion, servicio, tipo,
           cantidad, valor_unitario, valor_inicial, valor_actual, valor_pagado, saldo
         )
         SELECT $1, u.fac_id, u.con_id, u.descr, u.serv, u.tipo,
                u.cant, u.vunit, u.vini, u.vact, u.vpag, u.saldo
         FROM UNNEST(
           $2::int[], $3::int[], $4::text[], $5::text[], $6::text[],
           $7::numeric[], $8::numeric[], $9::numeric[], $10::numeric[], $11::numeric[], $12::numeric[]
         ) AS u(fac_id, con_id, descr, serv, tipo, cant, vunit, vini, vact, vpag, saldo)`,
        [
          tenantId,
          batch.map((r) => r.factura_id),
          batch.map((r) => r.concepto_id),
          batch.map((r) => r.descripcion),
          batch.map((r) => r.servicio),
          batch.map((r) => r.tipo),
          batch.map((r) => r.cantidad),
          batch.map((r) => r.valor_unitario),
          batch.map((r) => r.valor_inicial),
          batch.map((r) => r.valor_actual),
          batch.map((r) => r.valor_pagado),
          batch.map((r) => r.saldo),
        ]
      );
    });

    onProgress?.('Importando recaudos históricos y aplicaciones...', 84);
    // 15. Recaudos y Recaudo Detalles
    const distSusByRec = new Map();
    for (const rd of tables.recaudo_distribucion.rows) {
      if (rd.id_recaudo && rd.id_suscripcion && !distSusByRec.has(rd.id_recaudo)) {
        distSusByRec.set(rd.id_recaudo, rd.id_suscripcion);
      }
    }

    // Agrupar recaudo_detalle por (id_recaudo, legacy_id_factura)
    const recFacAgg = new Map(); // `${id_recaudo}_${legacy_fac}` -> valor
    const firstFacByRec = new Map(); // id_recaudo -> legacy_id_factura
    for (const det of tables.recaudo_detalle.rows) {
      const legacyFacId = detSumaToFacLegacy.get(det.id_detalle_suma);
      if (!legacyFacId) continue;
      if (!firstFacByRec.has(det.id_recaudo)) {
        firstFacByRec.set(det.id_recaudo, legacyFacId);
      }
      const key = `${det.id_recaudo}_${legacyFacId}`;
      recFacAgg.set(key, (recFacAgg.get(key) || 0) + (Number(det.valor) || 0));
    }

    const clienteSusFallback = new Map();
    for (const s of tables.suscripcion.rows) {
      if (!clienteSusFallback.has(s.id_cliente)) clienteSusFallback.set(s.id_cliente, s.id_suscripcion);
    }

    const recMap = new Map();
    const usedRecNums = new Set();
    let maxRecNum = 0;

    const recRows = tables.recaudo.rows
      .map((rc) => {
        const firstLegacyFac = firstFacByRec.get(rc.id_recaudo);
        const facMeta = firstLegacyFac ? facMetaMap.get(firstLegacyFac) : null;
        const legacySus = distSusByRec.get(rc.id_recaudo) || clienteSusFallback.get(rc.id_cliente);
        const susMeta = legacySus ? susMetaMap.get(legacySus) : null;

        const susId = susMeta?.newId || facMeta?.susId;
        if (!susId) return null;

        const terId = terceroMap.get(clienteToTercero.get(rc.id_cliente)) || susMeta?.tercero_id || facMeta?.terceroId || fallbackTerceroId;
        let numRec = parseInt(rc.id_recaudo, 10) || 1;
        while (usedRecNums.has(numRec)) numRec++;
        usedRecNums.add(numRec);
        if (numRec > maxRecNum) maxRecNum = numRec;

        const estado = rc.id_param_estado === '1185' ? 'ANULADO' : 'ACTIVO';
        const valorPagadoNeto = clampNumeric12(rc.valor_recaudo) || clampNumeric12(rc.valor_pagado);
        let valorRecibido = Number(rc.valor_pagado) || 0;
        let valorCambio = Number(rc.valor_cambio) || 0;
        if (Math.abs(valorRecibido) >= 10000000000 || Math.abs(valorCambio) >= 10000000000) {
          warnings.push(`Recaudo #${rc.id_recaudo} tenía valor_recibido atípico (${valorRecibido}); normalizado a valor_recaudo=${valorPagadoNeto}.`);
          valorRecibido = valorPagadoNeto;
          valorCambio = 0;
        }
        return {
          legacyId: rc.id_recaudo,
          numero_recibo: numRec,
          suscripcion_id: susId,
          factura_id: facMeta?.newId || null,
          tercero_id: terId,
          fecha_pago: toTimestampStr(rc.fecha_pago, toTimestampStr(rc.fecha_registro, new Date().toISOString())),
          valor_pagado: valorPagadoNeto,
          valor_recibido: Math.round(valorRecibido * 100) / 100,
          valor_cambio: Math.round(valorCambio * 100) / 100,
          medio_pago: 'EFECTIVO',
          estado,
        };
      })
      .filter(Boolean);

    await runBatch(recRows, 2000, async (batch) => {
      const res = await client.query(
        `INSERT INTO recaudos (
           tenant_id, numero_recibo, suscripcion_id, factura_id, tercero_id,
           fecha_pago, valor_pagado, valor_recibido, valor_cambio, medio_pago, estado
         )
         SELECT $1, u.nrec, u.sus_id, u.fac_id, u.ter_id,
                u.fpago, u.vpag, u.vrec, u.vcamb, u.mpag, u.est
         FROM UNNEST(
           $2::bigint[], $3::int[], $4::int[], $5::int[],
           $6::timestamptz[], $7::numeric[], $8::numeric[], $9::numeric[], $10::text[], $11::text[]
         ) AS u(nrec, sus_id, fac_id, ter_id, fpago, vpag, vrec, vcamb, mpag, est)
         RETURNING id`,
        [
          tenantId,
          batch.map((r) => r.numero_recibo),
          batch.map((r) => r.suscripcion_id),
          batch.map((r) => r.factura_id),
          batch.map((r) => r.tercero_id),
          batch.map((r) => r.fecha_pago),
          batch.map((r) => r.valor_pagado),
          batch.map((r) => r.valor_recibido),
          batch.map((r) => r.valor_cambio),
          batch.map((r) => r.medio_pago),
          batch.map((r) => r.estado),
        ]
      );
      batch.forEach((item, idx) => recMap.set(item.legacyId, res.rows[idx].id));
    });

    const recDetRows = [];
    for (const [key, valor] of recFacAgg.entries()) {
      const [legacyRecId, legacyFacId] = key.split('_');
      const newRecId = recMap.get(legacyRecId);
      const newFacId = facMap.get(legacyFacId);
      if (newRecId && newFacId && valor !== 0) {
        recDetRows.push({ recaudo_id: newRecId, factura_id: newFacId, valor_aplicado: valor });
      }
    }

    await runBatch(recDetRows, 4000, async (batch) => {
      await client.query(
        `INSERT INTO recaudo_detalles (tenant_id, recaudo_id, factura_id, valor_aplicado)
         SELECT $1, u.rec_id, u.fac_id, u.val
         FROM UNNEST($2::int[], $3::int[], $4::numeric[]) AS u(rec_id, fac_id, val)`,
        [
          tenantId,
          batch.map((r) => r.recaudo_id),
          batch.map((r) => r.factura_id),
          batch.map((r) => r.valor_aplicado),
        ]
      );
    });

    // 16. Reuniones y Reglas de Multas dinámicas si existen en el respaldo
    for (const rn of tables.reunion.rows) {
      const respT = tables.tercero.rows.find((t) => t.id_tercero === rn.id_tercero_responsable);
      const responsable = respT ? `${respT.nombres || ''} ${respT.apellidos || ''}`.trim() : 'Junta Directiva';
      const multaInas = inasistenciaConcepto ? (Number(inasistenciaConcepto.valor) || 37000) : 0;
      await client.query(
        `INSERT INTO reuniones (tenant_id, asunto, descripcion, fecha, responsable, valor_multa_inasistencia, estado)
         VALUES ($1, $2, $3, $4, $5, $6, 'FINALIZADA')`,
        [
          tenantId,
          rn.asunto || 'Asamblea',
          rn.descripcion || '',
          toTimestampStr(rn.fecha, new Date().toISOString()),
          responsable,
          multaInas,
        ]
      );
    }

    if (sancion1Concepto) {
      const sancion1Val = Number(sancion1Concepto.valor) || 0;
      const r1 = await client.query(
        `INSERT INTO reglas_multas (tenant_id, nombre, dias_despues_vencimiento, valor_multa, activa, ejecucion_automatica)
         VALUES ($1, 'Sanción 1 por Mora', 1, $2, TRUE, TRUE) RETURNING id`,
        [tenantId, sancion1Val]
      );
      if (sancion2Concepto) {
        const sancion2Val = Number(sancion2Concepto.valor) || 0;
        await client.query(
          `INSERT INTO reglas_multas (tenant_id, nombre, dias_despues_vencimiento, valor_multa, reemplaza_regla_id, activa, ejecucion_automatica)
           VALUES ($1, 'Sanción 2 / Corte', 15, $2, $3, TRUE, TRUE)`,
          [tenantId, sancion2Val, r1.rows[0].id]
        );
      }
    }

    // 16B. Cargos puntuales de suscripcion_concepto y mensaje oficial de factura (suscripcion_informacion)
    let cargosCount = 0;
    for (const sc of tables.suscripcion_concepto.rows) {
      const susId = susMap.get(sc.id_suscripcion);
      if (!susId) continue;
      const cInfo = conceptoInfoMap.get(sc.id_concepto);
      const val = clampNumeric12(sc.valor);
      if (val === 0) continue;
      await client.query(
        `INSERT INTO suscripcion_cargos (tenant_id, suscripcion_id, concepto_id, descripcion, valor, tipo, estado)
         VALUES ($1, $2, $3, $4, $5, 'CARGO', $6)`,
        [
          tenantId,
          susId,
          cInfo?.id || null,
          (cInfo?.nombre || `Cargo concepto ${sc.id_concepto}`).slice(0, 200),
          val,
          sc.id_param_estado === '1189' ? 'PENDIENTE' : 'FACTURADO',
        ]
      );
      cargosCount++;
    }

    const msgFreq = new Map();
    for (const inf of tables.suscripcion_informacion.rows) {
      const txt = String(inf.valor || '').trim();
      if (txt) msgFreq.set(txt, (msgFreq.get(txt) || 0) + 1);
    }
    let oficialMensaje = null;
    if (msgFreq.size > 0) {
      oficialMensaje = Array.from(msgFreq.entries()).sort((a, b) => b[1] - a[1])[0][0];
      await client.query(
        `INSERT INTO factura_notificaciones (tenant_id, alcance, mensaje, activa)
         VALUES ($1, 'TODOS', $2, TRUE)`,
        [tenantId, oficialMensaje]
      );
    }

    // 17. Actualizar datos reales del tenant y consecutivos (preservando configuracion existente como QR y logos)
    const empNombreCompleto = `${empTercero?.nombres || ''} ${empTercero?.apellidos || ''}`.trim() || tenant.nombre;
    const empDirCompleto = parsePorroJsonText(empTercero?.direccion) || tenant.direccion || '';
    const consecutivoFacturaActual = Math.max(
      parseInt(consecRow?.numero_disponible, 10) || 0,
      maxFacNum + 1
    );
    const extraCfg = {
      usa_estratos: usaEstratos,
      cobra_limpieza_medidor: cobraLimpieza,
      valor_limpieza_medidor: valorLimpieza,
      consecutivo_factura_actual: consecutivoFacturaActual,
      consecutivo_recaudo_actual: maxRecNum + 1,
    };
    if (oficialMensaje) extraCfg.mensaje_factura_default = oficialMensaje;

    await client.query(
      `UPDATE tenants
       SET nombre = $1,
           nit = $2,
           direccion = $3,
           departamento = COALESCE(NULLIF(departamento, ''), 'Cundinamarca'),
           municipio = COALESCE($4, NULLIF(municipio, ''), 'Zipaquirá'),
           configuracion = COALESCE(configuracion, '{}'::jsonb) || $5::jsonb,
           updated_at = NOW()
       WHERE id = $6`,
      [
        empNombreCompleto,
        empTercero?.identificacion || tenant.nit,
        empDirCompleto,
        detectedMunicipio,
        JSON.stringify(extraCfg),
        tenantId,
      ]
    );

    // Consultar totales verificados en BD
    const carteraRes = await client.query(
      `SELECT COUNT(*)::int AS facturas_con_saldo, COALESCE(SUM(saldo), 0)::numeric(14,2) AS cartera_total
       FROM facturas WHERE tenant_id = $1 AND estado <> 'ANULADA' AND saldo > 0`,
      [tenantId]
    );

    const resumen = {
      tenant_id: tenantId,
      tenant_codigo: codigoFinal,
      tenant_nombre: empNombreCompleto,
      formato_origen: formatoOrigen || (isCustomDump ? 'PGDMP' : 'SQL_COPY'),
      conteos: {
        barrios: barrioMap.size,
        terceros: terceroMap.size,
        propiedades: propiedadMap.size,
        ciclos: cicloMap.size,
        periodos: periodoMap.size,
        liquidaciones: liqMap.size,
        conceptos: conceptoMap.size + 1,
        suscripciones: susMap.size,
        rutas: rutaMap.size,
        ruta_detalle: rutaDetRows.length,
        lecturas: lecRows.length,
        facturas: facMap.size,
        factura_detalles: facDetalleRows.length,
        recaudos: recMap.size,
        recaudo_detalles: recDetRows.length,
        suscripcion_cargos: cargosCount,
        reuniones: tables.reunion.rows.length,
      },
      cartera_activa: {
        facturas_con_saldo: carteraRes.rows[0].facturas_con_saldo,
        cartera_total: Number(carteraRes.rows[0].cartera_total),
      },
      consecutivos_siguientes: {
        factura: consecutivoFacturaActual,
        recaudo: maxRecNum + 1,
      },
      observaciones: warnings,
    };

    const totalRegistros =
      terceroMap.size +
      propiedadMap.size +
      susMap.size +
      lecRows.length +
      facMap.size +
      recMap.size;

    await client.query(
      `INSERT INTO tenant_backups (tenant_id, nombre_archivo, formato, tamano_bytes, total_registros, creado_por)
       VALUES ($1, $2, 'IMPORT_PORRO', $3, $4, $5)`,
      [
        tenantId,
        path.basename(filePath).slice(0, 255),
        fileSizeBytes || 0,
        totalRegistros,
        options.usuarioId || null,
      ]
    );

    // 18. Registrar auditoría
    await client.query(
      `INSERT INTO audit_logs (
         tenant_id, usuario_id, usuario_nombre, usuario_rol, accion, entidad, entidad_id, resumen, datos_nuevos
       ) VALUES ($1, $2, $3, 'SUPERADMIN', 'IMPORTAR_BACKUP_HISTORICO', 'tenant', $4, $5, $6::jsonb)`,
      [
        tenantId,
        options.usuarioId || null,
        options.usuario || 'CLI import_porro',
        String(tenantId),
        `Importación histórica completa de ${codigoFinal} (${facMap.size} facturas, ${recMap.size} recaudos, ${susMap.size} suscripciones)`,
        JSON.stringify(resumen),
      ]
    );

    return resumen;
  });

  onProgress?.('Optimizando estadísticas de base de datos...', 95);
  await withSuperAdmin(async (client) => {
    await client.query('ANALYZE terceros, propiedades, suscripciones, lecturas, facturas, factura_detalles, recaudos, recaudo_detalles');
  }).catch(() => {});

  onProgress?.('Importación completada', 100);
  return summary;
}
