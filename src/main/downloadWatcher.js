const chokidar = require('chokidar');
const os = require('os');
const path = require('path');
const { classifyFile } = require('./fileManager');
const { all, run, logActivity } = require('./db/database');
const notifications = require('./notificationManager');

let watcher = null;

function getDownloadsPath() {
  return path.join(os.homedir(), 'Downloads');
}

// Evita duplicar un documento ya registrado si el watcher se reinicia.
function alreadyTracked(originalPath) {
  const rows = all(`SELECT id FROM documents WHERE original_path = ? LIMIT 1`, [originalPath]);
  return rows.length > 0;
}

// Solo detecta y clasifica (Nivel 1). NO mueve nada automaticamente.
function handleNewFile(filePath, mainWindow) {
  if (alreadyTracked(filePath)) return;

  const fileName = path.basename(filePath);
  const { category, destinationDir, reason } = classifyFile(filePath);

  let sizeBytes = null;
  try {
    sizeBytes = require('fs').statSync(filePath).size;
  } catch {
    return; // el archivo ya no existe (se movio/borro antes de terminar de descargar)
  }

  run(
    `INSERT INTO documents (file_name, original_path, current_path, file_type, category, status, detected_at, size_bytes, notes)
     VALUES (?, ?, ?, ?, ?, 'pendiente', datetime('now'), ?, ?)`,
    [fileName, filePath, filePath, path.extname(fileName), category, sizeBytes, `Sugerido: ${destinationDir} (${reason})`]
  );

  logActivity('detectado', `Nuevo archivo en Descargas: ${fileName} → sugerido ${category.replace('_', ' ')}`, 'document');

  // El centro de notificaciones decide si avisa y como, segun tus ajustes.
  notifications.onNewFile(fileName, category);
  notifications.checkDownloadsThreshold(getDownloadsPath());

  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('downloads:new-file', { fileName, category });
  }
}

function startDownloadWatcher(mainWindow) {
  const downloadsPath = getDownloadsPath();

  watcher = chokidar.watch(downloadsPath, {
    ignoreInitial: true, // no volcar los archivos ya existentes al primer arranque
    depth: 0,             // solo la carpeta Descargas, no subcarpetas
    awaitWriteFinish: {
      stabilityThreshold: 2000, // espera a que la descarga termine antes de clasificar
      pollInterval: 300
    }
  });

  watcher.on('add', (filePath) => handleNewFile(filePath, mainWindow));

  watcher.on('error', (err) => {
    logActivity('error', `Monitor de Descargas: ${err.message}`);
  });

  logActivity('sistema_iniciado', `Monitor de Descargas activo en ${downloadsPath}`);

  return watcher;
}

function stopDownloadWatcher() {
  if (watcher) {
    watcher.close();
    watcher = null;
  }
}

module.exports = { startDownloadWatcher, stopDownloadWatcher, getDownloadsPath };
