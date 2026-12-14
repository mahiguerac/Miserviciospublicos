# MiServicios Móvil (Android Offline + Impresión Bluetooth)

Aplicación móvil Android para recorredores de acueductos desarrollada con **React + Capacitor + SQLite (`sql.js`) + Plugin Nativo Bluetooth SPP (`BluetoothPrinterPlugin.java`)**.

## Funcionalidades
- **Login contra plataforma web** (`https://miserviciospublicos.mash86.com` o `http://localhost:4120`).
- **Base de datos SQLite local offline**: descarga rutas, suscriptores, lecturas anteriores, promedios, saldos, tarifas, configuración de impresora (80mm / 105mm), código QR de pago y bandera condicional de `limpieza_medidor`.
- **Facturación en sitio sin internet**: calcula exactamente igual que el servidor y oculta automáticamente al usuario de la lista de pendientes apenas se genera su factura.
- **Reimpresión**: pestaña dedicada para consultar y volver a imprimir cualquier factura generada.
- **Impresión Bluetooth**:
  - **80mm Genérica (ESC/POS)** con código de barras Code128 y **código QR nativo (`GS ( k`)**.
  - **105mm Zebra (ZPL)** con código de barras `^BC` y **código QR `^BQN`**.
- **Sensor automático de red**: detecta cuando vuelve el internet y sube las lecturas/facturas pendientes a `POST /api/mobile/sync-up`, además de permitir actualizar cambios hechos en oficina (`GET /api/mobile/sync-down`).

## Cómo compilar el APK Android
1. Abrir `mobile/android/` en **Android Studio** (incluye JDK 17+ integrado) o tener **JDK 17+** instalado en el equipo.
2. En **Android Studio**: menú **Build → Build Bundle(s) / APK(s) → Build APK(s)** (o en terminal: `cd mobile/android && ./gradlew assembleDebug`).
3. El APK generado queda en `mobile/android/app/build/outputs/apk/debug/app-debug.apk`.
4. Para probar rápidamente en navegador web (simulador móvil con vista previa de tirilla térmica y QR):
   ```bash
   npm --prefix mobile run dev
   ```
