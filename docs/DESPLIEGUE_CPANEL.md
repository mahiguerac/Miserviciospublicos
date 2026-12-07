# Guía de Despliegue en cPanel (Node.js + PostgreSQL)

## 1. Preparar la Base de Datos en cPanel
1. Entra a cPanel → **Bases de datos PostgreSQL**.
2. Crea la base de datos y el usuario PostgreSQL (recuerda que cPanel antepone el prefijo de tu cuenta, ej. `cuenta_miservicios` y `cuenta_usuario`).
3. En la sección **Agregar usuario a la base de datos**, vincula el usuario a la base de datos con todos los privilegios.

## 2. Compilar Frontend y Subir Archivos
En tu equipo local:
```bash
npm run install:all
npm run build
```
Sube al directorio raíz de la aplicación en cPanel (sin `node_modules`):
- `package.json` y `package-lock.json`
- `passenger.cjs` (puente CommonJS → ESM requerido por Phusion Passenger en cPanel)
- `server/`
- `client/dist/` (frontend ya compilado para no consumir RAM en cPanel)
- `uploads/` (carpeta vacía con permisos de escritura)

## 3. Configurar `.env` en Producción
Crea `.env` en la raíz de la aplicación en cPanel tomando como base `.env.example`:
```env
NODE_ENV=production
PORT=3000
APP_URL=https://tu-dominio.com
CLIENT_URL=https://tu-dominio.com

# En Node.js 22+ en cPanel usar 127.0.0.1 o /var/run/postgresql según pg_hba.conf
DB_HOST=127.0.0.1
DB_PORT=5432
DB_NAME=tu_prefijo_miservicios
DB_USER=tu_prefijo_usuario
DB_PASSWORD=tu_clave_segura
DB_SSL=false

JWT_SECRET=genera_una_clave_aleatoria_de_64_caracteres
JWT_EXPIRES_IN=12h
```
> **Nota sobre `pg_hba.conf` en cPanel**: si PostgreSQL rechaza `localhost` (IPv6 `::1`), usa `DB_HOST=127.0.0.1`. Si exige SSL interno, usa `DB_SSL=true`. Si solo permite socket local, usa `DB_HOST=/var/run/postgresql` con `DB_SSL=false`.

## 4. Crear la Aplicación en Setup Node.js App
1. **Node.js version**: 20.x o 22.x.
2. **Application mode**: `Production`.
3. **Application root**: ruta de tu carpeta en `/home/<usuario>/...`.
4. **Application URL**: tu dominio o subdominio.
5. **Application startup file**: `passenger.cjs`.
6. Haz clic en **Create** → **Run NPM Install**.

## 5. Inicializar / Actualizar Base de Datos
En **Setup Node.js App** → **Run JS script**:
- **Primera instalación**: ejecuta `db:setup` (crea tablas + superadmin + 2 acueductos de prueba) o `db:migrate` (solo tablas).
- **Actualizaciones futuras**: sube el paquete sin `.env`, ejecuta `db:migrate` (idempotente, no borra datos) y haz clic en **RESTART**.
