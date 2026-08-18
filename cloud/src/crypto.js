const crypto = require('crypto');
const { config } = require('./config');

// ---------------------------------------------------------------------------
// Cifrado de tokens en reposo con AES-256-GCM.
//
// En el equipo local usamos DPAPI de Windows, pero aqui no existe: la clave
// viene de ENCRYPTION_KEY (variable de entorno, nunca en el codigo).
// GCM ademas autentica: si alguien altera el dato cifrado, el descifrado falla
// en vez de devolver basura silenciosamente.
// ---------------------------------------------------------------------------

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;

function getKey() {
  if (!config.encryptionKey) {
    throw new Error('ENCRYPTION_KEY no está configurada.');
  }
  // Deriva 32 bytes deterministas sin importar el largo de la variable.
  return crypto.createHash('sha256').update(config.encryptionKey).digest();
}

function encrypt(plainText) {
  if (plainText === null || plainText === undefined) return null;

  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, getKey(), iv);
  const encrypted = Buffer.concat([cipher.update(String(plainText), 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  // Formato: iv.authTag.datos (todo en base64)
  return `${iv.toString('base64')}.${authTag.toString('base64')}.${encrypted.toString('base64')}`;
}

function decrypt(payload) {
  if (!payload) return null;

  const parts = String(payload).split('.');
  if (parts.length !== 3) throw new Error('Formato de dato cifrado inválido.');

  const [ivB64, tagB64, dataB64] = parts;
  const decipher = crypto.createDecipheriv(ALGORITHM, getKey(), Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));

  return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8');
}

// Comparacion en tiempo constante para la API key (evita ataques por tiempo).
function safeCompare(a, b) {
  const bufA = Buffer.from(String(a || ''));
  const bufB = Buffer.from(String(b || ''));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

module.exports = { encrypt, decrypt, safeCompare };
