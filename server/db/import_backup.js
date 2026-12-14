import fs from 'fs';
import path from 'path';
import { importarBackupJson } from '../services/legacyImportService.js';
import { pool } from './pool.js';

async function run() {
  const dir = path.resolve(process.cwd(), 'backups', 'importar');
  if (!fs.existsSync(dir)) {
    console.log('No existe la carpeta backups/importar/. Coloque allí sus archivos .json o .sql.');
    process.exit(0);
  }
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  if (files.length === 0) {
    console.log('No se encontraron archivos .json en backups/importar/.');
    process.exit(0);
  }
  for (const f of files) {
    console.log('Inspeccionando backup:', f);
    const res = await importarBackupJson(path.join(dir, f));
    console.log('Resultado:', JSON.stringify(res));
  }
  await pool.end();
}

run().catch((err) => {
  console.error('Error importando backup:', err);
  process.exit(1);
});
