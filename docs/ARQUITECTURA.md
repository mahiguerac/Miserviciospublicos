# Arquitectura Técnica — MiServiciosPúblicos v2.0

## 1. Visión General
La plataforma sigue una arquitectura monolítica modular **Full-Stack** optimizada para ejecutarse en un único proceso Node.js (ideal para **cPanel Phusion Passenger** o VPS), sirviendo simultáneamente la API REST (`/api/*`), archivos subidos (`/uploads/*`) y la SPA compilada de React (`client/dist/`).

```
[Navegador Web / Portal Público / App Móvil Android / Medidores IoT]
                          │
                    HTTPS / HTTP
                          │
            [Express.js (server/app.js)]
     ┌────────────────────┼────────────────────┐
     │                    │                    │
[Auth & RBAC]     [Motores de Negocio]   [Rutas API REST]
  JWT + Roles     - billingEngine.js     - /api/auth
  X-Tenant-Id     - finesEngine.js       - /api/superadmin
                  - pdfInvoice.js        - /api/dashboard
                  - backupService.js     - /api/core
                  - auditService.js      - /api/op
                                         - /api/solicitudes
                                         - /api/portal
                                         - /api/mobile
                          │
                 [pg Pool + RLS Helpers]
                  withTenant / withSuperAdmin
                          │
              [PostgreSQL (Multitenant RLS)]
```

## 2. Aislamiento Multitenant (PostgreSQL RLS)
Todas las 31 tablas operativas incluyen la columna `tenant_id` con llave foránea a `tenants(id)` y políticas **Row-Level Security (RLS)** habilitadas:

- `withTenant(tenantId, fn)`: abre una transacción y fija `SET LOCAL app.is_superadmin = 'false'` y `SET LOCAL app.current_tenant_id = '<tenantId>'`. Garantiza a nivel de motor PostgreSQL que ninguna consulta pueda leer o modificar datos de otro acueducto.
- `withSuperAdmin(fn)`: fija `SET LOCAL app.is_superadmin = 'true'` para operaciones globales (consola SaaS, backups, auditoría, portal público y cron de multas).

## 3. Funciones PL/pgSQL Core (`server/db/schema.sql`)
- `actualizar_saldos_factura(p_factura_id)`: recalcula de forma atómica `valor_notas`, `valor_actual`, `valor_pagado`, `saldo` y `estado` (`EMITIDA`, `PARCIAL`, `PAGADA`, `VENCIDA`) cada vez que se aplica o anula un recaudo o una nota crédito/débito.
- `cerrar_lecturas_ciclo(p_tenant_id, p_ciclo_id, p_usuario_id)`: cierra las lecturas del período activo, calcula automáticamente el promedio de consumo de los últimos 12 meses y genera las lecturas base del siguiente período pasando `lectura_actual` a `lectura_anterior`.

## 4. Motor Tarifario (`server/services/billingEngine.js`)
Soporta múltiples modalidades de acueductos en Colombia:
- **Rural sin estratos**: cargo fijo + tramos progresivos de consumo (ej. 0–80 m³, 81–160 m³, 161–320 m³, 321+ m³).
- **Urbano / Multiservicio con estratos (1–6)**: cargo fijo por estrato, consumo normal y suntuario por estrato, **Alcantarillado** (% sobre acueducto o fijo) y **Aseo/Basuras**.
- **Cargos adicionales**: limpieza de medidor en campo, multas por mora, multas por inasistencia a asambleas, cuotas de acuerdos de pago, cobro por cambio de medidor y saldos a favor.
- **Código de barras**: formato local compacto o bancario estándar **GS1-128** según configuración del acueducto.

## 5. Integraciones Preparadas
- **App Móvil Android (Offline-First)**:
  - `GET /api/mobile/sync-down`: descarga en un solo paquete JSON la configuración de impresora (80mm/105mm), período activo, rutas ordenadas, suscripciones con lectura anterior/promedio/saldo y tabla tarifaria completa.
  - `POST /api/mobile/sync-up`: recibe en lote las lecturas tomadas en campo, bandera de limpieza de medidor y facturas emitidas en sitio.
- **Medidores Inteligentes (IoT)**:
  - `POST /api/op/iot/lectura`: autenticado mediante header `X-IOT-API-KEY` único por acueducto; registra lectura y opcionalmente liquida y emite la factura automáticamente.
- **Automatización (Cron)**:
  - `node-cron` diario a las `02:00 AM` ejecuta `ejecutarMultasProgramadas()` aplicando reglas escalonadas con reemplazo automático de nivel.
