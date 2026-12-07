import dotenv from 'dotenv';
import cron from 'node-cron';
import app from './app.js';
import { ejecutarMultasProgramadas } from './services/finesEngine.js';

dotenv.config();

const PORT = Number(process.env.PORT || 4000);

// Cron diario a las 02:00 AM para aplicar multas programadas automáticamente en acueductos con reglas activas
cron.schedule('0 2 * * *', async () => {
  try {
    const res = await ejecutarMultasProgramadas();
    console.log('[CRON Multas]', JSON.stringify(res));
  } catch (err) {
    console.error('[CRON Multas Error]', err.message);
  }
});

app.listen(PORT, () => {
  console.log(`MiServiciosPúblicos API escuchando en http://localhost:${PORT}`);
});
