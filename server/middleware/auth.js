import jwt from 'jsonwebtoken';
import dotenv from 'dotenv';

dotenv.config();

const JWT_SECRET = process.env.JWT_SECRET || 'msp_default_secret_change_me';

export function signToken(user, options = {}) {
  const persistent = Boolean(options.persistent);
  return jwt.sign(
    {
      id: user.id,
      tenant_id: user.tenant_id,
      rol: user.rol,
      username: user.username,
      nombre: user.nombre,
      client_type: persistent ? 'mobile' : 'web',
    },
    JWT_SECRET,
    { expiresIn: persistent ? (process.env.JWT_MOBILE_EXPIRES_IN || '365d') : (process.env.JWT_EXPIRES_IN || '12h') }
  );
}

export function signPasswordChangeToken(user) {
  return jwt.sign(
    {
      id: user.id,
      tenant_id: user.tenant_id,
      rol: user.rol,
      username: user.username,
      nombre: user.nombre,
      purpose: 'PASSWORD_CHANGE_REQUIRED',
    },
    JWT_SECRET,
    { expiresIn: '20m' }
  );
}

export function verifyTokenRaw(token) {
  return jwt.verify(token, JWT_SECRET);
}

export function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : req.query.token;
  if (!token) {
    return res.status(401).json({ error: 'Token de autenticación requerido' });
  }
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    if (decoded.purpose === 'PASSWORD_CHANGE_REQUIRED') {
      return res.status(403).json({ error: 'Debe completar el cambio de contraseña obligatorio antes de acceder.' });
    }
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

export const PLATFORM_ROLES = ['SUPERADMIN', 'SUPERADMIN_GESTOR', 'SUPERADMIN_FACTURACION'];

export function requireSuperAdmin(req, res, next) {
  if (!req.user || req.user.rol !== 'SUPERADMIN') {
    return res.status(403).json({ error: 'Acceso restringido al Superadministrador' });
  }
  return next();
}

export function requirePlatformRoles(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'No autenticado' });
    if (req.user.tenant_id) {
      return res.status(403).json({ error: 'Acceso exclusivo para usuarios de plataforma' });
    }
    if (req.user.rol === 'SUPERADMIN' || allowedRoles.includes(req.user.rol)) {
      return next();
    }
    return res.status(403).json({ error: 'Su perfil de plataforma no tiene permiso para esta operación' });
  };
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
