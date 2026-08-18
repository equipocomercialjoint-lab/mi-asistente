// Prueba de backup y restauracion. Usa base temporal, no toca la real.
// Ejecutar: npx electron test/backup.test.js
const { app } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');
const zlib = require('zlib');

app.whenReady().then(async () => {
  const db = require('../src/main/db/database');
  const testDbPath = path.join(os.tmpdir(), `backup_test_${Date.now()}.db`);
  await db.initDatabase(testDbPath);

  const backups = require('../src/main/backupManager');
  const cred = require('../src/main/credentialManager');
  const log = (label, value) => console.log(`${label}: ${JSON.stringify(value)}`);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  console.log('=== PRUEBA DE BACKUP ===');

  // --- Datos de partida ---
  db.run(`INSERT INTO projects (name, location, status) VALUES ('Proyecto A', 'C:/a', 'en_desarrollo')`);
  db.run(`INSERT INTO projects (name, location, status) VALUES ('Proyecto B', 'C:/b', 'completado')`);
  db.run(`INSERT INTO links (name, url, project_id) VALUES ('Link A', 'https://a.com', 1)`);
  db.run(`INSERT INTO tasks (title, status) VALUES ('Tarea original', 'pendiente')`);
  db.run(`INSERT INTO documents (file_name, original_path, status) VALUES ('doc.pdf', 'C:/doc.pdf', 'pendiente')`);

  // Credencial con secreto real, para comprobar que NO se exporta
  const SECRET = 'clave-que-no-debe-viajar-987';
  cred.setMasterPassword('ClaveMaestra2026');
  cred.saveCredential({ service_name: 'ServicioSecreto', username: 'u', secret: SECRET });
  await wait(500);

  // --- Crear backup ---
  const created = backups.createBackup();
  log('Backup creado', { ok: created.ok, counts: created.counts });
  log('Archivo existe', fs.existsSync(created.filePath));

  // VERIFICACION CRITICA: el secreto no puede estar en el archivo
  const rawGz = fs.readFileSync(created.filePath);
  const contenido = zlib.gunzipSync(rawGz).toString('utf-8');
  log('¿Secreto en el backup? (esperado false)', contenido.includes(SECRET));
  log('¿Hash de contraseña maestra en el backup? (esperado false)', contenido.includes('master_password_hash'));
  log('¿Ficha de la credencial sí viaja (sin secreto)? (esperado true)', contenido.includes('ServicioSecreto'));

  // --- Inspeccionar sin aplicar ---
  const info = backups.inspectBackup(created.filePath);
  log('Inspección', { ok: info.ok, proyectos: info.counts.projects, links: info.counts.links });

  // --- Modificar la base DESPUES del backup ---
  db.run(`DELETE FROM projects WHERE name = 'Proyecto B'`);
  db.run(`INSERT INTO projects (name, location) VALUES ('Proyecto Nuevo Post-Backup', 'C:/nuevo')`);
  db.run(`UPDATE tasks SET title = 'Tarea MODIFICADA' WHERE id = 1`);
  await wait(500);
  log('Proyectos antes de restaurar', db.all('SELECT name FROM projects').map((r) => r.name));
  log('Tarea antes de restaurar', db.all('SELECT title FROM tasks')[0].title);

  // --- Restaurar ---
  const restored = backups.restoreBackup(created.filePath);
  log('Restauración ok', restored.ok);
  log('Filas restauradas', restored.restored);
  log('Credenciales omitidas (esperado 1)', restored.credentialsSkipped);
  log('Se creó respaldo de seguridad previo', fs.existsSync(restored.safetyBackupPath));

  await wait(500);
  log('Proyectos DESPUÉS de restaurar', db.all('SELECT name FROM projects').map((r) => r.name));
  log('Tarea DESPUÉS de restaurar (esperado "Tarea original")', db.all('SELECT title FROM tasks')[0].title);
  log('Link conserva su proyecto (esperado 1)', db.all('SELECT project_id FROM links')[0].project_id);

  // --- Backup corrupto no debe romper nada ---
  const badPath = path.join(os.tmpdir(), `corrupto_${Date.now()}.json.gz`);
  fs.writeFileSync(badPath, Buffer.from('esto no es un gzip valido'));
  const badResult = backups.restoreBackup(badPath);
  log('Restaurar archivo corrupto (esperado ok:false)', badResult.ok);
  await wait(300);
  log('Datos intactos tras intento fallido', db.all('SELECT COUNT(*) c FROM projects')[0].c);

  // --- Backup automatico: uno por dia ---
  const auto1 = backups.runAutoBackup();
  await wait(400);
  const auto2 = backups.runAutoBackup();
  log('Auto backup 1 (esperado ok:true)', auto1.ok);
  log('Auto backup 2 mismo día (esperado ok:false)', { ok: auto2.ok, reason: auto2.reason });

  // Limpieza
  await wait(500);
  const dir = backups.getBackupDir();
  if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  fs.unlinkSync(badPath);
  fs.unlinkSync(testDbPath);

  console.log('=== FIN ===');
  app.exit(0);
});
