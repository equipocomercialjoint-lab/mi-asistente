-- Esquema base de datos Asistente Personal (SQLite)

CREATE TABLE IF NOT EXISTS projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    location TEXT NOT NULL,
    description TEXT,
    technologies TEXT,          -- JSON array como texto
    created_at TEXT,
    last_modified TEXT,
    status TEXT DEFAULT 'desconocido',   -- en_desarrollo | pausado | completado | archivado
    client_or_area TEXT,
    url TEXT,
    repository TEXT,
    notes TEXT,
    important_files TEXT,       -- JSON array como texto
    important_commands TEXT,    -- JSON array como texto
    source TEXT DEFAULT 'manual', -- manual | claude_code | claude_design | auto_scan
    detected_at TEXT,
    created_in_app TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS documents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    file_name TEXT NOT NULL,
    original_path TEXT NOT NULL,
    current_path TEXT,
    file_type TEXT,             -- pdf, docx, xlsx, imagen, zip, etc
    category TEXT,               -- factura, cotizacion, contrato, etc
    project_id INTEGER,
    status TEXT DEFAULT 'pendiente', -- pendiente | en_proceso | completado | archivado
    detected_at TEXT DEFAULT (datetime('now')),
    moved_at TEXT,
    size_bytes INTEGER,
    notes TEXT,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    description TEXT,
    project_id INTEGER,
    category TEXT,
    related_user TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL
);

-- Nunca contrasenas en texto plano: solo referencia + blob cifrado (safeStorage)
CREATE TABLE IF NOT EXISTS credentials (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    service_name TEXT NOT NULL,
    project_id INTEGER,
    username TEXT,
    encrypted_secret BLOB,       -- cifrado con Electron safeStorage (DPAPI)
    url TEXT,
    notes TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    last_accessed_at TEXT,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    description TEXT,
    project_id INTEGER,
    document_id INTEGER,
    status TEXT DEFAULT 'pendiente', -- pendiente | en_proceso | completado | archivado
    due_date TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    completed_at TEXT,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL,
    FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS activities (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    action_type TEXT NOT NULL,   -- detectado | movido | eliminado | creado | actualizado | aprobado | rechazado
    entity_type TEXT,            -- project | document | link | credential | task
    entity_id INTEGER,
    description TEXT NOT NULL,
    performed_by TEXT DEFAULT 'sistema', -- sistema | usuario
    created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS folders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    path TEXT NOT NULL UNIQUE,
    label TEXT,
    is_monitored INTEGER DEFAULT 0,  -- 0/1
    monitor_level INTEGER DEFAULT 1, -- 1 analizar, 2 sugerir, 3 mover, 4 eliminar
    added_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS tags (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS entity_tags (
    tag_id INTEGER NOT NULL,
    entity_type TEXT NOT NULL,   -- project | document | link
    entity_id INTEGER NOT NULL,
    PRIMARY KEY (tag_id, entity_type, entity_id),
    FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT
);

CREATE INDEX IF NOT EXISTS idx_documents_status ON documents(status);
CREATE INDEX IF NOT EXISTS idx_documents_project ON documents(project_id);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
CREATE INDEX IF NOT EXISTS idx_activities_created ON activities(created_at);
CREATE INDEX IF NOT EXISTS idx_links_project ON links(project_id);
CREATE INDEX IF NOT EXISTS idx_credentials_project ON credentials(project_id);
