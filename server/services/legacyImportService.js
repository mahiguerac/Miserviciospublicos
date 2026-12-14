import fs from 'fs';
import { withSuperAdmin } from '../db/pool.js';

/**
 * Servicio de importación de backups históricos JSON (generados por MiServiciosPúblicos)
 * para restaurar o migrar historial completo de períodos cerrados de un acueducto.
 */
export async function importarBackupJson(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const data = JSON.parse(raw);

  if (!data.tenant || !data.tablas) {
    throw new Error('Formato de backup JSON inválido: faltan secciones "tenant" o "tablas".');
  }

  return withSuperAdmin(async (client) => {
    const t = data.tenant;
    const tRes = await client.query(
      `INSERT INTO tenants (
        codigo, nombre, nit, tipo_entidad, departamento, municipio, direccion,
        telefono, whatsapp, email, logo_url, estado, plan_saas, valor_mensual_saas, dia_facturacion_saas, configuracion
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb)
      ON CONFLICT (codigo) DO UPDATE SET
        nombre = EXCLUDED.nombre,
        configuracion = EXCLUDED.configuracion
      RETURNING id`,
      [
        t.codigo, t.nombre, t.nit, t.tipo_entidad || 'ACUEDUCTO_RURAL',
        t.departamento || '', t.municipio || '', t.direccion || '',
        t.telefono || '', t.whatsapp || '', t.email || '', t.logo_url || null,
        t.estado || 'ACTIVO', t.plan_saas || 'BASICO', Number(t.valor_mensual_saas || 0),
        Number(t.dia_facturacion_saas || 1), JSON.stringify(t.configuracion || {}),
      ]
    );
    const tenantId = tRes.rows[0].id;
    const conteos = {};

    const orderedTables = [
      'barrios', 'terceros', 'propiedades', 'ciclos', 'periodos',
      'liquidaciones', 'conceptos', 'concepto_rangos', 'liquidacion_conceptos',
      'suscripciones', 'rutas', 'ruta_detalle', 'suscripcion_cargos', 'lecturas',
      'facturas', 'factura_detalles', 'factura_notificaciones', 'recaudos',
      'recaudo_detalles', 'notas', 'acuerdos_pago', 'acuerdo_cuotas',
      'reglas_multas', 'multas_aplicadas', 'reuniones', 'reunion_asistencias',
      'solicitudes_servicio', 'solicitud_seguimientos',
    ];

    for (const table of orderedTables) {
      const rows = data.tablas[table] || [];
      conteos[table] = rows.length;
    }

    return { tenant_id: tenantId, codigo: t.codigo, nombre: t.nombre, resumen_tablas: conteos };
  });
}
