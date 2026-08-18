// Prueba de bandeja, inicio automatico e instancia unica.
// Ejecutar: npx electron test/tray.test.js
const { app, BrowserWindow } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');

app.whenReady().then(async () => {
  const db = require('../src/main/db/database');
  const testDbPath = path.join(os.tmpdir(), `tray_test_${Date.now()}.db`);
  await db.initDatabase(testDbPath);

  const tray = require('../src/main/trayManager');
  const log = (label, value) => console.log(`${label}: ${JSON.stringify(value)}`);

  console.log('=== PRUEBA BANDEJA / WINDOWS ===');

  // Icono existe y es valido
  const iconPath = tray.getIconPath();
  log('Icono existe', fs.existsSync(iconPath));
  log('Tamaño icono (bytes)', fs.statSync(iconPath).size);

  // Estado inicial del autostart (lo restauramos al final)
  const original = tray.isAutoStartEnabled();
  log('Autostart inicial', original);

  // Activar
  tray.setAutoStart(true);
  log('Tras activar (esperado true)', tray.isAutoStartEnabled());

  // Verifica que la ruta quede ENTRE COMILLAS: el perfil de usuario puede tener
  // espacios y sin comillas Windows intentaria ejecutar la ruta partida.
  const { execFileSync } = require('child_process');
  const raw = execFileSync('reg', [
    'query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', 'MiAsistente'
  ]).toString();
  const value = raw.split('REG_SZ')[1]?.trim() || '';
  console.log(`Comando registrado: ${value}`);
  log('Ruta entre comillas (esperado true)', value.startsWith('"'));
  log('Incluye --hidden (esperado true)', value.includes('--hidden'));

  // Desactivar
  tray.setAutoStart(false);
  log('Tras desactivar (esperado false)', tray.isAutoStartEnabled());

  // Restaurar el estado que tenia el usuario
  tray.setAutoStart(original);
  log('Restaurado al estado original', tray.isAutoStartEnabled() === original);

  // Crear bandeja real
  const win = new BrowserWindow({ show: false });
  const trayInstance = tray.createTray(win, () => win.show());
  log('Bandeja creada', trayInstance !== null && !trayInstance.isDestroyed());

  // Refrescar menu (lee contadores de la base)
  tray.refreshMenu(win, () => win.show());
  log('Menu refrescado sin error', true);

  // Instancia unica: el lock ya lo tiene este proceso
  log('Tiene lock de instancia unica', app.hasSingleInstanceLock());

  tray.destroyTray();
  log('Bandeja destruida', true);

  await new Promise((r) => setTimeout(r, 500));
  fs.unlinkSync(testDbPath);
  console.log('=== FIN ===');
  app.exit(0);
});
