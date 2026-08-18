const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT_NAME = 'ASISTENTE PERSONAL';

const SUBFOLDERS = [
  '01_PROYECTOS',
  '02_DOCUMENTOS',
  '03_DESCARGAS_PENDIENTES',
  '04_LINKS',
  '05_CREDENCIALES',
  '06_IMPORTANTE',
  '07_PENDIENTES',
  '08_ARCHIVADOS',
  '09_REPORTES',
  '10_CONFIGURACION'
];

function getDesktopPath() {
  return path.join(os.homedir(), 'Desktop');
}

function getRootPath() {
  return path.join(getDesktopPath(), ROOT_NAME);
}

// Crea la carpeta raiz y subcarpetas si no existen. No sobrescribe nada existente.
function ensureStructure() {
  const root = getRootPath();
  const created = [];

  if (!fs.existsSync(root)) {
    fs.mkdirSync(root, { recursive: true });
    created.push(root);
  }

  for (const folder of SUBFOLDERS) {
    const full = path.join(root, folder);
    if (!fs.existsSync(full)) {
      fs.mkdirSync(full, { recursive: true });
      created.push(full);
    }
  }

  return { root, created };
}

module.exports = { getDesktopPath, getRootPath, ensureStructure, SUBFOLDERS, ROOT_NAME };
