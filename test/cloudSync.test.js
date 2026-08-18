// Prueba de integracion: app local <-> servicio en la nube.
// Requiere el servicio corriendo en localhost:3899 con API_KEY=api-key-prueba-local
// Ejecutar: npx electron test/cloudSync.test.js
const { app } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');

const URL_SERVICIO = 'http://localhost:3899';
const API_KEY = 'api-key-prueba-local';

app.whenReady().then(async () => {
  const db = require('../src/main/db/database');
  const testDbPath = path.join(os.tmpdir(), `cloudsync_test_${Date.now()}.db`);
  await db.initDatabase(testDbPath);

  const cloud = require('../src/main/cloudSync');
  const log = (label, value) => console.log(`${label}: ${JSON.stringify(value)}`);

  console.log('=== PRUEBA DE SINCRONIZACIÓN CON LA NUBE ===');

  // Sin configurar
  log('Config inicial (esperado configured:false)', cloud.getConfig().configured);
  log('Sync sin configurar (esperado ok:false)', (await cloud.sync()).ok);

  // URL invalida
  log('URL inválida (esperado ok:false)', cloud.setConfig('no-es-una-url', 'x'));

  // Configuracion valida
  log('Configurar', cloud.setConfig(URL_SERVICIO, API_KEY));
  const cfg = cloud.getConfig();
  log('Configurado', { configured: cfg.configured, url: cfg.url });
  log('API key NO se expone completa', cfg.apiKeyPreview);

  // Estado real contra el servicio
  const status = await cloud.getStatus();
  log('Estado del servicio', { ok: status.ok, autorizado: status.auth?.authorized });

  // Sync real (el servicio no tiene datos, pero debe responder bien)
  const sync = await cloud.sync();
  log('Sync', { ok: sync.ok, eventos: sync.events?.length, correos: sync.emails?.length });

  // API key incorrecta debe ser rechazada
  cloud.setConfig(URL_SERVICIO, 'key-incorrecta');
  log('Con API key mala (esperado ok:false)', await cloud.getStatus());

  // Servicio inexistente
  cloud.setConfig('http://localhost:9999', API_KEY);
  const caido = await cloud.getStatus();
  log('Servicio caído (esperado ok:false)', { ok: caido.ok, error: caido.error?.slice(0, 50) });

  // Relacion reunion <-> proyecto (punto 50)
  console.log('\n--- Relación reunión ↔ proyecto ---');
  db.run(`INSERT INTO projects (name, location, status) VALUES ('Sistema Parqueadero', 'C:/p', 'en_desarrollo')`);
  db.run(`INSERT INTO projects (name, location, status) VALUES ('pos-cafeteria', 'C:/c', 'en_desarrollo')`);
  await new Promise((r) => setTimeout(r, 400));

  log('"Revisión Sistema Parqueadero"', cloud.findRelatedProject('Revisión Sistema Parqueadero')?.name);
  log('"Reunión pos-cafeteria semanal"', cloud.findRelatedProject('Reunión pos-cafeteria semanal')?.name);
  log('"Almuerzo con Juan" (esperado null)', cloud.findRelatedProject('Almuerzo con Juan'));

  await new Promise((r) => setTimeout(r, 500));
  fs.unlinkSync(testDbPath);
  console.log('=== FIN ===');
  app.exit(0);
});
