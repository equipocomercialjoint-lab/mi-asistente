const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

let SQL = null;
let db = null;
let dbFilePath = null;
let saveTimer = null;

async function initDatabase(targetPath) {
  const dir = path.dirname(targetPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  dbFilePath = targetPath;
  SQL = await initSqlJs();

  if (fs.existsSync(targetPath)) {
    const fileBuffer = fs.readFileSync(targetPath);
    db = new SQL.Database(fileBuffer);
  } else {
    db = new SQL.Database();
  }

  const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf-8');
  db.run(schema);
  persist();

  return db;
}

function getDatabase() {
  if (!db) {
    throw new Error('Database no inicializada. Llama a initDatabase() primero.');
  }
  return db;
}

// Guarda a disco con debounce para no escribir en cada insert individual.
function persist() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    if (!db || !dbFilePath) return;
    const data = db.export();
    fs.writeFileSync(dbFilePath, Buffer.from(data));
  }, 300);
}

function run(sql, params = []) {
  getDatabase().run(sql, params);
  persist();
}

function all(sql, params = []) {
  const stmt = getDatabase().prepare(sql);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject());
  }
  stmt.free();
  return rows;
}

function logActivity(actionType, description, entityType = null, entityId = null, performedBy = 'sistema') {
  run(
    `INSERT INTO activities (action_type, entity_type, entity_id, description, performed_by) VALUES (?, ?, ?, ?, ?)`,
    [actionType, entityType, entityId, description, performedBy]
  );
}

module.exports = { initDatabase, getDatabase, run, all, logActivity, persist };
