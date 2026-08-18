const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { app } = require('electron');
const { all, run, logActivity, getDatabase, persist, initDatabase } = require('./db/database');
const { getRootPath } = require('./folderStructure');

// ---------------------------------------------------------------------------
// Backups (punto 19 del brief).
//
// Se respalda SOLO lo que produce el asistente: base de datos, configuracion,
// inventario de proyectos, links y metadatos. NUNCA se copian tus archivos
// personales ni carpetas de proyectos: eso podria ser gigabytes y el brief lo
// prohibe explicitamente sin preguntar.
//
// Formato: un unico .json comprimido con gzip, portable entre equipos.
// IMPORTANTE: los secretos cifrados NO se exportan. safeStorage/DPAPI ata la
// clave a la cuenta de Windows, asi que un secreto restaurado en otro equipo
// seria basura indescifrable. Se exporta la ficha de la credencial sin el
// secreto y se avisa al restaurar.
// ---------------------------------------------------------------------------

const BACKUP_VERSION = 1;

const TABLES_TO_BACKUP = [
  'projects',
  'documents',
  'links',
  'tasks',
  'activities',
  'folders',
  'tags',
  'entity_tags',
  'settings'
];

function getBackupDir() {
  return path.join(getRootPath(), '09_REPORTES', 'backups');
}

function timestamp() {
  return new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
}

// ---- Crear ----

function buildBackupPayload() {
  const data = {};

  for (const table of TABLES_TO_BACKUP) {
    data[table] = all(`SELECT * FROM ${table}`);
  }

  // Credenciales: ficha sin el secreto (ver nota de cabecera).
  data.credentials = all(
    `SELECT id, service_name, project_id, username, url, notes, created_at FROM credentials`
  );

  // El verificador de la contrasena maestra no se exporta: obligaria a
  // reconfigurarla en el equipo destino, que es lo correcto.
  data.settings = data.settings.filter(
    (s) => !['master_password_hash', 'master_password_salt'].includes(s.key)
  );

  return {
    version: BACKUP_VERSION,
    createdAt: new Date().toISOString(),
    appVersion: app.getVersion(),
    counts: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length])),
    data
  };
}

function createBackup(customPath = null) {
  try {
    const payload = buildBackupPayload();
    const json = JSON.stringify(payload);
    const compressed = zlib.gzipSync(Buffer.from(json, 'utf-8'), { level: 9 });

    let outPath = customPath;
    if (!outPath) {
      const dir = getBackupDir();
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      outPath = path.join(dir, `backup_${timestamp()}.json.gz`);
    }

    fs.writeFileSync(outPath, compressed);

    logActivity('creado', `Backup creado: ${path.basename(outPath)}`, null, null, 'usuario');

    return {
      ok: true,
      filePath: outPath,
      sizeBytes: compressed.length,
      counts: payload.counts,
      credentialsNote: payload.data.credentials.length > 0
    };
  } catch (err) {
    logActivity('error', `Fallo al crear backup: ${err.message}`);
    return { ok: false, error: err.message };
  }
}

// ---- Inspeccionar ----

function readBackupFile(filePath) {
  const raw = fs.readFileSync(filePath);
  const json = zlib.gunzipSync(raw).toString('utf-8');
  const payload = JSON.parse(json);

  if (!payload.version || !payload.data) {
    throw new Error('El archivo no tiene el formato de un backup válido.');
  }
  if (payload.version > BACKUP_VERSION) {
    throw new Error(`Este backup es de una versión más nueva (v${payload.version}) que la app.`);
  }
  return payload;
}

// Lee un backup sin aplicarlo, para que la UI muestre que contiene.
function inspectBackup(filePath) {
  try {
    const payload = readBackupFile(filePath);
    return {
      ok: true,
      createdAt: payload.createdAt,
      appVersion: payload.appVersion,
      counts: payload.counts,
      version: payload.version
    };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function listBackups() {
  const dir = getBackupDir();
  if (!fs.existsSync(dir)) return [];

  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json.gz'))
    .map((f) => {
      const full = path.join(dir, f);
      const stat = fs.statSync(full);
      return { fileName: f, filePath: full, sizeBytes: stat.size, createdAt: stat.mtime.toISOString() };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

// ---- Restaurar ----

function quoteIdent(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

function insertRows(table, rows) {
  if (!rows || rows.length === 0) return 0;

  let inserted = 0;
  for (const row of rows) {
    const columns = Object.keys(row);
    if (columns.length === 0) continue;

    const placeholders = columns.map(() => '?').join(', ');
    const columnList = columns.map(quoteIdent).join(', ');
    const values = columns.map((c) => row[c]);

    try {
      // OR IGNORE: si el backup trae algo que choca con una restriccion,
      // se salta esa fila en vez de abortar la restauracion completa.
      getDatabase().run(`INSERT OR IGNORE INTO ${quoteIdent(table)} (${columnList}) VALUES (${placeholders})`, values);
      inserted++;
    } catch {
      // fila corrupta: se ignora y se sigue
    }
  }
  return inserted;
}

// Restaura reemplazando el contenido. Crea un backup de seguridad ANTES,
// para que una restauracion equivocada nunca sea un callejon sin salida.
function restoreBackup(filePath) {
  let safetyBackup = null;

  try {
    const payload = readBackupFile(filePath);

    // Red de seguridad obligatoria (punto 24: backup antes de operacion masiva)
    safetyBackup = createBackup(path.join(getBackupDir(), `pre_restauracion_${timestamp()}.json.gz`));
    if (!safetyBackup.ok) {
      return { ok: false, error: `No se pudo crear el backup de seguridad previo: ${safetyBackup.error}` };
    }

    const db = getDatabase();
    const restored = {};

    db.run('BEGIN TRANSACTION');
    try {
      // Se vacian en orden inverso a las dependencias.
      const clearOrder = ['entity_tags', 'tags', 'activities', 'tasks', 'links', 'documents', 'projects', 'folders', 'settings'];
      for (const table of clearOrder) {
        db.run(`DELETE FROM ${quoteIdent(table)}`);
      }

      // Se insertan en orden de dependencias: projects primero.
      const insertOrder = ['projects', 'folders', 'documents', 'links', 'tasks', 'tags', 'entity_tags', 'activities', 'settings'];
      for (const table of insertOrder) {
        restored[table] = insertRows(table, payload.data[table]);
      }

      db.run('COMMIT');
    } catch (err) {
      db.run('ROLLBACK');
      throw err;
    }

    persist();

    logActivity(
      'restaurado',
      `Backup restaurado desde ${path.basename(filePath)} (respaldo previo: ${path.basename(safetyBackup.filePath)})`,
      null,
      null,
      'usuario'
    );

    return {
      ok: true,
      restored,
      safetyBackupPath: safetyBackup.filePath,
      // Las credenciales no se restauran: ver nota de cabecera.
      credentialsSkipped: (payload.data.credentials || []).length
    };
  } catch (err) {
    logActivity('error', `Fallo al restaurar backup: ${err.message}`);
    return {
      ok: false,
      error: err.message,
      safetyBackupPath: safetyBackup?.ok ? safetyBackup.filePath : null
    };
  }
}

// ---- Backup automatico ----

function shouldRunAutoBackup() {
  const rows = all(`SELECT value FROM settings WHERE key = 'backup_automatico'`);
  const enabled = rows.length > 0 ? rows[0].value === 'true' : true; // activado por defecto
  if (!enabled) return false;

  const last = all(`SELECT value FROM settings WHERE key = 'ultimo_backup_auto'`);
  const today = new Date().toISOString().slice(0, 10);
  return last.length === 0 || last[0].value !== today;
}

// Un backup al dia, y conserva solo los ultimos N automaticos.
function runAutoBackup(keep = 7) {
  if (!shouldRunAutoBackup()) return { ok: false, reason: 'ya existe backup de hoy' };

  const result = createBackup();
  if (!result.ok) return result;

  const today = new Date().toISOString().slice(0, 10);
  run(`INSERT INTO settings (key, value) VALUES ('ultimo_backup_auto', ?) ON CONFLICT(key) DO UPDATE SET value = ?`, [
    today,
    today
  ]);

  // Rotacion: borra los automaticos mas viejos, nunca los "pre_restauracion".
  const autos = listBackups().filter((b) => b.fileName.startsWith('backup_'));
  for (const old of autos.slice(keep)) {
    try {
      fs.unlinkSync(old.filePath);
      logActivity('eliminado', `Backup antiguo rotado: ${old.fileName}`);
    } catch {
      /* si falla el borrado no es critico */
    }
  }

  return result;
}

function setAutoBackup(enabled) {
  run(`INSERT INTO settings (key, value) VALUES ('backup_automatico', ?) ON CONFLICT(key) DO UPDATE SET value = ?`, [
    enabled ? 'true' : 'false',
    enabled ? 'true' : 'false'
  ]);
  logActivity('actualizado', `Backup automático ${enabled ? 'activado' : 'desactivado'}`, null, null, 'usuario');
  return { ok: true };
}

function isAutoBackupEnabled() {
  const rows = all(`SELECT value FROM settings WHERE key = 'backup_automatico'`);
  return rows.length > 0 ? rows[0].value === 'true' : true;
}

module.exports = {
  createBackup,
  inspectBackup,
  listBackups,
  restoreBackup,
  runAutoBackup,
  setAutoBackup,
  isAutoBackupEnabled,
  getBackupDir
};
