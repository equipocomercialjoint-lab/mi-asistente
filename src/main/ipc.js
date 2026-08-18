const { ipcMain, dialog, shell, BrowserWindow } = require('electron');
const path = require('path');
const { all, run, logActivity } = require('./db/database');
const { proposeOrganization, executeMoves } = require('./fileManager');
const { scanForProjects } = require('./projectScanner');
const credentials = require('./credentialManager');
const assistant = require('./assistant');
const notifications = require('./notificationManager');
const tray = require('./trayManager');
const backups = require('./backupManager');
const shortcuts = require('./shortcutManager');
const cloudSync = require('./cloudSync');

function registerIpcHandlers() {
  // ---- RESUMEN ----
  ipcMain.handle('summary:get', () => {
    const projects = all(`SELECT COUNT(*) as c FROM projects WHERE status != 'archivado'`)[0].c;
    const pendingDocs = all(`SELECT COUNT(*) as c FROM documents WHERE status = 'pendiente'`)[0].c;
    const links = all(`SELECT COUNT(*) as c FROM links`)[0].c;
    const pendingTasks = all(`SELECT COUNT(*) as c FROM tasks WHERE status = 'pendiente'`)[0].c;
    const newDocsToday = all(
      `SELECT COUNT(*) as c FROM documents WHERE date(detected_at) = date('now')`
    )[0].c;
    return { projects, pendingDocs, links, pendingTasks, newDocsToday };
  });

  // ---- PROYECTOS ----
  ipcMain.handle('projects:list', () => {
    return all(`SELECT * FROM projects ORDER BY last_modified DESC, name ASC`);
  });

  ipcMain.handle('projects:create', (_e, project) => {
    run(
      `INSERT INTO projects (name, location, description, technologies, status, client_or_area, url, repository, notes, source, created_at, last_modified)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', datetime('now'), datetime('now'))`,
      [
        project.name,
        project.location,
        project.description || '',
        JSON.stringify(project.technologies || []),
        project.status || 'en_desarrollo',
        project.client_or_area || '',
        project.url || '',
        project.repository || '',
        project.notes || ''
      ]
    );
    logActivity('creado', `Proyecto registrado: ${project.name}`, 'project');
    return { ok: true };
  });

  // ---- DETECTOR DE PROYECTOS (Fase 6) ----
  // Solo analiza y reporta. No modifica ningun proyecto original ni guarda nada aun.
  ipcMain.handle('projects:scan', (_e, rootFolders) => {
    const found = scanForProjects(rootFolders, 3);
    const existing = all(`SELECT location FROM projects`).map((r) => r.location);
    const withStatus = found.map((p) => ({ ...p, alreadyRegistered: existing.includes(p.location) }));
    logActivity('analizado', `Escaneo de proyectos: ${found.length} encontrado(s) en ${rootFolders.length} carpeta(s)`);

    const nuevos = withStatus.filter((p) => !p.alreadyRegistered);
    if (nuevos.length > 0) {
      notifications.notifyNewProject(nuevos.length === 1 ? nuevos[0].name : `${nuevos.length} proyectos`);
    }

    return withStatus;
  });

  // Guarda en la base solo los proyectos que el usuario aprobo en la UI.
  ipcMain.handle('projects:import', (_e, approvedProjects) => {
    let imported = 0;
    for (const p of approvedProjects) {
      const dup = all(`SELECT id FROM projects WHERE location = ? LIMIT 1`, [p.location]);
      if (dup.length > 0) continue;

      run(
        `INSERT INTO projects (name, location, description, technologies, repository, status, source, detected_at, last_modified, notes)
         VALUES (?, ?, ?, ?, ?, 'en_desarrollo', ?, datetime('now'), ?, ?)`,
        [p.name, p.location, p.description || '', JSON.stringify(p.technologies || []), p.repository || '', p.source || 'auto_scan', p.lastModified || null, p.notes || '']
      );
      imported++;
      logActivity('creado', `Proyecto importado del escaneo: ${p.name}`, 'project');
    }
    return { imported };
  });

  // ---- DOCUMENTOS ----
  ipcMain.handle('documents:list', (_e, filter) => {
    if (filter && filter.status) {
      return all(`SELECT * FROM documents WHERE status = ? ORDER BY detected_at DESC`, [filter.status]);
    }
    return all(`SELECT * FROM documents ORDER BY detected_at DESC`);
  });

  ipcMain.handle('documents:updateStatus', (_e, { id, status }) => {
    run(`UPDATE documents SET status = ? WHERE id = ?`, [status, id]);
    logActivity('actualizado', `Documento #${id} marcado como ${status}`, 'document', id);
    return { ok: true };
  });

  // ---- LINKS ----
  ipcMain.handle('links:list', () => {
    return all(`SELECT links.*, projects.name as project_name FROM links LEFT JOIN projects ON projects.id = links.project_id ORDER BY links.created_at DESC`);
  });

  ipcMain.handle('links:create', (_e, link) => {
    run(
      `INSERT INTO links (name, url, description, project_id, category, related_user) VALUES (?, ?, ?, ?, ?, ?)`,
      [link.name, link.url, link.description || '', link.project_id || null, link.category || '', link.related_user || '']
    );
    logActivity('creado', `Link registrado: ${link.name}`, 'link');
    return { ok: true };
  });

  ipcMain.handle('links:update', (_e, link) => {
    run(
      `UPDATE links SET name = ?, url = ?, description = ?, project_id = ?, category = ?, related_user = ? WHERE id = ?`,
      [link.name, link.url, link.description || '', link.project_id || null, link.category || '', link.related_user || '', link.id]
    );
    logActivity('actualizado', `Link actualizado: ${link.name}`, 'link', link.id);
    return { ok: true };
  });

  ipcMain.handle('links:delete', (_e, id) => {
    const rows = all(`SELECT name FROM links WHERE id = ?`, [id]);
    const name = rows.length > 0 ? rows[0].name : `#${id}`;
    run(`DELETE FROM links WHERE id = ?`, [id]);
    logActivity('eliminado', `Link eliminado: ${name}`, 'link', id, 'usuario');
    return { ok: true };
  });

  // Abre el link en el navegador predeterminado del sistema.
  ipcMain.handle('links:open', async (_e, url) => {
    if (!/^https?:\/\//i.test(url)) {
      return { ok: false, error: 'Solo se permiten URLs http o https.' };
    }
    await shell.openExternal(url);
    logActivity('abierto', `Link abierto: ${url}`, 'link', null, 'usuario');
    return { ok: true };
  });

  ipcMain.handle('links:categories', () => {
    return all(`SELECT DISTINCT category FROM links WHERE category != '' ORDER BY category`).map((r) => r.category);
  });

  // ---- CREDENCIALES (Fase 8) ----
  // El texto plano del secreto nunca se devuelve al renderer salvo en 'reveal',
  // que exige sesion desbloqueada y queda registrado en el historial.
  ipcMain.handle('credentials:status', () => ({
    encryptionAvailable: credentials.isEncryptionAvailable(),
    hasMasterPassword: credentials.hasMasterPassword(),
    unlocked: credentials.isUnlocked()
  }));

  ipcMain.handle('credentials:setMasterPassword', (_e, password) => credentials.setMasterPassword(password));
  ipcMain.handle('credentials:unlock', (_e, password) => credentials.verifyMasterPassword(password));
  ipcMain.handle('credentials:lock', () => {
    credentials.lock();
    return { ok: true };
  });

  ipcMain.handle('credentials:list', () => credentials.listCredentials());
  ipcMain.handle('credentials:save', (_e, cred) => credentials.saveCredential(cred));
  ipcMain.handle('credentials:delete', (_e, id) => credentials.deleteCredential(id));
  ipcMain.handle('credentials:copy', (_e, id) => credentials.copyToClipboard(id));
  ipcMain.handle('credentials:reveal', (_e, id) => credentials.revealSecret(id));

  // ---- TAREAS / PENDIENTES ----
  ipcMain.handle('tasks:list', (_e, filter) => {
    if (filter && filter.status) {
      return all(`SELECT * FROM tasks WHERE status = ? ORDER BY due_date ASC`, [filter.status]);
    }
    return all(`SELECT * FROM tasks ORDER BY status ASC, due_date ASC`);
  });

  ipcMain.handle('tasks:create', (_e, task) => {
    run(
      `INSERT INTO tasks (title, description, project_id, due_date, status) VALUES (?, ?, ?, ?, 'pendiente')`,
      [task.title, task.description || '', task.project_id || null, task.due_date || null]
    );
    logActivity('creado', `Tarea creada: ${task.title}`, 'task');
    return { ok: true };
  });

  ipcMain.handle('tasks:updateStatus', (_e, { id, status }) => {
    const completedAt = status === 'completado' ? `datetime('now')` : 'NULL';
    run(`UPDATE tasks SET status = ?, completed_at = ${completedAt} WHERE id = ?`, [status, id]);
    logActivity('actualizado', `Tarea #${id} marcada como ${status}`, 'task', id);
    return { ok: true };
  });

  // ---- ADMINISTRADOR DE ARCHIVOS (Fase 4) ----
  ipcMain.handle('files:chooseFolder', async () => {
    const result = await dialog.showOpenDialog({
      properties: ['openDirectory'],
      title: 'Selecciona una carpeta para analizar'
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });

  // Nivel 1 + 2: solo analiza y sugiere, no toca ningun archivo.
  ipcMain.handle('files:propose', (_e, folderPath) => {
    const proposal = proposeOrganization(folderPath);
    logActivity('analizado', `Analizada carpeta ${folderPath}: ${proposal.total} archivo(s) encontrados`);
    return proposal;
  });

  // Nivel 3: mueve solo lo que el usuario aprobo explicitamente en la UI.
  ipcMain.handle('files:execute', (_e, approvedItems) => {
    const results = executeMoves(approvedItems);

    for (const r of results) {
      if (!r.ok) continue;
      run(
        `INSERT INTO documents (file_name, original_path, current_path, file_type, category, status, detected_at, moved_at, size_bytes)
         VALUES (?, ?, ?, ?, ?, 'pendiente', datetime('now'), datetime('now'), ?)`,
        [r.fileName, r.originalPath, r.destinationPath, path.extname(r.fileName), r.category, r.sizeBytes]
      );
      logActivity('movido', `Movido "${r.fileName}" a ${r.destinationPath}`, 'document');
    }

    const failed = results.filter((r) => !r.ok);
    if (failed.length > 0) {
      logActivity('error', `${failed.length} archivo(s) no se pudieron mover`);
    }

    return results;
  });

  // ---- ASISTENTE LENGUAJE NATURAL (Fase 9) ----
  ipcMain.handle('assistant:ask', (_e, text) => assistant.ask(text));
  ipcMain.handle('assistant:providers', () => assistant.getActiveProviders());
  ipcMain.handle('assistant:openFolder', (_e, folderPath) => assistant.openFolder(folderPath));

  // ---- NOTIFICACIONES / CONFIGURACION (Fase 10) ----
  ipcMain.handle('notifications:getSettings', () => notifications.getSettings());
  ipcMain.handle('notifications:setEnabled', (_e, { type, enabled }) => notifications.setEnabled(type, enabled));
  ipcMain.handle('notifications:setPrivateMode', (_e, enabled) => notifications.setPrivateMode(enabled));
  ipcMain.handle('notifications:setThreshold', (_e, value) => {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 1) return { ok: false, error: 'El umbral debe ser un número mayor que 0.' };
    run(`INSERT INTO settings (key, value) VALUES ('descargas_umbral', ?) ON CONFLICT(key) DO UPDATE SET value = ?`, [String(n), String(n)]);
    return { ok: true };
  });
  ipcMain.handle('notifications:test', (_e, type) => {
    const result = notifications.notify(type, '🔔 Notificación de prueba', 'Si ves esto, las notificaciones funcionan correctamente.');
    return result.sent
      ? { ok: true, message: 'Notificación enviada.' }
      : { ok: false, error: `No se envió (${result.reason}). Actívala primero.` };
  });

  // ---- SISTEMA / WINDOWS (Fase 12) ----
  ipcMain.handle('system:getAutoStart', () => tray.isAutoStartEnabled());
  ipcMain.handle('system:setAutoStart', (_e, enabled) => tray.setAutoStart(enabled));
  ipcMain.handle('system:minimizeToTray', (event) => {
    BrowserWindow.fromWebContents(event.sender)?.hide();
    return { ok: true };
  });

  // ---- BACKUPS (Fase 11) ----
  ipcMain.handle('backup:create', () => backups.createBackup());
  ipcMain.handle('backup:list', () => backups.listBackups());
  ipcMain.handle('backup:openFolder', () => shell.openPath(backups.getBackupDir()));
  ipcMain.handle('backup:isAutoEnabled', () => backups.isAutoBackupEnabled());
  ipcMain.handle('backup:setAuto', (_e, enabled) => backups.setAutoBackup(enabled));

  // Exportar a una ubicacion elegida por el usuario (ej: memoria USB).
  ipcMain.handle('backup:export', async () => {
    const result = await dialog.showSaveDialog({
      title: 'Guardar backup',
      defaultPath: `backup_asistente_${new Date().toISOString().slice(0, 10)}.json.gz`,
      filters: [{ name: 'Backup Mi Asistente', extensions: ['gz'] }]
    });
    if (result.canceled || !result.filePath) return { ok: false, canceled: true };
    return backups.createBackup(result.filePath);
  });

  ipcMain.handle('backup:chooseFile', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Selecciona un backup para restaurar',
      properties: ['openFile'],
      filters: [{ name: 'Backup Mi Asistente', extensions: ['gz'] }]
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });

  ipcMain.handle('backup:inspect', (_e, filePath) => backups.inspectBackup(filePath));

  // Accion destructiva: la UI ya pidio confirmacion, y aqui se crea un
  // respaldo de seguridad antes de tocar nada.
  ipcMain.handle('backup:restore', (_e, filePath) => backups.restoreBackup(filePath));

  // ---- ACCESOS DIRECTOS (punto 12) ----
  ipcMain.handle('shortcuts:createMain', () => shortcuts.createMainShortcuts());
  ipcMain.handle('shortcuts:createProject', (_e, projectId) => shortcuts.createProjectShortcut(projectId));
  ipcMain.handle('shortcuts:list', () => shortcuts.listShortcuts());
  ipcMain.handle('shortcuts:openFolder', () => shell.openPath(shortcuts.getShortcutFolder()));

  // ---- NUBE: CORREO Y CALENDARIO (fases 35-50) ----
  ipcMain.handle('cloud:getConfig', () => cloudSync.getConfig());
  ipcMain.handle('cloud:setConfig', (_e, { url, apiKey }) => cloudSync.setConfig(url, apiKey));
  ipcMain.handle('cloud:status', () => cloudSync.getStatus());
  ipcMain.handle('cloud:sync', () => cloudSync.sync());
  ipcMain.handle('cloud:cached', () => cloudSync.getCachedSnapshot());
  ipcMain.handle('cloud:forceCheck', () => cloudSync.forceCheck());
  ipcMain.handle('cloud:testNotification', () => cloudSync.testNotification());

  // ---- ACTIVIDAD ----
  ipcMain.handle('activities:list', () => {
    return all(`SELECT * FROM activities ORDER BY created_at DESC LIMIT 200`);
  });
}

module.exports = { registerIpcHandlers };
