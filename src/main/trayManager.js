const { app, Tray, Menu, nativeImage, shell } = require('electron');
const { execFileSync } = require('child_process');
const path = require('path');
const { all, run, logActivity } = require('./db/database');
const { getRootPath } = require('./folderStructure');
const credentials = require('./credentialManager');

// ---------------------------------------------------------------------------
// Bandeja del sistema + inicio con Windows (punto 22 del brief).
//
// Cerrar la ventana NO cierra la app: se esconde en la bandeja y sigue
// vigilando Descargas. Para salir de verdad hay que usar "Salir" del menu.
// ---------------------------------------------------------------------------

let tray = null;

function getIconPath() {
  return path.join(__dirname, '..', '..', 'assets', 'icon.png');
}

// Windows exige .ico para accesos directos y para el instalador.
function getIcoPath() {
  return path.join(__dirname, '..', '..', 'assets', 'icon.ico');
}

function getQuickStats() {
  const pendientes = all(`SELECT COUNT(*) c FROM tasks WHERE status = 'pendiente'`)[0].c;
  const docs = all(`SELECT COUNT(*) c FROM documents WHERE status = 'pendiente'`)[0].c;
  const proyectos = all(`SELECT COUNT(*) c FROM projects WHERE status != 'archivado'`)[0].c;
  return { pendientes, docs, proyectos };
}

// ---- Inicio automatico con Windows ----
//
// No usamos app.setLoginItemSettings(): en Windows escribe la ruta SIN comillas,
// lo que rompe si el perfil del usuario tiene espacios (ej: "JOINT BACKOFFICE"),
// y ademas getLoginItemSettings().openAtLogin lee mal ese caso y devuelve false
// aunque el arranque si este registrado. Gestionamos la clave Run directamente.

const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const RUN_VALUE_NAME = 'MiAsistente';

function getLaunchCommand() {
  // Empaquetado: el propio ejecutable. En desarrollo: electron.exe + ruta del proyecto.
  if (app.isPackaged) {
    return `"${process.execPath}" --hidden`;
  }
  return `"${process.execPath}" "${app.getAppPath()}" --hidden`;
}

function isAutoStartEnabled() {
  if (process.platform !== 'win32') return app.getLoginItemSettings().openAtLogin;
  try {
    execFileSync('reg', ['query', RUN_KEY, '/v', RUN_VALUE_NAME], { stdio: 'pipe' });
    return true;
  } catch {
    return false; // el valor no existe
  }
}

function setAutoStart(enabled) {
  if (process.platform !== 'win32') {
    app.setLoginItemSettings({ openAtLogin: enabled });
    return { ok: true, enabled };
  }

  try {
    if (enabled) {
      execFileSync('reg', ['add', RUN_KEY, '/v', RUN_VALUE_NAME, '/t', 'REG_SZ', '/d', getLaunchCommand(), '/f'], {
        stdio: 'pipe'
      });
    } else {
      execFileSync('reg', ['delete', RUN_KEY, '/v', RUN_VALUE_NAME, '/f'], { stdio: 'pipe' });
    }
  } catch (err) {
    return { ok: false, error: err.message, enabled: isAutoStartEnabled() };
  }

  logActivity('actualizado', `Inicio automático con Windows ${enabled ? 'activado' : 'desactivado'}`, null, null, 'usuario');
  return { ok: true, enabled: isAutoStartEnabled() };
}

// ---- Bandeja ----

function buildMenu(mainWindow, showWindow) {
  const stats = getQuickStats();

  return Menu.buildFromTemplate([
    { label: `Mi Asistente`, enabled: false },
    { type: 'separator' },
    { label: `📝 ${stats.pendientes} pendiente(s)`, enabled: false },
    { label: `📄 ${stats.docs} documento(s) por revisar`, enabled: false },
    { label: `💻 ${stats.proyectos} proyecto(s) activos`, enabled: false },
    { type: 'separator' },
    { label: 'Abrir Mi Asistente', click: showWindow },
    {
      label: 'Organizar mis descargas',
      click: () => {
        showWindow();
        // La UI se encarga de pedir confirmacion antes de mover nada.
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('tray:organize-downloads');
        }
      }
    },
    {
      label: 'Abrir carpeta ASISTENTE PERSONAL',
      click: () => shell.openPath(getRootPath())
    },
    { type: 'separator' },
    {
      label: '🔒 Bloquear credenciales',
      click: () => {
        credentials.lock();
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('tray:credentials-locked');
        }
      }
    },
    {
      label: 'Iniciar con Windows',
      type: 'checkbox',
      checked: isAutoStartEnabled(),
      click: (item) => {
        setAutoStart(item.checked);
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('tray:autostart-changed', item.checked);
        }
      }
    },
    { type: 'separator' },
    {
      label: 'Salir',
      click: () => {
        app.isQuitting = true;
        app.quit();
      }
    }
  ]);
}

function refreshMenu(mainWindow, showWindow) {
  if (!tray || tray.isDestroyed()) return;
  tray.setContextMenu(buildMenu(mainWindow, showWindow));
}

function createTray(mainWindow, showWindow) {
  const icon = nativeImage.createFromPath(getIconPath());
  // En Windows el icono de bandeja se ve mejor a 16px.
  tray = new Tray(icon.resize({ width: 16, height: 16 }));

  tray.setToolTip('Mi Asistente');
  tray.setContextMenu(buildMenu(mainWindow, showWindow));

  // Doble clic abre la ventana; el menu se refresca al desplegarlo.
  tray.on('double-click', showWindow);
  tray.on('right-click', () => refreshMenu(mainWindow, showWindow));

  return tray;
}

function destroyTray() {
  if (tray && !tray.isDestroyed()) {
    tray.destroy();
    tray = null;
  }
}

module.exports = { createTray, destroyTray, refreshMenu, isAutoStartEnabled, setAutoStart, getIconPath, getIcoPath };
