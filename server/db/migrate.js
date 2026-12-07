import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import pool from './pool.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function migrate() {
  const schemaPath = path.join(__dirname, 'schema.sql');
  const sql = fs.readFileSync(schemaPath, 'utf8');
  console.log('Aplicando esquema PostgreSQL en', process.env.DB_NAME || 'miserviciospublicos', '...');
  await pool.query(sql);
  console.log('Esquema aplicado exitosamente.');
  await pool.end();
}

migrate().catch((err) => {
  console.error('Error aplicando migración:', err);
  process.exit(1);
});
