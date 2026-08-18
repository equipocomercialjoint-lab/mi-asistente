const { safeStorage, clipboard } = require('electron');
const crypto = require('crypto');
const { all, run, logActivity } = require('./db/database');

// ---------------------------------------------------------------------------
// MODELO DE SEGURIDAD
//
// 1. El secreto se cifra con safeStorage (DPAPI en Windows): la clave de cifrado
//    esta ligada a la cuenta de Windows del usuario. Copiar el .db a otro equipo
//    o abrirlo con otro usuario NO permite descifrarlo.
// 2. El texto plano del secreto nunca se envia al proceso renderer. Las acciones
//    de "copiar" y "revelar" se resuelven aqui, en el proceso principal.
// 3. La contrasena maestra no se almacena: se guarda salt + hash scrypt como
//    verificador. Sirve como segunda barrera ante alguien sentado frente al PC.
// 4. El desbloqueo vive solo en memoria y expira por inactividad.
// ---------------------------------------------------------------------------

const UNLOCK_TIMEOUT_MS = 5 * 60 * 1000;
const SCRYPT_KEYLEN = 64;

let unlockedUntil = 0;

function isEncryptionAvailable() {
  return safeStorage.isEncryptionAvailable();
}

// ---- Contrasena maestra ----

function getSetting(key) {
  const rows = all(`SELECT value FROM settings WHERE key = ?`, [key]);
  return rows.length > 0 ? rows[0].value : null;
}

function setSetting(key, value) {
  run(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = ?`, [key, value, value]);
}

function hasMasterPassword() {
  return getSetting('master_password_hash') !== null;
}

function deriveHash(password, salt) {
  return crypto.scryptSync(password, salt, SCRYPT_KEYLEN).toString('hex');
}

function setMasterPassword(password) {
  if (!password || password.length < 8) {
    return { ok: false, error: 'La contraseña maestra debe tener al menos 8 caracteres.' };
  }
  const salt = crypto.randomBytes(32).toString('hex');
  setSetting('master_password_salt', salt);
  setSetting('master_password_hash', deriveHash(password, salt));
  logActivity('creado', 'Contraseña maestra configurada', null, null, 'usuario');
  unlockedUntil = Date.now() + UNLOCK_TIMEOUT_MS;
  return { ok: true };
}

function verifyMasterPassword(password) {
  const salt = getSetting('master_password_salt');
  const storedHash = getSetting('master_password_hash');
  if (!salt || !storedHash) return { ok: false, error: 'No hay contraseña maestra configurada.' };

  const candidate = deriveHash(password, salt);
  // timingSafeEqual evita filtrar informacion por tiempo de comparacion.
  const match =
    candidate.length === storedHash.length &&
    crypto.timingSafeEqual(Buffer.from(candidate, 'hex'), Buffer.from(storedHash, 'hex'));

  if (!match) {
    logActivity('rechazado', 'Intento fallido de desbloqueo de credenciales', null, null, 'usuario');
    return { ok: false, error: 'Contraseña maestra incorrecta.' };
  }

  unlockedUntil = Date.now() + UNLOCK_TIMEOUT_MS;
  logActivity('aprobado', 'Credenciales desbloqueadas', null, null, 'usuario');
  return { ok: true };
}

function isUnlocked() {
  return Date.now() < unlockedUntil;
}

function lock() {
  unlockedUntil = 0;
}

function requireUnlocked() {
  if (!isUnlocked()) {
    return { ok: false, error: 'Sesión bloqueada. Ingresa tu contraseña maestra.' };
  }
  return null;
}

// ---- CRUD de credenciales ----

function listCredentials() {
  // Nunca se selecciona encrypted_secret aqui: la UI no debe recibirlo jamas.
  return all(
    `SELECT c.id, c.service_name, c.project_id, c.username, c.url, c.notes,
            c.created_at, c.last_accessed_at, p.name AS project_name
     FROM credentials c
     LEFT JOIN projects p ON p.id = c.project_id
     ORDER BY c.service_name ASC`
  );
}

function saveCredential(cred) {
  if (!isEncryptionAvailable()) {
    return { ok: false, error: 'El cifrado del sistema no está disponible. No se guardará ninguna credencial en texto plano.' };
  }
  const locked = requireUnlocked();
  if (locked) return locked;

  if (!cred.service_name) return { ok: false, error: 'El nombre del servicio es obligatorio.' };

  const encrypted = cred.secret ? safeStorage.encryptString(cred.secret) : null;

  if (cred.id) {
    if (encrypted) {
      run(
        `UPDATE credentials SET service_name=?, project_id=?, username=?, url=?, notes=?, encrypted_secret=? WHERE id=?`,
        [cred.service_name, cred.project_id || null, cred.username || '', cred.url || '', cred.notes || '', encrypted, cred.id]
      );
    } else {
      // Sin secreto nuevo: se conserva el cifrado existente.
      run(
        `UPDATE credentials SET service_name=?, project_id=?, username=?, url=?, notes=? WHERE id=?`,
        [cred.service_name, cred.project_id || null, cred.username || '', cred.url || '', cred.notes || '', cred.id]
      );
    }
    logActivity('actualizado', `Credencial actualizada: ${cred.service_name}`, 'credential', cred.id, 'usuario');
  } else {
    run(
      `INSERT INTO credentials (service_name, project_id, username, url, notes, encrypted_secret) VALUES (?,?,?,?,?,?)`,
      [cred.service_name, cred.project_id || null, cred.username || '', cred.url || '', cred.notes || '', encrypted]
    );
    logActivity('creado', `Credencial registrada: ${cred.service_name}`, 'credential', null, 'usuario');
  }

  return { ok: true };
}

function deleteCredential(id) {
  const locked = requireUnlocked();
  if (locked) return locked;

  const rows = all(`SELECT service_name FROM credentials WHERE id = ?`, [id]);
  const name = rows.length > 0 ? rows[0].service_name : `#${id}`;
  run(`DELETE FROM credentials WHERE id = ?`, [id]);
  logActivity('eliminado', `Credencial eliminada: ${name}`, 'credential', id, 'usuario');
  return { ok: true };
}

function decryptSecret(id) {
  const rows = all(`SELECT service_name, encrypted_secret FROM credentials WHERE id = ?`, [id]);
  if (rows.length === 0 || !rows[0].encrypted_secret) return null;

  // sql.js devuelve BLOB como Uint8Array
  const buffer = Buffer.from(rows[0].encrypted_secret);
  try {
    return { serviceName: rows[0].service_name, secret: safeStorage.decryptString(buffer) };
  } catch {
    return null;
  }
}

// Copia al portapapeles SIN que el texto plano pase por el renderer.
function copyToClipboard(id) {
  const locked = requireUnlocked();
  if (locked) return locked;

  const result = decryptSecret(id);
  if (!result) return { ok: false, error: 'No se pudo descifrar la credencial.' };

  clipboard.writeText(result.secret);
  logActivity('copiado', `Credencial copiada al portapapeles: ${result.serviceName}`, 'credential', id, 'usuario');

  // Limpia el portapapeles a los 30s para reducir la ventana de exposicion.
  setTimeout(() => {
    if (clipboard.readText() === result.secret) clipboard.clear();
  }, 30000);

  return { ok: true, message: 'Copiado. El portapapeles se limpiará en 30 segundos.' };
}

// Revela el secreto solo bajo peticion explicita y con sesion desbloqueada.
function revealSecret(id) {
  const locked = requireUnlocked();
  if (locked) return locked;

  const result = decryptSecret(id);
  if (!result) return { ok: false, error: 'No se pudo descifrar la credencial.' };

  logActivity('revelado', `Credencial revelada en pantalla: ${result.serviceName}`, 'credential', id, 'usuario');
  return { ok: true, secret: result.secret };
}

module.exports = {
  isEncryptionAvailable,
  hasMasterPassword,
  setMasterPassword,
  verifyMasterPassword,
  isUnlocked,
  lock,
  listCredentials,
  saveCredential,
  deleteCredential,
  copyToClipboard,
  revealSecret
};
