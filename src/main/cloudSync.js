const { all, run, logActivity } = require('./db/database');

// ---------------------------------------------------------------------------
// Sincronizacion con el servicio en la nube (fases 35-50).
//
// El servicio vigila correo y calendario 24/7 aunque el PC este apagado.
// Al prender el equipo, la app local trae aqui lo que paso mientras tanto.
//
// La URL y la API key se guardan en settings; la key nunca se muestra
// completa en la interfaz.
// ---------------------------------------------------------------------------

function getSetting(key, fallback = null) {
  const rows = all(`SELECT value FROM settings WHERE key = ?`, [key]);
  return rows.length > 0 ? rows[0].value : fallback;
}

function setSetting(key, value) {
  run(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = ?`, [
    key,
    String(value),
    String(value)
  ]);
}

function getConfig() {
  const url = getSetting('cloud_url', '');
  const apiKey = getSetting('cloud_api_key', '');
  return {
    url,
    hasApiKey: Boolean(apiKey),
    // Nunca se devuelve la key completa a la interfaz.
    apiKeyPreview: apiKey ? `${apiKey.slice(0, 6)}${'•'.repeat(8)}` : '',
    configured: Boolean(url && apiKey),
    lastSync: getSetting('cloud_last_sync', null)
  };
}

function setConfig(url, apiKey) {
  const clean = String(url || '').trim().replace(/\/$/, '');

  if (clean && !/^https?:\/\//i.test(clean)) {
    return { ok: false, error: 'La URL debe empezar por http:// o https://' };
  }

  setSetting('cloud_url', clean);
  // Solo se reemplaza la key si el usuario escribio una nueva.
  if (apiKey && apiKey.trim()) {
    setSetting('cloud_api_key', apiKey.trim());
  }

  logActivity('actualizado', 'Configuración del servicio en la nube actualizada', null, null, 'usuario');
  return { ok: true };
}

// Apps Script solo acepta GET/POST con parametros en la URL, no cabeceras
// personalizadas. Se detecta por el dominio y se ajusta la llamada.
function isAppsScript(url) {
  return /script\.google\.com/i.test(url);
}

// Traduce una ruta de la API propia a lo que entiende Apps Script.
const APPS_SCRIPT_ACTIONS = {
  '/api/status': 'status',
  '/api/sync': 'sync',
  '/api/check': 'sync',            // Apps Script revisa por disparador, no bajo demanda
  '/api/test-notification': 'test'
};

async function request(path, options = {}) {
  const url = getSetting('cloud_url', '');
  const apiKey = getSetting('cloud_api_key', '');

  if (!url || !apiKey) {
    return { ok: false, error: 'El servicio en la nube no está configurado.' };
  }

  const appsScript = isAppsScript(url);

  let finalUrl;
  let finalOptions;

  if (appsScript) {
    const accion = APPS_SCRIPT_ACTIONS[path] || 'sync';
    finalUrl = `${url}?key=${encodeURIComponent(apiKey)}&accion=${accion}`;
    // Apps Script responde a GET; los POST se convierten en GET.
    finalOptions = { method: 'GET', redirect: 'follow' };
  } else {
    finalUrl = `${url}${path}`;
    finalOptions = {
      ...options,
      headers: { 'x-api-key': apiKey, 'content-type': 'application/json', ...(options.headers || {}) }
    };
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);

    const response = await fetch(finalUrl, { ...finalOptions, signal: controller.signal });
    clearTimeout(timeout);

    if (response.status === 401) {
      return { ok: false, error: 'API key rechazada por el servicio.' };
    }
    if (!response.ok) {
      return { ok: false, error: `El servicio respondió ${response.status}.` };
    }

    const data = await response.json();

    // Apps Script devuelve 200 con ok:false cuando la clave es incorrecta.
    if (data.ok === false && /api key/i.test(data.error || '')) {
      return { ok: false, error: 'API key rechazada por el servicio.' };
    }

    return data;
  } catch (err) {
    if (err.name === 'AbortError') {
      return { ok: false, error: 'El servicio no respondió a tiempo.' };
    }
    return { ok: false, error: `No se pudo conectar: ${err.message}` };
  }
}

async function getStatus() {
  return request('/api/status');
}

// Relaciona una reunion con un proyecto por coincidencia de nombre (punto 50).
function findRelatedProject(title) {
  if (!title) return null;

  const projects = all(`SELECT id, name FROM projects WHERE status != 'archivado'`);
  const lowerTitle = title.toLowerCase();

  for (const p of projects) {
    const nombre = p.name.toLowerCase();
    // Coincidencia en cualquier direccion: "Revisión Sistema Parqueadero"
    // debe emparejar con el proyecto "Sistema Parqueadero".
    if (lowerTitle.includes(nombre) || nombre.includes(lowerTitle)) {
      return p;
    }
  }
  return null;
}

// Trae del servicio lo ocurrido mientras el PC estuvo apagado.
async function sync() {
  const data = await request('/api/sync');
  if (!data.ok) return data;

  const events = (data.events || []).map((e) => ({
    ...e,
    relatedProject: findRelatedProject(e.title)
  }));

  const emails = data.emails || [];

  setSetting('cloud_last_sync', new Date().toISOString());
  setSetting('cloud_snapshot', JSON.stringify({ events, emails, updatedAt: data.updatedAt }));

  logActivity(
    'sincronizado',
    `Sincronización con la nube: ${events.length} reunión(es), ${emails.length} correo(s)`
  );

  return { ok: true, events, emails, updatedAt: data.updatedAt };
}

// Lee lo ultimo sincronizado, sin salir a la red.
function getCachedSnapshot() {
  const raw = getSetting('cloud_snapshot', null);
  if (!raw) return { events: [], emails: [], updatedAt: null };
  try {
    return JSON.parse(raw);
  } catch {
    return { events: [], emails: [], updatedAt: null };
  }
}

async function forceCheck() {
  return request('/api/check', { method: 'POST' });
}

async function testNotification() {
  return request('/api/test-notification', { method: 'POST' });
}

module.exports = {
  getConfig,
  setConfig,
  getStatus,
  sync,
  getCachedSnapshot,
  forceCheck,
  testNotification,
  findRelatedProject
};
