import React, { useState, useEffect, useMemo } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  Droplets, HelpCircle, Search, Smartphone, Download, Settings, Users,
  Gauge, FileText, Wallet, CalendarCheck, Calculator, Globe, Sparkles,
  Wrench, ChevronDown, ChevronRight, CheckCircle2, ArrowLeft, QrCode,
  AlertTriangle, ShieldCheck, Mail, Lock
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiDownload } from '../api/client';

const HELP_SECTIONS = [
  {
    id: 'inicio-rapido',
    title: 'Inicio Rápido y Flujo Completo',
    icon: CheckCircle2,
    badge: 'Esencial',
    summary: 'Paso a paso desde que creas el acueducto hasta que cierras el período de facturación.',
    items: [
      {
        q: '1. ¿En qué orden debo configurar un acueducto nuevo?',
        tags: ['inicio', 'pasos', 'nuevo', 'acueducto', 'orden', 'flujo'],
        a: 'Sigue estos 7 pasos en orden para operar sin contratiempos:',
        steps: [
          'Configuración > Acueducto y Logo: verifica NIT, dirección, teléfono, servicios activos (Acueducto, Alcantarillado, Aseo) y sube el logo.',
          'Configuración > Factura, QR y Mensajes: configura cuentas bancarias, texto de la factura, tipo de impresora (80mm / 105mm) y sube tu código QR de pago (ej. Bancolombia Bre-B o Bold) usando el Recortador HD.',
          'Configuración > Estratos y Tarifas: activa estratos si aplica y revisa/ajusta los Conceptos (Tarifa Básica, Consumo por Tramos, Limpieza Medidor) y las Liquidaciones (planes tarifarios).',
          'Configuración > Ciclos, Períodos y Cierres: valida el ciclo (Mensual, Bimensual o Cuatrimestral), fechas de vencimiento/suspensión y verifica que exista 1 Período en estado ACTIVO.',
          'Terceros, Propiedades y Suscripciones: registra los propietarios (Terceros), sus predios y medidores (Propiedades), y crea la Suscripción asignándole ciclo y liquidación.',
          'Lecturas y Facturación (Oficina o App Móvil): toma lecturas del período y genera las facturas en oficina ("Preliquidar Período") o en campo con la App Android e impresora térmica Bluetooth.',
          'Recaudos, Multas y Cierre: registra pagos en Recaudos y Cartera, aplica o exonera multas por mora, y al terminar el período ejecuta "Cerrar Período y Abrir Siguiente".',
        ],
      },
      {
        q: '2. ¿Qué perfiles de usuario existen dentro de cada acueducto?',
        tags: ['roles', 'perfiles', 'permisos', 'usuario', 'admin', 'gestor', 'recorredor', 'caja', 'contador'],
        a: 'Cada acueducto administra su propio equipo desde Configuración > Usuarios y Perfiles:',
        steps: [
          'TENANT_ADMIN (Administrador del Acueducto): acceso total a configuración, usuarios, tarifas, borrado/reliquidación de facturas, eliminación de multas y cierres.',
          'GESTOR: crea terceros, propiedades y suscripciones; actualiza estratos, propietarios y medidores; registra pagos, acuerdos, tarifas, corrección de lecturas y gestión de solicitudes de servicio.',
          'RECORREDOR: ingresa a Lecturas y Medición, usa la App Móvil Android en campo para tomar lecturas e imprimir facturas en sitio, y reporta/actualiza solicitudes técnicas.',
          'OPERADOR_CAJA: atiende recaudos, consulta suscripciones y emite copias de facturas.',
          'CONTADOR: consulta y exporta reportes de Contabilidad PUC.',
        ],
      },
      {
        q: '3. ¿Por qué se cierra la sesión por inactividad y por qué pide cambio de contraseña cada 30 días?',
        tags: ['timeout', 'inactividad', '30 minutos', '30 dias', 'clave', 'contraseña', 'correo', 'otp', 'sesion', 'seguridad', 'movil'],
        a: 'La plataforma combina dos medidas de seguridad administrativa (que NO interrumpen el trabajo en campo de la App Móvil Android):',
        steps: [
          'Cierre por inactividad (30 minutos en web): si no hay actividad en el navegador durante 30 minutos, aparece un aviso de 2 minutos para pulsar "Seguir conectado" antes de cerrar la sesión. La App Móvil Android mantiene sesión continua sin este timeout.',
          'Cambio de contraseña cada 30 días con validación por correo: al cumplirse 30 días desde el último cambio, la plataforma web solicita actualizar la contraseña enviando un código de 6 dígitos al correo registrado del usuario (administrado desde Superadmin > Correo SMTP y Seguridad).',
          'Ver y guardar contraseña: en el Login puedes usar el icono del ojo para validar tu contraseña al escribirla y permitir que el navegador la guarde de forma segura.',
        ],
      },
    ],
  },
  {
    id: 'movil',
    title: 'App Móvil Android (APK) e Impresora Térmica',
    icon: Smartphone,
    badge: 'Campo Offline',
    summary: 'Descarga del APK, instalación, descarga de rutas, lectura sin internet, impresión Bluetooth con QR y sincronización.',
    items: [
      {
        q: '¿Cómo descargar e instalar la App Android (.APK)?',
        tags: ['apk', 'android', 'instalar', 'descargar', 'celular', 'movil'],
        a: 'Por seguridad, la descarga del archivo .APK está habilitada únicamente cuando tu acueducto ha sido validado y has iniciado sesión en la plataforma:',
        steps: [
          'Inicia sesión con tu usuario de acueducto validado y pulsa "App Android (.APK)" en la barra superior o el botón "Descargar APK Android" en este Centro de Ayuda.',
          'Al abrir el archivo MiServiciosPublicos-v2.1.apk en tu celular, Android pedirá permiso para "Instalar aplicaciones desconocidas" desde tu navegador o gestor de archivos: actívalo y pulsa Instalar.',
          'Abre MiServicios Móvil. En "Servidor Plataforma" verifica que aparezca la URL con https:// (ej. https://miserviciospublicos.mash86.com).',
          'Acepta el permiso de Ubicación (GPS) cuando lo solicite la app para registrar automáticamente las coordenadas exactas de cada medidor.',
          'Ingresa con un usuario con perfil RECORREDOR, GESTOR o TENANT_ADMIN. La sesión móvil permanece abierta sin cierre automático por inactividad para que puedas facturar toda la jornada sin interrupciones (solo se cierra si presionas "Salir").',
        ],
      },
      {
        q: '¿Cómo facturar en campo sin internet (modo Offline SQLite)?',
        tags: ['offline', 'sqlite', 'ruta', 'lectura', 'recorredor', 'sincronizar'],
        a: 'La aplicación guarda la base de datos local en el teléfono para trabajar en veredas sin señal:',
        steps: [
          'Antes de salir a campo (con Wi-Fi o datos), inicia sesión o pulsa "Descargar / Actualizar Ruta" para bajar suscriptores, lecturas anteriores, saldos, tarifas, logotipo y código QR del acueducto.',
          'IMPORTANTE: para que un suscriptor nuevo aparezca en el celular, debe tener: (1) Suscripción ACTIVA, (2) Liquidación y Ciclo asignados, y (3) estar en una Ruta asignada al ciclo o con un Período ACTIVO.',
          'En campo, busca al usuario por #ID de suscripción, nombre, apellido, documento, finca o medidor.',
          'Digita la lectura actual; la app calcula consumo, tramos, tarifa básica, saldo anterior y limpieza de medidor (solo si el acueducto tiene habilitado ese concepto).',
          'Al pulsar Facturar e Imprimir, el usuario pasa a "Facturados" para seguir con el siguiente de la ruta, conservando siempre la opción "Reimprimir" ante cualquier atasco de papel.',
          'Cuando el celular recupere señal de internet, la app sensa la conexión automáticamente (o puedes pulsar "Sincronizar Pendientes") y envía todas las lecturas y facturas al servidor.',
        ],
      },
      {
        q: '¿Cómo funciona la captura GPS de lecturas y el Mapa Interactivo gratuito?',
        tags: ['gps', 'mapa', 'coordenadas', 'openstreetmap', 'satelite', 'latitud', 'longitud', 'ruta'],
        a: 'La plataforma usa OpenStreetMap y vista Satélite Esri de forma totalmente gratuita (sin costo ni licencias) tanto en la App Móvil como en la Web:',
        steps: [
          'En la App Móvil: al enviar a facturar un suscriptor, la aplicación captura automáticamente las coordenadas GPS satelitales de forma transparente (sin ocupar espacio en pantalla ni interrumpir al recorredor si está sin señal).',
          'Al sincronizar con el servidor, las coordenadas quedan guardadas tanto en la lectura del período como en la ficha de la propiedad/medidor.',
          'En la Web: desde el menú "Mapa GPS y Rutas" o en "Propiedades" puedes ver todos los predios en vista Calles o Satélite, filtrar por ruta/estado, reubicar pines o asignar ubicación a predios pendientes.',
        ],
      },
      {
        q: '¿Qué impresoras Bluetooth soporta y cómo imprimir el QR nítido?',
        tags: ['impresora', 'bluetooth', 'termica', '80mm', '105mm', 'zebra', 'qr'],
        a: 'Soporta impresoras térmicas portátiles Bluetooth SPP de 80mm (ESC/POS) y 105mm (Zebra CPCL/ZPL).',
        steps: [
          'Empareja la impresora en los ajustes Bluetooth de Android (PIN usual: 0000 o 1234).',
          'Dentro de la app móvil ve a Configurar Impresora, elige 80mm ESC/POS o 105mm Zebra y selecciona la impresora emparejada.',
          'Si el acueducto subió su código QR bancario en Configuración > Factura, QR y Mensajes usando el Recortador HD, el QR se imprime directamente en alta nitidez térmica (tanto en 80mm como 105mm).',
        ],
      },
    ],
  },
  {
    id: 'configuracion',
    title: 'Centro de Configuración del Acueducto',
    icon: Settings,
    badge: '9 Pestañas',
    summary: 'Explicación detallada de cada pestaña de Configuración: Logos, QR HD, Ciclos/Cierres, Estratos, Tarifas, Multas y Rutas.',
    items: [
      {
        q: 'Pestaña 1 y 2: Acueducto, Logo, Código QR Bancolombia Bre-B / Bold HD y Mensajes',
        tags: ['logo', 'qr', 'bancolombia', 'bre-b', 'bold', 'recorte', 'nitido', 'codigo barras'],
        a: 'Configura la identidad visual de tus facturas Carta (PDF), 80mm y 105mm:',
        steps: [
          'Sube el logo del acueducto y escribe el texto de cuentas bancarias y mensajes por defecto.',
          'Para el Código QR de pago: sube la imagen enviada por tu banco (ej. pantalla de Bancolombia Bre-B o Bold). Se abrirá el Recortador Inteligente.',
          'Encuadra únicamente el cuadrado del QR (sin márgenes de colores alrededor). El sistema decodifica el contenido exacto del QR y regenera un PNG vectorial HD 1000×1000 píxeles validado en vivo para que la cámara bancaria lo lea sin pérdida de nitidez ni en PDF ni en impresora térmica.',
          'Si prefieres conservar exactamente los píxeles originales de tu imagen, selecciona la opción "Recorte Original sin recomprimir".',
        ],
      },
      {
        q: 'Paso a paso: Cierre de período, liquidación y facturación en sitio (App Móvil vs Contingencia)',
        tags: ['cerrar periodo', 'cerrar lecturas', 'liquidacion', 'app movil', 'reversar', 'preliquidar', 'contingencia', 'descargar ruta', 'detalle factura'],
        a: 'La operación recomendada es facturar en sitio desde la App Móvil Android. Sigue estos 5 pasos en cada período:',
        steps: [
          '1. Cerrar Lecturas y Período Anterior: ve a Configuración > Ciclos, Períodos y Cierres. Pulsa "Cerrar Lecturas" (bloquea edición de lecturas pasadas) y luego "Cerrar Período Manualmente" para trasladar saldos a mora y activar el período nuevo.',
          '2. Descargar Ruta en App Móvil: abre MiServicios Móvil Android (con internet) e inicia sesión o ve a Sync / Imp. > Descargar / Actualizar Ruta y Pagos. Verás todos los usuarios activos en "Facturar".',
          '3. NO preliquidar antes en oficina: el botón "Preliquidar Período Activo" se encuentra en Facturación > pestaña "Contingencia Oficina" únicamente para casos excepcionales (daño de celular o liquidación masiva en oficina). Si preliquidas antes en oficina, los usuarios dejan de salir pendientes en el celular.',
          '4. Toma de Lectura, Detalle e Impresión en Sitio: al digitar la lectura actual en el celular verás el "DETALLE DE LA FACTURA" (Cargo Fijo/Básico, Consumo por tramos, Limpieza o cargos pendientes, Saldo Anterior y Total) y podrás imprimirlo en tirilla 80mm/105mm con QR y código de barras.',
          '5. Sincronización y Reversión si hubo error: al recuperar señal la App sube las facturas automáticamente (puedes verificar cada concepto en Facturación > botón "Detalle"). Si cerraste o preliquidaste por error, usa "Reversar Último Cierre" en Ciclos o "Reversar Facturación del Período" en Facturación.',
        ],
      },
      {
        q: 'Pestaña 3: Ciclos, Períodos y Cierre Automático o Manual',
        tags: ['ciclo', 'periodo', 'cierre', 'bimensual', 'mensual', 'cuatrimestral', 'mora'],
        a: 'Controla cuándo inicia cada facturación, cuándo se cierran las lecturas y cuándo arranca el siguiente período:',
        steps: [
          'Puedes crear uno o varios Ciclos (por ejemplo, Ciclo Mensual Urbano o Ciclo Bimensual Rural) especificando días de lectura, días de vencimiento y suspensión.',
          'Cada Ciclo debe tener un Período en estado ACTIVO mientras se toman lecturas y se recauda.',
          'El botón "Cerrar Lecturas" bloquea nuevas lecturas en el período manteniendo recaudos abiertos. El botón "Cerrar Período y Abrir Siguiente" cierra definitivamente el período actual, traslada automáticamente los saldos pendientes a mora y crea las nuevas lecturas base del período siguiente.',
          'Si activas "Cierre Automático", el sistema ejecuta este cierre al cumplirse la fecha final del período; siempre puedes cerrarlo manualmente si ocurre alguna eventualidad.',
        ],
      },
      {
        q: 'Pestaña 4 y 5: Estratos, Conceptos, Tramos de Consumo y Planes de Liquidación',
        tags: ['estrato', 'tarifa', 'tramo', 'concepto', 'liquidacion', 'limpieza medidor', 'alcantarillado', 'aseo'],
        a: 'Define cuánto y qué servicios se cobran a cada tipo de usuario:',
        steps: [
          'En Estratos: habilita o deshabilita el cobro diferenciado por estrato (1 al 6) y define subsidios o aportes porcentuales.',
          'En Tarifas y Conceptos: crea conceptos Fijos (Tarifa Básica, Alcantarillado fijo, Aseo), por Porcentaje (Alcantarillado % sobre Acueducto) o por Consumo en Tramos (ej. 0-20 m³, 21-40 m³, >40 m³ con precio por estrato o general).',
          'Limpieza de Medidor: solo aparece en la aplicación móvil si tu acueducto tiene activo el concepto o la opción "Cobra limpieza de medidor".',
          'En Liquidaciones: agrupa qué conceptos aplican para cada tarifa (ej. "Residencial Estrato 1", "Comercial", "Rural General") y asígnala en cada Suscripción.',
        ],
      },
      {
        q: 'Pestaña 6: Programación de Multas por Mora (Editables y con Vigencia)',
        tags: ['multa', 'mora', 'temporizador', 'sancion', 'editar', 'eliminar', 'vigencia'],
        a: 'Automatiza sanciones por pago extemporáneo con total flexibilidad:',
        steps: [
          'Crea reglas de multa indicando días después del vencimiento, monto, si aplica por valor fijo o porcentaje, y si reemplaza a una multa anterior (multa escalonada).',
          'Puedes definir fechas de vigencia (inicio y fin) y editar o eliminar cualquier regla creada en cualquier momento desde Configuración > Programación de Multas.',
          'El botón "Ejecutar Multas Ahora" permite correr manualmente el cálculo sin esperar al cron diario.',
        ],
      },
      {
        q: 'Pestaña 7: Rutas de Lectura',
        tags: ['ruta', 'orden', 'recorredor', 'vereda'],
        a: 'Organiza el orden lógico de las casas/fincas para que el recorredor siga la secuencia óptima en la App Móvil y en el módulo web de Lecturas.',
      },
    ],
  },
  {
    id: 'operacion',
    title: 'Suscriptores, Lecturas, Facturación y Correcciones',
    icon: FileText,
    badge: 'Operación Diaria',
    summary: 'Búsqueda inteligente, preliquidación en oficina, ajuste de lecturas, reliquidación y eliminación de multas.',
    items: [
      {
        q: '¿Cómo usar el Buscador Inteligente en Suscripciones, Lecturas, Facturas y Recaudos?',
        tags: ['buscar', 'id', 'cedula', 'nombre', 'finca', 'medidor', 'filtro'],
        a: 'Todos los buscadores soportan búsqueda combinada insensible a tildes y con prioridad exacta por ID:',
        steps: [
          'Por #ID de suscripción o #factura: escribe el número (ej. 1000 o #1000) para que aparezca de primero.',
          'Por múltiples palabras: puedes escribir "juan esperanza" para buscar a Juan en la finca La Esperanza.',
          'También busca por número de cédula/NIT, apellidos, número de medidor y código de barras.',
        ],
      },
      {
        q: '¿Qué hago después de crear una suscripción nueva para facturarla?',
        tags: ['nueva suscripcion', 'preliquidar', 'facturar', 'oficina', 'movil', 'contingencia'],
        a: 'Al crear la suscripción nueva asegúrate de elegir Ciclo y Plan de Liquidación:',
        steps: [
          'Opción Principal (App Móvil en Campo): verifica que el ciclo tenga un Período ACTIVO y que la suscripción esté en una Ruta (Configuración > Rutas de Lectura). Abre la App Móvil y pulsa "Actualizar" para descargarla, tomar lectura y emitir su factura en sitio.',
          'Opción Excepcional (Contingencia Oficina): si por excepción no se usará celular, entra a Facturación > pestaña "Contingencia Oficina", elige el Ciclo y pulsa "Preliquidar Período Activo".',
        ],
      },
      {
        q: 'Paso a paso: ¿Cómo realizar un Cambio de Propietario?',
        tags: ['cambio propietario', 'propietario', 'tercero', 'compraventa', 'traspaso', 'predio', 'seguimiento'],
        a: 'Cuando un predio cambia de dueño, conserva todo su historial de consumos y cartera actualizando el propietario desde Propiedades:',
        steps: [
          '1. Verifica si el nuevo dueño ya existe en el módulo Terceros (si es nuevo, créalo primero con su documento, nombres, apellidos, teléfono y correo).',
          '2. Ve al menú Propiedades y Medidores y busca el predio por medidor, #ID de suscripción, dirección o nombre del dueño anterior.',
          '3. Pulsa el botón "Cambiar Propietario" en la fila del predio.',
          '4. Busca y selecciona el nuevo propietario por nombre o cédula, escribe la observación de soporte (ej. compraventa o sucesión) y pulsa "Confirmar Cambio".',
          '5. Automáticamente la plataforma actualiza el propietario de la propiedad y de sus suscripciones activas, registra la trazabilidad en el historial del predio y en Auditoría Global. En la App Móvil pulsa "Actualizar" para ver el nuevo nombre en ruta.',
        ],
      },
      {
        q: 'Paso a paso: ¿Cómo realizar un Cambio de Medidor (última lectura y valor desde Tarifas)?',
        tags: ['cambio medidor', 'medidor', 'contador', 'ultima lectura', 'tarifas', 'consumo cierre', 'cobrar medidor'],
        a: 'Al reemplazar un medidor físico, el sistema calcula el consumo acumulado del medidor retirado y permite incluir el costo del nuevo medidor en la próxima factura:',
        steps: [
          '1. (Opcional previo) En Configuración > Tarifas y Conceptos verifica que exista el concepto del medidor con su valor fijo configurado (ej. "Valor Contador" o "Cambio de Medidor").',
          '2. Ve a Propiedades y Medidores, busca el predio y pulsa "Cambiar Medidor".',
          '3. El formulario carga automáticamente la "Lectura Final Viejo" con la última lectura registrada en el sistema (puedes ajustarla si el medidor retirado marcó unos metros adicionales al desmontarlo) y te muestra el consumo de cierre estimado.',
          '4. Ingresa el número del "Nuevo Medidor", su "Lectura Inicial Nuevo" (normalmente 0 si es nuevo) y la cantidad de dígitos.',
          '5. Si el acueducto cobra este medidor al usuario, marca la casilla "Facturar costo de cambio de medidor en próxima factura": el valor se carga automáticamente desde Tarifas (puedes elegir otro concepto o ajustar el monto). Si el cambio no tiene costo (ej. garantía), deja la casilla desmarcada.',
          '6. Escribe una observación (motivo del cambio) y pulsa "Aplicar Cambio". El consumo de cierre y el cargo pendiente (si marcaste el check) se incluirán automáticamente en la siguiente factura emitida desde la App Móvil o Web.',
        ],
      },
      {
        q: '¿Cómo corrijo una lectura errónea o quito una multa cuando el usuario pagó a tiempo sin reportar?',
        tags: ['quitar multa', 'reliquidar', 'corregir lectura', 'auditoria', 'pagó a tiempo'],
        a: 'Tanto TENANT_ADMIN como GESTOR cuentan con herramientas auditables para corregir facturas emitidas:',
        steps: [
          'Ajustar Lectura: ve a Lecturas y Medición, edita la lectura del suscriptor y guarda; luego ve a Facturación y pulsa "Reliquidar" sobre esa factura para recalcular consumo y valor.',
          'Quitar / Exonerar Multa: si el usuario consignó oportunamente pero no reportó a tiempo y el sistema le cargó multa, en Facturación pulsa "Quitar Multa" (o exonera desde Multas) y el sistema recalcula la factura al valor sin sanción dejando registro en la Auditoría Global.',
        ],
      },
    ],
  },
  {
    id: 'recaudos-portal',
    title: 'Recaudos, Acuerdos, Solicitudes, Asambleas y Portal',
    icon: Wallet,
    badge: 'Cartera y Usuarios',
    summary: 'Pagos en caja, acuerdos de financiación, notas, reportes desde portal web, PQRS técnicas y contabilidad PUC.',
    items: [
      {
        q: '¿Cómo funciona el Portal Público de Suscriptores (/portal)?',
        tags: ['portal', 'suscriptor', 'descargar factura', 'reportar pago', 'comprobante'],
        a: 'Cualquier suscriptor puede entrar desde el botón "Portal Suscriptores" (sin necesitar usuario ni contraseña):',
        steps: [
          'Ingresa el documento de identidad del propietario y/o código de suscripción.',
          'Visualiza su factura actual, histórico de consumo, código QR para pagar desde Bancolombia/Nequi/Bold y botón de descarga PDF.',
          'Si consignó en banco, puede usar "Reportar Pago" adjuntando foto o comprobante de transferencia; el recaudo llega a la bandeja del acueducto para validación y aplicación.',
        ],
      },
      {
        q: 'Recaudos, Acuerdos de Pago y Notas Crédito/Débito',
        tags: ['recaudo', 'pago', 'acuerdo', 'financiacion', 'nota credito', 'cartera'],
        a: 'En Recaudos y Cartera buscas al usuario por ID, nombre, cédula o código de barras de la factura, registras pagos totales o abonos parciales y emites comprobante. En Acuerdos y Notas puedes diferir deudas en cuotas o hacer ajustes contables autorizados.',
      },
      {
        q: 'Solicitudes de Servicio, Asambleas y Contabilidad PUC',
        tags: ['solicitud', 'daño', 'tuberia', 'medidor', 'reunion', 'asamblea', 'contabilidad', 'puc'],
        a: 'Módulos complementarios para operación integral:',
        steps: [
          'Solicitudes de Servicio: registra daños de tuberías, cambios de medidor, limpieza de tanques o peticiones de usuarios con seguimiento paso a paso (abierto desde web o móvil).',
          'Reuniones / Asambleas: controla asistencia y aplica multas automáticas por inasistencia si la junta lo aprueba.',
          'Contabilidad PUC: genera movimientos contables automáticos por facturación y recaudo exportables en Excel.',
        ],
      },
    ],
  },
  {
    id: 'trial-soporte',
    title: 'Plan Gratis 30 Días y Soporte Appfuture Group',
    icon: Sparkles,
    badge: 'Soporte Oficial',
    summary: 'Cómo solicitar la prueba gratuita de 30 días, evidencias requeridas y canal directo de soporte.',
    items: [
      {
        q: '¿Cómo funciona el Plan Gratis de 30 Días para nuevos acueductos?',
        tags: ['gratis', '30 dias', 'trial', 'inscribir', 'registro', 'evidencias'],
        a: 'Cualquier acueducto rural, urbano o ESP puede registrarse sin costo desde el enlace "Solicitar Plan Gratis 30 Días" en la pantalla inicial:',
        steps: [
          'Diligencia los datos del acueducto, representante y usuario administrador deseado.',
          'Adjunta de 1 a 5 archivos de evidencia (RUT, Personería Jurídica, Cámara de Comercio, acta o recibo) que confirmen que es una entidad real.',
          'El Superadministrador revisará las evidencias y aprobará tu entorno con 30 días gratis y todas las funciones habilitadas (web + app móvil + portal).',
        ],
      },
      {
        q: '¿Dónde contacto a soporte técnico o comercial?',
        tags: ['soporte', 'correo', 'support', 'appfuture', 'contacto', 'ayuda'],
        a: 'Escríbenos directamente a support@appfuture.net indicando el nombre y código de tu acueducto.',
      },
    ],
  },
];

export default function AyudaPage({ standalone = false }) {
  const { user } = useAuth();
  const location = useLocation();
  const currentYear = new Date().getFullYear();

  const [query, setQuery] = useState('');
  const [activeSection, setActiveSection] = useState('inicio-rapido');
  const [openItems, setOpenItems] = useState({});
  const [apkInfo, setApkInfo] = useState(null);
  const [apkBusy, setApkBusy] = useState(false);

  async function handleDownloadApk() {
    setApkBusy(true);
    try {
      await apiDownload('/auth/apk/download', 'MiServiciosPublicos-v2.1.apk');
    } catch (e) {
      alert(e.message);
    } finally {
      setApkBusy(false);
    }
  }

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const sec = params.get('seccion');
    if (sec && HELP_SECTIONS.some((s) => s.id === sec)) {
      setActiveSection(sec);
    }

    fetch('/api/public/apk/info')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.available) setApkInfo(d);
      })
      .catch(() => {});
  }, [location.search]);

  const filteredSections = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return HELP_SECTIONS;
    return HELP_SECTIONS.map((sec) => {
      const secMatch =
        sec.title.toLowerCase().includes(term) ||
        sec.summary.toLowerCase().includes(term);
      const matchedItems = sec.items.filter(
        (it) =>
          secMatch ||
          it.q.toLowerCase().includes(term) ||
          it.a.toLowerCase().includes(term) ||
          (it.tags || []).some((t) => t.toLowerCase().includes(term)) ||
          (it.steps || []).some((s) => s.toLowerCase().includes(term))
      );
      return { ...sec, items: matchedItems };
    }).filter((sec) => sec.items.length > 0);
  }, [query]);

  function toggleItem(key) {
    setOpenItems((prev) => ({ ...prev, [key]: prev[key] === false }));
  }

  const apkSizeMb = apkInfo?.size_bytes
    ? `${(apkInfo.size_bytes / (1024 * 1024)).toFixed(1)} MB`
    : '4.9 MB';

  const content = (
    <div className="space-y-6">
      {/* Banner superior + Buscador */}
      <div className="bg-gradient-to-r from-sky-700 via-blue-700 to-slate-900 rounded-3xl p-6 sm:p-8 text-white shadow-xl">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="max-w-2xl">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider px-3 py-1 rounded-full bg-white/15 text-sky-200 mb-3">
              <HelpCircle className="w-3.5 h-3.5" /> Instructivo y Manual Operativo
            </span>
            <h2 className="text-2xl sm:text-3xl font-extrabold leading-tight">
              Centro de Ayuda MiServiciosPúblicos
            </h2>
            <p className="text-sm text-sky-100 mt-2">
              Encuentra guías paso a paso para cada configuración, proceso operativo, facturación en sitio con App Android, código QR bancario y cierre de períodos.
            </p>
          </div>

          {/* Tarjeta rápida APK */}
          <div className="bg-white/10 backdrop-blur border border-white/20 rounded-2xl p-4 sm:min-w-[300px]">
            <div className="flex items-center gap-2 text-xs font-bold text-sky-200 uppercase">
              <Smartphone className="w-4 h-4" /> App Móvil Campo (v{apkInfo?.version || '2.1'})
            </div>
            <p className="text-xs text-white/90 mt-1">
              Lecturas offline + GPS + Impresora térmica ({apkSizeMb}).
            </p>
            {user ? (
              <button
                type="button"
                disabled={apkBusy}
                onClick={handleDownloadApk}
                className="mt-3 w-full inline-flex items-center justify-center gap-2 bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-extrabold text-xs px-4 py-2.5 rounded-xl transition shadow"
              >
                <Download className="w-4 h-4" /> {apkBusy ? 'Descargando APK...' : `Descargar APK Android v${apkInfo?.version || '2.1'}`}
              </button>
            ) : (
              <div className="mt-3 space-y-2">
                <p className="text-[11px] bg-slate-900/50 border border-white/15 rounded-xl p-2 text-amber-200 flex items-start gap-1.5">
                  <Lock className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>Descarga exclusiva para acueductos registrados y validados.</span>
                </p>
                <div className="flex gap-2">
                  <Link
                    to="/login"
                    className="flex-1 text-center bg-sky-500 hover:bg-sky-400 text-slate-950 font-extrabold text-[11px] px-3 py-2 rounded-xl transition"
                  >
                    Iniciar Sesión
                  </Link>
                  <Link
                    to="/registro"
                    className="flex-1 text-center bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-[11px] px-3 py-2 rounded-xl transition"
                  >
                    Inscribir Acueducto
                  </Link>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Buscador de ayuda */}
        <div className="mt-6 relative max-w-2xl">
          <Search className="w-5 h-5 text-slate-400 absolute left-4 top-3.5" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Busca cualquier tema: ej. QR Bancolombia, multa, reliquidar, cierre período, bluetooth, estrato, APK..."
            className="w-full pl-12 pr-4 py-3 rounded-2xl bg-white text-slate-900 placeholder:text-slate-400 text-sm font-medium shadow-lg focus:outline-none focus:ring-2 focus:ring-sky-300"
          />
        </div>
      </div>

      {/* Navegación rápida por categorías */}
      {!query.trim() && (
        <div className="flex flex-wrap gap-2">
          {HELP_SECTIONS.map((sec) => {
            const Icon = sec.icon;
            const active = activeSection === sec.id;
            return (
              <button
                key={sec.id}
                onClick={() => {
                  setActiveSection(sec.id);
                  const el = document.getElementById(`help-${sec.id}`);
                  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-2xl text-xs font-bold border transition ${
                  active
                    ? 'bg-sky-600 text-white border-sky-600 shadow-sm'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <Icon className="w-4 h-4" /> {sec.title}
              </button>
            );
          })}
        </div>
      )}

      {/* Secciones */}
      {filteredSections.length === 0 ? (
        <div className="card p-8 text-center space-y-2">
          <p className="text-sm font-bold text-slate-700">No encontramos temas que coincidan con "{query}".</p>
          <p className="text-xs text-slate-500">
            Prueba con palabras clave como <em>tarifa</em>, <em>QR</em>, <em>multa</em>, <em>cierre</em>, <em>APK</em> o{' '}
            <button onClick={() => setQuery('')} className="text-sky-600 font-semibold underline">
              ver todos los temas
            </button>.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {filteredSections.map((sec) => {
            const Icon = sec.icon;
            return (
              <section key={sec.id} id={`help-${sec.id}`} className="card p-6 space-y-4 scroll-mt-20">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-2xl bg-sky-50 text-sky-600 flex items-center justify-center shrink-0">
                      <Icon className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-base sm:text-lg font-extrabold text-slate-900">{sec.title}</h3>
                      <p className="text-xs text-slate-500">{sec.summary}</p>
                    </div>
                  </div>
                  <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-slate-100 text-slate-600">
                    {sec.badge}
                  </span>
                </div>

                <div className="space-y-3">
                  {sec.items.map((item, idx) => {
                    const key = `${sec.id}-${idx}`;
                    const isOpen = query.trim() ? true : openItems[key] !== false; // Abiertos por defecto para fácil lectura
                    return (
                      <div key={key} className="rounded-2xl border border-slate-200 bg-slate-50/70 overflow-hidden">
                        <button
                          type="button"
                          onClick={() => setOpenItems((prev) => ({ ...prev, [key]: !isOpen }))}
                          className="w-full px-4 py-3 text-left flex items-center justify-between gap-3 hover:bg-slate-100/80 transition"
                        >
                          <span className="text-sm font-bold text-slate-800">{item.q}</span>
                          {isOpen ? (
                            <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                          ) : (
                            <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
                          )}
                        </button>
                        {isOpen && (
                          <div className="px-4 pb-4 pt-1 text-xs sm:text-sm text-slate-700 space-y-2 bg-white border-t border-slate-100">
                            <p className="leading-relaxed">{item.a}</p>
                            {item.steps && item.steps.length > 0 && (
                              <ol className="list-decimal pl-5 space-y-1.5 text-xs sm:text-[13px] text-slate-600 pt-1">
                                {item.steps.map((st, sIdx) => (
                                  <li key={sIdx} className="leading-relaxed">{st}</li>
                                ))}
                              </ol>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {/* Bloque final contacto */}
      <div className="card p-5 bg-slate-900 text-white flex flex-col sm:flex-row items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-sky-500/20 flex items-center justify-center shrink-0">
            <Mail className="w-5 h-5 text-sky-300" />
          </div>
          <div>
            <p className="text-sm font-bold">¿Necesitas acompañamiento personalizado o soporte técnico?</p>
            <p className="text-xs text-slate-300">
              Appfuture Group {currentYear} • Escríbenos a{' '}
              <a href="mailto:support@appfuture.net" className="text-sky-300 underline font-semibold">
                support@appfuture.net
              </a>
            </p>
          </div>
        </div>
        {standalone && (
          <div className="flex flex-wrap gap-2">
            <Link to="/registro" className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs">
              Plan Gratis 30 Días
            </Link>
            <Link to="/login" className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-bold text-xs">
              Iniciar Sesión
            </Link>
          </div>
        )}
      </div>
    </div>
  );

  if (!standalone) return content;

  return (
    <div className="min-h-screen bg-slate-100 flex flex-col justify-between">
      <header className="bg-slate-900 text-white border-b border-slate-800 sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-sky-400 to-blue-600 flex items-center justify-center">
              <Droplets className="w-5 h-5 text-white" />
            </div>
            <div>
              <h1 className="font-bold text-sm sm:text-base leading-tight">MiServiciosPúblicos</h1>
              <p className="text-[11px] text-sky-300">Centro de Ayuda y Manual de Uso</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link to="/registro" className="px-3 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold transition">
              Plan Gratis 30 Días
            </Link>
            <Link to="/portal" className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-sky-300 text-xs font-semibold transition">
              Portal Suscriptores
            </Link>
            <Link to="/login" className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold transition">
              <ArrowLeft className="w-3.5 h-3.5" /> Iniciar Sesión
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 py-6">{content}</main>

      <footer className="bg-white border-t border-slate-200 py-4 text-center text-xs text-slate-500">
        Appfuture Group {currentYear} •{' '}
        <a href="mailto:support@appfuture.net" className="text-sky-700 hover:underline font-medium">
          support@appfuture.net
        </a>
      </footer>
    </div>
  );
}
