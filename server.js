require('dotenv').config();
const express = require('express');
const app = require('./src/app');
const path = require('path');

const PORT = process.env.PORT || 3000;

// Servir archivos estáticos (frontend)
// FIX SEGURIDAD: antes se servía toda la raíz del proyecto con
// express.static(__dirname), lo que exponía el código del backend
// (/src/..., /server.js, /package.json). Ahora solo se publica lo que
// el navegador necesita.
app.use('/js',    express.static(path.join(__dirname, 'js')));
app.use('/css',   express.static(path.join(__dirname, 'css')));
app.use('/fonts', express.static(path.join(__dirname, 'fonts')));
app.use('/img',   express.static(path.join(__dirname, 'img')));
app.get('/api.js',   (req, res) => res.sendFile(path.join(__dirname, 'api.js')));
app.get('/logo.png', (req, res) => res.sendFile(path.join(__dirname, 'logo.png')));

// Panel de enfermero compatible con navegadores antiguos (iPad con iOS 9–12).
// Página independiente y liviana; js/compat-check.js redirige aquí a los
// navegadores que no pueden ejecutar la app principal.
// La página lleva la versión del panel (meta version-panel): la tablet la
// compara con /api/version-panel antes de sincronizar
let _paginaEnfermero = null;
app.get('/enfermero', (req, res) => {
  if (!_paginaEnfermero) {
    _paginaEnfermero = fs.readFileSync(path.join(__dirname, 'enfermero.html'), 'utf8').replace(/__VERSION_PANEL__/g, VERSION_PANEL);
  }
  res.type('html').set('Cache-Control', 'no-cache').send(_paginaEnfermero);
});
// Editar historias clínicas (solo administrador; la sesión es la del WMS)
app.get('/hc-editor', (req, res) => res.sendFile(path.join(__dirname, 'hc-editor.html')));

// Modo offline del panel de enfermero: la página se guarda en el dispositivo.
//   - Safari de iOS 9–12 → AppCache (/enfermero.appcache, atributo manifest)
//   - navegadores modernos → Service Worker (/sw-enfermero.js)
// La versión es un hash de los archivos del panel: al desplegar cambios y
// reiniciar, los dispositivos descargan la versión nueva por sí solos.
const crypto = require('crypto');
const fs = require('fs');
const ARCHIVOS_PANEL = [
  'enfermero.html', 'css/enfermero-lite.css', 'js/lite/enfermero-lite.js', 'js/lite/hc-lite.js', 'js/lite/fugaz-lite.js', 'js/lite/sha256-lite.js', 'js/lite/sw-enfermero.js',
  'fonts/METHANERSE_Free_Trial.woff2', 'fonts/METHANERSE_Free_Trial.woff', 'logo.png', 'img/avatares/enfermero.svg',
  'img/iconos/pacientes-atendidos.svg', 'img/iconos/hc-sincronizadas.svg', 'img/iconos/hc-pendientes.svg', 'img/iconos/codigo-supervisor.svg'
];
const hashPanel = crypto.createHash('sha1');
ARCHIVOS_PANEL.forEach(f => hashPanel.update(fs.readFileSync(path.join(__dirname, f))));
const VERSION_PANEL = hashPanel.digest('hex').slice(0, 12);

// Versión vigente del panel de enfermero (sin sesión: la tablet la consulta
// antes de sincronizar para avisar si tiene una versión anterior)
app.locals.versionPanel = VERSION_PANEL;   // (el laboratorio la usa en su /enfermero)
app.get('/api/version-panel', (req, res) => {
  res.set('Cache-Control', 'no-store').json({ version: VERSION_PANEL });
});

app.get('/enfermero.appcache', (req, res) => {
  res.type('text/cache-manifest').set('Cache-Control', 'no-cache').send([
    'CACHE MANIFEST',
    `# version ${VERSION_PANEL}`,
    'CACHE:',
    '/css/enfermero-lite.css',
    '/js/lite/hc-lite.js',
    '/js/lite/fugaz-lite.js',
    '/js/lite/sha256-lite.js',
    '/js/lite/enfermero-lite.js',
    '/fonts/METHANERSE_Free_Trial.woff',
    '/logo.png',
    '/img/avatares/enfermero.svg',
    '/img/iconos/pacientes-atendidos.svg',
    '/img/iconos/hc-sincronizadas.svg',
    '/img/iconos/hc-pendientes.svg',
    '/img/iconos/codigo-supervisor.svg',
    'NETWORK:',
    '*',
    ''
  ].join('\n'));
});

const swPanel = fs.readFileSync(path.join(__dirname, 'js/lite/sw-enfermero.js'), 'utf8')
  .replace(/__VERSION__/g, VERSION_PANEL);
app.get('/sw-enfermero.js', (req, res) => {
  res.type('application/javascript').set('Cache-Control', 'no-cache').send(swPanel);
});

// Asistencia de personal en tablets (/datacontrol): misma estrategia offline
// que el panel de enfermero (AppCache en iOS 9–12, Service Worker en el resto)
app.get('/datacontrol', (req, res) => res.sendFile(path.join(__dirname, 'datacontrol.html')));
const ARCHIVOS_DC_CACHE = [
  '/css/datacontrol.css', '/js/lite/datacontrol-lite.js', '/fonts/METHANERSE_Free_Trial.woff', '/logo.png',
  '/img/avatares/personal.svg', '/img/iconos/asistencia.svg', '/img/iconos/ubicacion.svg',
  '/img/iconos/temporales.svg', '/img/iconos/cedula.svg', '/img/iconos/iniciar-evento.svg', '/img/iconos/salir.svg'
];
const hashDc = crypto.createHash('sha1');
['datacontrol.html', 'js/lite/sw-datacontrol.js'].concat(ARCHIVOS_DC_CACHE.map(f => f.slice(1)))
  .forEach(f => hashDc.update(fs.readFileSync(path.join(__dirname, f))));
const VERSION_DC = hashDc.digest('hex').slice(0, 12);
app.get('/datacontrol.appcache', (req, res) => {
  res.type('text/cache-manifest').set('Cache-Control', 'no-cache').send(
    ['CACHE MANIFEST', `# version ${VERSION_DC}`, 'CACHE:'].concat(ARCHIVOS_DC_CACHE, ['NETWORK:', '*', '']).join('\n'));
});
const swDc = fs.readFileSync(path.join(__dirname, 'js/lite/sw-datacontrol.js'), 'utf8')
  .replace(/__VERSION__/g, VERSION_DC)
  .replace('__ARCHIVOS__', JSON.stringify(['/datacontrol'].concat(ARCHIVOS_DC_CACHE)));
app.get('/sw-datacontrol.js', (req, res) => {
  res.type('application/javascript').set('Cache-Control', 'no-cache').send(swDc);
});

// Fix #12: la versión anterior no llamaba next() cuando la ruta era /api,
// dejando esas peticiones sin respuesta en Express 5 (timeout silencioso).
// Ahora: rutas no-API → sirve index.html; rutas /api → pasa al siguiente
// middleware (que devolverá 404 si la ruta no existe en ningún router).
app.get('/{*any}', (req, res, next) => {
  if (!req.path.startsWith('/api')) {
    res.sendFile(path.join(__dirname, 'index.html'));
  } else {
    next();
  }
});

// Toda respuesta de /api debe ser JSON: el frontend no puede leer las
// páginas HTML de error de Express ("The string did not match the
// expected pattern" en Safari).
app.use('/api', (req, res) => res.status(404).json({ error: 'Ruta no encontrada' }));
app.use((err, req, res, next) => {
  console.error('Error no controlado en', req.method, req.originalUrl, '-', err.message);
  if (res.headersSent) return next(err);
  const status = err.status || err.statusCode || 500;
  res.status(status).json({
    error: status === 400 ? 'Solicitud inválida'
      : status === 413 ? 'El archivo o los datos enviados superan el tamaño máximo permitido'
      : 'Error del servidor. Intenta de nuevo.'
  });
});

// Un error no controlado se registra en el log en vez de tumbar la app
process.on('unhandledRejection', err => console.error('Promesa rechazada sin controlar:', err));

// Al terminar las migraciones arranca la clasificación de HC (reporte con IA)
require('./src/config/migraciones').aplicarMigraciones()
  .then(() => require('./src/utils/clasificador-hc').iniciar())
  .catch(err => console.error('Clasificación de HC:', err.message));

app.listen(PORT, () => {
  console.log(`MediStock corriendo en puerto ${PORT}`);
});