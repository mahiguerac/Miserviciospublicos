import { withSuperAdmin } from '../db/pool.js';

const TENANT_TABLES = [
  'barrios',
  'terceros',
  'propiedades',
  'propiedad_historial',
  'ciclos',
  'periodos',
  'liquidaciones',
  'conceptos',
  'concepto_rangos',
  'liquidacion_conceptos',
  'suscripciones',
  'rutas',
  'ruta_detalle',
  'suscripcion_cargos',
  'lecturas',
  'facturas',
  'factura_detalles',
  'factura_notificaciones',
  'recaudos',
  'recaudo_detalles',
  'comprobantes_pago_portal',
  'notas',
  'acuerdos_pago',
  'acuerdo_cuotas',
  'reglas_multas',
  'multas_aplicadas',
  'reuniones',
  'reunion_asistencias',
  'cuentas_contables',
  'solicitudes_servicio',
  'solicitud_seguimientos',
];

/**
 * Genera un backup completo e independiente de toda la información de un acueducto (tenant).
 */
export async function generarBackupTenant(tenantId, usuarioId) {
  return withSuperAdmin(async (client) => {
    const tRes = await client.query(`SELECT * FROM tenants WHERE id = $1`, [tenantId]);
    if (tRes.rows.length === 0) throw new Error('Acueducto no encontrado');
    const tenant = tRes.rows[0];

    const uRes = await client.query(
      `SELECT id, nombre, username, email, rol, telefono, activo, created_at FROM usuarios WHERE tenant_id = $1`,
      [tenantId]
    );

    const data = {
      metadata: {
        plataforma: 'MiServiciosPúblicos v2.0',
        fecha_backup: new Date().toISOString(),
        tenant_id: tenant.id,
        tenant_codigo: tenant.codigo,
        tenant_nombre: tenant.nombre,
      },
      tenant,
      usuarios: uRes.rows,
      tablas: {},
    };

    let totalRegistros = uRes.rows.length + 1;

    for (const table of TENANT_TABLES) {
      const r = await client.query(`SELECT * FROM ${table} WHERE tenant_id = $1 ORDER BY id ASC`, [tenantId]);
      data.tablas[table] = r.rows;
      totalRegistros += r.rows.length;
    }

    const jsonString = JSON.stringify(data, null, 2);
    const tamanoBytes = Buffer.byteLength(jsonString, 'utf8');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const nombreArchivo = `backup_${tenant.codigo.toLowerCase()}_${stamp}.json`;

    await client.query(
      `INSERT INTO tenant_backups (tenant_id, nombre_archivo, formato, tamano_bytes, total_registros, creado_por)
       VALUES ($1, $2, 'JSON', $3, $4, $5)`,
      [tenantId, nombreArchivo, tamanoBytes, totalRegistros, usuarioId]
    );

    return { nombreArchivo, jsonString, tamanoBytes, totalRegistros };
  });
}
