/**
 * Servicio centralizado para limpiar 100% de la data operativa de un acueducto (tenant)
 * antes de restaurar un backup o al finalizar pruebas, conservando intactos el tenant,
 * sus usuarios, la facturación SaaS y el registro de auditoría.
 */

export const TENANT_OPERATIONAL_TABLES = [
  'solicitud_seguimientos',
  'solicitudes_servicio',
  'reunion_asistencias',
  'reuniones',
  'multas_aplicadas',
  'reglas_multas',
  'acuerdo_cuotas',
  'acuerdos_pago',
  'notas',
  'comprobantes_pago_portal',
  'recaudo_detalles',
  'recaudos',
  'factura_notificaciones',
  'factura_detalles',
  'facturas',
  'lecturas',
  'suscripcion_cargos',
  'ruta_detalle',
  'rutas',
  'suscripciones',
  'liquidacion_conceptos',
  'concepto_rangos',
  'conceptos',
  'liquidaciones',
  'periodos',
  'ciclos',
  'propiedad_historial',
  'propiedades',
  'terceros',
  'barrios',
  'cuentas_contables',
];

export async function crearEstructuraBasicaTenant(client, tenantId) {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const fIni = new Date(year, month, 1).toISOString().slice(0, 10);
  const fFin = new Date(year, month + 1, 0).toISOString().slice(0, 10);
  const fVenc = new Date(year, month, 25).toISOString().slice(0, 10);
  const fSusp = new Date(year, month + 1, 5).toISOString().slice(0, 10);
  const mesNombre = now.toLocaleDateString('es-CO', { month: 'long', year: 'numeric' });

  const cicloRes = await client.query(
    `INSERT INTO ciclos (tenant_id, nombre, frecuencia_meses, dia_inicio, dia_fin, dias_lectura, dias_vencimiento, dias_suspension, estado)
     VALUES ($1, 'Ciclo Único', 1, 1, 15, 15, 25, 35, 'ACTIVO') RETURNING id`,
    [tenantId]
  );
  const cicloId = cicloRes.rows[0].id;

  const perRes = await client.query(
    `INSERT INTO periodos (tenant_id, ciclo_id, numero_periodo, nombre, fecha_inicial, fecha_final, fecha_vencimiento, fecha_suspension, estado)
     VALUES ($1, $2, 1, $3, $4, $5, $6, $7, 'ACTIVO') RETURNING id`,
    [tenantId, cicloId, `Período 1 (${mesNombre})`, fIni, fFin, fVenc, fSusp]
  );

  const cBasica = await client.query(
    `INSERT INTO conceptos (tenant_id, codigo, nombre, servicio, tipo_calculo, operacion, usa_estrato, valor_fijo, orden_impresion, activo)
     VALUES ($1, 'TARIFA_BASICA', 'Tarifa Básica Acueducto', 'ACUEDUCTO', 'FIJO', 'SUMA', FALSE, 12000, 10, TRUE)
     RETURNING id`,
    [tenantId]
  );
  const cConsumo = await client.query(
    `INSERT INTO conceptos (tenant_id, codigo, nombre, servicio, tipo_calculo, operacion, usa_estrato, valor_fijo, orden_impresion, activo)
     VALUES ($1, 'CONSUMO_AGUA', 'Consumo de Agua por Tramos', 'ACUEDUCTO', 'CONSUMO_TRAMOS', 'SUMA', FALSE, 0, 20, TRUE)
     RETURNING id`,
    [tenantId]
  );

  await client.query(
    `INSERT INTO concepto_rangos (tenant_id, concepto_id, estrato, rango_desde, rango_hasta, valor_unitario, valor_fijo, etiqueta)
     VALUES
       ($1, $2, NULL, 0, 20, 800, 0, 'Consumo Básico 0-20 m3'),
       ($1, $2, NULL, 21, 999999, 1500, 0, 'Consumo Adicional >20 m3')`,
    [tenantId, cConsumo.rows[0].id]
  );

  const liqRes = await client.query(
    `INSERT INTO liquidaciones (tenant_id, nombre, descripcion, tipo_uso, activa)
     VALUES ($1, 'Tarifa Residencial General', 'Plan base creado tras limpieza (editable en Configuración > Tarifas)', 'RESIDENCIAL', TRUE)
     RETURNING id`,
    [tenantId]
  );
  await client.query(
    `INSERT INTO liquidacion_conceptos (tenant_id, liquidacion_id, concepto_id, orden, obligatorio)
     VALUES ($1, $2, $3, 1, TRUE), ($1, $2, $4, 2, TRUE)`,
    [tenantId, liqRes.rows[0].id, cBasica.rows[0].id, cConsumo.rows[0].id]
  );

  return {
    ciclo_id: cicloId,
    periodo_id: perRes.rows[0].id,
    liquidacion_id: liqRes.rows[0].id,
  };
}

export async function limpiarDatosOperativosTenant(client, tenantId, { crearEstructuraBasica = false } = {}) {
  const detalle = {};
  let totalEliminados = 0;

  for (const tbl of TENANT_OPERATIONAL_TABLES) {
    const res = await client.query(`DELETE FROM ${tbl} WHERE tenant_id = $1`, [tenantId]);
    const count = Number(res.rowCount || 0);
    if (count > 0) detalle[tbl] = count;
    totalEliminados += count;
  }

  await client.query(
    `UPDATE tenants
     SET configuracion = COALESCE(configuracion, '{}'::jsonb) || '{"consecutivo_factura_actual": 1000, "consecutivo_recaudo_actual": 100}'::jsonb,
         updated_at = NOW()
     WHERE id = $1`,
    [tenantId]
  );

  let estructuraBasica = null;
  if (crearEstructuraBasica) {
    estructuraBasica = await crearEstructuraBasicaTenant(client, tenantId);
  }

  return {
    total_eliminados: totalEliminados,
    detalle,
    estructura_basica: estructuraBasica,
  };
}
