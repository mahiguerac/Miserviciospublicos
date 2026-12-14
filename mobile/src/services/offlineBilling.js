import { queryAll } from '../db/sqlite';

export function generarCodigoBarrasOffline(tenant, codigoSuscripcion, totalPagar, fechaVencimiento) {
  const cfg = tenant?.configuracion || {};
  const fechaStr = String(fechaVencimiento || new Date().toISOString().slice(0, 10)).replace(/-/g, '').slice(0, 8);
  const susStr = String(codigoSuscripcion).padStart(5, '0');
  if (cfg.tipo_codigo_barras === 'BANCO_GS1_128' && cfg.convenio_banco) {
    const valStr = String(Math.round(Number(totalPagar))).padStart(10, '0');
    const refStr = `${fechaStr.slice(2)}${susStr}`.padStart(10, '0');
    return `(415)${cfg.convenio_banco}(8020)${refStr}(3900)${valStr}(96)${fechaStr}`;
  }
  return `${fechaStr}${susStr}`;
}

/**
 * Liquida una factura 100% offline usando las tablas descargadas en SQLite.
 */
export function liquidarOffline(db, { tenant, periodo, limpiezaConfig, suscripcion, lecturaActual, limpiezaMarcada, novedad }) {
  const cfg = tenant?.configuracion || {};
  const lAnt = Number(suscripcion.lectura_anterior || 0);
  const lAct = Number(lecturaActual || 0);
  const factor = Number(suscripcion.factor_correccion || 1);
  const consumoBase = Math.max(0, (lAct - lAnt) * factor) + Number(suscripcion.consumo_medidor_anterior || 0);

  const liqConceptos = queryAll(
    db,
    `SELECT c.*
     FROM liquidacion_conceptos lc
     INNER JOIN conceptos c ON c.id = lc.concepto_id
     WHERE lc.liquidacion_id = ?
     ORDER BY lc.orden ASC, c.orden_impresion ASC`,
    [suscripcion.liquidacion_id]
  );

  const conceptos = liqConceptos.length > 0
    ? liqConceptos
    : queryAll(db, `SELECT * FROM conceptos WHERE tipo_calculo <> 'MANUAL' ORDER BY orden_impresion ASC`);

  const hayEstratoEnConceptos = conceptos.some((c) => Number(c.usa_estrato) === 1);
  const estrato = (cfg.usa_estratos || hayEstratoEnConceptos) ? Number(suscripcion.estrato || 1) : null;
  const detalles = [];
  let totalAcueducto = 0;
  let totalPeriodo = 0;

  for (const con of conceptos) {
    const usaEstratoCon = Number(con.usa_estrato) === 1 && estrato !== null;
    if (con.tipo_calculo === 'FIJO') {
      let valor = Number(con.valor_fijo || 0);
      if (usaEstratoCon) {
        let rangos = queryAll(
          db,
          `SELECT valor_fijo, valor_unitario FROM concepto_rangos
           WHERE concepto_id = ? AND (estrato = ? OR estrato IS NULL)
           ORDER BY CASE WHEN estrato = ? THEN 0 ELSE 1 END, id ASC LIMIT 1`,
          [con.id, estrato, estrato]
        );
        if (rangos.length === 0) {
          rangos = queryAll(
            db,
            `SELECT valor_fijo, valor_unitario FROM concepto_rangos
             WHERE concepto_id = ?
             ORDER BY ABS(COALESCE(estrato, 1) - ?) ASC, id ASC LIMIT 1`,
            [con.id, estrato]
          );
        }
        if (rangos.length > 0) {
          valor = Number(rangos[0].valor_fijo || rangos[0].valor_unitario || 0);
        }
      }
      if (valor !== 0) {
        detalles.push({
          descripcion: con.nombre,
          cantidad: 1,
          valor_unitario: valor,
          valor_actual: valor,
          servicio: con.servicio,
        });
        if (con.operacion === 'SUMA') {
          totalPeriodo += valor;
          if (con.servicio === 'ACUEDUCTO') totalAcueducto += valor;
        } else if (con.operacion === 'DESCUENTO') {
          totalPeriodo -= valor;
        }
      }
    } else if (con.tipo_calculo === 'CONSUMO_TRAMOS') {
      let rangos = queryAll(
        db,
        usaEstratoCon
          ? `SELECT * FROM concepto_rangos WHERE concepto_id = ? AND (estrato = ? OR estrato IS NULL) ORDER BY rango_desde ASC`
          : `SELECT * FROM concepto_rangos WHERE concepto_id = ? ORDER BY rango_desde ASC`,
        usaEstratoCon ? [con.id, estrato] : [con.id]
      );
      if (rangos.length === 0 && usaEstratoCon) {
        const alt = queryAll(
          db,
          `SELECT estrato FROM concepto_rangos WHERE concepto_id = ? ORDER BY ABS(COALESCE(estrato, 1) - ?) ASC LIMIT 1`,
          [con.id, estrato]
        );
        if (alt.length > 0) {
          rangos = queryAll(
            db,
            `SELECT * FROM concepto_rangos WHERE concepto_id = ? AND COALESCE(estrato, -1) = COALESCE(?, -1) ORDER BY rango_desde ASC`,
            [con.id, alt[0].estrato]
          );
        }
      }
      let restante = Math.max(0, consumoBase);
      for (const r of rangos) {
        if (restante <= 0) break;
        const desde = Number(r.rango_desde);
        const hasta = Number(r.rango_hasta);
        const capacidad = desde === 0 ? hasta : (hasta - desde + 1);
        const metros = Math.min(restante, capacidad);
        if (metros > 0) {
          const valUnit = Number(r.valor_unitario);
          const valTramo = Math.round(metros * valUnit);
          detalles.push({
            descripcion: r.etiqueta ? `${con.nombre} - ${r.etiqueta}` : `Consumo (${desde}-${hasta})`,
            cantidad: metros,
            valor_unitario: valUnit,
            valor_actual: valTramo,
            servicio: con.servicio,
          });
          if (con.operacion === 'SUMA') {
            totalPeriodo += valTramo;
            if (con.servicio === 'ACUEDUCTO') totalAcueducto += valTramo;
          }
          restante -= metros;
        }
      }
    } else if (con.tipo_calculo === 'PORCENTAJE_ACUEDUCTO') {
      const val = Math.round((totalAcueducto * Number(con.porcentaje || 0)) / 100);
      if (val > 0) {
        detalles.push({
          descripcion: con.nombre,
          cantidad: 1,
          valor_unitario: val,
          valor_actual: val,
          servicio: con.servicio,
        });
        if (con.operacion === 'SUMA') totalPeriodo += val;
      }
    }
  }

  // Limpieza de medidor solo si el acueducto tiene habilitado este concepto
  if (limpiezaMarcada && limpiezaConfig?.habilitado && Number(limpiezaConfig.valor) > 0) {
    const v = Number(limpiezaConfig.valor);
    detalles.push({
      descripcion: limpiezaConfig.nombre || 'Limpieza de medidor',
      cantidad: 1,
      valor_unitario: v,
      valor_actual: v,
      servicio: 'OTRO',
    });
    totalPeriodo += v;
  }

  let cargosDetalle = [];
  if (suscripcion.cargos_detalle_json) {
    try {
      const parsed = typeof suscripcion.cargos_detalle_json === 'string'
        ? JSON.parse(suscripcion.cargos_detalle_json)
        : suscripcion.cargos_detalle_json;
      if (Array.isArray(parsed)) cargosDetalle = parsed;
    } catch {
      cargosDetalle = [];
    }
  }

  if (cargosDetalle.length > 0) {
    for (const cg of cargosDetalle) {
      const valRaw = Number(cg.valor || 0);
      if (valRaw === 0) continue;
      const esDesc = cg.tipo === 'SALDO_FAVOR' || valRaw < 0;
      const valSigned = esDesc ? -Math.abs(valRaw) : Math.abs(valRaw);
      detalles.push({
        descripcion: cg.descripcion || 'Cargo adicional / acuerdo',
        cantidad: 1,
        valor_unitario: Math.abs(valRaw),
        valor_actual: valSigned,
        servicio: cg.tipo === 'MULTA' ? 'MULTA' : 'OTRO',
      });
      totalPeriodo += valSigned;
    }
  } else {
    const cargosPend = Number(suscripcion.cargos_pendientes || 0);
    if (cargosPend !== 0) {
      detalles.push({
        descripcion: 'Otros cargos / multas / acuerdos',
        cantidad: 1,
        valor_unitario: Math.abs(cargosPend),
        valor_actual: cargosPend,
        servicio: 'OTRO',
      });
      totalPeriodo += cargosPend;
    }
  }

  totalPeriodo = Math.max(0, Math.round(totalPeriodo));
  if (detalles.length === 0) {
    detalles.push({
      descripcion: `Servicio acueducto período (${consumoBase} m3)`,
      cantidad: 1,
      valor_unitario: totalPeriodo,
      valor_actual: totalPeriodo,
      servicio: 'ACUEDUCTO',
    });
  }
  const saldoAnterior = Number(suscripcion.saldo_anterior || 0);
  const totalPagar = totalPeriodo + saldoAnterior;
  const codigoBarras = generarCodigoBarrasOffline(tenant, suscripcion.codigo_suscripcion, totalPagar, periodo?.fecha_vencimiento);

  return {
    consumo: consumoBase,
    detalles,
    valor_periodo: totalPeriodo,
    saldo_anterior: saldoAnterior,
    total_pagar: totalPagar,
    codigo_barras: codigoBarras,
    novedad: novedad || null,
  };
}
