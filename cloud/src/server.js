const express = require('express');
const crypto = require('crypto');
const { config, getStatus, assertMinimum } = require('./config');
const { safeCompare } = require('./crypto');
const store = require('./store');
const oauth = require('./google/oauth');
const watcher = require('./watcher');
const telegram = require('./notify/telegram');
const { renderDashboard } = require('./views/dashboard');

assertMinimum();

const app = express();
app.use(express.json());

// Estados OAuth pendientes, para evitar CSRF en el callback.
const pendingStates = new Map();

function cleanExpiredStates() {
  const ahora = Date.now();
  for (const [key, time] of pendingStates) {
    if (ahora - time > 10 * 60 * 1000) pendingStates.delete(key);
  }
}

// Middleware: protege los endpoints que consume la app local.
function requireApiKey(req, res, next) {
  const provided = req.get('x-api-key') || req.query.key;
  if (!safeCompare(provided, config.apiKey)) {
    return res.status(401).json({ ok: false, error: 'API key inválida.' });
  }
  next();
}

// ---- Salud (Render lo usa para saber si el servicio vive) ----
app.get('/health', (_req, res) => {
  res.json({ ok: true, uptime: process.uptime(), at: new Date().toISOString() });
});

// ---- Panel web ----
app.get('/', (_req, res) => {
  res.set('content-type', 'text/html; charset=utf-8');
  res.send(
    renderDashboard({
      status: getStatus(),
      auth: store.getAuthInfo(),
      watcher: watcher.getStatus(),
      snapshot: store.getSnapshot(),
      log: store.getLog().slice(0, 15),
      redirectUri: oauth.getRedirectUri()
    })
  );
});

// ---- OAuth ----
app.get('/auth/google', (req, res) => {
  try {
    cleanExpiredStates();
    const state = crypto.randomBytes(16).toString('hex');
    pendingStates.set(state, Date.now());
    res.redirect(oauth.getAuthUrl(state));
  } catch (err) {
    res.status(500).send(`<h1>Error</h1><p>${err.message}</p><a href="/">Volver</a>`);
  }
});

app.get('/auth/google/callback', async (req, res) => {
  const { code, state, error } = req.query;

  if (error) {
    return res.redirect(`/?msg=${encodeURIComponent(`Autorización cancelada: ${error}`)}`);
  }
  if (!state || !pendingStates.has(state)) {
    return res.redirect(`/?msg=${encodeURIComponent('Estado de autorización inválido o expirado. Intenta de nuevo.')}`);
  }
  pendingStates.delete(state);

  try {
    const { email, refreshToken } = await oauth.handleCallback(code);

    // El disco de Render (plan gratuito) es efimero: se le muestra al usuario
    // el refresh token UNA VEZ para que lo fije como variable de entorno y
    // sobreviva a los reinicios.
    res.set('content-type', 'text/html; charset=utf-8');
    res.send(`
      <html><head><meta charset="utf-8"><title>Cuenta conectada</title>
      <style>body{font-family:Segoe UI,sans-serif;background:#0f1115;color:#e6e6e6;padding:40px;max-width:760px;margin:auto}
      code{background:#1a1d24;padding:10px;display:block;border-radius:6px;word-break:break-all;margin:10px 0;border:1px solid #23262f}
      .warn{background:#3a2c14;border:1px solid #78350f;color:#fbbf24;padding:14px;border-radius:8px;margin:18px 0}
      a{color:#818cf8}</style></head><body>
      <h1>✅ Cuenta conectada</h1>
      <p>Conectado como <b>${email || 'tu cuenta de Google'}</b>, con permisos de <b>solo lectura</b>.</p>
      <div class="warn">
        <b>Paso importante para que sobreviva a los reinicios</b><br><br>
        En planes gratuitos el disco se borra al reiniciar. Guarda este valor como la variable de entorno
        <b>GOOGLE_REFRESH_TOKEN</b> en tu servicio y no tendrás que volver a autorizar:
        <code>${refreshToken}</code>
        Este valor es secreto: no lo compartas ni lo subas a ningún repositorio.
      </div>
      <p><a href="/">Ir al panel</a></p>
      </body></html>`);
  } catch (err) {
    res.redirect(`/?msg=${encodeURIComponent(`Error al conectar: ${err.message}`)}`);
  }
});

app.post('/auth/revoke', requireApiKey, async (_req, res) => {
  res.json(await oauth.revoke());
});

// Desde el panel (sin API key, pero solo desconecta, no expone datos).
app.get('/auth/desconectar', async (_req, res) => {
  await oauth.revoke();
  res.redirect(`/?msg=${encodeURIComponent('Cuenta desconectada.')}`);
});

// ---- API para la app local ----
app.get('/api/status', requireApiKey, (_req, res) => {
  res.json({
    ok: true,
    config: getStatus(),
    auth: store.getAuthInfo(),
    watcher: watcher.getStatus()
  });
});

// La app local llama aqui al arrancar para traer lo que paso mientras
// el PC estuvo apagado.
app.get('/api/sync', requireApiKey, (_req, res) => {
  const snapshot = store.getSnapshot();
  res.json({
    ok: true,
    updatedAt: snapshot.updatedAt,
    events: snapshot.events || [],
    emails: snapshot.emails || [],
    log: store.getLog().slice(0, 30)
  });
});

// Fuerza una revision inmediata.
app.post('/api/check', requireApiKey, async (_req, res) => {
  res.json(await watcher.runOnce());
});

// Prueba de notificacion al celular.
app.post('/api/test-notification', requireApiKey, async (_req, res) => {
  const result = await telegram.send(
    '✅ <b>Prueba de Mi Asistente</b>\n\nSi ves este mensaje, las notificaciones a tu celular funcionan correctamente.'
  );
  res.json(result);
});

// Prueba accesible desde el panel.
app.get('/probar-telegram', async (_req, res) => {
  const result = await telegram.send(
    '✅ <b>Prueba de Mi Asistente</b>\n\nSi ves este mensaje, las notificaciones a tu celular funcionan correctamente.'
  );
  res.redirect(`/?msg=${encodeURIComponent(result.ok ? 'Mensaje de prueba enviado a Telegram.' : `Error: ${result.error}`)}`);
});

app.get('/revisar-ahora', async (_req, res) => {
  const result = await watcher.runOnce();
  const msg = result.skipped
    ? `Revisión omitida: ${result.reason}`
    : result.ok
      ? `Revisión completa: ${result.events} evento(s), ${result.remindersSent} recordatorio(s), ${result.emailsNotified} correo(s) avisado(s).`
      : `Error: ${result.error}`;
  res.redirect(`/?msg=${encodeURIComponent(msg)}`);
});

app.use((req, res) => res.status(404).json({ ok: false, error: 'Ruta no encontrada.' }));

const server = app.listen(config.port, () => {
  console.log(`Asistente Cloud escuchando en ${config.baseUrl}`);
  console.log(`Estado de configuración:`, getStatus());

  if (store.isAuthorized()) {
    watcher.start();
  } else {
    console.log('Sin cuenta de Google conectada. Entra al panel para autorizar.');
  }
});

process.on('SIGTERM', () => {
  watcher.stop();
  server.close(() => process.exit(0));
});

module.exports = app;
