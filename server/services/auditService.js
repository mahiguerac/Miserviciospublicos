import { withSuperAdmin } from '../db/pool.js';

/**
 * Registra un evento de auditoría en audit_logs.
 * Nunca interrumpe la operación principal si ocurre un error de logging.
 */
export async function logAudit(req, {
  tenantId = null,
  accion,
  entidad,
  entidadId = null,
  resumen,
  datosAnteriores = null,
  datosNuevos = null,
}) {
  try {
    const ip =
      (req?.headers?.['x-forwarded-for'] || '').toString().split(',')[0].trim() ||
      req?.socket?.remoteAddress ||
      null;
    const tId = tenantId ?? req?.tenantId ?? req?.user?.tenant_id ?? null;

    await withSuperAdmin(async (client) => {
      await client.query(
        `INSERT INTO audit_logs (
          tenant_id, usuario_id, usuario_nombre, usuario_rol,
          accion, entidad, entidad_id, resumen, datos_anteriores, datos_nuevos, ip_address
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11)`,
        [
          tId,
          req?.user?.id || null,
          req?.user?.nombre || req?.user?.username || 'Sistema',
          req?.user?.rol || 'SISTEMA',
          accion,
          entidad,
          entidadId !== null && entidadId !== undefined ? String(entidadId) : null,
          resumen,
          datosAnteriores ? JSON.stringify(datosAnteriores) : null,
          datosNuevos ? JSON.stringify(datosNuevos) : null,
          ip,
        ]
      );
    });
  } catch (err) {
    console.error('[AuditLog Error]', err.message);
  }
}
