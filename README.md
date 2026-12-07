# MiServiciosPúblicos v2.0

Plataforma SaaS **Multitenant** para la gestión integral de acueductos rurales comunales y empresas de servicios públicos urbanas (**Acueducto, Alcantarillado y Aseo**) en Colombia.

Desarrollada sobre **Node.js + Express + PostgreSQL (con aislamiento Row-Level Security)** y **React + Vite + Tailwind CSS + Recharts**, lista para despliegue en **cPanel (Setup Node.js App)** y preparada con API **Offline-First** para aplicación móvil Android e impresoras térmicas Bluetooth (80mm / 105mm) y webhook para medidores inteligentes (IoT).

---

## Características Principales

### Consola Superadministrador (SaaS)
- **Panel Global**: KPIs de acueductos activos, MRR mensual, cartera SaaS pendiente, suscripciones totales y acceso de supervisión a cualquier acueducto.
- **Gestión de Acueductos / Clientes**: creación, edición, activación/suspensión y parametrización individual (estratos sí/no, servicios activos, formato de impresora térmica 80mm/105mm, código de barras local o bancario GS1-128, limpieza de medidor, pasarela electrónica).
- **Facturación de la Plataforma (SaaS)**: generación mensual masiva o individual de cobros por uso de la plataforma y registro de pagos.
- **Administradores y Claves**: creación de usuarios por acueducto, cambio o reseteo automático de contraseñas.
- **Backups Independientes por Acueducto**: exportación completa y aislada por `tenant_id` con historial de respaldos.
- **Auditoría Global**: registro detallado de borrados, anulaciones, cambios de valores/tarifas/claves, cierres de ciclo y modificaciones críticas con comparativa *Antes vs Después* y exportación a Excel.

### Plataforma Operativa por Acueducto
- **Dashboard Gráfico**: accesos rápidos, KPIs financieros, *Facturado vs Recaudado*, *Cartera por Sector/Vereda* y evolución por período.
- **Terceros, Propiedades y Suscripciones**: múltiples suscripciones por propietario, **Cambio de Propietario**, **Cambio de Medidor** (con consumo de cierre y cobro opcional) y **Seguimiento 360°**.
- **Buscadores Inteligentes en Vivo**: búsqueda instantánea en servidor por nombre, apellido, cédula, ID de suscripción, medidor, finca/dirección o código de barras (diseñado para 1.000–2.000+ usuarios).
- **Rutas de Lectura**: organización interactiva del orden de recorrido e inserción de nuevos usuarios.
- **Ciclos y Períodos**: cierre de lecturas automatizado (PL/pgSQL con cálculo de promedio histórico) y cierre definitivo de ciclo.
- **Motor Tarifario Flexible**: conceptos fijos, tramos de consumo (m³), estratificación opcional (1–6), porcentajes (alcantarillado), aseo/basuras y limpieza de medidor.
- **Facturación y PDF**: preliquidación con aprobar/descartar, anulación y reliquidación con ajuste de lectura, notificaciones impresas en facturas y generación PDF (Carta, 80mm y 105mm) con código de barras Code128.
- **Recaudos y Cartera**: caja rápida con lector de código de barras o buscador, anulación con recálculo automático, **carga masiva de pagos bancarios por Excel/CSV**, validación de soportes del portal y reportes exportables a Excel.
- **Acuerdos de Pago / Ventas / Notas Crédito-Débito** y **Multas Programadas Escalonadas** (cron diario + ejecución manual + exoneración).
- **Solicitudes de Servicio y Mantenimiento**: tickets para rupturas de tubería, cambios de medidor, mantenimiento de tanques/bocatoma y fugas, con bitácora de campo compartida entre Gestor, Admin y Recorredor.
- **Reuniones y Asambleas**: control de asistencia con lector de código de barras (entrada/salida) y multa automática por inasistencia.
- **Integración Contable PUC**: exportación de asientos contables (Débito/Crédito) a Excel compatible con Siigo, World Office, Alegra y Helisa.
- **Usuarios y Perfiles (RBAC)**: Administrador Global (`TENANT_ADMIN`), Gestor (`GESTOR`) y Recorredor (`RECORREDOR`).
- **Portal Público de Suscriptores (`/portal`)**: consulta validada con acueducto + documento + ID de suscripción, descarga de copia PDF, enlace a pasarela electrónica y subida de soportes de consignación bancaria.

---

## Documentación del Proyecto

- [Arquitectura Técnica y Base de Datos](docs/ARQUITECTURA.md)
- [Manual de Perfiles, Permisos y Módulos](docs/MANUAL_PERFILES_Y_MODULOS.md)
- [Guía de Despliegue en cPanel (Node.js + PostgreSQL)](docs/DESPLIEGUE_CPANEL.md)

---

## Instalación y Ejecución Local

### Requisitos
- Node.js 20+ (probado en Node 22/24)
- PostgreSQL 12+ (probado en PostgreSQL 18)

### Pasos
1. Clonar el repositorio e instalar dependencias:
   ```bash
   npm run install:all
   ```
2. Copiar `.env.example` a `.env` y configurar las credenciales de PostgreSQL local:
   ```bash
   cp .env.example .env
   ```
3. Crear la base de datos en PostgreSQL (`CREATE DATABASE miserviciospublicos;`) y ejecutar migración + datos semilla:
   ```bash
   npm run db:setup
   ```
4. Compilar el frontend e iniciar el servidor:
   ```bash
   npm run build
   npm start
   ```
5. Abrir en el navegador:
   - Panel Administrativo: `http://localhost:4120/login`
   - Portal Suscriptores: `http://localhost:4120/portal`

### Credenciales de Prueba (Seed)
| Perfil | Usuario | Contraseña |
| :--- | :--- | :--- |
| Superadministrador | `superadmin` | `SuperAdmin2026*` |
| Admin Acueducto Rural (San Jorge) | `admin_sanjorge` | `Admin2026*` |
| Recorredor San Jorge | `lector_sanjorge` | `Lector2026*` |
| Admin Multiservicio (Río Frío) | `admin_riofrio` | `Admin2026*` |
