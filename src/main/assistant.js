const path = require('path');
const { shell } = require('electron');
const { all, logActivity } = require('./db/database');
const { LocalProvider } = require('./ai/LocalProvider');
const { ClaudeProvider } = require('./ai/ClaudeProvider');
const { getDownloadsPath } = require('./downloadWatcher');

// ---------------------------------------------------------------------------
// Motor del asistente. Resuelve la intencion con el proveedor local y solo
// consulta un proveedor remoto si el local no entendio y hay uno configurado.
//
// Las acciones de riesgo (mover archivos) NUNCA se ejecutan aqui: se devuelve
// una propuesta con action:'confirmar_organizacion' para que la UI pida permiso.
// ---------------------------------------------------------------------------

const localProvider = new LocalProvider();
const remoteProvider = new ClaudeProvider();

function getActiveProviders() {
  return {
    local: localProvider.isAvailable(),
    claude: remoteProvider.isAvailable()
  };
}

async function resolveIntent(text) {
  const localResult = await localProvider.parseIntent(text);
  if (localResult.intent !== 'desconocido') {
    return { ...localResult, provider: 'local' };
  }

  if (remoteProvider.isAvailable()) {
    const remoteResult = await remoteProvider.parseIntent(text);
    if (remoteResult.intent !== 'desconocido') {
      return { ...remoteResult, provider: 'claude' };
    }
  }

  return { ...localResult, provider: 'local' };
}

// ---- Helpers de consulta ----

function likeParam(query) {
  return `%${query}%`;
}

function findProjects(query) {
  return all(
    `SELECT * FROM projects WHERE name LIKE ? OR description LIKE ? OR notes LIKE ? OR location LIKE ? ORDER BY last_modified DESC`,
    [likeParam(query), likeParam(query), likeParam(query), likeParam(query)]
  );
}

function findDocuments(query) {
  return all(
    `SELECT * FROM documents WHERE file_name LIKE ? OR category LIKE ? OR notes LIKE ? ORDER BY detected_at DESC LIMIT 25`,
    [likeParam(query), likeParam(query), likeParam(query)]
  );
}

function findLinks(query) {
  return all(
    `SELECT l.*, p.name AS project_name FROM links l LEFT JOIN projects p ON p.id = l.project_id
     WHERE l.name LIKE ? OR l.url LIKE ? OR l.description LIKE ? OR l.category LIKE ? OR p.name LIKE ?
     ORDER BY l.created_at DESC`,
    [likeParam(query), likeParam(query), likeParam(query), likeParam(query), likeParam(query)]
  );
}

function findTasks(query) {
  return all(
    `SELECT * FROM tasks WHERE title LIKE ? OR description LIKE ? ORDER BY status ASC, due_date ASC LIMIT 15`,
    [likeParam(query), likeParam(query)]
  );
}

// ---- Manejadores por intencion ----

const handlers = {
  saludo() {
    const pendientes = all(`SELECT COUNT(*) c FROM tasks WHERE status = 'pendiente'`)[0].c;
    const docs = all(`SELECT COUNT(*) c FROM documents WHERE status = 'pendiente'`)[0].c;
    return {
      text: `¡Hola! Estoy listo.\n\nAhora mismo tienes ${pendientes} pendiente(s) y ${docs} documento(s) sin revisar.\n\nPregúntame algo como "¿qué tengo pendiente?" o "busca el proyecto del parqueadero".`
    };
  },

  ayuda() {
    return {
      text:
        'Esto es lo que puedo hacer por ahora:\n\n' +
        '• "¿Qué está pasando con mis proyectos?" — resumen general\n' +
        '• "¿Qué tengo pendiente?" — tus tareas\n' +
        '• "¿Qué documentos tengo pendientes?"\n' +
        '• "¿Qué archivos nuevos llegaron hoy?"\n' +
        '• "Organiza mis descargas" — te muestro una propuesta antes de mover nada\n' +
        '• "Muéstrame mis proyectos activos"\n' +
        '• "¿Dónde está el proyecto del parqueadero?"\n' +
        '• "Muéstrame los links del proyecto X"\n' +
        '• "Busca todo lo relacionado con Movistar"'
    };
  },

  resumen_general() {
    const proyectos = all(`SELECT COUNT(*) c FROM projects WHERE status != 'archivado'`)[0].c;
    const pendientes = all(`SELECT COUNT(*) c FROM tasks WHERE status = 'pendiente'`)[0].c;
    const docs = all(`SELECT COUNT(*) c FROM documents WHERE status = 'pendiente'`)[0].c;
    const links = all(`SELECT COUNT(*) c FROM links`)[0].c;
    const hoy = all(`SELECT COUNT(*) c FROM documents WHERE date(detected_at) = date('now')`)[0].c;

    const recientes = all(
      `SELECT name, last_modified FROM projects WHERE status != 'archivado' ORDER BY last_modified DESC LIMIT 3`
    );

    let text = `Este es tu estado actual:\n\n`;
    text += `📁 ${proyectos} proyecto(s) activos\n`;
    text += `📄 ${docs} documento(s) pendientes de revisar\n`;
    text += `📝 ${pendientes} pendiente(s)\n`;
    text += `🔗 ${links} link(s) guardados\n`;
    text += `🆕 ${hoy} archivo(s) nuevos hoy`;

    if (recientes.length > 0) {
      text += `\n\nÚltimos proyectos tocados:\n` + recientes.map((p) => `• ${p.name}`).join('\n');
    }

    return { text };
  },

  listar_pendientes() {
    const tasks = all(`SELECT * FROM tasks WHERE status != 'completado' ORDER BY due_date ASC, id ASC`);
    if (tasks.length === 0) return { text: 'No tienes pendientes registrados. 🎉' };

    const lines = tasks.map((t, i) => `${i + 1}. ${t.title}${t.due_date ? ` (vence ${t.due_date})` : ''}`);
    return { text: `Tienes ${tasks.length} pendiente(s):\n\n${lines.join('\n')}` };
  },

  documentos_pendientes() {
    const docs = all(`SELECT * FROM documents WHERE status = 'pendiente' ORDER BY detected_at DESC LIMIT 20`);
    if (docs.length === 0) return { text: 'No tienes documentos pendientes de revisar.' };

    const lines = docs.map((d) => `• ${d.file_name}${d.category ? ` — ${d.category}` : ''}`);
    return { text: `Tienes ${docs.length} documento(s) sin revisar:\n\n${lines.join('\n')}` };
  },

  archivos_nuevos() {
    const docs = all(`SELECT * FROM documents WHERE date(detected_at) = date('now') ORDER BY detected_at DESC`);
    if (docs.length === 0) return { text: 'Hoy no ha llegado ningún archivo nuevo a Descargas.' };

    const lines = docs.map((d) => `• ${d.file_name} — sugerido: ${d.category}`);
    return { text: `Hoy llegaron ${docs.length} archivo(s):\n\n${lines.join('\n')}` };
  },

  // Accion de riesgo: NO ejecuta. Devuelve la orden para que la UI pida confirmacion.
  organizar_descargas() {
    return {
      text: 'Voy a analizar tu carpeta de Descargas y te muestro la propuesta antes de mover nada.',
      action: 'proponer_organizacion',
      payload: { folderPath: getDownloadsPath() }
    };
  },

  listar_proyectos() {
    const projects = all(`SELECT * FROM projects WHERE status != 'archivado' ORDER BY last_modified DESC`);
    if (projects.length === 0) {
      return { text: 'No tienes proyectos registrados. Ve a Proyectos → "Buscar proyectos en mi PC" para detectarlos.' };
    }

    const lines = projects.map((p) => {
      const tech = p.technologies ? JSON.parse(p.technologies).join(', ') : '';
      return `• ${p.name}${tech ? ` — ${tech}` : ''}\n  ${p.location}`;
    });
    return { text: `Tienes ${projects.length} proyecto(s) activos:\n\n${lines.join('\n')}` };
  },

  buscar_proyecto(entities) {
    const query = entities.query;
    if (!query) return { text: '¿Qué proyecto buscas?' };

    const projects = findProjects(query);
    if (projects.length === 0) {
      return { text: `No encontré ningún proyecto que coincida con "${query}".` };
    }

    const p = projects[0];
    const tech = p.technologies ? JSON.parse(p.technologies).join(', ') : '—';
    let text = `Encontré el proyecto:\n\n`;
    text += `📁 ${p.name}\n`;
    text += `📍 ${p.location}\n`;
    text += `🛠 ${tech}\n`;
    text += `📊 Estado: ${p.status}\n`;
    if (p.repository) text += `🔗 Repo: ${p.repository}\n`;

    const links = all(`SELECT name, url FROM links WHERE project_id = ?`, [p.id]);
    if (links.length > 0) {
      text += `\nLinks asociados:\n` + links.map((l) => `• ${l.name}: ${l.url}`).join('\n');
    }

    if (projects.length > 1) {
      text += `\n\n(Hay ${projects.length - 1} coincidencia(s) más)`;
    }

    return { text, action: 'abrir_carpeta_disponible', payload: { location: p.location, projectName: p.name } };
  },

  links_de_proyecto(entities) {
    const query = entities.query;
    if (!query) return { text: '¿De qué proyecto quieres ver los links?' };

    const links = findLinks(query);
    if (links.length === 0) return { text: `No encontré links relacionados con "${query}".` };

    const lines = links.map((l) => `• ${l.name}${l.category ? ` [${l.category}]` : ''}\n  ${l.url}`);
    return { text: `Links relacionados con "${query}":\n\n${lines.join('\n')}` };
  },

  listar_links() {
    const links = all(
      `SELECT l.*, p.name AS project_name FROM links l LEFT JOIN projects p ON p.id = l.project_id ORDER BY p.name, l.name`
    );
    if (links.length === 0) return { text: 'No tienes links guardados todavía.' };

    const lines = links.map((l) => `• [${l.project_name || 'Sin proyecto'}] ${l.name}: ${l.url}`);
    return { text: `Tienes ${links.length} link(s):\n\n${lines.join('\n')}` };
  },

  // Busqueda transversal: proyectos + documentos + links (punto 17 del brief)
  buscar_todo(entities) {
    const query = entities.query;
    if (!query) return { text: '¿Qué quieres que busque?' };

    const projects = findProjects(query);
    const documents = findDocuments(query);
    const links = findLinks(query);
    const tasks = findTasks(query);
    const total = projects.length + documents.length + links.length + tasks.length;

    if (total === 0) {
      return { text: `No encontré nada relacionado con "${query}".` };
    }

    let text = `Encontré ${total} resultado(s) para "${query}":\n`;

    if (projects.length > 0) {
      text += `\n📁 PROYECTOS (${projects.length})\n`;
      text += projects.slice(0, 5).map((p) => `• ${p.name} — ${p.location}`).join('\n');
    }
    if (documents.length > 0) {
      text += `\n\n📄 DOCUMENTOS (${documents.length})\n`;
      text += documents.slice(0, 8).map((d) => `• ${d.file_name} (${d.status})`).join('\n');
    }
    if (links.length > 0) {
      text += `\n\n🔗 LINKS (${links.length})\n`;
      text += links.slice(0, 5).map((l) => `• ${l.name}: ${l.url}`).join('\n');
    }
    if (tasks.length > 0) {
      text += `\n\n📝 PENDIENTES (${tasks.length})\n`;
      text += tasks.slice(0, 5).map((t) => `• ${t.title} (${t.status})`).join('\n');
    }

    return { text };
  },

  desconocido(entities) {
    // Ultimo recurso: intenta una busqueda general antes de rendirse.
    const query = entities.query;
    if (query && query.length > 2) {
      const result = handlers.buscar_todo({ query });
      if (!result.text.startsWith('No encontré nada')) {
        return { text: `No entendí bien la pregunta, pero busqué "${query}":\n\n${result.text}` };
      }
    }
    return {
      text:
        'No entendí esa petición.\n\nEscribe "ayuda" para ver todo lo que puedo hacer.'
    };
  }
};

async function ask(text) {
  const { intent, entities, provider, confidence } = await resolveIntent(text);
  const handler = handlers[intent] || handlers.desconocido;
  const result = handler(entities || {});

  logActivity('consulta', `Pregunta al asistente: "${text}" → intención: ${intent}`, null, null, 'usuario');

  return { ...result, intent, provider, confidence };
}

// Abre una carpeta en el Explorador de Windows (accion segura, no destructiva).
async function openFolder(folderPath) {
  const error = await shell.openPath(folderPath);
  if (error) return { ok: false, error };
  logActivity('abierto', `Carpeta abierta: ${folderPath}`, null, null, 'usuario');
  return { ok: true };
}

module.exports = { ask, openFolder, getActiveProviders };
