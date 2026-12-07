# Manual de Perfiles, Permisos y Módulos

## 1. Perfiles de Usuario (RBAC)

| Capacidad / Módulo | Superadmin | Admin Global (`TENANT_ADMIN`) | Gestor (`GESTOR`) | Recorredor (`RECORREDOR`) |
| :--- | :---: | :---: | :---: | :---: |
| Consola SaaS (Acueductos, Facturación SaaS, Backups) | Sí | No | No | No |
| Auditoría Global (ver y exportar logs) | Sí | No | No | No |
| Gestionar usuarios del acueducto y resetear claves | Sí | Sí | No | No |
| Parametrizar reglas del acueducto | Sí | Sí | No | No |
| Crear ciclos/conceptos y cerrar lecturas/ciclos | Sí | Sí | No | No |
| Anular/reliquidar facturas y descartar borradores | Sí | Sí | No | No |
| Anular recaudos, aplicar notas, exonerar multas | Sí | Sí | No | No |
| Terceros, propiedades, medidores y suscripciones | Sí | Sí | Sí | No |
| Cambio de propietario, medidor y estrato | Sí | Sí | Sí | No |
| Actualizar valores de tarifas existentes | Sí | Sí | Sí | No |
| Caja recaudos, carga Excel bancos, soportes portal | Sí | Sí | Sí | No |
| Reportes Excel, acuerdos de pago y asambleas | Sí | Sí | Sí | No |
| Rutas y lecturas | Sí | Sí | Sí | Sí |
| Solicitudes de servicio (crear y agregar avances) | Sí | Sí | Sí | Sí |
| App Móvil Offline (descargar ruta / subir lecturas) | Sí | Sí | Sí | Sí |

## 2. Flujo Operativo Típico de un Período
1. **Actualización de novedades**: cambios de propietario, cambios de medidor, inserción de nuevos suscriptores en rutas y ajuste de tarifas si aplica.
2. **Toma de lecturas**: desde la App Móvil offline (recorredores), manualmente en `/lecturas` o automáticamente vía IoT.
3. **Preliquidación y revisión**: en `/facturas` ejecutar *Preliquidar Período Activo*, revisar borradores y hacer clic en *Aprobar Resultados*.
4. **Correcciones**: si un recorredor digitó mal una lectura, el Administrador puede usar *Reliquidar* en `/facturas` para anular la factura errónea, ajustar lectura anterior/actual y emitir la factura corregida.
5. **Recaudo y cartera**: cobro en oficina en `/recaudos` (por código de barras, ID suscripción, nombre, cédula o medidor), carga masiva Excel de consignaciones bancarias y aprobación de soportes enviados por los usuarios en `/portal`.
6. **Multas y cierre**: ejecución automática/manual de multas por mora, exoneración de casos justificados y finalmente *Cerrar Lecturas* / *Cerrar Ciclo* en `/ciclos`.

## 3. Auditoría
Todas las operaciones sensibles quedan registradas automáticamente en `audit_logs` con fecha/hora, acueducto, usuario, perfil, IP, resumen y valores JSON anteriores/nuevos, consultables únicamente por el **Superadministrador** en `/superadmin/auditoria`.
