-- ============================================================================
-- MISERVICIOSPUBLICOS v2.0 - Esquema Multitenant PostgreSQL
-- Compatible con PostgreSQL 12+ / 18 (Local y cPanel)
-- ============================================================================

-- Sin extensiones externas requeridas (100% compatible con cPanel PostgreSQL)

-- Función helper para actualizar updated_at
CREATE OR REPLACE FUNCTION trigger_set_timestamp()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- 1. TABLAS GLOBALES (SUPERADMINISTRADOR / SAAS)
-- ============================================================================

CREATE TABLE IF NOT EXISTS tenants (
  id SERIAL PRIMARY KEY,
  codigo VARCHAR(40) UNIQUE NOT NULL,
  nombre VARCHAR(200) NOT NULL,
  nit VARCHAR(40) NOT NULL,
  tipo_entidad VARCHAR(30) NOT NULL DEFAULT 'ACUEDUCTO_RURAL', -- ACUEDUCTO_RURAL, ACUEDUCTO_URBANO, ESP_MULTISERVICIO
  departamento VARCHAR(100),
  municipio VARCHAR(100),
  direccion TEXT,
  telefono VARCHAR(50),
  whatsapp VARCHAR(50),
  email VARCHAR(150),
  logo_url TEXT,
  estado VARCHAR(20) NOT NULL DEFAULT 'ACTIVO', -- ACTIVO, SUSPENDIDO, INACTIVO
  plan_saas VARCHAR(50) NOT NULL DEFAULT 'BASICO',
  valor_mensual_saas NUMERIC(12,2) NOT NULL DEFAULT 0,
  dia_facturacion_saas INTEGER NOT NULL DEFAULT 1,
  -- Reglas de negocio flexibles por acueducto
  configuracion JSONB NOT NULL DEFAULT '{
    "usa_estratos": false,
    "servicios_activos": ["ACUEDUCTO"],
    "tipo_impresora": "80MM_GENERICA",
    "tipo_codigo_barras": "LOCAL",
    "convenio_banco": "",
    "cuentas_bancarias": "",
    "mensaje_factura_default": "Gracias por su pago oportuno.",
    "cobra_limpieza_medidor": false,
    "valor_limpieza_medidor": 0,
    "pago_electronico_activo": false,
    "pasarela_url": "",
    "whatsapp_notificaciones": false,
    "email_notificaciones": false,
    "iot_habilitado": true,
    "iot_api_key": "",
    "consecutivo_factura_actual": 1000,
    "consecutivo_recaudo_actual": 100
  }'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS usuarios (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER REFERENCES tenants(id) ON DELETE CASCADE, -- NULL = SUPERADMIN
  nombre VARCHAR(150) NOT NULL,
  username VARCHAR(80) UNIQUE NOT NULL,
  email VARCHAR(150) UNIQUE NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  rol VARCHAR(30) NOT NULL DEFAULT 'OPERADOR_CAJA', -- SUPERADMIN, TENANT_ADMIN, OPERADOR_CAJA, RECORREDOR, CONTADOR
  telefono VARCHAR(50),
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  ultimo_acceso TIMESTAMPTZ,
  password_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  debe_cambiar_clave BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS saas_facturas (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  numero_factura VARCHAR(50) UNIQUE NOT NULL,
  periodo_label VARCHAR(50) NOT NULL,
  concepto TEXT NOT NULL DEFAULT 'Servicio de plataforma MiServiciosPúblicos',
  valor NUMERIC(12,2) NOT NULL,
  fecha_emision DATE NOT NULL DEFAULT CURRENT_DATE,
  fecha_vencimiento DATE NOT NULL,
  fecha_pago DATE,
  estado VARCHAR(20) NOT NULL DEFAULT 'PENDIENTE', -- PENDIENTE, PAGADA, VENCIDA, ANULADA
  referencia_pago VARCHAR(100),
  observaciones TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS tenant_backups (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  nombre_archivo VARCHAR(255) NOT NULL,
  formato VARCHAR(20) NOT NULL DEFAULT 'JSON',
  tamano_bytes BIGINT NOT NULL DEFAULT 0,
  total_registros INTEGER NOT NULL DEFAULT 0,
  creado_por INTEGER REFERENCES usuarios(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS saas_notificaciones (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER REFERENCES tenants(id) ON DELETE CASCADE,
  tipo VARCHAR(30) NOT NULL DEFAULT 'GENERAL',
  canal VARCHAR(30) NOT NULL DEFAULT 'PLATAFORMA_EMAIL',
  asunto VARCHAR(200) NOT NULL,
  mensaje TEXT NOT NULL,
  destinatarios TEXT,
  estado_envio VARCHAR(20) NOT NULL DEFAULT 'REGISTRADA',
  enviado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_saas_notif_fecha ON saas_notificaciones(created_at DESC);

CREATE TABLE IF NOT EXISTS solicitudes_registro_acueducto (
  id SERIAL PRIMARY KEY,
  codigo_seguimiento VARCHAR(30) UNIQUE NOT NULL,
  nombre_acueducto VARCHAR(200) NOT NULL,
  nit VARCHAR(40) NOT NULL,
  codigo_sugerido VARCHAR(40) NOT NULL,
  tipo_entidad VARCHAR(30) NOT NULL DEFAULT 'ACUEDUCTO_RURAL',
  departamento VARCHAR(100),
  municipio VARCHAR(100),
  direccion TEXT,
  representante_nombre VARCHAR(150) NOT NULL,
  representante_documento VARCHAR(50) NOT NULL,
  email VARCHAR(150) NOT NULL,
  telefono VARCHAR(50) NOT NULL,
  whatsapp VARCHAR(50),
  admin_username VARCHAR(80) NOT NULL,
  admin_password_hash VARCHAR(255) NOT NULL,
  suscriptores_estimados INTEGER DEFAULT 0,
  servicios JSONB NOT NULL DEFAULT '["ACUEDUCTO"]'::jsonb,
  evidencias JSONB NOT NULL DEFAULT '[]'::jsonb,
  observaciones TEXT,
  estado VARCHAR(20) NOT NULL DEFAULT 'PENDIENTE', -- PENDIENTE, APROBADA, RECHAZADA
  motivo_rechazo TEXT,
  tenant_id INTEGER REFERENCES tenants(id) ON DELETE SET NULL,
  revisado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  fecha_revision TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_solicitudes_registro_estado ON solicitudes_registro_acueducto(estado, created_at DESC);

CREATE TABLE IF NOT EXISTS plataforma_config_correo (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  smtp_host VARCHAR(150) NOT NULL DEFAULT 'smtp.office365.com',
  smtp_port INTEGER NOT NULL DEFAULT 587,
  smtp_secure BOOLEAN NOT NULL DEFAULT FALSE,
  smtp_user VARCHAR(150) NOT NULL DEFAULT 'miserviciospublicos@appfuture.net',
  smtp_pass_enc TEXT NOT NULL DEFAULT '',
  smtp_from_name VARCHAR(150) NOT NULL DEFAULT 'MiServiciosPúblicos — Appfuture Group',
  smtp_from_email VARCHAR(150) NOT NULL DEFAULT 'miserviciospublicos@appfuture.net',
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  politica_cambio_clave_activa BOOLEAN NOT NULL DEFAULT TRUE,
  politica_cambio_clave_dias INTEGER NOT NULL DEFAULT 30,
  minutos_vigencia_codigo INTEGER NOT NULL DEFAULT 15,
  updated_by INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS codigos_verificacion_seguridad (
  id SERIAL PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  proposito VARCHAR(40) NOT NULL, -- CAMBIO_CLAVE_30D, CAMBIO_CLAVE_VOLUNTARIO, RECUPERAR_CLAVE
  codigo_hash VARCHAR(255) NOT NULL,
  email_destino VARCHAR(150) NOT NULL,
  intentos INTEGER NOT NULL DEFAULT 0,
  usado BOOLEAN NOT NULL DEFAULT FALSE,
  expira_en TIMESTAMPTZ NOT NULL,
  ip_address VARCHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_codigos_verif_usuario ON codigos_verificacion_seguridad(usuario_id, usado, expira_en DESC);

-- ============================================================================
-- 2. TABLAS OPERATIVAS MULTITENANT (TODAS CON tenant_id)
-- ============================================================================

CREATE TABLE IF NOT EXISTS barrios (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  codigo VARCHAR(30),
  nombre VARCHAR(150) NOT NULL,
  tipo VARCHAR(30) NOT NULL DEFAULT 'VEREDA', -- VEREDA, BARRIO, SECTOR
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(tenant_id, nombre)
);

CREATE TABLE IF NOT EXISTS terceros (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  tipo_documento VARCHAR(20) NOT NULL DEFAULT 'CC', -- CC, NIT, CE, TI, PASAPORTE
  documento VARCHAR(40) NOT NULL,
  nombres VARCHAR(150) NOT NULL,
  apellidos VARCHAR(150) NOT NULL DEFAULT '',
  codigo VARCHAR(40),
  correo VARCHAR(150),
  telefono VARCHAR(50),
  whatsapp VARCHAR(50),
  direccion TEXT,
  clasificacion VARCHAR(50) DEFAULT 'PROPIETARIO',
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(tenant_id, documento)
);

CREATE TABLE IF NOT EXISTS propiedades (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  barrio_id INTEGER REFERENCES barrios(id) ON DELETE SET NULL,
  propietario_id INTEGER NOT NULL REFERENCES terceros(id) ON DELETE RESTRICT,
  numero_medidor VARCHAR(60) NOT NULL,
  digitos_medidor INTEGER NOT NULL DEFAULT 5,
  direccion TEXT NOT NULL,
  estrato INTEGER DEFAULT 1,
  alto_riesgo BOOLEAN NOT NULL DEFAULT FALSE,
  coordenadas VARCHAR(100),
  latitud NUMERIC(10,7),
  longitud NUMERIC(10,7),
  precision_gps NUMERIC(8,2),
  gps_actualizado_at TIMESTAMPTZ,
  estado VARCHAR(20) NOT NULL DEFAULT 'ACTIVA', -- ACTIVA, INACTIVA, EN_CONSTRUCCION
  observaciones TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(tenant_id, numero_medidor)
);

CREATE TABLE IF NOT EXISTS propiedad_historial (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  propiedad_id INTEGER NOT NULL REFERENCES propiedades(id) ON DELETE CASCADE,
  tipo_evento VARCHAR(30) NOT NULL, -- CAMBIO_PROPIETARIO, CAMBIO_MEDIDOR, CAMBIO_ESTRATO
  valor_anterior JSONB,
  valor_nuevo JSONB,
  lectura_medidor_anterior NUMERIC(12,2),
  consumo_cierre NUMERIC(12,2),
  lectura_medidor_nuevo NUMERIC(12,2),
  cobro_generado NUMERIC(12,2) DEFAULT 0,
  observaciones TEXT,
  usuario_id INTEGER REFERENCES usuarios(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ciclos (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  nombre VARCHAR(100) NOT NULL,
  frecuencia_meses INTEGER NOT NULL DEFAULT 2, -- 1=Mensual, 2=Bimensual, 4=Cuatrimestral
  dia_inicio INTEGER NOT NULL DEFAULT 1,
  dia_fin INTEGER NOT NULL DEFAULT 15,
  dias_lectura INTEGER NOT NULL DEFAULT 15,
  dias_vencimiento INTEGER NOT NULL DEFAULT 30,
  dias_suspension INTEGER NOT NULL DEFAULT 40,
  dias_gracia_multa INTEGER NOT NULL DEFAULT 1,
  cierre_automatico BOOLEAN NOT NULL DEFAULT FALSE,
  mensaje_factura TEXT,
  estado VARCHAR(20) NOT NULL DEFAULT 'ACTIVO',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(tenant_id, nombre)
);

CREATE TABLE IF NOT EXISTS periodos (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  ciclo_id INTEGER NOT NULL REFERENCES ciclos(id) ON DELETE CASCADE,
  numero_periodo INTEGER NOT NULL,
  nombre VARCHAR(100) NOT NULL,
  fecha_inicial DATE NOT NULL,
  fecha_final DATE NOT NULL,
  fecha_vencimiento DATE NOT NULL,
  fecha_suspension DATE NOT NULL,
  estado VARCHAR(20) NOT NULL DEFAULT 'PROGRAMADO', -- PROGRAMADO, ACTIVO, LECTURAS_CERRADAS, CERRADO
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(tenant_id, ciclo_id, numero_periodo)
);

CREATE TABLE IF NOT EXISTS liquidaciones (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  nombre VARCHAR(150) NOT NULL,
  descripcion TEXT,
  tipo_uso VARCHAR(40) NOT NULL DEFAULT 'RESIDENCIAL',
  activa BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(tenant_id, nombre)
);

CREATE TABLE IF NOT EXISTS conceptos (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  codigo VARCHAR(40) NOT NULL,
  nombre VARCHAR(150) NOT NULL,
  servicio VARCHAR(30) NOT NULL DEFAULT 'ACUEDUCTO', -- ACUEDUCTO, ALCANTARILLADO, ASEO, MULTA, FINANCIACION, OTRO
  tipo_calculo VARCHAR(30) NOT NULL DEFAULT 'FIJO', -- FIJO, CONSUMO_TRAMOS, PORCENTAJE_ACUEDUCTO, MANUAL
  operacion VARCHAR(20) NOT NULL DEFAULT 'SUMA', -- SUMA, INFORMATIVO, DESCUENTO
  usa_estrato BOOLEAN NOT NULL DEFAULT FALSE,
  valor_fijo NUMERIC(12,2) NOT NULL DEFAULT 0,
  porcentaje NUMERIC(6,2) NOT NULL DEFAULT 0,
  financiable BOOLEAN NOT NULL DEFAULT TRUE,
  suspende BOOLEAN NOT NULL DEFAULT TRUE,
  obligatorio BOOLEAN NOT NULL DEFAULT TRUE,
  cuenta_puc_ingreso VARCHAR(20) DEFAULT '414505',
  cuenta_puc_cxc VARCHAR(20) DEFAULT '130505',
  orden_impresion INTEGER NOT NULL DEFAULT 10,
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(tenant_id, codigo)
);

CREATE TABLE IF NOT EXISTS concepto_rangos (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  concepto_id INTEGER NOT NULL REFERENCES conceptos(id) ON DELETE CASCADE,
  estrato INTEGER, -- NULL aplica para todos los estratos
  rango_desde NUMERIC(12,2) NOT NULL DEFAULT 0,
  rango_hasta NUMERIC(12,2) NOT NULL DEFAULT 999999,
  valor_unitario NUMERIC(12,2) NOT NULL DEFAULT 0,
  valor_fijo NUMERIC(12,2) NOT NULL DEFAULT 0,
  etiqueta VARCHAR(100)
);

CREATE TABLE IF NOT EXISTS liquidacion_conceptos (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  liquidacion_id INTEGER NOT NULL REFERENCES liquidaciones(id) ON DELETE CASCADE,
  concepto_id INTEGER NOT NULL REFERENCES conceptos(id) ON DELETE CASCADE,
  orden INTEGER NOT NULL DEFAULT 1,
  obligatorio BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE(liquidacion_id, concepto_id)
);

CREATE TABLE IF NOT EXISTS suscripciones (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  codigo_suscripcion INTEGER NOT NULL, -- Consecutivo visible por acueducto (1, 2, 3...)
  tercero_id INTEGER NOT NULL REFERENCES terceros(id) ON DELETE RESTRICT,
  propiedad_id INTEGER NOT NULL REFERENCES propiedades(id) ON DELETE RESTRICT,
  ciclo_id INTEGER NOT NULL REFERENCES ciclos(id) ON DELETE RESTRICT,
  liquidacion_id INTEGER NOT NULL REFERENCES liquidaciones(id) ON DELETE RESTRICT,
  tipo_suscripcion VARCHAR(40) NOT NULL DEFAULT 'ACUEDUCTO',
  tipo_uso VARCHAR(40) NOT NULL DEFAULT 'RESIDENCIAL', -- RESIDENCIAL, COMERCIAL, INDUSTRIAL, OFICIAL, RURAL
  estado VARCHAR(20) NOT NULL DEFAULT 'ACTIVA', -- ACTIVA, SUSPENDIDA, CORTADA, INACTIVA
  factor_correccion NUMERIC(8,2) NOT NULL DEFAULT 1,
  fecha_inicio DATE NOT NULL DEFAULT CURRENT_DATE,
  fecha_fin DATE,
  observaciones TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(tenant_id, codigo_suscripcion)
);

CREATE TABLE IF NOT EXISTS rutas (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  ciclo_id INTEGER NOT NULL REFERENCES ciclos(id) ON DELETE CASCADE,
  nombre VARCHAR(120) NOT NULL,
  operador_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  activa BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(tenant_id, nombre)
);

CREATE TABLE IF NOT EXISTS ruta_detalle (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  ruta_id INTEGER NOT NULL REFERENCES rutas(id) ON DELETE CASCADE,
  suscripcion_id INTEGER NOT NULL REFERENCES suscripciones(id) ON DELETE CASCADE,
  orden INTEGER NOT NULL DEFAULT 1,
  UNIQUE(ruta_id, suscripcion_id)
);

CREATE TABLE IF NOT EXISTS suscripcion_cargos (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  suscripcion_id INTEGER NOT NULL REFERENCES suscripciones(id) ON DELETE CASCADE,
  concepto_id INTEGER REFERENCES conceptos(id) ON DELETE SET NULL,
  periodo_id INTEGER REFERENCES periodos(id) ON DELETE SET NULL,
  descripcion VARCHAR(200) NOT NULL,
  valor NUMERIC(12,2) NOT NULL,
  tipo VARCHAR(30) NOT NULL DEFAULT 'CARGO', -- CARGO, MULTA, LIMPIEZA_MEDIDOR, CUOTA_ACUERDO, SALDO_FAVOR, CAMBIO_MEDIDOR
  estado VARCHAR(20) NOT NULL DEFAULT 'PENDIENTE', -- PENDIENTE, FACTURADO, EXONERADO, ANULADO
  observaciones TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS lecturas (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  suscripcion_id INTEGER NOT NULL REFERENCES suscripciones(id) ON DELETE CASCADE,
  propiedad_id INTEGER NOT NULL REFERENCES propiedades(id) ON DELETE CASCADE,
  ciclo_id INTEGER NOT NULL REFERENCES ciclos(id) ON DELETE CASCADE,
  periodo_id INTEGER NOT NULL REFERENCES periodos(id) ON DELETE CASCADE,
  numero_medidor VARCHAR(60),
  lectura_anterior NUMERIC(12,2) NOT NULL DEFAULT 0,
  lectura_actual NUMERIC(12,2) NOT NULL DEFAULT 0,
  consumo NUMERIC(12,2) NOT NULL DEFAULT 0,
  consumo_medidor_anterior NUMERIC(12,2) NOT NULL DEFAULT 0,
  promedio_consumo NUMERIC(12,2) NOT NULL DEFAULT 0,
  desviacion NUMERIC(8,2) NOT NULL DEFAULT 0,
  factor_correccion NUMERIC(8,2) NOT NULL DEFAULT 1,
  novedad VARCHAR(100),
  limpieza_medidor BOOLEAN NOT NULL DEFAULT FALSE,
  realizada BOOLEAN NOT NULL DEFAULT FALSE,
  origen VARCHAR(20) NOT NULL DEFAULT 'WEB', -- WEB, APP_MOVIL, IOT
  operador_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  fecha_lectura TIMESTAMPTZ,
  latitud NUMERIC(10,7),
  longitud NUMERIC(10,7),
  precision_gps NUMERIC(8,2),
  estado VARCHAR(20) NOT NULL DEFAULT 'ACTIVA', -- ACTIVA, FACTURADA, CERRADA, ANULADA
  observaciones TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS facturas (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  numero_factura BIGINT NOT NULL,
  suscripcion_id INTEGER NOT NULL REFERENCES suscripciones(id) ON DELETE RESTRICT,
  tercero_id INTEGER NOT NULL REFERENCES terceros(id) ON DELETE RESTRICT,
  ciclo_id INTEGER NOT NULL REFERENCES ciclos(id) ON DELETE RESTRICT,
  periodo_id INTEGER NOT NULL REFERENCES periodos(id) ON DELETE RESTRICT,
  liquidacion_id INTEGER REFERENCES liquidaciones(id) ON DELETE SET NULL,
  lectura_id INTEGER REFERENCES lecturas(id) ON DELETE SET NULL,
  fecha_emision DATE NOT NULL DEFAULT CURRENT_DATE,
  fecha_vencimiento DATE NOT NULL,
  fecha_suspension DATE,
  lectura_anterior NUMERIC(12,2) DEFAULT 0,
  lectura_actual NUMERIC(12,2) DEFAULT 0,
  consumo NUMERIC(12,2) DEFAULT 0,
  consumo_promedio NUMERIC(12,2) DEFAULT 0,
  saldo_anterior NUMERIC(12,2) NOT NULL DEFAULT 0,
  valor_periodo NUMERIC(12,2) NOT NULL DEFAULT 0,
  valor_inicial NUMERIC(12,2) NOT NULL DEFAULT 0,
  valor_notas NUMERIC(12,2) NOT NULL DEFAULT 0,
  valor_actual NUMERIC(12,2) NOT NULL DEFAULT 0,
  valor_pagado NUMERIC(12,2) NOT NULL DEFAULT 0,
  saldo NUMERIC(12,2) NOT NULL DEFAULT 0,
  estado VARCHAR(20) NOT NULL DEFAULT 'BORRADOR', -- BORRADOR, EMITIDA, PARCIAL, PAGADA, VENCIDA, ANULADA
  codigo_barras VARCHAR(120),
  mensaje_notificacion TEXT,
  origen VARCHAR(20) NOT NULL DEFAULT 'WEB', -- WEB, APP_MOVIL, AUTO_IOT
  impresa_en_sitio BOOLEAN NOT NULL DEFAULT FALSE,
  notificada_email BOOLEAN NOT NULL DEFAULT FALSE,
  notificada_whatsapp BOOLEAN NOT NULL DEFAULT FALSE,
  version_registro INTEGER NOT NULL DEFAULT 1,
  usuario_id INTEGER REFERENCES usuarios(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(tenant_id, numero_factura)
);

CREATE TABLE IF NOT EXISTS factura_detalles (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  factura_id INTEGER NOT NULL REFERENCES facturas(id) ON DELETE CASCADE,
  concepto_id INTEGER REFERENCES conceptos(id) ON DELETE SET NULL,
  descripcion VARCHAR(200) NOT NULL,
  servicio VARCHAR(30) NOT NULL DEFAULT 'ACUEDUCTO',
  tipo VARCHAR(20) NOT NULL DEFAULT 'SUMA', -- SUMA, INFORMATIVO, DESCUENTO
  cantidad NUMERIC(12,2) NOT NULL DEFAULT 1,
  valor_unitario NUMERIC(12,2) NOT NULL DEFAULT 0,
  valor_inicial NUMERIC(12,2) NOT NULL DEFAULT 0,
  valor_actual NUMERIC(12,2) NOT NULL DEFAULT 0,
  valor_pagado NUMERIC(12,2) NOT NULL DEFAULT 0,
  saldo NUMERIC(12,2) NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS factura_notificaciones (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  alcance VARCHAR(20) NOT NULL DEFAULT 'TODOS', -- TODOS, SECTOR, SUSCRIPCION
  barrio_id INTEGER REFERENCES barrios(id) ON DELETE CASCADE,
  suscripcion_id INTEGER REFERENCES suscripciones(id) ON DELETE CASCADE,
  mensaje TEXT NOT NULL,
  activa BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS recaudos (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  numero_recibo BIGINT NOT NULL,
  suscripcion_id INTEGER NOT NULL REFERENCES suscripciones(id) ON DELETE RESTRICT,
  factura_id INTEGER REFERENCES facturas(id) ON DELETE SET NULL,
  tercero_id INTEGER NOT NULL REFERENCES terceros(id) ON DELETE RESTRICT,
  fecha_pago TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  valor_pagado NUMERIC(12,2) NOT NULL,
  valor_recibido NUMERIC(12,2) NOT NULL DEFAULT 0,
  valor_cambio NUMERIC(12,2) NOT NULL DEFAULT 0,
  medio_pago VARCHAR(30) NOT NULL DEFAULT 'EFECTIVO', -- EFECTIVO, CONSIGNACION_BANCO, TRANSFERENCIA, PAGO_ELECTRONICO, ARCHIVO_PLANO
  referencia_pago VARCHAR(120),
  estado VARCHAR(20) NOT NULL DEFAULT 'ACTIVO', -- ACTIVO, ANULADO
  motivo_anulacion VARCHAR(120),
  observaciones TEXT,
  usuario_id INTEGER REFERENCES usuarios(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(tenant_id, numero_recibo)
);

CREATE TABLE IF NOT EXISTS recaudo_detalles (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  recaudo_id INTEGER NOT NULL REFERENCES recaudos(id) ON DELETE CASCADE,
  factura_id INTEGER NOT NULL REFERENCES facturas(id) ON DELETE CASCADE,
  valor_aplicado NUMERIC(12,2) NOT NULL
);

CREATE TABLE IF NOT EXISTS comprobantes_pago_portal (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  suscripcion_id INTEGER NOT NULL REFERENCES suscripciones(id) ON DELETE CASCADE,
  factura_id INTEGER REFERENCES facturas(id) ON DELETE SET NULL,
  banco VARCHAR(100),
  referencia VARCHAR(120),
  fecha_consignacion DATE NOT NULL DEFAULT CURRENT_DATE,
  valor_reportado NUMERIC(12,2) NOT NULL,
  archivo_url TEXT,
  estado VARCHAR(20) NOT NULL DEFAULT 'PENDIENTE', -- PENDIENTE, APROBADO, RECHAZADO
  observaciones_usuario TEXT,
  observaciones_admin TEXT,
  revisado_por INTEGER REFERENCES usuarios(id),
  revisado_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS notas (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  tipo VARCHAR(20) NOT NULL DEFAULT 'CREDITO', -- CREDITO (resta), DEBITO (suma)
  factura_id INTEGER NOT NULL REFERENCES facturas(id) ON DELETE RESTRICT,
  suscripcion_id INTEGER NOT NULL REFERENCES suscripciones(id) ON DELETE RESTRICT,
  valor NUMERIC(12,2) NOT NULL,
  motivo VARCHAR(150) NOT NULL,
  observaciones TEXT,
  usuario_id INTEGER REFERENCES usuarios(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS acuerdos_pago (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  numero_acuerdo SERIAL,
  tipo VARCHAR(30) NOT NULL DEFAULT 'FINANCIACION_FACTURA', -- FINANCIACION_FACTURA, VENTA_MEDIDOR, VENTA_ACOMETIDA, OTRO
  suscripcion_id INTEGER NOT NULL REFERENCES suscripciones(id) ON DELETE RESTRICT,
  tercero_id INTEGER NOT NULL REFERENCES terceros(id) ON DELETE RESTRICT,
  factura_id INTEGER REFERENCES facturas(id) ON DELETE SET NULL,
  valor_total NUMERIC(12,2) NOT NULL,
  cuota_inicial NUMERIC(12,2) NOT NULL DEFAULT 0,
  numero_cuotas INTEGER NOT NULL DEFAULT 1,
  cuotas_pagadas INTEGER NOT NULL DEFAULT 0,
  tasa_interes NUMERIC(6,2) NOT NULL DEFAULT 0,
  valor_cuota NUMERIC(12,2) NOT NULL,
  saldo_capital NUMERIC(12,2) NOT NULL,
  estado VARCHAR(20) NOT NULL DEFAULT 'ACTIVO', -- ACTIVO, PAGADO, ANULADO
  observaciones TEXT,
  usuario_id INTEGER REFERENCES usuarios(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS acuerdo_cuotas (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  acuerdo_id INTEGER NOT NULL REFERENCES acuerdos_pago(id) ON DELETE CASCADE,
  numero_cuota INTEGER NOT NULL,
  fecha_vencimiento DATE NOT NULL,
  valor_capital NUMERIC(12,2) NOT NULL,
  valor_interes NUMERIC(12,2) NOT NULL DEFAULT 0,
  valor_total NUMERIC(12,2) NOT NULL,
  estado VARCHAR(20) NOT NULL DEFAULT 'PENDIENTE', -- PENDIENTE, FACTURADA, PAGADA
  factura_id INTEGER REFERENCES facturas(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS reglas_multas (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  nombre VARCHAR(120) NOT NULL,
  dias_despues_vencimiento INTEGER NOT NULL DEFAULT 1,
  valor_multa NUMERIC(12,2) NOT NULL DEFAULT 0,
  porcentaje_multa NUMERIC(6,2) NOT NULL DEFAULT 0,
  reemplaza_regla_id INTEGER REFERENCES reglas_multas(id) ON DELETE SET NULL,
  activa BOOLEAN NOT NULL DEFAULT TRUE,
  ejecucion_automatica BOOLEAN NOT NULL DEFAULT TRUE,
  fecha_inicio DATE,
  fecha_fin DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE reglas_multas ADD COLUMN IF NOT EXISTS fecha_inicio DATE;
ALTER TABLE reglas_multas ADD COLUMN IF NOT EXISTS fecha_fin DATE;

CREATE TABLE IF NOT EXISTS multas_aplicadas (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  regla_multa_id INTEGER REFERENCES reglas_multas(id) ON DELETE SET NULL,
  suscripcion_id INTEGER NOT NULL REFERENCES suscripciones(id) ON DELETE CASCADE,
  factura_origen_id INTEGER REFERENCES facturas(id) ON DELETE SET NULL,
  cargo_id INTEGER REFERENCES suscripcion_cargos(id) ON DELETE SET NULL,
  descripcion VARCHAR(200) NOT NULL,
  valor NUMERIC(12,2) NOT NULL,
  estado VARCHAR(20) NOT NULL DEFAULT 'ACTIVA', -- ACTIVA, FACTURADA, REEMPLAZADA, EXONERADA
  motivo_exoneracion TEXT,
  fecha_aplicacion TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  usuario_id INTEGER REFERENCES usuarios(id)
);

CREATE TABLE IF NOT EXISTS reuniones (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  asunto VARCHAR(200) NOT NULL,
  descripcion TEXT,
  fecha TIMESTAMPTZ NOT NULL,
  responsable VARCHAR(150),
  valor_multa_inasistencia NUMERIC(12,2) NOT NULL DEFAULT 0,
  estado VARCHAR(20) NOT NULL DEFAULT 'PROGRAMADA', -- PROGRAMADA, EN_CURSO, FINALIZADA
  multas_generadas BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS reunion_asistencias (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  reunion_id INTEGER NOT NULL REFERENCES reuniones(id) ON DELETE CASCADE,
  suscripcion_id INTEGER NOT NULL REFERENCES suscripciones(id) ON DELETE CASCADE,
  hora_entrada TIMESTAMPTZ,
  hora_salida TIMESTAMPTZ,
  asistio BOOLEAN NOT NULL DEFAULT FALSE,
  multa_generada BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE(reunion_id, suscripcion_id)
);

CREATE TABLE IF NOT EXISTS cuentas_contables (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  codigo_puc VARCHAR(20) NOT NULL,
  nombre VARCHAR(150) NOT NULL,
  naturaleza VARCHAR(10) NOT NULL DEFAULT 'CREDITO', -- DEBITO, CREDITO
  tipo_movimiento VARCHAR(30) NOT NULL DEFAULT 'FACTURACION', -- FACTURACION, RECAUDO, CAJA, BANCO, NOTA
  UNIQUE(tenant_id, codigo_puc)
);

-- ============================================================================
-- 2B. GESTIÓN DE SOLICITUDES DE SERVICIO / MANTENIMIENTO (PQR Y ÓRDENES)
-- ============================================================================
CREATE TABLE IF NOT EXISTS solicitudes_servicio (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  numero_ticket INTEGER NOT NULL,
  suscripcion_id INTEGER REFERENCES suscripciones(id) ON DELETE SET NULL, -- NULL si es mantenimiento general (ej. tanques/red)
  categoria VARCHAR(40) NOT NULL DEFAULT 'TUBERIA_ROTA', -- TUBERIA_ROTA, CAMBIO_MEDIDOR, MANTENIMIENTO_TANQUE, FUGA_RED, RECONEXION_CORTE, RECLAMO_FACTURA, OTRO
  prioridad VARCHAR(20) NOT NULL DEFAULT 'MEDIA', -- BAJA, MEDIA, ALTA, URGENTE
  titulo VARCHAR(200) NOT NULL,
  descripcion TEXT NOT NULL,
  ubicacion TEXT,
  estado VARCHAR(20) NOT NULL DEFAULT 'ABIERTA', -- ABIERTA, EN_PROCESO, RESUELTA, CERRADA
  asignado_a INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  creado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  fecha_cierre TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(tenant_id, numero_ticket)
);

CREATE TABLE IF NOT EXISTS solicitud_seguimientos (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  solicitud_id INTEGER NOT NULL REFERENCES solicitudes_servicio(id) ON DELETE CASCADE,
  usuario_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  usuario_nombre VARCHAR(150),
  usuario_rol VARCHAR(30),
  comentario TEXT NOT NULL,
  estado_nuevo VARCHAR(20),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 2C. AUDITORÍA GLOBAL (ADMINISTRADA POR SUPERADMINISTRADOR)
-- ============================================================================
CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGSERIAL PRIMARY KEY,
  tenant_id INTEGER REFERENCES tenants(id) ON DELETE SET NULL,
  usuario_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  usuario_nombre VARCHAR(150),
  usuario_rol VARCHAR(30),
  accion VARCHAR(60) NOT NULL,
  entidad VARCHAR(60) NOT NULL,
  entidad_id VARCHAR(60),
  resumen TEXT NOT NULL,
  datos_anteriores JSONB,
  datos_nuevos JSONB,
  ip_address VARCHAR(80),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_tenant_fecha ON audit_logs(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_accion ON audit_logs(accion);
CREATE INDEX IF NOT EXISTS idx_solicitudes_tenant_estado ON solicitudes_servicio(tenant_id, estado);

-- Migraciones incrementales idempotentes (seguro para instalaciones existentes)
ALTER TABLE ciclos ADD COLUMN IF NOT EXISTS dias_lectura INTEGER NOT NULL DEFAULT 15;
ALTER TABLE ciclos ADD COLUMN IF NOT EXISTS dias_gracia_multa INTEGER NOT NULL DEFAULT 1;
ALTER TABLE ciclos ADD COLUMN IF NOT EXISTS cierre_automatico BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE ciclos ADD COLUMN IF NOT EXISTS mensaje_factura TEXT;
ALTER TABLE factura_notificaciones ADD COLUMN IF NOT EXISTS ciclo_id INTEGER REFERENCES ciclos(id) ON DELETE SET NULL;
ALTER TABLE lecturas ADD COLUMN IF NOT EXISTS motivo_ajuste TEXT;

-- ============================================================================
-- 3. ÍNDICES DE RENDIMIENTO MULTITENANT
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_terceros_tenant_doc ON terceros(tenant_id, documento);
CREATE INDEX IF NOT EXISTS idx_propiedades_tenant_med ON propiedades(tenant_id, numero_medidor);
CREATE INDEX IF NOT EXISTS idx_suscripciones_tenant ON suscripciones(tenant_id, estado);
CREATE INDEX IF NOT EXISTS idx_lecturas_tenant_periodo ON lecturas(tenant_id, periodo_id, estado);
CREATE INDEX IF NOT EXISTS idx_facturas_tenant_periodo ON facturas(tenant_id, periodo_id, estado);
CREATE INDEX IF NOT EXISTS idx_facturas_tenant_sus ON facturas(tenant_id, suscripcion_id, saldo);
CREATE INDEX IF NOT EXISTS idx_recaudos_tenant_fecha ON recaudos(tenant_id, fecha_pago);
CREATE INDEX IF NOT EXISTS idx_ruta_detalle_orden ON ruta_detalle(ruta_id, orden);
CREATE INDEX IF NOT EXISTS idx_factura_detalles_factura ON factura_detalles(factura_id);
CREATE INDEX IF NOT EXISTS idx_recaudo_detalles_recaudo ON recaudo_detalles(recaudo_id);
CREATE INDEX IF NOT EXISTS idx_recaudo_detalles_factura ON recaudo_detalles(factura_id);
CREATE INDEX IF NOT EXISTS idx_lecturas_tenant_sus_per ON lecturas(tenant_id, suscripcion_id, periodo_id);
CREATE INDEX IF NOT EXISTS idx_facturas_tenant_sus_per ON facturas(tenant_id, suscripcion_id, periodo_id);
CREATE INDEX IF NOT EXISTS idx_recaudos_tenant_fecha_desc ON recaudos(tenant_id, fecha_pago DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_suscripcion_cargos_sus_est ON suscripcion_cargos(tenant_id, suscripcion_id, estado);
CREATE INDEX IF NOT EXISTS idx_recaudos_factura ON recaudos(factura_id);
CREATE INDEX IF NOT EXISTS idx_recaudos_suscripcion ON recaudos(suscripcion_id);
CREATE INDEX IF NOT EXISTS idx_facturas_lectura ON facturas(lectura_id);
CREATE INDEX IF NOT EXISTS idx_suscripciones_tercero ON suscripciones(tercero_id);
CREATE INDEX IF NOT EXISTS idx_suscripciones_propiedad ON suscripciones(propiedad_id);
CREATE INDEX IF NOT EXISTS idx_propiedades_propietario ON propiedades(propietario_id);

-- ============================================================================
-- 4. FUNCIONES PL/PGSQL CORE (MEJORADAS DE porro_appfuture)
-- ============================================================================

-- Recalcula valor_actual, valor_pagado, saldo y estado de una factura
CREATE OR REPLACE FUNCTION actualizar_saldos_factura(p_factura_id INTEGER)
RETURNS VOID AS $$
DECLARE
  v_valor_inicial NUMERIC(12,2);
  v_notas NUMERIC(12,2);
  v_pagado NUMERIC(12,2);
  v_actual NUMERIC(12,2);
  v_saldo NUMERIC(12,2);
  v_estado VARCHAR(20);
  v_estado_actual VARCHAR(20);
  v_vencimiento DATE;
BEGIN
  SELECT valor_inicial, estado, fecha_vencimiento
  INTO v_valor_inicial, v_estado_actual, v_vencimiento
  FROM facturas WHERE id = p_factura_id;

  IF NOT FOUND OR v_estado_actual = 'ANULADA' THEN
    RETURN;
  END IF;

  SELECT COALESCE(SUM(CASE WHEN tipo = 'DEBITO' THEN valor ELSE -valor END), 0)
  INTO v_notas
  FROM notas WHERE factura_id = p_factura_id;

  SELECT COALESCE(SUM(rd.valor_aplicado), 0)
  INTO v_pagado
  FROM recaudo_detalles rd
  INNER JOIN recaudos r ON r.id = rd.recaudo_id
  WHERE rd.factura_id = p_factura_id AND r.estado = 'ACTIVO';

  v_actual := GREATEST(0, v_valor_inicial + v_notas);
  v_saldo := GREATEST(0, v_actual - v_pagado);

  IF v_estado_actual = 'BORRADOR' THEN
    v_estado := 'BORRADOR';
  ELSIF v_saldo <= 0 AND v_actual > 0 THEN
    v_estado := 'PAGADA';
  ELSIF v_pagado > 0 AND v_saldo > 0 THEN
    v_estado := 'PARCIAL';
  ELSIF v_vencimiento < CURRENT_DATE AND v_saldo > 0 THEN
    v_estado := 'VENCIDA';
  ELSE
    v_estado := 'EMITIDA';
  END IF;

  UPDATE facturas
  SET valor_notas = v_notas,
      valor_actual = v_actual,
      valor_pagado = v_pagado,
      saldo = v_saldo,
      estado = v_estado,
      version_registro = version_registro + 1,
      updated_at = NOW()
  WHERE id = p_factura_id;
END;
$$ LANGUAGE plpgsql;

-- Cierra las lecturas del período activo de un ciclo y abre las lecturas del siguiente período
CREATE OR REPLACE FUNCTION cerrar_lecturas_ciclo(p_tenant_id INTEGER, p_ciclo_id INTEGER, p_usuario_id INTEGER)
RETURNS TABLE(lecturas_cerradas INTEGER, lecturas_creadas INTEGER, nuevo_periodo_id INTEGER) AS $$
DECLARE
  v_periodo_actual RECORD;
  v_periodo_siguiente RECORD;
  v_cerradas INTEGER := 0;
  v_creadas INTEGER := 0;
  v_sus RECORD;
  v_lec_anterior NUMERIC(12,2);
  v_promedio NUMERIC(12,2);
BEGIN
  SELECT * INTO v_periodo_actual
  FROM periodos
  WHERE tenant_id = p_tenant_id AND ciclo_id = p_ciclo_id AND estado = 'ACTIVO'
  ORDER BY numero_periodo DESC LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No existe un período activo para este ciclo';
  END IF;

  SELECT * INTO v_periodo_siguiente
  FROM periodos
  WHERE tenant_id = p_tenant_id AND ciclo_id = p_ciclo_id AND numero_periodo > v_periodo_actual.numero_periodo
  ORDER BY numero_periodo ASC LIMIT 1;

  -- Si no existe período siguiente programado, lo crea automáticamente según frecuencia del ciclo
  IF NOT FOUND THEN
    INSERT INTO periodos (
      tenant_id, ciclo_id, numero_periodo, nombre,
      fecha_inicial, fecha_final, fecha_vencimiento, fecha_suspension, estado
    )
    SELECT
      p_tenant_id, p_ciclo_id, v_periodo_actual.numero_periodo + 1,
      'Período ' || (v_periodo_actual.numero_periodo + 1),
      (v_periodo_actual.fecha_final + INTERVAL '1 day')::date,
      ((v_periodo_actual.fecha_final + INTERVAL '1 day') + (c.frecuencia_meses || ' months')::interval - INTERVAL '1 day')::date,
      (((v_periodo_actual.fecha_final + INTERVAL '1 day') + (c.frecuencia_meses || ' months')::interval - INTERVAL '1 day') + (c.dias_vencimiento || ' days')::interval)::date,
      (((v_periodo_actual.fecha_final + INTERVAL '1 day') + (c.frecuencia_meses || ' months')::interval - INTERVAL '1 day') + (c.dias_suspension || ' days')::interval)::date,
      'PROGRAMADO'
    FROM ciclos c WHERE c.id = p_ciclo_id
    RETURNING * INTO v_periodo_siguiente;
  END IF;

  -- Cerrar lecturas activas/facturadas del período actual
  UPDATE lecturas
  SET estado = 'CERRADA', updated_at = NOW()
  WHERE tenant_id = p_tenant_id AND periodo_id = v_periodo_actual.id AND estado IN ('ACTIVA', 'FACTURADA');
  GET DIAGNOSTICS v_cerradas = ROW_COUNT;

  -- Actualizar estado del período actual a LECTURAS_CERRADAS
  UPDATE periodos SET estado = 'LECTURAS_CERRADAS', updated_at = NOW() WHERE id = v_periodo_actual.id;

  -- Crear lecturas iniciales para cada suscripción activa en el siguiente período
  FOR v_sus IN
    SELECT s.id AS suscripcion_id, s.propiedad_id, s.factor_correccion, p.numero_medidor
    FROM suscripciones s
    INNER JOIN propiedades p ON p.id = s.propiedad_id
    WHERE s.tenant_id = p_tenant_id AND s.ciclo_id = p_ciclo_id AND s.estado = 'ACTIVA'
  LOOP
    SELECT COALESCE(l.lectura_actual, 0) INTO v_lec_anterior
    FROM lecturas l
    WHERE l.suscripcion_id = v_sus.suscripcion_id AND l.periodo_id = v_periodo_actual.id AND l.estado <> 'ANULADA'
    ORDER BY l.id DESC LIMIT 1;

    v_lec_anterior := COALESCE(v_lec_anterior, 0);

    SELECT COALESCE(ROUND(AVG(l.consumo)::numeric, 2), 0) INTO v_promedio
    FROM lecturas l
    WHERE l.suscripcion_id = v_sus.suscripcion_id
      AND l.estado IN ('CERRADA', 'FACTURADA')
      AND l.fecha_lectura >= NOW() - INTERVAL '12 months';

    INSERT INTO lecturas (
      tenant_id, suscripcion_id, propiedad_id, ciclo_id, periodo_id,
      numero_medidor, lectura_anterior, lectura_actual, consumo,
      promedio_consumo, factor_correccion, realizada, estado, operador_id
    ) VALUES (
      p_tenant_id, v_sus.suscripcion_id, v_sus.propiedad_id, p_ciclo_id, v_periodo_siguiente.id,
      v_sus.numero_medidor, v_lec_anterior, 0, 0,
      v_promedio, v_sus.factor_correccion, FALSE, 'ACTIVA', p_usuario_id
    );
    v_creadas := v_creadas + 1;
  END LOOP;

  RETURN QUERY SELECT v_cerradas, v_creadas, v_periodo_siguiente.id;
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- 5. ROW-LEVEL SECURITY (RLS) PARA AISLAMIENTO MULTITENANT
-- ============================================================================
DO $$
DECLARE
  t TEXT;
  tenant_tables TEXT[] := ARRAY[
    'barrios','terceros','propiedades','propiedad_historial','ciclos','periodos',
    'liquidaciones','conceptos','concepto_rangos','liquidacion_conceptos',
    'suscripciones','rutas','ruta_detalle','suscripcion_cargos','lecturas',
    'facturas','factura_detalles','factura_notificaciones','recaudos',
    'recaudo_detalles','comprobantes_pago_portal','notas','acuerdos_pago',
    'acuerdo_cuotas','reglas_multas','multas_aplicadas','reuniones',
    'reunion_asistencias','cuentas_contables','solicitudes_servicio','solicitud_seguimientos'
  ];
BEGIN
  FOREACH t IN ARRAY tenant_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY;', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_%I ON %I;', t, t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation_%I ON %I USING (
        current_setting(''app.is_superadmin'', true) = ''true''
        OR tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::integer
      );', t, t
    );
  END LOOP;
END $$;
