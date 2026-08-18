const { google } = require('googleapis');
const { config } = require('../config');
const store = require('../store');

// ---------------------------------------------------------------------------
// OAuth con Google usando SOLO permisos de lectura (punto 46 del brief:
// "el asistente solamente debe tener los permisos que realmente necesita").
//
// No se piden permisos de envio, borrado ni modificacion. Aunque alguien
// comprometiera el token, no podria mandar correos ni borrar nada.
// ---------------------------------------------------------------------------

const SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/userinfo.email'
];

function getRedirectUri() {
  return `${config.baseUrl}/auth/google/callback`;
}

function createClient() {
  if (!config.google.clientId || !config.google.clientSecret) {
    throw new Error('Faltan GOOGLE_CLIENT_ID y GOOGLE_CLIENT_SECRET.');
  }
  return new google.auth.OAuth2(config.google.clientId, config.google.clientSecret, getRedirectUri());
}

// URL a la que el usuario entra para autorizar.
function getAuthUrl(state) {
  return createClient().generateAuthUrl({
    access_type: 'offline',   // necesario para obtener refresh token
    prompt: 'consent',        // fuerza refresh token aunque ya haya autorizado antes
    scope: SCOPES,
    state
  });
}

// Intercambia el codigo del callback por tokens y guarda el refresh token.
async function handleCallback(code) {
  const client = createClient();
  const { tokens } = await client.getToken(code);

  if (!tokens.refresh_token) {
    throw new Error(
      'Google no devolvió refresh token. Revoca el acceso en https://myaccount.google.com/permissions y vuelve a autorizar.'
    );
  }

  client.setCredentials(tokens);

  // Averigua a que cuenta pertenece, para mostrarlo en el panel.
  let email = null;
  try {
    const oauth2 = google.oauth2({ version: 'v2', auth: client });
    const info = await oauth2.userinfo.get();
    email = info.data.email;
  } catch {
    /* no es critico */
  }

  store.saveRefreshToken(tokens.refresh_token, email);
  store.addLog('auth', `Cuenta de Google conectada${email ? `: ${email}` : ''}`);

  return { email, refreshToken: tokens.refresh_token };
}

// Cliente ya autenticado y listo para llamar a las APIs.
function getAuthorizedClient() {
  const refreshToken = store.getRefreshToken();
  if (!refreshToken) throw new Error('No hay ninguna cuenta de Google conectada.');

  const client = createClient();
  client.setCredentials({ refresh_token: refreshToken });
  return client;
}

// Revoca el acceso en Google y borra el token local (punto 45: permitir desconectar).
async function revoke() {
  const refreshToken = store.getRefreshToken();
  if (refreshToken) {
    try {
      await createClient().revokeToken(refreshToken);
    } catch (err) {
      // Aunque falle en Google, igual se borra localmente.
      console.error(`No se pudo revocar en Google: ${err.message}`);
    }
  }
  store.revokeLocal();
  store.addLog('auth', 'Cuenta de Google desconectada');
  return { ok: true, note: config.google.refreshToken ? 'Recuerda borrar también GOOGLE_REFRESH_TOKEN del entorno.' : null };
}

module.exports = { SCOPES, getAuthUrl, handleCallback, getAuthorizedClient, revoke, getRedirectUri };
