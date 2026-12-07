import bcrypt from 'bcryptjs';
import { withSuperAdmin, pool } from './pool.js';

async function seed() {
  console.log('Iniciando carga de datos semilla (seed)...');

  await withSuperAdmin(async (client) => {
    // 1. Superadministrador global
    const superPass = await bcrypt.hash('SuperAdmin2026*', 10);
    await client.query(
      `INSERT INTO usuarios (tenant_id, nombre, username, email, password_hash, rol, telefono)
       VALUES (NULL, 'Super Administrador Global', 'superadmin', 'superadmin@miserviciospublicos.com', $1, 'SUPERADMIN', '3001234567')
       ON CONFLICT (username) DO NOTHING`,
      [superPass]
    );

    // 2. Tenant 1: Acueducto Rural Cuatrimestral sin estratos (tipo Vereda San Jorge)
    const t1Res = await client.query(
      `INSERT INTO tenants (
        codigo, nombre, nit, tipo_entidad, departamento, municipio, direccion,
        telefono, whatsapp, email, estado, plan_saas, valor_mensual_saas, dia_facturacion_saas, configuracion
      ) VALUES (
        'SANJORGE',
        'ASOCIACION DE USUARIOS DE SERVICIO DE AGUA VEREDA SAN JORGE PARTE ALTA Y BARROBLANCO',
        '832002842-2',
        'ACUEDUCTO_RURAL',
        'Cundinamarca',
        'Zipaquirá',
        'Vereda San Jorge Parte Alta',
        '3223478066',
        '573223478066',
        'acueductosanjorge@miserviciospublicos.com',
        'ACTIVO',
        'RURAL_PRO',
        280000,
        5,
        $1::jsonb
      ) ON CONFLICT (codigo) DO UPDATE SET nombre = EXCLUDED.nombre RETURNING id`,
      [
        JSON.stringify({
          usa_estratos: false,
          servicios_activos: ['ACUEDUCTO'],
          tipo_impresora: '80MM_GENERICA',
          tipo_codigo_barras: 'LOCAL',
          convenio_banco: '',
          cuentas_bancarias:
            'CUENTA DE AHORROS BANCOLOMBIA 33280023847 Y DAVIVIENDA 007600170703. ENVIE SOPORTE AL WHATSAPP 3223478066.',
          mensaje_factura_default:
            'PUEDE PAGAR SU FACTURA CONSIGNANDO EN BANCOLOMBIA 33280023847 O DAVIVIENDA 007600170703. PROXIMA ASAMBLEA 24 DE ENERO 8:00 AM.',
          cobra_limpieza_medidor: true,
          valor_limpieza_medidor: 8000,
          pago_electronico_activo: false,
          pasarela_url: '',
          whatsapp_notificaciones: true,
          email_notificaciones: true,
          iot_habilitado: true,
          iot_api_key: 'iot_sanjorge_2026_key',
          consecutivo_factura_actual: 41125,
          consecutivo_recaudo_actual: 520,
        }),
      ]
    );
    const t1Id = t1Res.rows[0].id;

    // 3. Tenant 2: Acueducto Urbano/Rural Bimensual con estratos + Alcantarillado y Aseo (tipo Río Frío)
    const t2Res = await client.query(
      `INSERT INTO tenants (
        codigo, nombre, nit, tipo_entidad, departamento, municipio, direccion,
        telefono, whatsapp, email, estado, plan_saas, valor_mensual_saas, dia_facturacion_saas, configuracion
      ) VALUES (
        'RIOFRIO',
        'ACUEDUCTO Y SERVICIOS PUBLICOS RIO FRIO E.S.P.',
        '900451238-7',
        'ESP_MULTISERVICIO',
        'Cundinamarca',
        'Tabio',
        'Calle 5 # 4-22 Centro',
        '3158901122',
        '573158901122',
        'contacto@acueductoriofrio.com',
        'ACTIVO',
        'URBANO_FULL',
        450000,
        1,
        $1::jsonb
      ) ON CONFLICT (codigo) DO UPDATE SET nombre = EXCLUDED.nombre RETURNING id`,
      [
        JSON.stringify({
          usa_estratos: true,
          servicios_activos: ['ACUEDUCTO', 'ALCANTARILLADO', 'ASEO'],
          tipo_impresora: '105MM_ZEBRA',
          tipo_codigo_barras: 'BANCO_GS1_128',
          convenio_banco: '7709998012345',
          cuentas_bancarias: 'BANCO AGRARIO CONVENIO 12345 - RECAUDO CON CODIGO DE BARRAS Y PSE.',
          mensaje_factura_default:
            'Pague oportunamente en Banco Agrario, Efecty o en línea en www.miserviciospublicos.com.',
          cobra_limpieza_medidor: false,
          valor_limpieza_medidor: 0,
          pago_electronico_activo: true,
          pasarela_url: 'https://checkout.wompi.co/p/',
          whatsapp_notificaciones: true,
          email_notificaciones: true,
          iot_habilitado: true,
          iot_api_key: 'iot_riofrio_2026_key',
          consecutivo_factura_actual: 8500,
          consecutivo_recaudo_actual: 1240,
        }),
      ]
    );
    const t2Id = t2Res.rows[0].id;

    // Usuarios administradores y recorredores por tenant
    const adminPass = await bcrypt.hash('Admin2026*', 10);
    const lectorPass = await bcrypt.hash('Lector2026*', 10);

    const usuariosSeed = [
      [t1Id, 'Administrador San Jorge', 'admin_sanjorge', 'admin@sanjorge.com', adminPass, 'TENANT_ADMIN', '3223478066'],
      [t1Id, 'Carlos Recorredor San Jorge', 'lector_sanjorge', 'lector@sanjorge.com', lectorPass, 'RECORREDOR', '3101112233'],
      [t2Id, 'Administrador Río Frío', 'admin_riofrio', 'admin@riofrio.com', adminPass, 'TENANT_ADMIN', '3158901122'],
      [t2Id, 'Pedro Recorredor Río Frío', 'lector_riofrio', 'lector@riofrio.com', lectorPass, 'RECORREDOR', '3112223344'],
    ];

    for (const u of usuariosSeed) {
      await client.query(
        `INSERT INTO usuarios (tenant_id, nombre, username, email, password_hash, rol, telefono)
         VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (username) DO NOTHING`,
        u
      );
    }

    // Facturas SaaS para el Superadmin
    await client.query(
      `INSERT INTO saas_facturas (tenant_id, numero_factura, periodo_label, concepto, valor, fecha_emision, fecha_vencimiento, fecha_pago, estado, referencia_pago)
       VALUES
         ($1, 'MSP-2026-001', 'Octubre 2026', 'Suscripción mensual Plan Rural Pro', 280000, '2026-10-05', '2026-10-20', '2026-10-14', 'PAGADA', 'TRF-99812'),
         ($1, 'MSP-2026-003', 'Noviembre 2026', 'Suscripción mensual Plan Rural Pro', 280000, '2026-11-05', '2026-11-20', NULL, 'PENDIENTE', NULL),
         ($2, 'MSP-2026-002', 'Octubre 2026', 'Suscripción mensual Plan Urbano Full', 450000, '2026-10-01', '2026-10-15', '2026-10-10', 'PAGADA', 'PSE-44120'),
         ($2, 'MSP-2026-004', 'Noviembre 2026', 'Suscripción mensual Plan Urbano Full', 450000, '2026-11-01', '2026-11-15', NULL, 'VENCIDA', NULL)
       ON CONFLICT (numero_factura) DO NOTHING`,
      [t1Id, t2Id]
    );

    // =========================================================================
    // SEED OPERATIVO TENANT 1 (SAN JORGE - RURAL CUATRIMESTRAL SIN ESTRATOS)
    // =========================================================================
    const existingT1Sus = await client.query(`SELECT COUNT(*)::int AS c FROM suscripciones WHERE tenant_id = $1`, [t1Id]);
    if (existingT1Sus.rows[0].c === 0) {
      // Barrios/Veredas
      const barriosT1 = ['Caselata', 'Barro Blanco', 'Los Pinos', 'La Cruz', 'Centro', 'Los Chávez'];
      const barrioIdsT1 = {};
      for (const b of barriosT1) {
        const r = await client.query(
          `INSERT INTO barrios (tenant_id, nombre, tipo) VALUES ($1, $2, 'VEREDA') RETURNING id`,
          [t1Id, b]
        );
        barrioIdsT1[b] = r.rows[0].id;
      }

      // Ciclo cuatrimestral y Períodos
      const c1 = await client.query(
        `INSERT INTO ciclos (tenant_id, nombre, frecuencia_meses, dia_inicio, dia_fin, dias_vencimiento, dias_suspension)
         VALUES ($1, 'Ciclo Único Cuatrimestral', 4, 1, 15, 33, 45) RETURNING id`,
        [t1Id]
      );
      const cicloT1Id = c1.rows[0].id;

      const p1Closed = await client.query(
        `INSERT INTO periodos (tenant_id, ciclo_id, numero_periodo, nombre, fecha_inicial, fecha_final, fecha_vencimiento, fecha_suspension, estado)
         VALUES ($1, $2, 48, 'Período 48 (Mar-Jun 2026)', '2026-03-01', '2026-06-30', '2026-08-03', '2026-08-15', 'CERRADO') RETURNING id`,
        [t1Id, cicloT1Id]
      );
      const p1Active = await client.query(
        `INSERT INTO periodos (tenant_id, ciclo_id, numero_periodo, nombre, fecha_inicial, fecha_final, fecha_vencimiento, fecha_suspension, estado)
         VALUES ($1, $2, 49, 'Período 49 (Jul-Oct 2026)', '2026-07-01', '2026-10-31', '2026-12-03', '2026-12-15', 'ACTIVO') RETURNING id`,
        [t1Id, cicloT1Id]
      );
      const periodoT1Closed = p1Closed.rows[0].id;
      const periodoT1Active = p1Active.rows[0].id;

      // Liquidación y Conceptos (exactamente como la factura de San Jorge)
      const liq1 = await client.query(
        `INSERT INTO liquidaciones (tenant_id, nombre, descripcion, tipo_uso)
         VALUES ($1, 'Liq. Servicio Agua Vereda San Jorge', 'Tarifa rural por tramos cuatrimestral sin estratificación', 'RURAL') RETURNING id`,
        [t1Id]
      );
      const liqT1Id = liq1.rows[0].id;

      const cFijo1 = await client.query(
        `INSERT INTO conceptos (tenant_id, codigo, nombre, servicio, tipo_calculo, operacion, usa_estrato, valor_fijo, cuenta_puc_ingreso, orden_impresion)
         VALUES ($1, 'CARGO_FIJO', 'Tarifa Básica / Cargo Fijo', 'ACUEDUCTO', 'FIJO', 'SUMA', FALSE, 10500, '414505', 1) RETURNING id`,
        [t1Id]
      );
      const cCons1 = await client.query(
        `INSERT INTO conceptos (tenant_id, codigo, nombre, servicio, tipo_calculo, operacion, usa_estrato, cuenta_puc_ingreso, orden_impresion)
         VALUES ($1, 'CONSUMO_AGUA', 'Consumo Agua m³ (Tramos)', 'ACUEDUCTO', 'CONSUMO_TRAMOS', 'SUMA', FALSE, '414510', 2) RETURNING id`,
        [t1Id]
      );

      // Tramos de consumo
      await client.query(
        `INSERT INTO concepto_rangos (tenant_id, concepto_id, estrato, rango_desde, rango_hasta, valor_unitario, etiqueta)
         VALUES
           ($1, $2, NULL, 0, 80, 300, 'De 0 mts a 80 mts'),
           ($1, $2, NULL, 81, 160, 420, 'De 81 mts a 160 mts'),
           ($1, $2, NULL, 161, 320, 740, 'De 161 mts a 320 mts'),
           ($1, $2, NULL, 321, 999999, 1250, 'De 321 mts en adelante')`,
        [t1Id, cCons1.rows[0].id]
      );

      await client.query(
        `INSERT INTO liquidacion_conceptos (tenant_id, liquidacion_id, concepto_id, orden)
         VALUES ($1, $2, $3, 1), ($1, $2, $4, 2)`,
        [t1Id, liqT1Id, cFijo1.rows[0].id, cCons1.rows[0].id]
      );

      // Ruta 1
      const lectorT1 = await client.query(`SELECT id FROM usuarios WHERE username = 'lector_sanjorge'`);
      const ruta1 = await client.query(
        `INSERT INTO rutas (tenant_id, ciclo_id, nombre, operador_id)
         VALUES ($1, $2, 'Ruta 1 - Vereda San Jorge', $3) RETURNING id`,
        [t1Id, cicloT1Id, lectorT1.rows[0]?.id || null]
      );

      // Terceros, Propiedades, Suscripciones, Lecturas y Facturas de ejemplo
      const usuariosT1 = [
        { doc: '35415353', nom: 'CLAUDIA INES', ape: 'GARCIA', bar: 'Barro Blanco', dir: 'SANTA TERESITA', med: '25115722', lAnt: 1120, lAct: 1185, email: 'claudia.garcia@ejemplo.com', tel: '3104451101' },
        { doc: '80406284', nom: 'HECTOR', ape: 'CASTRO MILLAN', bar: 'Barro Blanco', dir: 'EL MIRADOR', med: '22081253', lAnt: 940, lAct: 1035, email: 'hector.castro@ejemplo.com', tel: '3112234455' },
        { doc: '3266574', nom: 'JOSE IGNACIO', ape: 'ALFONSO TRIVIÑO', bar: 'Caselata', dir: 'EL PORVENIR', med: '2010001328', lAnt: 3229, lAct: 3309, email: 'jose.alfonso@ejemplo.com', tel: '3125567788' },
        { doc: '1075655881', nom: 'CRISTINA', ape: 'CASAS NIETO', bar: 'Los Pinos', dir: 'LA REPRESA', med: '2010006376', lAnt: 1849, lAct: 1906, email: 'cristina.casas@ejemplo.com', tel: '3147788990' },
        { doc: '19079255', nom: 'JOSE', ape: 'COPABAN', bar: 'Centro', dir: 'LA ALAMEDA', med: '21052308', lAnt: 973, lAct: 1002, email: 'jose.copaban@ejemplo.com', tel: '3156677889' },
        { doc: '80539165', nom: 'ALEXANDER', ape: 'MARTINEZ', bar: 'La Cruz', dir: 'FINCA LA ESMERALDA', med: '2010001205', lAnt: 2582, lAct: 2630, email: 'alex.martinez@ejemplo.com', tel: '3169988776' },
        { doc: '3263930', nom: 'ARCENIO', ape: 'LOPEZ', bar: 'Los Chávez', dir: 'LAS MARGARITAS', med: '2010001005', lAnt: 1601, lAct: 1695, email: 'arcenio.lopez@ejemplo.com', tel: '3181122334' },
        { doc: '1075657197', nom: 'DIANA MILENA', ape: 'GARCIA SIERRA', bar: 'Barro Blanco', dir: 'LA ESPERANZA', med: '1220210049', lAnt: 780, lAct: 810, email: 'diana.garcia@ejemplo.com', tel: '3203344556' },
      ];

      let numFac = 41115;
      let numRec = 510;
      for (let i = 0; i < usuariosT1.length; i++) {
        const u = usuariosT1[i];
        const tRes = await client.query(
          `INSERT INTO terceros (tenant_id, tipo_documento, documento, nombres, apellidos, correo, telefono, whatsapp, direccion)
           VALUES ($1, 'CC', $2, $3, $4, $5, $6, $6, $7) RETURNING id`,
          [t1Id, u.doc, u.nom, u.ape, u.email, u.tel, u.dir]
        );
        const terId = tRes.rows[0].id;

        const pRes = await client.query(
          `INSERT INTO propiedades (tenant_id, barrio_id, propietario_id, numero_medidor, digitos_medidor, direccion, estrato)
           VALUES ($1, $2, $3, $4, 5, $5, 1) RETURNING id`,
          [t1Id, barrioIdsT1[u.bar], terId, u.med, u.dir]
        );
        const propId = pRes.rows[0].id;

        const sRes = await client.query(
          `INSERT INTO suscripciones (tenant_id, codigo_suscripcion, tercero_id, propiedad_id, ciclo_id, liquidacion_id, tipo_uso, estado)
           VALUES ($1, $2, $3, $4, $5, $6, 'RURAL', 'ACTIVA') RETURNING id`,
          [t1Id, i + 1, terId, propId, cicloT1Id, liqT1Id]
        );
        const susId = sRes.rows[0].id;

        await client.query(
          `INSERT INTO ruta_detalle (tenant_id, ruta_id, suscripcion_id, orden) VALUES ($1, $2, $3, $4)`,
          [t1Id, ruta1.rows[0].id, susId, i + 1]
        );

        const consumo = u.lAct - u.lAnt;
        const lecRes = await client.query(
          `INSERT INTO lecturas (tenant_id, suscripcion_id, propiedad_id, ciclo_id, periodo_id, numero_medidor, lectura_anterior, lectura_actual, consumo, promedio_consumo, realizada, fecha_lectura, estado)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,TRUE,NOW(),'FACTURADA') RETURNING id`,
          [t1Id, susId, propId, cicloT1Id, periodoT1Active, u.med, u.lAnt, u.lAct, consumo, Math.round(consumo * 0.92)]
        );

        // Calcular valor factura por tramos
        const fijo = 10500;
        const t1m = Math.min(consumo, 80) * 300;
        const t2m = consumo > 80 ? Math.min(consumo - 80, 80) * 420 : 0;
        const total = fijo + t1m + t2m;
        const pagada = i < 5; // 5 pagadas, 3 pendientes/mora para que los gráficos se vean reales
        numFac++;

        const fRes = await client.query(
          `INSERT INTO facturas (
            tenant_id, numero_factura, suscripcion_id, tercero_id, ciclo_id, periodo_id, liquidacion_id, lectura_id,
            fecha_emision, fecha_vencimiento, fecha_suspension, lectura_anterior, lectura_actual, consumo, consumo_promedio,
            valor_periodo, valor_inicial, valor_actual, valor_pagado, saldo, estado, codigo_barras
          ) VALUES (
            $1,$2,$3,$4,$5,$6,$7,$8,
            '2026-10-31', $9, '2026-12-15', $10, $11, $12, $13,
            $14, $14, $14, $15, $16, $17, $18
          ) RETURNING id`,
          [
            t1Id, numFac, susId, terId, cicloT1Id, periodoT1Active, liqT1Id, lecRes.rows[0].id,
            i >= 6 ? '2026-11-15' : '2026-12-03',
            u.lAnt, u.lAct, consumo, Math.round(consumo * 0.92),
            total, pagada ? total : 0, pagada ? 0 : total,
            pagada ? 'PAGADA' : i >= 6 ? 'VENCIDA' : 'EMITIDA',
            `20261031${String(i + 1).padStart(5, '0')}`,
          ]
        );
        const facId = fRes.rows[0].id;

        await client.query(
          `INSERT INTO factura_detalles (tenant_id, factura_id, concepto_id, descripcion, servicio, tipo, cantidad, valor_unitario, valor_inicial, valor_actual, valor_pagado, saldo)
           VALUES
             ($1, $2, $3, 'Tarifa Básica', 'ACUEDUCTO', 'SUMA', 1, $4, $4, $4, $5, $6),
             ($1, $2, $7, $8, 'ACUEDUCTO', 'SUMA', $9, $10, $11, $11, $12, $13)`,
          [
            t1Id, facId, cFijo1.rows[0].id, fijo, pagada ? fijo : 0, pagada ? 0 : fijo,
            cCons1.rows[0].id, `Consumo Agua (${consumo} m³)`, consumo, Math.round((t1m + t2m) / Math.max(consumo, 1)), t1m + t2m,
            pagada ? t1m + t2m : 0, pagada ? 0 : t1m + t2m,
          ]
        );

        if (pagada) {
          numRec++;
          const rRes = await client.query(
            `INSERT INTO recaudos (tenant_id, numero_recibo, suscripcion_id, factura_id, tercero_id, fecha_pago, valor_pagado, valor_recibido, valor_cambio, medio_pago, estado)
             VALUES ($1,$2,$3,$4,$5,NOW() - INTERVAL '3 days',$6,$6,0,'EFECTIVO','ACTIVO') RETURNING id`,
            [t1Id, numRec, susId, facId, terId, total]
          );
          await client.query(
            `INSERT INTO recaudo_detalles (tenant_id, recaudo_id, factura_id, valor_aplicado) VALUES ($1,$2,$3,$4)`,
            [t1Id, rRes.rows[0].id, facId, total]
          );
        }
      }

      // Reglas de multas programadas (nivel 1 al mes, nivel 2 a los 10 días reemplaza nivel 1)
      const rm1 = await client.query(
        `INSERT INTO reglas_multas (tenant_id, nombre, dias_despues_vencimiento, valor_multa, activa, ejecucion_automatica)
         VALUES ($1, 'Multa Mora Nivel 1 (30 días)', 30, 15000, TRUE, TRUE) RETURNING id`,
        [t1Id]
      );
      await client.query(
        `INSERT INTO reglas_multas (tenant_id, nombre, dias_despues_vencimiento, valor_multa, reemplaza_regla_id, activa, ejecucion_automatica)
         VALUES ($1, 'Multa Mora Nivel 2 (40 días - Reemplaza Nivel 1)', 40, 28000, $2, TRUE, TRUE)`,
        [t1Id, rm1.rows[0].id]
      );

      // Asamblea programada
      await client.query(
        `INSERT INTO reuniones (tenant_id, asunto, descripcion, fecha, responsable, valor_multa_inasistencia, estado)
         VALUES ($1, 'Asamblea General Ordinaria 2027', 'Rendición de cuentas y aprobación de tarifas 2027. Traer carnet con código de barras.', '2027-01-24 08:00:00-05', 'Junta Directiva', 25000, 'PROGRAMADA')`,
        [t1Id]
      );
    }

    // =========================================================================
    // SEED OPERATIVO TENANT 2 (RIO FRIO - MULTISERVICIO CON ESTRATOS BIMENSUAL)
    // =========================================================================
    const existingT2Sus = await client.query(`SELECT COUNT(*)::int AS c FROM suscripciones WHERE tenant_id = $1`, [t2Id]);
    if (existingT2Sus.rows[0].c === 0) {
      const barriosT2 = ['Centro Urbano', 'Río Frío Occidental', 'Río Frío Oriental', 'El Rosal'];
      const barrioIdsT2 = {};
      for (const b of barriosT2) {
        const r = await client.query(
          `INSERT INTO barrios (tenant_id, nombre, tipo) VALUES ($1, $2, 'BARRIO') RETURNING id`,
          [t2Id, b]
        );
        barrioIdsT2[b] = r.rows[0].id;
      }

      const c2 = await client.query(
        `INSERT INTO ciclos (tenant_id, nombre, frecuencia_meses, dia_inicio, dia_fin, dias_vencimiento, dias_suspension)
         VALUES ($1, 'Ciclo Bimensual Urbano', 2, 1, 10, 25, 35) RETURNING id`,
        [t2Id]
      );
      const cicloT2Id = c2.rows[0].id;

      const p2Active = await client.query(
        `INSERT INTO periodos (tenant_id, ciclo_id, numero_periodo, nombre, fecha_inicial, fecha_final, fecha_vencimiento, fecha_suspension, estado)
         VALUES ($1, $2, 24, 'Período 24 (Sep-Oct 2026)', '2026-09-01', '2026-10-31', '2026-11-28', '2026-12-08', 'ACTIVO') RETURNING id`,
        [t2Id, cicloT2Id]
      );

      const liq2 = await client.query(
        `INSERT INTO liquidaciones (tenant_id, nombre, descripcion, tipo_uso)
         VALUES ($1, 'Tarifa Multiservicio Acueducto + Alcantarillado + Aseo', 'Tarifa estratificada 1-3 con consumo normal/suntuario', 'RESIDENCIAL') RETURNING id`,
        [t2Id]
      );
      const liqT2Id = liq2.rows[0].id;

      const cf2 = await client.query(
        `INSERT INTO conceptos (tenant_id, codigo, nombre, servicio, tipo_calculo, operacion, usa_estrato, cuenta_puc_ingreso, orden_impresion)
         VALUES ($1, 'CARGO_FIJO_ACU', 'Cargo Fijo Acueducto', 'ACUEDUCTO', 'FIJO', 'SUMA', TRUE, '414505', 1) RETURNING id`,
        [t2Id]
      );
      await client.query(
        `INSERT INTO concepto_rangos (tenant_id, concepto_id, estrato, rango_desde, rango_hasta, valor_fijo, etiqueta)
         VALUES
           ($1, $2, 1, 0, 999999, 12500, 'Estrato 1'),
           ($1, $2, 2, 0, 999999, 24500, 'Estrato 2'),
           ($1, $2, 3, 0, 999999, 49000, 'Estrato 3')`,
        [t2Id, cf2.rows[0].id]
      );

      const cc2 = await client.query(
        `INSERT INTO conceptos (tenant_id, codigo, nombre, servicio, tipo_calculo, operacion, usa_estrato, cuenta_puc_ingreso, orden_impresion)
         VALUES ($1, 'CONSUMO_ACU', 'Consumo Acueducto m³', 'ACUEDUCTO', 'CONSUMO_TRAMOS', 'SUMA', TRUE, '414510', 2) RETURNING id`,
        [t2Id]
      );
      await client.query(
        `INSERT INTO concepto_rangos (tenant_id, concepto_id, estrato, rango_desde, rango_hasta, valor_unitario, etiqueta)
         VALUES
           ($1, $2, 1, 0, 40, 850, 'Estrato 1 Normal (0-40)'),
           ($1, $2, 1, 41, 999999, 1450, 'Estrato 1 Suntuario (41+)'),
           ($1, $2, 2, 0, 40, 1250, 'Estrato 2 Normal (0-40)'),
           ($1, $2, 2, 41, 999999, 1980, 'Estrato 2 Suntuario (41+)'),
           ($1, $2, 3, 0, 40, 1925, 'Estrato 3 Normal (0-40)'),
           ($1, $2, 3, 41, 999999, 2855, 'Estrato 3 Suntuario (41+)')`,
        [t2Id, cc2.rows[0].id]
      );

      const alc2 = await client.query(
        `INSERT INTO conceptos (tenant_id, codigo, nombre, servicio, tipo_calculo, operacion, usa_estrato, porcentaje, cuenta_puc_ingreso, orden_impresion)
         VALUES ($1, 'ALCANTARILLADO', 'Servicio Alcantarillado (50%)', 'ALCANTARILLADO', 'PORCENTAJE_ACUEDUCTO', 'SUMA', FALSE, 50, '414515', 3) RETURNING id`,
        [t2Id]
      );

      const aseo2 = await client.query(
        `INSERT INTO conceptos (tenant_id, codigo, nombre, servicio, tipo_calculo, operacion, usa_estrato, cuenta_puc_ingreso, orden_impresion)
         VALUES ($1, 'ASEO_BASURAS', 'Servicio Aseo y Recolección', 'ASEO', 'FIJO', 'SUMA', TRUE, '414520', 4) RETURNING id`,
        [t2Id]
      );
      await client.query(
        `INSERT INTO concepto_rangos (tenant_id, concepto_id, estrato, rango_desde, rango_hasta, valor_fijo, etiqueta)
         VALUES
           ($1, $2, 1, 0, 999999, 14000, 'Aseo Estrato 1'),
           ($1, $2, 2, 0, 999999, 22000, 'Aseo Estrato 2'),
           ($1, $2, 3, 0, 999999, 34000, 'Aseo Estrato 3')`,
        [t2Id, aseo2.rows[0].id]
      );

      await client.query(
        `INSERT INTO liquidacion_conceptos (tenant_id, liquidacion_id, concepto_id, orden)
         VALUES ($1,$2,$3,1), ($1,$2,$4,2), ($1,$2,$5,3), ($1,$2,$6,4)`,
        [t2Id, liqT2Id, cf2.rows[0].id, cc2.rows[0].id, alc2.rows[0].id, aseo2.rows[0].id]
      );

      const ruta2 = await client.query(
        `INSERT INTO rutas (tenant_id, ciclo_id, nombre) VALUES ($1, $2, 'Ruta Centro Urbano') RETURNING id`,
        [t2Id, cicloT2Id]
      );

      const usuariosT2 = [
        { doc: '79451230', nom: 'SILVERIO', ape: 'ALFONSO', bar: 'Centro Urbano', dir: 'CRA 4 # 6-14 PANAMA', med: 'RF-90014', est: 3, lAnt: 9409, lAct: 9435 },
        { doc: '51908234', nom: 'MARIA DEL CARMEN', ape: 'BOLIVAR', bar: 'Río Frío Occidental', dir: 'SAN DIEGO CASA 45', med: 'RF-90045', est: 2, lAnt: 4210, lAct: 4242 },
        { doc: '11345926', nom: 'FABIO', ape: 'ARISTIZABAL', bar: 'El Rosal', dir: 'SANTA CECILIA LOTE 24', med: 'RF-90024', est: 1, lAnt: 1510, lAct: 1538 },
      ];

      for (let i = 0; i < usuariosT2.length; i++) {
        const u = usuariosT2[i];
        const tRes = await client.query(
          `INSERT INTO terceros (tenant_id, tipo_documento, documento, nombres, apellidos, correo, telefono, whatsapp, direccion)
           VALUES ($1, 'CC', $2, $3, $4, $5, '3150001122', '3150001122', $6) RETURNING id`,
          [t2Id, u.doc, u.nom, u.ape, `${u.nom.toLowerCase().split(' ')[0]}@riofrio.com`, u.dir]
        );
        const pRes = await client.query(
          `INSERT INTO propiedades (tenant_id, barrio_id, propietario_id, numero_medidor, digitos_medidor, direccion, estrato)
           VALUES ($1, $2, $3, $4, 6, $5, $6) RETURNING id`,
          [t2Id, barrioIdsT2[u.bar], tRes.rows[0].id, u.med, u.dir, u.est]
        );
        const sRes = await client.query(
          `INSERT INTO suscripciones (tenant_id, codigo_suscripcion, tercero_id, propiedad_id, ciclo_id, liquidacion_id, tipo_uso, estado)
           VALUES ($1, $2, $3, $4, $5, $6, 'RESIDENCIAL', 'ACTIVA') RETURNING id`,
          [t2Id, i + 1, tRes.rows[0].id, pRes.rows[0].id, cicloT2Id, liqT2Id]
        );
        await client.query(
          `INSERT INTO ruta_detalle (tenant_id, ruta_id, suscripcion_id, orden) VALUES ($1, $2, $3, $4)`,
          [t2Id, ruta2.rows[0].id, sRes.rows[0].id, i + 1]
        );
        await client.query(
          `INSERT INTO lecturas (tenant_id, suscripcion_id, propiedad_id, ciclo_id, periodo_id, numero_medidor, lectura_anterior, lectura_actual, consumo, promedio_consumo, realizada, fecha_lectura, estado)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,TRUE,NOW(),'ACTIVA')`,
          [t2Id, sRes.rows[0].id, pRes.rows[0].id, cicloT2Id, p2Active.rows[0].id, u.med, u.lAnt, u.lAct, u.lAct - u.lAnt, 28]
        );
      }
    }
  });

  console.log('Seed completado exitosamente.');
  await pool.end();
}

seed().catch((err) => {
  console.error('Error en seed:', err);
  process.exit(1);
});
