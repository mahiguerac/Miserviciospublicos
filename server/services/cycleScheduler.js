import { withSuperAdmin } from '../db/pool.js';

/**
 * Ejecuta el cierre automático de períodos cuya fecha_final ya venció
 * cuando el ciclo tiene `cierre_automatico = TRUE`.
 * También puede invocarse manualmente por un tenant específico.
 */
export async function ejecutarCierresProgramados(tenantId = null, usuarioId = null) {
  return withSuperAdmin(async (client) => {
    const periodosRes = await client.query(
      `SELECT p.*, c.nombre AS ciclo_nombre, c.tenant_id
       FROM periodos p
       INNER JOIN ciclos c ON c.id = p.ciclo_id
       WHERE p.estado IN ('ACTIVO', 'LECTURAS_CERRADAS')
         AND p.fecha_final < CURRENT_DATE
         AND c.cierre_automatico = TRUE
         AND ($1::int IS NULL OR p.tenant_id = $1)
       ORDER BY p.fecha_final ASC`,
      [tenantId]
    );

    const resultados = [];

    for (const per of periodosRes.rows) {
      let lecturasCerradas = 0;
      let lecturasCreadas = 0;

      if (per.estado === 'ACTIVO') {
        const cierreLec = await client.query(
          `SELECT * FROM cerrar_lecturas_ciclo($1, $2, $3)`,
          [per.tenant_id, per.ciclo_id, usuarioId]
        );
        lecturasCerradas = cierreLec.rows[0]?.lecturas_cerradas || 0;
        lecturasCreadas = cierreLec.rows[0]?.lecturas_creadas || 0;
      }

      await client.query(`UPDATE periodos SET estado = 'CERRADO', updated_at = NOW() WHERE id = $1`, [per.id]);

      const nextRes = await client.query(
        `UPDATE periodos SET estado = 'ACTIVO', updated_at = NOW()
         WHERE id = (
           SELECT id FROM periodos
           WHERE tenant_id = $1 AND ciclo_id = $2 AND estado = 'PROGRAMADO'
           ORDER BY numero_periodo ASC LIMIT 1
         ) RETURNING id, nombre`,
        [per.tenant_id, per.ciclo_id]
      );
      const siguiente = nextRes.rows[0] || null;

      await client.query(
        `INSERT INTO audit_logs (
          tenant_id, usuario_id, usuario_nombre, usuario_rol,
          accion, entidad, entidad_id, resumen, datos_nuevos
        ) VALUES ($1,$2,$3,$4,'CIERRE_AUTOMATICO_PERIODO','periodos',$5,$6,$7::jsonb)`,
        [
          per.tenant_id,
          usuarioId,
          usuarioId ? 'Administrador' : 'Cron Programado',
          usuarioId ? 'TENANT_ADMIN' : 'SISTEMA',
          String(per.id),
          `Cierre programado de "${per.nombre}" (${per.ciclo_nombre}). Nuevo período activo: "${siguiente?.nombre || 'Ninguno'}"`,
          JSON.stringify({ lecturasCerradas, lecturasCreadas, periodo_activado: siguiente }),
        ]
      );

      resultados.push({
        tenant_id: per.tenant_id,
        ciclo: per.ciclo_nombre,
        periodo_cerrado: per.nombre,
        periodo_activado: siguiente?.nombre || null,
        lecturas_cerradas: lecturasCerradas,
        lecturas_creadas: lecturasCreadas,
      });
    }

    return resultados;
  });
}
