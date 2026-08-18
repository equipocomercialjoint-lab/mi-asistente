const { Notification } = require('electron');
const fs = require('fs');
const { all, run, logActivity } = require('./db/database');

// ---------------------------------------------------------------------------
// Centro de notificaciones (punto 16 del brief).
//
// Toda notificacion pasa por aqui y respeta:
//   1. El interruptor propio de su tipo.
//   2. El Modo privado (punto 49): oculta detalles, solo muestra el titulo.
//   3. Un anti-spam por tipo, para no repetir la misma alerta cada minuto.
// ---------------------------------------------------------------------------

const NOTIFICATION_TYPES = {
  archivo_nuevo: {
    label: 'Archivo nuevo en Descargas',
    description: 'Avisa cuando termina de descargarse un archivo.',
    default: true
  },
  documento_importante: {
    label: 'Documento importante',
    description: 'Solo cuando llega algo que parece factura, cotización o contrato.',
    default: true
  },
  resumen_diario: {
    label: 'Resumen diario',
    description: 'Una sola notificación al empezar el día con tu estado general.',
    default: true
  },
  descargas_saturada: {
    label: 'Descargas saturada',
    description: 'Cuando se acumulan muchos archivos sin organizar.',
    default: false
  },
  proyecto_nuevo: {
    label: 'Proyecto nuevo detectado',
    description: 'Cuando aparece una carpeta de proyecto que no está en tu inventario.',
    default: false
  }
};

const SETTING_PREFIX = 'notif_';
const COOLDOWNS_MS = {
  descargas_saturada: 12 * 60 * 60 * 1000, // maximo 2 veces al dia
  proyecto_nuevo: 60 * 60 * 1000
};

const lastSent = {};

// ---- Ajustes ----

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

function isEnabled(type) {
  const stored = getSetting(SETTING_PREFIX + type);
  if (stored === null) return NOTIFICATION_TYPES[type]?.default ?? false;
  return stored === 'true';
}

function setEnabled(type, enabled) {
  if (!NOTIFICATION_TYPES[type]) return { ok: false, error: 'Tipo de notificación desconocido.' };
  setSetting(SETTING_PREFIX + type, enabled ? 'true' : 'false');
  logActivity('actualizado', `Notificación "${NOTIFICATION_TYPES[type].label}" ${enabled ? 'activada' : 'desactivada'}`, null, null, 'usuario');
  return { ok: true };
}

function isPrivateMode() {
  return getSetting('modo_privado', 'false') === 'true';
}

function setPrivateMode(enabled) {
  setSetting('modo_privado', enabled ? 'true' : 'false');
  logActivity('actualizado', `Modo privado ${enabled ? 'activado' : 'desactivado'}`, null, null, 'usuario');
  return { ok: true };
}

function getSettings() {
  const types = Object.entries(NOTIFICATION_TYPES).map(([key, meta]) => ({
    key,
    label: meta.label,
    description: meta.description,
    enabled: isEnabled(key)
  }));
  return {
    types,
    privateMode: isPrivateMode(),
    downloadsThreshold: Number(getSetting('descargas_umbral', '30'))
  };
}

// ---- Envio ----

function notify(type, title, body) {
  if (!isEnabled(type)) return { sent: false, reason: 'desactivada' };
  if (!Notification.isSupported()) return { sent: false, reason: 'no soportado' };

  const cooldown = COOLDOWNS_MS[type];
  if (cooldown && lastSent[type] && Date.now() - lastSent[type] < cooldown) {
    return { sent: false, reason: 'en espera' };
  }

  // Modo privado: nunca exponer contenido en la notificacion (punto 49).
  const safeBody = isPrivateMode() ? 'Abre Mi Asistente para ver los detalles.' : body;

  new Notification({ title, body: safeBody }).show();
  lastSent[type] = Date.now();
  return { sent: true };
}

// ---- Disparadores concretos ----

const CATEGORIAS_IMPORTANTES = ['facturas', 'cotizaciones', 'contratos'];

// Se llama desde downloadWatcher cuando entra un archivo.
function onNewFile(fileName, category) {
  if (CATEGORIAS_IMPORTANTES.includes(category)) {
    notify(
      'documento_importante',
      '📄 Documento importante detectado',
      `${fileName} parece ${category.replace(/s$/, '')}. Está pendiente de revisar.`
    );
  } else {
    notify('archivo_nuevo', '🔔 Archivo nuevo en Descargas', `${fileName} (${category.replace('_', ' ')})`);
  }
}

function checkDownloadsThreshold(downloadsPath) {
  if (!isEnabled('descargas_saturada')) return;

  let count = 0;
  try {
    count = fs.readdirSync(downloadsPath, { withFileTypes: true }).filter((e) => e.isFile()).length;
  } catch {
    return;
  }

  const threshold = Number(getSetting('descargas_umbral', '30'));
  if (count < threshold) return;

  notify(
    'descargas_saturada',
    '📂 Tu carpeta Descargas está saturada',
    `Tienes ${count} archivos sin organizar. Pídeme "organiza mis descargas" cuando quieras.`
  );
}

function notifyNewProject(projectName) {
  notify('proyecto_nuevo', '💻 Proyecto nuevo detectado', `Encontré "${projectName}" y no está en tu inventario.`);
}

// Resumen diario: solo una vez por dia natural.
function sendDailySummary() {
  if (!isEnabled('resumen_diario')) return { sent: false };

  const today = new Date().toISOString().slice(0, 10);
  if (getSetting('ultimo_resumen_diario') === today) return { sent: false, reason: 'ya enviado hoy' };

  const pendientes = all(`SELECT COUNT(*) c FROM tasks WHERE status = 'pendiente'`)[0].c;
  const docs = all(`SELECT COUNT(*) c FROM documents WHERE status = 'pendiente'`)[0].c;
  const nuevos = all(`SELECT COUNT(*) c FROM documents WHERE date(detected_at) = date('now')`)[0].c;

  // Si no hay nada que reportar, mejor callar.
  if (pendientes === 0 && docs === 0 && nuevos === 0) {
    setSetting('ultimo_resumen_diario', today);
    return { sent: false, reason: 'sin novedades' };
  }

  const partes = [];
  if (pendientes > 0) partes.push(`${pendientes} pendiente(s)`);
  if (docs > 0) partes.push(`${docs} documento(s) por revisar`);
  if (nuevos > 0) partes.push(`${nuevos} archivo(s) nuevo(s)`);

  const result = notify('resumen_diario', '☀️ Buenos días', `Tienes ${partes.join(', ')}.`);
  if (result.sent) setSetting('ultimo_resumen_diario', today);
  return result;
}

module.exports = {
  NOTIFICATION_TYPES,
  getSettings,
  setEnabled,
  setPrivateMode,
  isPrivateMode,
  notify,
  onNewFile,
  checkDownloadsThreshold,
  notifyNewProject,
  sendDailySummary
};
