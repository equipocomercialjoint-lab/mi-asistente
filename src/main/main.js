const { app, BrowserWindow } = require('electron');
const path = require('path');
const { ensureStructure } = require('./folderStructure');
const { initDatabase, logActivity } = require('./db/database');
const { registerIpcHandlers } = require('./ipc');
const { startDownloadWatcher, stopDownloadWatcher } = require('./downloadWatcher');
const notifications = require('./notificationManager');
const tray = require('./trayManager');
const backups = require('./backupManager');

let mainWindow = null;

// Arranque silencioso: cuando Windows lo lanza al inicio de sesion pasa --hidden
// para que se quede en la bandeja sin abrir ventana.
const startHidden = process.argv.includes('--hidden');

// Una sola instancia: evita duplicados si el usuario abre la app estando ya
// corriendo en la bandeja, o si el inicio automatico se dispara dos veces.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => showWindow());
  main();
}

function showWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    show: !startHidden,
    title: 'Mi Asistente',
    icon: tray.getIconPath(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  // Cerrar la ventana esconde la app en la bandeja en vez de terminarla,
  // para que el monitor de Descargas siga trabajando.
  mainWindow.on('close', (event) => {
    if (!app.isQuitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
}

function main() {
  app.whenReady().then(async () => {
    // Fase 1: estructura de carpetas (no destructivo, no sobrescribe nada existente)
    const { root, created } = ensureStructure();
    if (created.length > 0) {
      console.log(`Estructura creada en: ${root}`);
    }

    // Fase 2: base de datos local, vive dentro de 10_CONFIGURACION
    const dbPath = path.join(root, '10_CONFIGURACION', 'asistente.db');
    await initDatabase(dbPath);

    if (created.length > 0) {
      logActivity('creado', `Estructura inicial de carpetas creada en ${root}`);
    }
    logActivity('sistema_iniciado', `Asistente Personal iniciado${startHidden ? ' (en segundo plano)' : ''}`);

    registerIpcHandlers();
    createWindow();

    // Fase 12: icono en la bandeja del sistema
    tray.createTray(mainWindow, showWindow);

    // Fase 5: monitoreo en vivo de la carpeta Descargas (solo detecta y clasifica, no mueve nada)
    startDownloadWatcher(mainWindow);

    // Fase 10: resumen diario, una sola vez por dia. Se retrasa unos segundos
    // para no competir con la ventana abriendo.
    setTimeout(() => notifications.sendDailySummary(), 6000);

    // Fase 11: backup automatico diario de la base del asistente.
    // Solo metadatos propios, nunca tus archivos personales.
    setTimeout(() => {
      const result = backups.runAutoBackup();
      if (result.ok) console.log(`Backup automático creado: ${result.filePath}`);
    }, 10000);

    // Mantiene actualizados los contadores del menu de la bandeja.
    setInterval(() => tray.refreshMenu(mainWindow, showWindow), 60000);

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  // No cerrar la app al cerrar la ventana: vive en la bandeja.
  app.on('window-all-closed', () => {
    // Intencionalmente vacio en Windows: se sale solo desde el menu de la bandeja.
  });

  app.on('before-quit', () => {
    app.isQuitting = true;
    stopDownloadWatcher();
    tray.destroyTray();
  });
}
