import { importarBackupPorro } from '../services/porroImportService.js';
import { pool } from './pool.js';

async function run() {
  const [, , filePath, tenantCodigo = 'SANJORGE'] = process.argv;
  if (!filePath) {
    console.error('Uso: node server/db/import_porro.js <ruta_backup> <CODIGO_TENANT>');
    process.exit(1);
  }
  console.log(`Validando e importando backup "${filePath}" en tenant "${tenantCodigo}"...`);
  const t0 = Date.now();
  const res = await importarBackupPorro(filePath, tenantCodigo);
  const secs = ((Date.now() - t0) / 1000).toFixed(2);
  console.log(`Importación completada en ${secs}s:`);
  console.log(JSON.stringify(res, null, 2));
  await pool.end();
}

run().catch(async (err) => {
  console.error('Error importando backup Porro:', err);
  await pool.end().catch(() => {});
  process.exit(1);
});
