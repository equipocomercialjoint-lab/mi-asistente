// Prueba del centro de notificaciones. Usa una base temporal, no toca la real.
// Ejecutar: npx electron test/notifications.test.js
const { app } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');

app.whenReady().then(async () => {
  const db = require('../src/main/db/database');
  const testDbPath = path.join(os.tmpdir(), `notif_test_${Date.now()}.db`);
  await db.initDatabase(testDbPath);

  const n = require('../src/main/notificationManager');
  const log = (label, value) => console.log(`${label}: ${JSON.stringify(value)}`);

  console.log('=== PRUEBA DE NOTIFICACIONES ===');

  // Valores por defecto
  const s = n.getSettings();
  console.log('Defaults:');
  s.types.forEach((t) => console.log(`  ${t.enabled ? 'ON ' : 'OFF'} ${t.key}`));
  log('Modo privado por defecto (esperado false)', s.privateMode);
  log('Umbral por defecto (esperado 30)', s.downloadsThreshold);

  // Una desactivada no debe enviar
  log('Notificar tipo desactivado (esperado sent:false)', n.notify('descargas_saturada', 'X', 'Y'));

  // Activar y reintentar
  n.setEnabled('descargas_saturada', true);
  log('Tras activar (esperado sent:true)', n.notify('descargas_saturada', 'Prueba', 'Cuerpo'));

  // Anti-spam: la segunda seguida no debe salir
  log('Segunda inmediata (esperado sent:false, en espera)', n.notify('descargas_saturada', 'Prueba', 'Cuerpo'));

  // Desactivar de nuevo
  n.setEnabled('descargas_saturada', false);
  log('Tras desactivar (esperado sent:false)', n.notify('descargas_saturada', 'X', 'Y'));

  // Tipo invalido
  log('Tipo invalido (esperado ok:false)', n.setEnabled('no_existe', true));

  // Modo privado
  n.setPrivateMode(true);
  log('Modo privado activo (esperado true)', n.isPrivateMode());
  log('Persistencia del ajuste', n.getSettings().privateMode);
  n.setPrivateMode(false);

  // Documento importante vs archivo normal
  console.log('\n-- Enrutado de archivos --');
  console.log('Factura -> deberia ir a documento_importante');
  n.onNewFile('Factura-001.pdf', 'facturas');
  console.log('Imagen -> deberia ir a archivo_nuevo');
  n.onNewFile('foto.jpg', 'imagen');

  // Resumen diario sin datos: debe callar
  log('\nResumen diario sin novedades (esperado sent:false)', n.sendDailySummary());

  // Con datos
  db.run(`INSERT INTO tasks (title, status) VALUES ('Tarea prueba', 'pendiente')`);
  db.run(`DELETE FROM settings WHERE key = 'ultimo_resumen_diario'`);
  log('Resumen diario con datos (esperado sent:true)', n.sendDailySummary());
  log('Segundo intento el mismo dia (esperado sent:false)', n.sendDailySummary());

  await new Promise((r) => setTimeout(r, 600));
  fs.unlinkSync(testDbPath);
  console.log('=== FIN ===');
  app.quit();
});
