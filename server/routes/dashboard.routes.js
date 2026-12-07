import { Router } from 'express';
import { withTenant } from '../db/pool.js';
import { requireAuth, requireTenant } from '../middleware/auth.js';

const router = Router();
router.use(requireAuth, requireTenant);

router.get('/', async (req, res) => {
  try {
    const data = await withTenant(req.tenantId, async (client) => {
      const kpisRes = await client.query(`
        SELECT
          (SELECT COUNT(*)::int FROM terceros WHERE tenant_id = $1) AS total_terceros,
          (SELECT COUNT(*)::int FROM suscripciones WHERE tenant_id = $1 AND estado = 'ACTIVA') AS suscripciones_activas,
          (SELECT COALESCE(SUM(valor_actual), 0)::numeric FROM facturas WHERE tenant_id = $1 AND estado <> 'ANULADA') AS total_facturado,
          (SELECT COALESCE(SUM(valor_pagado), 0)::numeric FROM facturas WHERE tenant_id = $1 AND estado <> 'ANULADA') AS total_recaudado,
          (SELECT COALESCE(SUM(saldo), 0)::numeric FROM facturas WHERE tenant_id = $1 AND estado IN ('EMITIDA','PARCIAL','VENCIDA')) AS cartera_pendiente,
          (SELECT COUNT(DISTINCT suscripcion_id)::int FROM facturas WHERE tenant_id = $1 AND estado IN ('EMITIDA','PARCIAL','VENCIDA') AND saldo > 0) AS usuarios_con_saldo,
          (SELECT COUNT(*)::int FROM comprobantes_pago_portal WHERE tenant_id = $1 AND estado = 'PENDIENTE') AS comprobantes_pendientes,
          (SELECT COUNT(*)::int FROM lecturas l INNER JOIN periodos p ON p.id = l.periodo_id WHERE l.tenant_id = $1 AND p.estado = 'ACTIVO' AND l.realizada = FALSE) AS lecturas_pendientes
      `, [req.tenantId]);

      // Facturado vs Recaudado por período
      const porPeriodo = await client.query(`
        SELECT p.nombre AS periodo,
               COALESCE(SUM(f.valor_actual), 0)::numeric AS facturado,
               COALESCE(SUM(f.valor_pagado), 0)::numeric AS recaudado
        FROM periodos p
        LEFT JOIN facturas f ON f.periodo_id = p.id AND f.estado <> 'ANULADA'
        WHERE p.tenant_id = $1
        GROUP BY p.id, p.nombre, p.numero_periodo
        ORDER BY p.numero_periodo DESC LIMIT 6
      `, [req.tenantId]);

      // Saldo pendiente y usuarios con saldo por sector/vereda
      const porSector = await client.query(`
        SELECT COALESCE(b.nombre, 'Sin Sector') AS sector,
               COALESCE(SUM(f.saldo), 0)::numeric AS saldo_pendiente,
               COUNT(DISTINCT CASE WHEN f.saldo > 0 THEN f.suscripcion_id END)::int AS usuarios_con_saldo
        FROM barrios b
        LEFT JOIN propiedades pr ON pr.barrio_id = b.id
        LEFT JOIN suscripciones s ON s.propiedad_id = pr.id
        LEFT JOIN facturas f ON f.suscripcion_id = s.id AND f.estado IN ('EMITIDA','PARCIAL','VENCIDA')
        WHERE b.tenant_id = $1
        GROUP BY b.id, b.nombre
        ORDER BY saldo_pendiente DESC
      `, [req.tenantId]);

      // Período activo actual
      const periodoActivo = await client.query(`
        SELECT p.*, c.nombre AS ciclo_nombre
        FROM periodos p INNER JOIN ciclos c ON c.id = p.ciclo_id
        WHERE p.tenant_id = $1 AND p.estado = 'ACTIVO'
        ORDER BY p.numero_periodo DESC LIMIT 1
      `, [req.tenantId]);

      return {
        kpis: kpisRes.rows[0],
        facturadoVsRecaudado: porPeriodo.rows.reverse(),
        saldoPorSector: porSector.rows,
        periodoActivo: periodoActivo.rows[0] || null,
      };
    });
    return res.json(data);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

export default router;
