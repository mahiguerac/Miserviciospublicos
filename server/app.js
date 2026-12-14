import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

import authRoutes from './routes/auth.routes.js';
import superadminRoutes from './routes/superadmin.routes.js';
import dashboardRoutes from './routes/dashboard.routes.js';
import coreRoutes from './routes/core.routes.js';
import operacionRoutes from './routes/operacion.routes.js';
import portalRoutes from './routes/portal.routes.js';
import mobileRoutes from './routes/mobile.routes.js';
import solicitudesRoutes from './routes/solicitudes.routes.js';
import publicRoutes from './routes/public.routes.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();

// Necesario detrás de Apache/Nginx/LiteSpeed en cPanel
app.set('trust proxy', 1);

app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginResourcePolicy: false,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  })
);
app.use(cors());
app.use(express.json({ limit: '15mb' }));
app.use(express.urlencoded({ extended: true, limit: '15mb' }));

// Archivos subidos (soportes de pago, logos)
const uploadsRoot = path.resolve(process.cwd(), 'uploads');
fs.mkdirSync(uploadsRoot, { recursive: true });
app.use('/uploads', express.static(uploadsRoot));

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, app: 'MiServiciosPúblicos v2.0', timestamp: new Date().toISOString() });
});

// Rutas API
app.use('/api/auth', authRoutes);
app.use('/api/superadmin', superadminRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/core', coreRoutes);
app.use('/api/op', operacionRoutes);
app.use('/api/portal', portalRoutes);
app.use('/api/mobile', mobileRoutes);
app.use('/api/solicitudes', solicitudesRoutes);
app.use('/api/public', publicRoutes);

// Servir frontend compilado en producción (ideal para cPanel Node.js App)
const clientDist = path.resolve(__dirname, '..', 'client', 'dist');
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/') || req.path.startsWith('/uploads/')) return next();
    res.sendFile(path.join(clientDist, 'index.html'));
  });
}

// Manejador de errores global
app.use((err, _req, res, _next) => {
  console.error('Unhandled error:', err);
  res.status(500).json({ error: err.message || 'Error interno del servidor' });
});

export default app;
