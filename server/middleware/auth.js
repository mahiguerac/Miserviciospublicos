import jwt from 'jsonwebtoken';
import dotenv from 'dotenv';

dotenv.config();

const JWT_SECRET = process.env.JWT_SECRET || 'msp_default_secret_change_me';

export function signToken(user) {
  return jwt.sign(
    {
      id: user.id,
      tenant_id: user.tenant_id,
      rol: user.rol,
      username: user.username,
      nombre: user.nombre,
    },
    JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '12h' }
  );
}

export function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : req.query.token;
  if (!token) {
    return res.status(401).json({ error: 'Token de autenticación requerido' });
  }
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = decoded;
    // Si es SUPERADMIN y envía X-Tenant-Id, puede operar sobre ese tenant para soporte
    if (decoded.rol === 'SUPERADMIN' && req.headers['x-tenant-id']) {
      req.tenantId = Number(req.headers['x-tenant-id']);
    } else {
      req.tenantId = decoded.tenant_id;
    }
    return next();
  } catch (err) {
    return res.status(401).json({ error: 'Sesión expirada o token inválido' });
  }
}

export function requireSuperAdmin(req, res, next) {
  if (!req.user || req.user.rol !== 'SUPERADMIN') {
    return res.status(403).json({ error: 'Acceso restringido al Superadministrador' });
  }
  return next();
}

export function requireTenant(req, res, next) {
  if (!req.tenantId) {
    return res.status(400).json({ error: 'Se requiere seleccionar un acueducto (tenant)' });
  }
  return next();
}

export function requireRoles(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'No autenticado' });
    if (req.user.rol === 'SUPERADMIN' || roles.includes(req.user.rol)) {
      return next();
    }
    return res.status(403).json({ error: 'No tiene permisos para esta operación' });
  };
}
