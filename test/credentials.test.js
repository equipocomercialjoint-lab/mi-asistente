// Prueba del ciclo de credenciales dentro de Electron (safeStorage requiere el proceso principal).
// Ejecutar: npx electron test/credentials.test.js
const { app } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');

app.whenReady().then(async () => {
  const db = require('../src/main/db/database');
  const testDbPath = path.join(os.tmpdir(), `cred_test_${Date.now()}.db`);
  await db.initDatabase(testDbPath);

  const cred = require('../src/main/credentialManager');
  const log = (label, value) => console.log(`${label}: ${JSON.stringify(value)}`);

  console.log('=== PRUEBA DE CREDENCIALES ===');
  log('Cifrado disponible', cred.isEncryptionAvailable());
  log('Tiene contrasena maestra (esperado false)', cred.hasMasterPassword());

  // Guardar sin desbloquear debe fallar
  log('Guardar bloqueado (esperado ok:false)', cred.saveCredential({ service_name: 'X', secret: 'y' }));

  // Contrasena debil rechazada
  log('Contrasena corta (esperado ok:false)', cred.setMasterPassword('123'));

  // Configurar contrasena valida
  log('Configurar contrasena', cred.setMasterPassword('MiClaveSegura2026'));
  log('Desbloqueado tras configurar', cred.isUnlocked());

  // Guardar credencial
  const SECRET = 'sk-super-secreto-12345';
  log('Guardar credencial', cred.saveCredential({
    service_name: 'Supabase',
    username: 'admin@wjc.com',
    secret: SECRET,
    url: 'https://supabase.com'
  }));

  // La lista NO debe contener el secreto
  const list = cred.listCredentials();
  const listStr = JSON.stringify(list);
  log('Lista credenciales', list);
  log('¿Lista filtra el secreto? (esperado true)', !listStr.includes(SECRET));
  log('¿Lista incluye encrypted_secret? (esperado false)', listStr.includes('encrypted_secret'));

  // Verificar que en disco NO esta en texto plano
  // (persist() tiene debounce de 300ms, esperamos a que escriba)
  await new Promise((r) => setTimeout(r, 800));
  const rawDb = fs.readFileSync(testDbPath);
  log('¿Secreto en texto plano en el .db? (esperado false)', rawDb.includes(Buffer.from(SECRET)));

  // Revelar con sesion desbloqueada
  const revealed = cred.revealSecret(list[0].id);
  log('Revelar', revealed);
  log('¿Descifrado correcto? (esperado true)', revealed.secret === SECRET);

  // Bloquear y reintentar
  cred.lock();
  log('Revelar bloqueado (esperado ok:false)', cred.revealSecret(list[0].id));
  log('Copiar bloqueado (esperado ok:false)', cred.copyToClipboard(list[0].id));
  log('Eliminar bloqueado (esperado ok:false)', cred.deleteCredential(list[0].id));

  // Contrasena incorrecta
  log('Unlock con clave mala (esperado ok:false)', cred.verifyMasterPassword('claveIncorrecta'));
  log('Unlock con clave correcta (esperado ok:true)', cred.verifyMasterPassword('MiClaveSegura2026'));

  // Actualizar sin secreto conserva el anterior
  cred.saveCredential({ id: list[0].id, service_name: 'Supabase PROD', username: 'admin@wjc.com', secret: '' });
  const after = cred.revealSecret(list[0].id);
  log('¿Secreto conservado tras editar sin cambiarlo? (esperado true)', after.secret === SECRET);

  fs.unlinkSync(testDbPath);
  console.log('=== FIN ===');
  app.quit();
});
