// Código de supervisor de cada evento (como el de los supermercados para
// anular un producto). Lo escribe el administrador al crear el evento y lo
// pide la tablet de enfermería para sincronizar lo pendiente y para
// descartar una HC o una fugaz.
//
// - Se guarda como hash (sha256 iterado con sal propia del evento) en
//   evento_supervisor, nunca como columna de eventos: así no sale en los
//   SELECT e.* que ven otros niveles.
// - La tablet recibe sal/hash/iter en /api/eventos/activos para validar sin
//   red al descartar (js/lite/sha256-lite.js hace el mismo cálculo).
// - Cada uso (o intento fallido) queda en supervisor_usos.
const crypto = require('crypto');
const pool = require('../config/db');

const ITER = 5000;
const MAX_FALLOS = 5;            // intentos fallidos por usuario y evento…
const VENTANA_FALLOS_MIN = 15;   // …en estos minutos → 429
const ACCIONES = ['sincronizar', 'descartar_hc', 'descartar_fugaz', 'descartar_novedad'];
const RESULTADOS = ['ok', 'fallido'];

function _sha256(s) { return crypto.createHash('sha256').update(s, 'utf8').digest('hex'); }

// h0 = código; h(i+1) = sha256(sal + ':' + h(i)), ITER veces
function hashCodigo(codigo, sal, iter) {
  let h = String(codigo);
  for (let i = 0; i < iter; i++) h = _sha256(sal + ':' + h);
  return h;
}

// Devuelve un mensaje de error o null. 4 a 6 dígitos, sin códigos obvios.
function validarFormato(codigo) {
  const c = String(codigo == null ? '' : codigo).trim();
  if (!/^\d{4,6}$/.test(c)) return 'El código de supervisor debe tener de 4 a 6 dígitos';
  if (/^(\d)\1+$/.test(c)) return 'El código no puede ser el mismo dígito repetido';
  const asc = '01234567890', desc = '09876543210';
  if (asc.indexOf(c) >= 0 || desc.indexOf(c) >= 0) return 'El código no puede ser una secuencia (como 1234)';
  return null;
}

function nuevoHash(codigo) {
  const sal = crypto.randomBytes(16).toString('hex');
  return { sal, iter: ITER, hash: hashCodigo(String(codigo).trim(), sal, ITER) };
}

function coincide(codigo, fila) {
  if (!fila || codigo == null) return false;
  const c = String(codigo).trim();
  if (!/^\d{4,6}$/.test(c)) return false;
  const a = Buffer.from(hashCodigo(c, fila.sal, fila.iter), 'hex');
  const b = Buffer.from(fila.hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Guarda (o reemplaza) el código del evento. db: pool o client de una transacción
async function guardarCodigo(db, eventoId, codigo, usuario) {
  const h = nuevoHash(codigo);
  await (db || pool).query(
    `INSERT INTO evento_supervisor (evento_id, sal, hash, iter, version, actualizado_por, actualizado_por_nombre, actualizado_at)
     VALUES ($1, $2, $3, $4, 1, $5, $6, NOW())
     ON CONFLICT (evento_id) DO UPDATE SET sal = EXCLUDED.sal, hash = EXCLUDED.hash, iter = EXCLUDED.iter,
       version = evento_supervisor.version + 1, actualizado_por = EXCLUDED.actualizado_por,
       actualizado_por_nombre = EXCLUDED.actualizado_por_nombre, actualizado_at = NOW()`,
    [eventoId, h.sal, h.hash, h.iter, usuario ? usuario.id : null, usuario ? usuario.nombre : null]);
}

async function filaDe(eventoId, db) {
  const r = await (db || pool).query('SELECT evento_id, sal, hash, iter, version FROM evento_supervisor WHERE evento_id = $1', [eventoId]);
  return r.rows[0] || null;
}

// Lo que la tablet necesita para validar sin red: { evento_id: {sal, hash, iter, version} }
async function paraTablet(eventoIds, db) {
  if (!eventoIds.length) return {};
  const r = await (db || pool).query(
    'SELECT evento_id, sal, hash, iter, version FROM evento_supervisor WHERE evento_id = ANY($1::int[])', [eventoIds]);
  const out = {};
  r.rows.forEach(x => { out[x.evento_id] = { sal: x.sal, hash: x.hash, iter: x.iter, version: x.version }; });
  return out;
}

// Solo los intentos hechos contra el servidor: los fallos sin red que la
// tablet sube después no bloquean a quien recién se conecta
async function fallosRecientes(eventoId, usuarioId) {
  const r = await pool.query(
    `SELECT COUNT(*)::int AS n FROM supervisor_usos
     WHERE evento_id = $1 AND usuario_id = $2 AND resultado = 'fallido' AND offline = false
       AND registrado_at > NOW() - ($3 || ' minutes')::interval`, [eventoId, usuarioId, String(VENTANA_FALLOS_MIN)]);
  return r.rows[0].n;
}

// ¿Ya se registró ese uso_id? (autorizar no acepta repetidos: si no, un
// intento repetido no quedaría anotado y no contaría para el límite)
async function usoExiste(usoId) {
  const r = await pool.query('SELECT 1 FROM supervisor_usos WHERE uso_id = $1', [usoId]);
  return r.rows.length > 0;
}

// Anota un uso. uso_id lo genera la tablet: reenviar no duplica
async function anotarUso(u) {
  await pool.query(
    `INSERT INTO supervisor_usos (uso_id, evento_id, usuario_id, usuario_nombre, accion, resultado, objeto_client_id, detalle, offline, usado_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     ON CONFLICT (uso_id) DO NOTHING`,
    [u.uso_id, u.evento_id, u.usuario_id, u.usuario_nombre, u.accion, u.resultado, u.objeto_client_id || null,
     JSON.stringify(u.detalle || {}), !!u.offline, u.usado_at || new Date().toISOString()]);
}

// Solo conteos y datos técnicos en el detalle: nada clínico ni de pacientes
function detalleSeguro(d) {
  const out = {};
  if (!d || typeof d !== 'object') return out;
  Object.keys(d).slice(0, 20).forEach(k => {
    const v = d[k];
    if (typeof v === 'number' && isFinite(v)) out[k.slice(0, 40)] = v;
    else if (typeof v === 'boolean') out[k.slice(0, 40)] = v;
    else if (typeof v === 'string' && /^(paso|origen|motivo_tecnico|consecutivo|version_panel)$/.test(k)) out[k] = v.slice(0, 60);
  });
  return out;
}

module.exports = {
  ITER, MAX_FALLOS, VENTANA_FALLOS_MIN, ACCIONES, RESULTADOS,
  hashCodigo, validarFormato, nuevoHash, coincide, guardarCodigo, filaDe, paraTablet,
  fallosRecientes, usoExiste, anotarUso, detalleSeguro
};
