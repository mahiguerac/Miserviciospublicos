import { withSuperAdmin } from '../db/pool.js';

let multasColsEnsured = false;

/**
 * Asegura de forma idempotente las columnas opcionales de vigencia en reglas_multas
 * (permite actualizar cPanel sin migraciones manuales).
 */
export async function ensureMultasSchema(client) {
  if (multasColsEnsured) return;
  await client.query(`
    ALTER TABLE reglas_multas ADD COLUMN IF NOT EXISTS fecha_inicio DATE;
    ALTER TABLE reglas_multas ADD COLUMN IF NOT EXISTS fecha_fin DATE;
  `);
  multasColsEnsured = true;
}

/**
 * Ejecuta las reglas de multas programadas para un tenant (o para todos los tenants activos si tenantId es null).
 * Soporta reemplazo de multa nivel 1 por multa nivel 2 cuando transcurren más días.
 */
export async function ejecutarMultasProgramadas(tenantId = null, usuarioId = null, soloAutomaticas = false) {
  return withSuperAdmin(async (client) => {
    await ensureMultasSchema(client);
    const tenantsRes = tenantId
      ? await client.query(`SELECT id, nombre FROM tenants WHERE id = $1 AND estado = 'ACTIVO'`, [tenantId])
      : await client.query(`SELECT id, nombre FROM tenants WHERE estado = 'ACTIVO'`);

    const resumen = [];

    for (const tenant of tenantsRes.rows) {
      const reglasRes = await client.query(
        `SELECT * FROM reglas_multas
         WHERE tenant_id = $1
           AND activa = TRUE
           AND ($2::boolean = FALSE OR ejecucion_automatica = TRUE)
           AND (fecha_inicio IS NULL OR CURRENT_DATE >= fecha_inicio)
           AND (fecha_fin IS NULL OR CURRENT_DATE <= fecha_fin)
         ORDER BY dias_despues_vencimiento ASC`,
        [tenant.id, Boolean(soloAutomaticas)]
      );

      let aplicadas = 0;
      let reemplazadas = 0;

      for (const regla of reglasRes.rows) {
        // Buscar facturas vencidas con saldo > 0 que cumplen los días de mora
        const facRes = await client.query(
          `SELECT f.id, f.suscripcion_id, f.saldo, f.numero_factura, f.fecha_vencimiento
           FROM facturas f
           WHERE f.tenant_id = $1
             AND f.estado IN ('EMITIDA', 'PARCIAL', 'VENCIDA')
             AND f.saldo > 0
             AND (CURRENT_DATE - f.fecha_vencimiento) >= $2`,
          [tenant.id, regla.dias_despues_vencimiento]
        );

        for (const fac of facRes.rows) {
          // Verificar si esta regla ya se aplicó a esta factura
          const existsRes = await client.query(
            `SELECT id FROM multas_aplicadas
             WHERE tenant_id = $1 AND regla_multa_id = $2 AND factura_origen_id = $3`,
            [tenant.id, regla.id, fac.id]
          );
          if (existsRes.rows.length > 0) continue;

          // Si esta regla reemplaza a otra anterior, marcar la anterior como REEMPLAZADA y anular su cargo pendiente
          if (regla.reemplaza_regla_id) {
            const prevRes = await client.query(
              `UPDATE multas_aplicadas
               SET estado = 'REEMPLAZADA'
               WHERE tenant_id = $1 AND regla_multa_id = $2 AND factura_origen_id = $3 AND estado = 'ACTIVA'
               RETURNING id, cargo_id`,
              [tenant.id, regla.reemplaza_regla_id, fac.id]
            );
            for (const prev of prevRes.rows) {
              if (prev.cargo_id) {
                await client.query(`UPDATE suscripcion_cargos SET estado = 'ANULADO' WHERE id = $1`, [prev.cargo_id]);
              }
              reemplazadas++;
            }
          }

          const valorMulta =
            Number(regla.valor_multa) > 0
              ? Number(regla.valor_multa)
              : Math.round((Number(fac.saldo) * Number(regla.porcentaje_multa)) / 100);

          if (valorMulta <= 0) continue;

          const desc = `${regla.nombre} (Fac #${fac.numero_factura})`;
          const cargoRes = await client.query(
            `INSERT INTO suscripcion_cargos (tenant_id, suscripcion_id, descripcion, valor, tipo, estado)
             VALUES ($1, $2, $3, $4, 'MULTA', 'PENDIENTE') RETURNING id`,
            [tenant.id, fac.suscripcion_id, desc, valorMulta]
          );

          await client.query(
            `INSERT INTO multas_aplicadas (tenant_id, regla_multa_id, suscripcion_id, factura_origen_id, cargo_id, descripcion, valor, estado, usuario_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, 'ACTIVA', $8)`,
            [tenant.id, regla.id, fac.suscripcion_id, fac.id, cargoRes.rows[0].id, desc, valorMulta, usuarioId]
          );

          // Marcar factura como VENCIDA si estaba EMITIDA
          await client.query(`UPDATE facturas SET estado = 'VENCIDA' WHERE id = $1 AND estado = 'EMITIDA'`, [fac.id]);
          aplicadas++;
        }
      }

      resumen.push({ tenant_id: tenant.id, tenant_nombre: tenant.nombre, aplicadas, reemplazadas });
    }

    return resumen;
  });
}
