const fs = require('fs');
const path = require('path');
const { config } = require('./config');
const { encrypt, decrypt } = require('./crypto');

// ---------------------------------------------------------------------------
// Almacenamiento en JSON plano sobre disco.
//
// OJO CON RENDER: en el plan gratuito el disco es efimero y se borra en cada
// reinicio. Por eso el refresh token puede venir tambien de GOOGLE_REFRESH_TOKEN
// (variable de entorno), que si sobrevive. El disco es solo cache.
//
// Lo que se guarda:
//   - tokens de Google (cifrados)
//   - ids de correos ya vistos, para no notificar dos veces
//   - recordatorios de reunion ya enviados
//   - ultimos datos leidos, para que la app local los sincronice
// ---------------------------------------------------------------------------

const STATE_FILE = 'state.json';

const DEFAULT_STATE = {
  version: 1,
  google: { encryptedRefreshToken: null, authorizedAt: null, email: null },
  seenEmailIds: [],
  sentReminders: [],
  lastSnapshot: { updatedAt: null, emails: [], events: [] },
  log: []
};

let state = null;

function getStatePath() {
  return path.join(config.dataDir, STATE_FILE);
}

function load() {
  if (state) return state;

  try {
    const filePath = getStatePath();
    if (fs.existsSync(filePath)) {
      state = { ...DEFAULT_STATE, ...JSON.parse(fs.readFileSync(filePath, 'utf-8')) };
      return state;
    }
  } catch (err) {
    console.error(`No se pudo leer el estado guardado, se empieza limpio: ${err.message}`);
  }

  state = structuredClone(DEFAULT_STATE);
  return state;
}

function save() {
  try {
    if (!fs.existsSync(config.dataDir)) fs.mkdirSync(config.dataDir, { recursive: true });
    fs.writeFileSync(getStatePath(), JSON.stringify(load(), null, 2));
  } catch (err) {
    // En disco efimero esto puede fallar: no es fatal, seguimos en memoria.
    console.error(`No se pudo guardar el estado: ${err.message}`);
  }
}

// ---- Tokens de Google ----

function saveRefreshToken(refreshToken, email = null) {
  const s = load();
  s.google.encryptedRefreshToken = encrypt(refreshToken);
  s.google.authorizedAt = new Date().toISOString();
  if (email) s.google.email = email;
  save();
}

// Prioriza la variable de entorno: es la unica que sobrevive a un reinicio
// en planes con disco efimero.
function getRefreshToken() {
  if (config.google.refreshToken) return config.google.refreshToken;

  const s = load();
  if (!s.google.encryptedRefreshToken) return null;

  try {
    return decrypt(s.google.encryptedRefreshToken);
  } catch (err) {
    console.error(`No se pudo descifrar el token guardado: ${err.message}`);
    return null;
  }
}

function isAuthorized() {
  return Boolean(getRefreshToken());
}

function getAuthInfo() {
  const s = load();
  return {
    authorized: isAuthorized(),
    fromEnv: Boolean(config.google.refreshToken),
    authorizedAt: s.google.authorizedAt,
    email: s.google.email
  };
}

function revokeLocal() {
  const s = load();
  s.google.encryptedRefreshToken = null;
  s.google.authorizedAt = null;
  s.google.email = null;
  save();
}

// ---- Deduplicacion ----

const MAX_SEEN = 500;

function hasSeenEmail(id) {
  return load().seenEmailIds.includes(id);
}

function markEmailSeen(id) {
  const s = load();
  if (s.seenEmailIds.includes(id)) return;
  s.seenEmailIds.push(id);
  if (s.seenEmailIds.length > MAX_SEEN) {
    s.seenEmailIds = s.seenEmailIds.slice(-MAX_SEEN);
  }
  save();
}

// Un recordatorio se identifica por evento + minutos de antelacion,
// para no repetir el aviso de "15 minutos" cada vuelta del poller.
function reminderKey(eventId, minutesBefore, startTime) {
  return `${eventId}|${minutesBefore}|${startTime}`;
}

function hasSentReminder(eventId, minutesBefore, startTime) {
  return load().sentReminders.includes(reminderKey(eventId, minutesBefore, startTime));
}

function markReminderSent(eventId, minutesBefore, startTime) {
  const s = load();
  const key = reminderKey(eventId, minutesBefore, startTime);
  if (s.sentReminders.includes(key)) return;
  s.sentReminders.push(key);
  if (s.sentReminders.length > MAX_SEEN) {
    s.sentReminders = s.sentReminders.slice(-MAX_SEEN);
  }
  save();
}

// ---- Snapshot para la app local ----

function saveSnapshot(emails, events) {
  const s = load();
  s.lastSnapshot = { updatedAt: new Date().toISOString(), emails, events };
  save();
}

function getSnapshot() {
  return load().lastSnapshot;
}

// ---- Resumen diario ----

function wasDailySummarySent(dateKey) {
  return load().lastDailySummary === dateKey;
}

function markDailySummarySent(dateKey) {
  const s = load();
  s.lastDailySummary = dateKey;
  save();
}

// ---- Bitacora ----

const MAX_LOG = 100;

function addLog(type, message) {
  const s = load();
  s.log.unshift({ at: new Date().toISOString(), type, message });
  if (s.log.length > MAX_LOG) s.log = s.log.slice(0, MAX_LOG);
  save();
}

function getLog() {
  return load().log;
}

// Solo para pruebas: reinicia el estado en memoria.
function _reset() {
  state = structuredClone(DEFAULT_STATE);
}

module.exports = {
  saveRefreshToken,
  getRefreshToken,
  isAuthorized,
  getAuthInfo,
  revokeLocal,
  hasSeenEmail,
  markEmailSeen,
  hasSentReminder,
  markReminderSent,
  saveSnapshot,
  getSnapshot,
  wasDailySummarySent,
  markDailySummarySent,
  addLog,
  getLog,
  _reset
};
