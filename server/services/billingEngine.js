/**
 * Motor de liquidación y facturación multitenant para acueductos rurales y urbanos.
 * Soporta:
 * - Acueductos sin estratos (tramos de consumo globales) y con estratos (1-6)
 * - Múltiples servicios: Acueducto, Alcantarillado (% o fijo), Aseo/Basuras
 * - Cargos puntuales: multas, limpieza de medidor, cuotas de acuerdos, cambio de medidor, saldos a favor
 * - Generación de código de barras Local o Bancario GS1-128
 */

function formatFechaBarras(fechaVencimiento) {
  if (!fechaVencimiento) return new Date().toISOString().slice(0, 10).replace(/-/g, '');
  if (fechaVencimiento instanceof Date && !Number.isNaN(fechaVencimiento.getTime())) {
    const y = fechaVencimiento.getUTCFullYear();
    const m = String(fechaVencimiento.getUTCMonth() + 1).padStart(2, '0');
    const d = String(fechaVencimiento.getUTCDate()).padStart(2, '0');
    return `${y}${m}${d}`;
  }
  const isoMatch = String(fechaVencimiento).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) return `${isoMatch[1]}${isoMatch[2]}${isoMatch[3]}`;
  const parsed = new Date(fechaVencimiento);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10).replace(/-/g, '');
  }
  return String(fechaVencimiento).replace(/-/g, '').slice(0, 8);
}

export function generarCodigoBarras(tenant, suscripcionCodigo, numeroFactura, valorTotal, fechaVencimiento) {
  const cfg = tenant.configuracion || {};
  const fechaStr = formatFechaBarras(fechaVencimiento);
  const susStr = String(suscripcionCodigo).padStart(5, '0');

  if (cfg.tipo_codigo_barras === 'BANCO_GS1_128' && cfg.convenio_banco) {
    const valStr = String(Math.round(Number(valorTotal))).padStart(10, '0');
    const refStr = String(numeroFactura).padStart(10, '0');
    return `(415)${cfg.convenio_banco}(8020)${refStr}(3900)${valStr}(96)${fechaStr}`;
  }
  // Código local compacto (como San Jorge: YYYYMMDD + suscripcion)
  return `${fechaStr}${susStr}`;
}

/**
 * Determina si el acueducto tiene habilitado el concepto de Limpieza de Medidor
 * (por concepto LIMPIEZA_MEDIDOR activo en tabla conceptos o por configuración del tenant).
 */
export async function tieneConceptoLimpiezaMedidor(client, tenant) {
  const cfg = tenant.configuracion || {};
  const conRes = await client.query(
    `SELECT id, nombre, valor_fijo FROM conceptos
     WHERE tenant_id = $1 AND codigo = 'LIMPIEZA_MEDIDOR' AND activo = TRUE
     LIMIT 1`,
    [tenant.id]
  );
  if (conRes.rows.length > 0) {
    const val = Number(conRes.rows[0].valor_fijo || cfg.valor_limpieza_medidor || 0);
    return {
      habilitado: val > 0 || Boolean(cfg.cobra_limpieza_medidor),
      valor: val,
      concepto_id: conRes.rows[0].id,
      nombre: conRes.rows[0].nombre,
    };
  }
  const valCfg = Number(cfg.valor_limpieza_medidor || 0);
  return {
    habilitado: Boolean(cfg.cobra_limpieza_medidor) && valCfg > 0,
    valor: valCfg,
    concepto_id: null,
    nombre: 'Limpieza de medidor en campo',
  };
}

/**
 * Calcula los detalles de liquidación para una suscripción y un período dado.
 */
export async function liquidarSuscripcion(client, { tenant, suscripcionId, periodoId, usuarioId, estadoInicial = 'BORRADOR', origen = 'WEB', impresaEnSitio = false }) {
  const cfg = tenant.configuracion || {};

  // 1. Obtener suscripción + propiedad + tercero + período
  const susRes = await client.query(
    `SELECT s.*, p.estrato, p.barrio_id, p.numero_medidor, p.direccion,
            t.id AS tercero_id, t.nombres, t.apellidos, t.documento
     FROM suscripciones s
     INNER JOIN propiedades p ON p.id = s.propiedad_id
     INNER JOIN terceros t ON t.id = s.tercero_id
     WHERE s.id = $1 AND s.tenant_id = $2`,
    [suscripcionId, tenant.id]
  );
  if (susRes.rows.length === 0) throw new Error('Suscripción no encontrada');
  const sus = susRes.rows[0];

  const perRes = await client.query(
    `SELECT * FROM periodos WHERE id = $1 AND tenant_id = $2`,
    [periodoId, tenant.id]
  );
  if (perRes.rows.length === 0) throw new Error('Período no encontrado');
  const periodo = perRes.rows[0];

  // Verificar si ya existe factura no anulada en este período para esta suscripción
  const dupRes = await client.query(
    `SELECT id, numero_factura, estado FROM facturas
     WHERE tenant_id = $1 AND suscripcion_id = $2 AND periodo_id = $3 AND estado <> 'ANULADA'`,
    [tenant.id, suscripcionId, periodoId]
  );
  if (dupRes.rows.length > 0) {
    return { skipped: true, reason: `Ya existe factura #${dupRes.rows[0].numero_factura} (${dupRes.rows[0].estado})`, facturaId: dupRes.rows[0].id };
  }

  // 2. Obtener lectura del período
  const lecRes = await client.query(
    `SELECT * FROM lecturas
     WHERE tenant_id = $1 AND suscripcion_id = $2 AND periodo_id = $3 AND estado <> 'ANULADA'
     ORDER BY id DESC LIMIT 1`,
    [tenant.id, suscripcionId, periodoId]
  );
  const lectura = lecRes.rows[0] || null;
  const consumo = lectura ? Number(lectura.consumo) + Number(lectura.consumo_medidor_anterior || 0) : 0;
  const lecturaAnterior = lectura ? Number(lectura.lectura_anterior) : 0;
  const lecturaActual = lectura ? Number(lectura.lectura_actual) : 0;
  const promedioConsumo = lectura ? Number(lectura.promedio_consumo) : 0;

  // 3. Saldo anterior (facturas anteriores con saldo > 0)
  const saldoAntRes = await client.query(
    `SELECT COALESCE(SUM(saldo), 0)::numeric AS saldo_anterior
     FROM facturas
     WHERE tenant_id = $1 AND suscripcion_id = $2
       AND periodo_id <> $3 AND estado IN ('EMITIDA', 'PARCIAL', 'VENCIDA') AND saldo > 0`,
    [tenant.id, suscripcionId, periodoId]
  );
  const saldoAnterior = Number(saldoAntRes.rows[0].saldo_anterior || 0);

  // 4. Obtener conceptos asociados a la liquidación (con respaldo automático a conceptos activos si la liquidación no tiene filas)
  let conRes = await client.query(
    `SELECT c.*, lc.orden
     FROM liquidacion_conceptos lc
     INNER JOIN conceptos c ON c.id = lc.concepto_id
     WHERE lc.liquidacion_id = $1 AND c.tenant_id = $2 AND c.activo = TRUE
     ORDER BY lc.orden ASC, c.orden_impresion ASC`,
    [sus.liquidacion_id, tenant.id]
  );
  if (conRes.rows.length === 0) {
    conRes = await client.query(
      `SELECT c.*, c.orden_impresion AS orden
       FROM conceptos c
       WHERE c.tenant_id = $1 AND c.activo = TRUE AND c.tipo_calculo <> 'MANUAL'
       ORDER BY c.orden_impresion ASC, c.id ASC`,
      [tenant.id]
    );
  }

  const detalles = [];
  let totalAcueducto = 0;
  let totalPeriodo = 0;

  const estratoBase = sus.estrato ? Number(sus.estrato) : 1;

  for (const con of conRes.rows) {
    const estratoCon = (cfg.usa_estratos || con.usa_estrato) ? estratoBase : null;
    if (con.tipo_calculo === 'FIJO') {
      let valor = Number(con.valor_fijo || 0);
      if (con.usa_estrato && estratoCon !== null) {
        let rRes = await client.query(
          `SELECT valor_fijo, valor_unitario FROM concepto_rangos
           WHERE concepto_id = $1 AND (estrato = $2 OR estrato IS NULL)
           ORDER BY estrato NULLS LAST LIMIT 1`,
          [con.id, estratoCon]
        );
        if (rRes.rows.length === 0) {
          rRes = await client.query(
            `SELECT valor_fijo, valor_unitario FROM concepto_rangos
             WHERE concepto_id = $1
             ORDER BY ABS(COALESCE(estrato, 1) - $2) ASC, id ASC LIMIT 1`,
            [con.id, estratoCon]
          );
        }
        if (rRes.rows.length > 0) {
          valor = Number(rRes.rows[0].valor_fijo || rRes.rows[0].valor_unitario || 0);
        }
      }
      if (valor !== 0) {
        detalles.push({
          concepto_id: con.id,
          descripcion: con.nombre,
          servicio: con.servicio,
          tipo: con.operacion,
          cantidad: 1,
          valor_unitario: valor,
          valor_total: valor,
        });
        if (con.operacion === 'SUMA') {
          totalPeriodo += valor;
          if (con.servicio === 'ACUEDUCTO') totalAcueducto += valor;
        } else if (con.operacion === 'DESCUENTO') {
          totalPeriodo -= valor;
        }
      }
    } else if (con.tipo_calculo === 'CONSUMO_TRAMOS') {
      let rangosRes = await client.query(
        `SELECT * FROM concepto_rangos
         WHERE concepto_id = $1 AND ($2::int IS NULL OR estrato = $2 OR estrato IS NULL)
         ORDER BY rango_desde ASC`,
        [con.id, con.usa_estrato ? estratoCon : null]
      );
      if (rangosRes.rows.length === 0 && con.usa_estrato && estratoCon !== null) {
        rangosRes = await client.query(
          `SELECT cr.* FROM concepto_rangos cr
           WHERE cr.concepto_id = $1
             AND cr.estrato = (
               SELECT estrato FROM concepto_rangos
               WHERE concepto_id = $1
               ORDER BY ABS(COALESCE(estrato, 1) - $2) ASC
               LIMIT 1
             )
           ORDER BY cr.rango_desde ASC`,
          [con.id, estratoCon]
        );
      }

      let restante = Math.max(0, consumo);
      let acumuladoAnterior = 0;

      for (const r of rangosRes.rows) {
        if (restante <= 0) break;
        const desde = Number(r.rango_desde);
        const hasta = Number(r.rango_hasta);
        const capacidadTramo = desde === 0 ? hasta : (hasta - desde + 1);
        const metrosEnTramo = Math.min(restante, capacidadTramo);
        if (metrosEnTramo > 0) {
          const valUnit = Number(r.valor_unitario);
          const valTramo = Math.round(metrosEnTramo * valUnit);
          detalles.push({
            concepto_id: con.id,
            descripcion: r.etiqueta ? `${con.nombre} - ${r.etiqueta}` : `Consumo m³ (${desde}-${hasta})`,
            servicio: con.servicio,
            tipo: con.operacion,
            cantidad: metrosEnTramo,
            valor_unitario: valUnit,
            valor_total: valTramo,
          });
          if (con.operacion === 'SUMA') {
            totalPeriodo += valTramo;
            if (con.servicio === 'ACUEDUCTO') totalAcueducto += valTramo;
          }
          restante -= metrosEnTramo;
          acumuladoAnterior = hasta;
        }
      }
    } else if (con.tipo_calculo === 'PORCENTAJE_ACUEDUCTO') {
      const pct = Number(con.porcentaje || 0);
      const val = Math.round((totalAcueducto * pct) / 100);
      if (val > 0) {
        detalles.push({
          concepto_id: con.id,
          descripcion: con.nombre,
          servicio: con.servicio,
          tipo: con.operacion,
          cantidad: 1,
          valor_unitario: val,
          valor_total: val,
        });
        if (con.operacion === 'SUMA') totalPeriodo += val;
      }
    }
  }

  // 5. Limpieza de medidor marcada en lectura (solo si el acueducto tiene ese concepto habilitado)
  if (lectura && lectura.limpieza_medidor) {
    const limpInfo = await tieneConceptoLimpiezaMedidor(client, tenant);
    if (limpInfo.habilitado && limpInfo.valor > 0) {
      detalles.push({
        concepto_id: limpInfo.concepto_id,
        descripcion: limpInfo.nombre,
        servicio: 'OTRO',
        tipo: 'SUMA',
        cantidad: 1,
        valor_unitario: limpInfo.valor,
        valor_total: limpInfo.valor,
      });
      totalPeriodo += limpInfo.valor;
    }
  }

  // 6. Cargos pendientes de la suscripción (multas, cuotas de acuerdos, cambio de medidor, saldo a favor)
  const cargosRes = await client.query(
    `SELECT * FROM suscripcion_cargos
     WHERE tenant_id = $1 AND suscripcion_id = $2 AND estado = 'PENDIENTE'
       AND (periodo_id IS NULL OR periodo_id = $3)`,
    [tenant.id, suscripcionId, periodoId]
  );

  for (const cargo of cargosRes.rows) {
    const val = Number(cargo.valor);
    const esDescuento = cargo.tipo === 'SALDO_FAVOR' || val < 0;
    detalles.push({
      concepto_id: cargo.concepto_id,
      descripcion: cargo.descripcion,
      servicio: cargo.tipo === 'MULTA' ? 'MULTA' : cargo.tipo === 'CUOTA_ACUERDO' ? 'FINANCIACION' : 'OTRO',
      tipo: esDescuento ? 'DESCUENTO' : 'SUMA',
      cantidad: 1,
      valor_unitario: Math.abs(val),
      valor_total: esDescuento ? -Math.abs(val) : Math.abs(val),
    });
    totalPeriodo += esDescuento ? -Math.abs(val) : Math.abs(val);
  }

  totalPeriodo = Math.max(0, Math.round(totalPeriodo));
  if (detalles.length === 0) {
    detalles.push({
      concepto_id: null,
      descripcion: `Servicio acueducto período (${consumo} m³)`,
      servicio: 'ACUEDUCTO',
      tipo: 'SUMA',
      cantidad: 1,
      valor_unitario: totalPeriodo,
      valor_total: totalPeriodo,
    });
  }
  const valorInicial = totalPeriodo; // El saldo anterior se muestra informativo o sumado al total a pagar

  // 7. Obtener notificación aplicable (prioridad: suscripción > sector > ciclo > todos > mensaje del ciclo > default)
  const notifRes = await client.query(
    `SELECT mensaje FROM factura_notificaciones
     WHERE tenant_id = $1 AND activa = TRUE
       AND (
         (alcance = 'SUSCRIPCION' AND suscripcion_id = $2)
         OR (alcance = 'SECTOR' AND barrio_id = $3)
         OR (alcance = 'CICLO' AND ciclo_id = $4)
         OR (alcance = 'TODOS')
       )
     ORDER BY CASE alcance WHEN 'SUSCRIPCION' THEN 1 WHEN 'SECTOR' THEN 2 WHEN 'CICLO' THEN 3 ELSE 4 END, id DESC
     LIMIT 1`,
    [tenant.id, suscripcionId, sus.barrio_id, sus.ciclo_id]
  );
  const cicloRes = await client.query(`SELECT mensaje_factura FROM ciclos WHERE id = $1`, [sus.ciclo_id]);
  const mensajeNotif = notifRes.rows[0]?.mensaje || cicloRes.rows[0]?.mensaje_factura || cfg.mensaje_factura_default || '';

  // 8. Incrementar consecutivo de factura atómicamente en tenants
  const consRes = await client.query(
    `UPDATE tenants
     SET configuracion = jsonb_set(
       configuracion,
       '{consecutivo_factura_actual}',
       to_jsonb(COALESCE((configuracion->>'consecutivo_factura_actual')::bigint, 1000) + 1)
     )
     WHERE id = $1
     RETURNING (configuracion->>'consecutivo_factura_actual')::bigint AS nuevo_numero`,
    [tenant.id]
  );
  const numeroFactura = Number(consRes.rows[0].nuevo_numero);
  const totalPagarConSaldo = valorInicial + saldoAnterior;
  const codigoBarras = generarCodigoBarras(tenant, sus.codigo_suscripcion, numeroFactura, totalPagarConSaldo, periodo.fecha_vencimiento);

  // 9. Insertar factura
  const facRes = await client.query(
    `INSERT INTO facturas (
      tenant_id, numero_factura, suscripcion_id, tercero_id, ciclo_id, periodo_id, liquidacion_id, lectura_id,
      fecha_emision, fecha_vencimiento, fecha_suspension,
      lectura_anterior, lectura_actual, consumo, consumo_promedio,
      saldo_anterior, valor_periodo, valor_inicial, valor_actual, valor_pagado, saldo,
      estado, codigo_barras, mensaje_notificacion, origen, impresa_en_sitio, usuario_id
    ) VALUES (
      $1,$2,$3,$4,$5,$6,$7,$8,
      CURRENT_DATE, $9, $10,
      $11,$12,$13,$14,
      $15,$16,$16,$16,0,$16,
      $17,$18,$19,$20,$21,$22
    ) RETURNING *`,
    [
      tenant.id, numeroFactura, suscripcionId, sus.tercero_id, sus.ciclo_id, periodoId, sus.liquidacion_id, lectura?.id || null,
      periodo.fecha_vencimiento, periodo.fecha_suspension,
      lecturaAnterior, lecturaActual, consumo, promedioConsumo,
      saldoAnterior, valorInicial,
      estadoInicial, codigoBarras, mensajeNotif, origen, impresaEnSitio, usuarioId || null,
    ]
  );
  const factura = facRes.rows[0];

  // 10. Insertar detalles
  for (const d of detalles) {
    await client.query(
      `INSERT INTO factura_detalles (tenant_id, factura_id, concepto_id, descripcion, servicio, tipo, cantidad, valor_unitario, valor_inicial, valor_actual, valor_pagado, saldo)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9,0,$9)`,
      [tenant.id, factura.id, d.concepto_id, d.descripcion, d.servicio, d.tipo, d.cantidad, d.valor_unitario, d.valor_total]
    );
  }

  // Si se emite en firme inmediatamente (ej. desde app móvil o IoT), marcar lectura y cargos como facturados
  if (estadoInicial === 'EMITIDA') {
    if (lectura) {
      await client.query(`UPDATE lecturas SET estado = 'FACTURADA', updated_at = NOW() WHERE id = $1`, [lectura.id]);
    }
    if (cargosRes.rows.length > 0) {
      const cargoIds = cargosRes.rows.map((c) => c.id);
      await client.query(`UPDATE suscripcion_cargos SET estado = 'FACTURADO' WHERE id = ANY($1::int[])`, [cargoIds]);
      await client.query(`UPDATE multas_aplicadas SET estado = 'FACTURADA' WHERE cargo_id = ANY($1::int[])`, [cargoIds]);
    }
  }

  return { skipped: false, factura, detalles };
}
