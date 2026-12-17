const API_URL = window.location.origin;

// ── TOKEN ──
function getToken(){ return localStorage.getItem('nb_token'); }
function setToken(t){ localStorage.setItem('nb_token', t); }
function removeToken(){ localStorage.removeItem('nb_token'); }

// ── HEADERS ──
function authHeaders(){
  const token = localStorage.getItem('nb_token');
  return {
    'Content-Type': 'application/json',
    'Authorization': token ? `Bearer ${token}` : ''
  };
}

// ── LEER RESPUESTA ──
// Si el servidor responde algo que no es JSON (límite de solicitudes, app
// reiniciándose, error del hosting), res.json() fallaba con un mensaje
// incomprensible ("The string did not match the expected pattern" en
// Safari). Aquí se lee como texto y se traduce a un mensaje claro.
async function leerRespuesta(res){
  const texto = await res.text();
  let data = null;
  try { data = texto ? JSON.parse(texto) : {}; } catch(e){ data = null; }
  if(data !== null) return data;
  if(res.status === 429) return { error: 'Demasiadas solicitudes en poco tiempo. Espera unos minutos e intenta de nuevo.' };
  if(res.status === 502 || res.status === 503 || res.status === 504) return { error: 'El servidor se está reiniciando. Espera unos segundos e intenta de nuevo.' };
  return { error: `Respuesta inesperada del servidor (${res.status}). Intenta de nuevo.` };
}

// ── REQUEST BASE ──
async function request(method, path, body = null){
  const token = localStorage.getItem('nb_token');
  const opts = {
    method,
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`
    }
  };
  if(body) opts.body = JSON.stringify(body);
  let res;
  try {
    res = await fetch(`${API_URL}${path}`, opts);
  } catch(e){
    throw new Error('Sin conexión con el servidor. Revisa la red e intenta de nuevo.');
  }
  const data = await leerRespuesta(res);
  // err.data: la respuesta completa (p. ej. la lista de errores de un archivo)
  if(!res.ok){ const err = new Error(data.error || 'Error del servidor'); err.data = data; throw err; }
  if(data && data.error && Object.keys(data).length === 1) throw new Error(data.error);   // respuesta 200 no-JSON
  return data;
}

// ── AUTH ──
const Auth = {
  async login(cedula, password){
    const data = await fetch(`${API_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cedula, password })
    });
    const json = await leerRespuesta(data);
    if(!data.ok) throw new Error(json.error || 'Error del servidor');
    setToken(json.token);
    return json;
  },
  logout(){ removeToken(); }
};

// ── BODEGAS ──
const Bodegas = {
  getAll: () => request('GET', '/api/bodegas'),
  create: (tipo, sufijo, ubicacion_id) => request('POST', '/api/bodegas', { tipo, sufijo, ubicacion_id }),
  // stock_seguridad_grupo_id: id del grupo o null (sin stock de seguridad)
  update: (id, tipo, sufijo, stock_seguridad_grupo_id) => request('PUT', `/api/bodegas/${id}`, { tipo, sufijo, stock_seguridad_grupo_id }),
  delete: (id) => request('DELETE', `/api/bodegas/${id}`)
};

// ── HISTORIAS CLÍNICAS (módulo admin, nivel 4) ──
const Asistencia = {
  listar: (filtros) => {
    const q = Object.entries(filtros || {}).filter(([, v]) => v !== '' && v !== null && v !== undefined)
      .map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
    return request('GET', '/api/asistencia' + (q ? '?' + q : ''));
  },
  salidaManual: (id, data) => request('POST', `/api/asistencia/${id}/salida`, data),
  eventos: () => request('GET', '/api/asistencia/eventos'),
  // Sin evento: todos los eventos con personal, agrupados
  personal: (eventoId) => request('GET', '/api/asistencia/personal' + (eventoId ? `?evento_id=${eventoId}` : '')),
  cargarPersonal: (eventoId, personas) => request('POST', '/api/asistencia/personal', { evento_id: eventoId, personas }),
  quitarPersonal: (id) => request('DELETE', `/api/asistencia/personal/${id}`),
  // Cuentas de las tablets (sin límite)
  cuentas: () => request('GET', '/api/asistencia/cuentas'),
  crearCuenta: (data) => request('POST', '/api/asistencia/cuentas', data),
  editarCuenta: (id, data) => request('PUT', `/api/asistencia/cuentas/${id}`, data),
  eliminarCuenta: (id) => request('DELETE', `/api/asistencia/cuentas/${id}`),
  // Dispositivos e IP de cada marca
  dispositivos: () => request('GET', '/api/asistencia/dispositivos'),
  nombrarDispositivo: (id, nombre) => request('PUT', `/api/asistencia/dispositivos/${id}`, { nombre }),
  marcasIp: (f) => request('GET', '/api/asistencia/marcas-ip?' + new URLSearchParams(Object.entries(f || {}).filter(([, v]) => v)).toString()),
  cerrarSesiones: () => request('POST', '/api/asistencia/cuenta/cerrar-sesiones'),
  async foto(id, tipo){
    const res = await fetch(`${API_URL}/api/asistencia/${id}/foto/${tipo}`, { headers: { Authorization: 'Bearer ' + getToken() } });
    if(!res.ok) throw new Error('No se pudo cargar la foto');
    return res.blob();
  }
};

// Atención de pacientes fugaces (consulta: administrador y supervisor)
const Fugaces = {
  listar: (f) => request('GET', '/api/fugaces?' + new URLSearchParams(Object.entries(f || {}).filter(([, v]) => v)).toString())
};

const HistoriasClinicas = {
  listar: (filtros) => {
    const q = Object.entries(filtros || {}).filter(([, v]) => v !== '' && v !== null && v !== undefined)
      .map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
    return request('GET', '/api/hc' + (q ? '?' + q : ''));
  },
  getOne: (id) => request('GET', `/api/hc/${id}`),
  editar: (id, datos, motivo) => request('PUT', `/api/hc/${id}`, { datos, motivo }),
  // Reporte de atenciones (Excel) y clasificación por IA
  reporte: (f) => request('GET', '/api/hc/reporte?' + new URLSearchParams(Object.entries(f || {}).filter(([, v]) => v)).toString()),
  // HC rechazadas por el servidor y consumos registrados sin historia clínica
  pendientes: () => request('GET', '/api/hc/pendientes'),
  devolverSinHC: (hcClientId) => request('POST', '/api/hc/sin-hc/devolver', { hc_client_id: hcClientId }),
  // Atenciones (HC y fugaces) para el reporte de pacientes atendidos
  atenciones: (f) => request('GET', '/api/hc/atenciones?' + new URLSearchParams(Object.entries(f || {}).filter(([, v]) => v)).toString()),
  entrega: (id, data) => request('POST', `/api/hc/${id}/entrega`, data),
  firmaMedico: (id, firma) => request('POST', `/api/hc/${id}/firma-medico`, { firma }),
  // Sube el recibido de la IPS (foto o PDF) tal cual, sin JSON
  async subirAdjunto(id, archivo){
    let res;
    try {
      res = await fetch(`${API_URL}/api/hc/${id}/adjuntos`, {
        method: 'POST',
        headers: { 'Content-Type': archivo.type, 'Authorization': `Bearer ${getToken()}`, 'X-Nombre-Archivo': encodeURIComponent(archivo.name) },
        body: archivo
      });
    } catch(e){ throw new Error('Sin conexión con el servidor. Revisa la red e intenta de nuevo.'); }
    const data = await leerRespuesta(res);
    if(!res.ok) throw new Error(data.error || 'Error del servidor');
    return data;
  },
  // Descarga un adjunto (con la sesión) y devuelve un Blob
  async descargarAdjunto(id, aid){
    const res = await fetch(`${API_URL}/api/hc/${id}/adjuntos/${aid}`, { headers: { 'Authorization': `Bearer ${getToken()}` } });
    if(!res.ok){ const data = await leerRespuesta(res); throw new Error(data.error || 'No se pudo descargar el archivo'); }
    return res.blob();
  }
};

// ── UBICACIONES ──
const Ubicaciones = {
  getAll: () => request('GET', '/api/ubicaciones'),
  // Activas + temporales finalizadas (para los filtros de Reportes)
  getHistoricas: () => request('GET', '/api/ubicaciones?incluir_finalizadas=1'),
  // Municipios de Colombia (DIVIPOLA) para el buscador de ubicaciones
  municipios: () => request('GET', '/api/ubicaciones/municipios'),
  create: (nombre, municipio_codigo) => request('POST', '/api/ubicaciones', { nombre, municipio_codigo }),
  createTemporal: (nombre, bodega_ids, municipio_codigo) => request('POST', '/api/ubicaciones', { nombre, es_temporal: true, bodega_ids, municipio_codigo }),
  depositosPrestables: () => request('GET', '/api/ubicaciones/depositos-prestables'),
  agregarDepositos: (id, bodega_ids) => request('POST', `/api/ubicaciones/${id}/depositos`, { bodega_ids }),
  devolverDeposito: (id, bodegaId) => request('POST', `/api/ubicaciones/${id}/depositos/${bodegaId}/devolver`),
  finalizar: (id) => request('POST', `/api/ubicaciones/${id}/finalizar`),
  update: (id, nombre, municipio_codigo) => request('PUT', `/api/ubicaciones/${id}`, { nombre, municipio_codigo }),
  delete: (id) => request('DELETE', `/api/ubicaciones/${id}`)
};

// ── SKUs ──
const SKUs = {
  getGlobales: () => request('GET', '/api/skus/globales'),
  createGlobal: (data) => request('POST', '/api/skus/globales', data),
  updateGlobal: (id, data) => request('PUT', `/api/skus/globales/${id}`, data),
  deleteGlobal: (id) => request('DELETE', `/api/skus/globales/${id}`),
  getSub: () => request('GET', '/api/skus/sub'),
  createSub: (data) => request('POST', '/api/skus/sub', data),
  deleteSub: (id) => request('DELETE', `/api/skus/sub/${id}`),
  historialSub: (params = {}) => request('GET', `/api/skus/sub/historial?${new URLSearchParams(params)}`),
  cambiosSub: (id) => request('GET', `/api/skus/sub/${id}/cambios`),
  // Devuelve { status, data } sin lanzar en 409: el servidor pide confirmar
  // cuando el cambio de proveedor/lote reemplaza o une el Sub-SKU
  updateSub: async (id, data) => {
    const res = await fetch(`${API_URL}/api/skus/sub/${id}`, { method:'PUT', headers: authHeaders(), body: JSON.stringify(data) });
    const json = await leerRespuesta(res);
    if(!res.ok && res.status !== 409) throw new Error(json.error || 'Error del servidor');
    return { status: res.status, data: json };
  },
  getStock: () => request('GET', '/api/skus/stock')
};

// ── MOVIMIENTOS ──
const Movimientos = {
  getAll: (params = {}) => {
    const query = new URLSearchParams(params).toString();
    return request('GET', `/api/movimientos${query ? '?' + query : ''}`);
  },
  entradaCompleta: (data) => request('POST', '/api/movimientos/entrada-completa', data),
  entrada: (data) => request('POST', '/api/movimientos/entrada', data),
  consumo: (data) => request('POST', '/api/movimientos/consumo', data),
  traslado: (data) => request('POST', '/api/movimientos/traslado', data),
  destruccion: (data) => request('POST', '/api/movimientos/destruccion', data),
  contingencia: (data) => request('POST', '/api/movimientos/contingencia', data),
  revertir: (id) => request('POST', `/api/movimientos/${id}/revertir`),
  getReporte: (params = {}) => {
    const query = new URLSearchParams(params).toString();
    return request('GET', `/api/movimientos/reportes${query ? '?' + query : ''}`);
  },
  // Igual que getReporte, pero avisa si el servidor recortó el resultado
  // (tope de filas): { filas, truncado }. Lo usa el Excel del historial.
  getReporteCompleto: async (params = {}) => {
    const query = new URLSearchParams(params).toString();
    const res = await fetch(`${API_URL}/api/movimientos/reportes${query ? '?' + query : ''}`, { headers: authHeaders() });
    const data = await leerRespuesta(res);
    if(!res.ok) throw new Error(data.error || 'Error del servidor');
    return { filas: data, truncado: res.headers.get('X-Reporte-Truncado') };
  }
};

// ── USUARIOS ──
const Usuarios = {
  getAll: () => request('GET', '/api/usuarios'),
  create: (data) => request('POST', '/api/usuarios', data),
  update: (id, data) => request('PUT', `/api/usuarios/${id}`, data),
  delete: (id) => request('DELETE', `/api/usuarios/${id}`)
};

// ── STOCK SEGURIDAD ──
const StockSeguridad = {
  getAll: () => request('GET', '/api/stock-seguridad'),
  createGrupo: (data) => request('POST', '/api/stock-seguridad/grupos', data),
  updateGrupo: (id, data) => request('PUT', `/api/stock-seguridad/grupos/${id}`, data),
  deleteGrupo: (id) => request('DELETE', `/api/stock-seguridad/grupos/${id}`),
  addItem: (data) => request('POST', '/api/stock-seguridad/items', data),
  updateItem: (id, data) => request('PUT', `/api/stock-seguridad/items/${id}`, data),
  deleteItem: (id) => request('DELETE', `/api/stock-seguridad/items/${id}`)
};

// ── EVENTOS ──
const Eventos = {
  getAll: () => request('GET', '/api/eventos'),
  getOne: (id) => request('GET', `/api/eventos/${id}`),
  getActivo: () => request('GET', '/api/eventos/activo'),
  getActivos: () => request('GET', '/api/eventos/activos'),
  create: (data) => request('POST', '/api/eventos', data),
  update: (id, data) => request('PUT', `/api/eventos/${id}`, data),
  // Vista completa del evento: datos, puntos, médicos y enfermeros de una vez
  guardarEstructura: (id, data) => request('PUT', `/api/eventos/${id}/estructura`, data),
  sugerenciaPuntos: (ubicacionId, excluir) => request('GET', `/api/eventos/sugerencia-puntos?ubicacion_id=${ubicacionId}${excluir ? '&excluir=' + excluir : ''}`),
  addEnfermero: (id, data) => request('POST', `/api/eventos/${id}/enfermeros`, data),
  updateEnfermero: (id, usuarioId, data) => request('PUT', `/api/eventos/${id}/enfermeros/${usuarioId}`, data),
  removeEnfermero: (id, usuarioId) => request('DELETE', `/api/eventos/${id}/enfermeros/${usuarioId}`),
  iniciar: (id) => request('POST', `/api/eventos/${id}/iniciar`),
  finalizar: (id) => request('POST', `/api/eventos/${id}/finalizar`),
  // Reabrir un evento finalizado por error (motivo obligatorio)
  reabrir: (id, data) => request('POST', `/api/eventos/${id}/reabrir`, data),
  // Sincronización tardía de un evento finalizado (motivo y horas)
  abrirSyncTardia: (id, data) => request('POST', `/api/eventos/${id}/sync-tardia`, data),
  cerrarSyncTardia: (id) => request('POST', `/api/eventos/${id}/sync-tardia/cerrar`),
  // Código de supervisor: asignar o cambiar (nunca se lee) y su rastro de usos
  codigoSupervisor: (id, codigo) => request('PUT', `/api/eventos/${id}/codigo-supervisor`, { codigo }),
  supervisorUsos: (id) => request('GET', `/api/eventos/${id}/supervisor-usos`),
  delete: (id) => request('DELETE', `/api/eventos/${id}`)
};