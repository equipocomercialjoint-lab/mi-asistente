const { shell, app } = require('electron');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { getRootPath, SUBFOLDERS } = require('./folderStructure');
const { all, logActivity } = require('./db/database');
const { getIcoPath } = require('./trayManager');

// ---------------------------------------------------------------------------
// Accesos directos en el escritorio (punto 12 del brief).
//
// Se agrupan en una carpeta "Mi Asistente" del escritorio para no ensuciarlo:
// el escritorio del usuario ya esta bastante cargado.
// Nunca se sobrescribe un acceso directo sin avisar.
// ---------------------------------------------------------------------------

const SHORTCUT_FOLDER = 'Mi Asistente';

function getDesktopPath() {
  return path.join(os.homedir(), 'Desktop');
}

function getShortcutFolder() {
  return path.join(getDesktopPath(), SHORTCUT_FOLDER);
}

function sanitizeName(name) {
  // Windows no admite estos caracteres en nombres de archivo.
  return name.replace(/[<>:"/\\|?*]/g, '-').trim().slice(0, 60);
}

// Crea un .lnk que abre una carpeta en el Explorador.
function createFolderShortcut(targetFolder, shortcutName, destFolder) {
  const linkPath = path.join(destFolder, `${sanitizeName(shortcutName)}.lnk`);

  const ok = shell.writeShortcutLink(linkPath, 'create', {
    target: targetFolder,
    description: `Abrir ${shortcutName}`
  });

  return { ok, linkPath };
}

// Acceso directo que lanza la propia aplicacion.
function createAppShortcut(destFolder) {
  const linkPath = path.join(destFolder, 'Mi Asistente.lnk');

  // Empaquetado: el exe directo. En desarrollo: electron.exe + ruta del proyecto.
  // La raiz se deriva de __dirname (siempre <raiz>/src/main), no de
  // app.getAppPath(), que cambia segun como se haya lanzado el proceso.
  const projectRoot = path.join(__dirname, '..', '..');

  const options = app.isPackaged
    ? { target: process.execPath, description: 'Abrir Mi Asistente' }
    : {
        target: process.execPath,
        args: `"${projectRoot}"`,
        description: 'Abrir Mi Asistente (desarrollo)'
      };

  // Windows solo acepta .ico como icono de acceso directo.
  const icoPath = getIcoPath();
  if (fs.existsSync(icoPath)) {
    options.icon = icoPath;
    options.iconIndex = 0;
  }

  const ok = shell.writeShortcutLink(linkPath, 'create', options);
  return { ok, linkPath };
}

// Crea el set principal: la app + las carpetas clave de ASISTENTE PERSONAL.
function createMainShortcuts() {
  const destFolder = getShortcutFolder();
  if (!fs.existsSync(destFolder)) fs.mkdirSync(destFolder, { recursive: true });

  const root = getRootPath();
  const results = [];

  const appResult = createAppShortcut(destFolder);
  results.push({ name: 'Mi Asistente (app)', ...appResult });

  // Carpetas mas usadas segun el punto 12 del brief.
  const CARPETAS_CLAVE = [
    { folder: '01_PROYECTOS', label: 'Proyectos' },
    { folder: '02_DOCUMENTOS', label: 'Documentos' },
    { folder: '03_DESCARGAS_PENDIENTES', label: 'Descargas pendientes' },
    { folder: '07_PENDIENTES', label: 'Pendientes' },
    { folder: '09_REPORTES', label: 'Reportes' }
  ];

  for (const { folder, label } of CARPETAS_CLAVE) {
    const target = path.join(root, folder);
    if (!fs.existsSync(target)) continue;
    results.push({ name: label, ...createFolderShortcut(target, label, destFolder) });
  }

  // Acceso a la carpeta Descargas real de Windows.
  const downloads = path.join(os.homedir(), 'Downloads');
  if (fs.existsSync(downloads)) {
    results.push({ name: 'Descargas (Windows)', ...createFolderShortcut(downloads, 'Descargas (Windows)', destFolder) });
  }

  const created = results.filter((r) => r.ok).length;
  logActivity('creado', `Accesos directos creados en el escritorio: ${created}`, null, null, 'usuario');

  return { ok: created > 0, folder: destFolder, created, results };
}

// Acceso directo a la carpeta de un proyecto registrado.
function createProjectShortcut(projectId) {
  const rows = all(`SELECT name, location FROM projects WHERE id = ?`, [projectId]);
  if (rows.length === 0) return { ok: false, error: 'Proyecto no encontrado.' };

  const project = rows[0];
  if (!fs.existsSync(project.location)) {
    return { ok: false, error: `La carpeta del proyecto ya no existe: ${project.location}` };
  }

  const destFolder = getShortcutFolder();
  if (!fs.existsSync(destFolder)) fs.mkdirSync(destFolder, { recursive: true });

  const result = createFolderShortcut(project.location, `Proyecto ${project.name}`, destFolder);
  if (result.ok) {
    logActivity('creado', `Acceso directo creado para el proyecto: ${project.name}`, 'project', projectId, 'usuario');
  }
  return { ...result, projectName: project.name, folder: destFolder };
}

function listShortcuts() {
  const destFolder = getShortcutFolder();
  if (!fs.existsSync(destFolder)) return [];
  return fs
    .readdirSync(destFolder)
    .filter((f) => f.endsWith('.lnk'))
    .map((f) => ({ fileName: f, filePath: path.join(destFolder, f) }));
}

module.exports = { createMainShortcuts, createProjectShortcut, listShortcuts, getShortcutFolder };
