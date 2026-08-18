// ---------------------------------------------------------------------------
// Configuracion desde variables de entorno. NUNCA hardcodear credenciales.
// El servicio arranca aunque falten variables opcionales, pero avisa claramente
// que funciones quedan deshabilitadas.
// ---------------------------------------------------------------------------

function required(name) {
  const value = process.env[name];
  return value && value.trim() ? value.trim() : null;
}

const config = {
  port: Number(process.env.PORT) || 3000,

  // URL publica del servicio (necesaria para el callback de OAuth).
  // En Render se expone como RENDER_EXTERNAL_URL automaticamente.
  baseUrl: (process.env.BASE_URL || process.env.RENDER_EXTERNAL_URL || `http://localhost:${Number(process.env.PORT) || 3000}`).replace(/\/$/, ''),

  google: {
    clientId: required('GOOGLE_CLIENT_ID'),
    clientSecret: required('GOOGLE_CLIENT_SECRET'),
    // Si se define, sobrevive a reinicios sin volver a autorizar.
    refreshToken: required('GOOGLE_REFRESH_TOKEN')
  },

  telegram: {
    botToken: required('TELEGRAM_BOT_TOKEN'),
    chatId: required('TELEGRAM_CHAT_ID')
  },

  // Clave para cifrar tokens en reposo y para que la app local se autentique.
  encryptionKey: required('ENCRYPTION_KEY'),
  apiKey: required('API_KEY'),

  // Cada cuanto revisar correo y calendario.
  pollIntervalMs: Number(process.env.POLL_INTERVAL_MS) || 5 * 60 * 1000,

  // Minutos antes de una reunion en los que avisar (punto 37 del brief).
  reminderMinutes: (process.env.REMINDER_MINUTES || '60,15,5')
    .split(',')
    .map((m) => Number(m.trim()))
    .filter((m) => Number.isFinite(m) && m > 0)
    .sort((a, b) => b - a),

  timezone: process.env.TIMEZONE || 'America/Bogota',

  dataDir: process.env.DATA_DIR || './data'
};

// Diagnostico de que esta listo y que no.
function getStatus() {
  return {
    googleConfigured: Boolean(config.google.clientId && config.google.clientSecret),
    googleAuthorized: Boolean(config.google.refreshToken),
    telegramConfigured: Boolean(config.telegram.botToken && config.telegram.chatId),
    encryptionConfigured: Boolean(config.encryptionKey),
    apiConfigured: Boolean(config.apiKey)
  };
}

function assertMinimum() {
  const missing = [];
  if (!config.encryptionKey) missing.push('ENCRYPTION_KEY');
  if (!config.apiKey) missing.push('API_KEY');

  if (missing.length > 0) {
    throw new Error(
      `Faltan variables de entorno obligatorias: ${missing.join(', ')}.\n` +
        `Genera valores seguros con: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
    );
  }
}

module.exports = { config, getStatus, assertMinimum };
