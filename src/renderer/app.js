const nav = document.querySelectorAll('.nav-item');
const panels = document.querySelectorAll('.panel');

nav.forEach((item) => {
  item.addEventListener('click', () => {
    nav.forEach((n) => n.classList.remove('active'));
    panels.forEach((p) => p.classList.remove('active'));
    item.classList.add('active');
    document.getElementById(`panel-${item.dataset.panel}`).classList.add('active');
    loadPanel(item.dataset.panel);
  });
});

function emptyState(text) {
  return `<div class="empty-state">${text}</div>`;
}

function badge(status) {
  return `<span class="badge ${status}">${status.replace('_', ' ')}</span>`;
}

function buildTable(rows, columns) {
  if (!rows || rows.length === 0) return emptyState('No hay registros todavía.');
  const head = columns.map((c) => `<th>${c.label}</th>`).join('');
  const body = rows
    .map((row) => `<tr>${columns.map((c) => `<td>${c.render ? c.render(row) : (row[c.key] ?? '')}</td>`).join('')}</tr>`)
    .join('');
  return `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

async function loadSummary() {
  const s = await window.asistente.summary.get();
  const grid = document.getElementById('summary-grid');
  const cards = [
    { num: s.projects, label: 'Proyectos activos' },
    { num: s.pendingDocs, label: 'Documentos pendientes' },
    { num: s.links, label: 'Links registrados' },
    { num: s.pendingTasks, label: 'Pendientes' },
    { num: s.newDocsToday, label: 'Archivos nuevos hoy' }
  ];
  grid.innerHTML = cards.map((c) => `<div class="stat-card"><div class="num">${c.num}</div><div class="label">${c.label}</div></div>`).join('');
}

async function loadProjects() {
  const rows = await window.asistente.projects.list();
  document.getElementById('projects-table').innerHTML = buildTable(rows, [
    { key: 'name', label: 'Nombre' },
    { key: 'client_or_area', label: 'Cliente/Área' },
    { key: 'status', label: 'Estado', render: (r) => badge(r.status || 'en_desarrollo') },
    { key: 'location', label: 'Ubicación' },
    {
      key: 'actions',
      label: 'Acciones',
      render: (r) => `
        <button class="link-action" onclick="assistantOpenFolder('${escapeHtml(r.location)}')">Abrir</button>
        <button class="link-action" onclick="createProjectShortcut(${r.id})">Acceso directo</button>`
    }
  ]);
}

async function loadDocuments() {
  const rows = await window.asistente.documents.list();
  document.getElementById('documents-table').innerHTML = buildTable(rows, [
    { key: 'file_name', label: 'Archivo' },
    { key: 'category', label: 'Categoría' },
    { key: 'status', label: 'Estado', render: (r) => badge(r.status || 'pendiente') },
    { key: 'notes', label: 'Sugerencia', render: (r) => r.notes || '' },
    { key: 'detected_at', label: 'Detectado' }
  ]);
}

// ---- LINKS (Fase 7) ----
let allLinks = [];

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

async function loadLinks() {
  allLinks = await window.asistente.links.list();

  const categories = await window.asistente.links.categories();
  const select = document.getElementById('links-filter-category');
  const current = select.value;
  select.innerHTML =
    '<option value="">Todas las categorías</option>' +
    categories.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
  select.value = current;

  renderLinks();
}

function renderLinks() {
  const search = document.getElementById('links-search').value.toLowerCase();
  const category = document.getElementById('links-filter-category').value;

  const filtered = allLinks.filter((l) => {
    if (category && l.category !== category) return false;
    if (!search) return true;
    return `${l.name} ${l.url} ${l.description} ${l.project_name || ''}`.toLowerCase().includes(search);
  });

  const container = document.getElementById('links-list');

  if (filtered.length === 0) {
    container.innerHTML = emptyState(
      allLinks.length === 0 ? 'Aún no has registrado ningún link.' : 'Ningún link coincide con el filtro.'
    );
    return;
  }

  // Agrupa por proyecto, como en tu ejemplo del punto 10.
  const groups = {};
  for (const link of filtered) {
    const key = link.project_name || 'Sin proyecto';
    (groups[key] = groups[key] || []).push(link);
  }

  container.innerHTML = Object.entries(groups)
    .map(([groupName, links]) => {
      const rows = links
        .map(
          (l) => `
        <div class="link-row">
          <div class="link-info">
            <div class="link-name">${escapeHtml(l.name)}${l.category ? `<span class="link-cat">${escapeHtml(l.category)}</span>` : ''}</div>
            <div class="link-url">${escapeHtml(l.url)}</div>
            ${l.description ? `<div class="link-desc">${escapeHtml(l.description)}</div>` : ''}
          </div>
          <div>
            <button class="link-action" onclick="openLink('${escapeHtml(l.url)}')">Abrir</button>
            <button class="link-action" onclick="editLink(${l.id})">Editar</button>
            <button class="link-action danger" onclick="deleteLink(${l.id})">Eliminar</button>
          </div>
        </div>`
        )
        .join('');
      return `<div class="link-group"><div class="link-group-title">${escapeHtml(groupName)}</div>${rows}</div>`;
    })
    .join('');
}

document.getElementById('links-search').addEventListener('input', renderLinks);
document.getElementById('links-filter-category').addEventListener('change', renderLinks);

window.openLink = async (url) => {
  const res = await window.asistente.links.open(url);
  if (!res.ok) alert(res.error);
};

window.deleteLink = async (id) => {
  const link = allLinks.find((l) => l.id === id);
  if (!confirm(`¿Eliminar el link "${link.name}"?\n\nEsto solo borra el registro en el asistente, no afecta el sitio web.`)) return;
  await window.asistente.links.remove(id);
  loadLinks();
  loadSummary();
};

// ---- Modal de link ----
const linkModal = document.getElementById('link-modal');

async function fillProjectSelect(selectedId) {
  const projects = await window.asistente.projects.list();
  const select = document.getElementById('link-project');
  select.innerHTML =
    '<option value="">(sin proyecto)</option>' +
    projects.map((p) => `<option value="${p.id}">${escapeHtml(p.name)}</option>`).join('');
  if (selectedId) select.value = selectedId;
}

async function openLinkModal(link) {
  document.getElementById('link-modal-title').textContent = link ? 'Editar link' : 'Nuevo link';
  document.getElementById('link-id').value = link ? link.id : '';
  document.getElementById('link-name').value = link ? link.name : '';
  document.getElementById('link-url').value = link ? link.url : '';
  document.getElementById('link-description').value = link ? link.description || '' : '';
  document.getElementById('link-category').value = link ? link.category || '' : '';
  document.getElementById('link-user').value = link ? link.related_user || '' : '';
  await fillProjectSelect(link ? link.project_id : null);
  linkModal.classList.add('open');
  document.getElementById('link-name').focus();
}

window.editLink = (id) => openLinkModal(allLinks.find((l) => l.id === id));

document.getElementById('link-cancel').addEventListener('click', () => linkModal.classList.remove('open'));
linkModal.addEventListener('click', (e) => {
  if (e.target === linkModal) linkModal.classList.remove('open');
});

document.getElementById('link-save').addEventListener('click', async () => {
  const id = document.getElementById('link-id').value;
  const name = document.getElementById('link-name').value.trim();
  let url = document.getElementById('link-url').value.trim();

  if (!name || !url) {
    alert('Nombre y URL son obligatorios.');
    return;
  }
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;

  const projectId = document.getElementById('link-project').value;
  const payload = {
    name,
    url,
    description: document.getElementById('link-description').value.trim(),
    project_id: projectId ? Number(projectId) : null,
    category: document.getElementById('link-category').value.trim(),
    related_user: document.getElementById('link-user').value.trim()
  };

  if (id) {
    await window.asistente.links.update({ ...payload, id: Number(id) });
  } else {
    await window.asistente.links.create(payload);
  }

  linkModal.classList.remove('open');
  loadLinks();
  loadSummary();
});

// ---- CREDENCIALES (Fase 8) ----
async function loadCredentials() {
  const status = await window.asistente.credentials.status();
  const gate = document.getElementById('credentials-gate');
  const table = document.getElementById('credentials-table');
  const toolbar = document.getElementById('credentials-toolbar');

  if (!status.encryptionAvailable) {
    gate.innerHTML = `<div class="warning-banner">El cifrado del sistema no está disponible en este equipo. Por seguridad, no se permite guardar credenciales — nunca se almacenarán en texto plano.</div>`;
    table.innerHTML = '';
    toolbar.innerHTML = '';
    return;
  }

  // Primera vez: configurar contrasena maestra
  if (!status.hasMasterPassword) {
    toolbar.innerHTML = '';
    table.innerHTML = '';
    gate.innerHTML = `
      <div class="gate">
        <h3>Configura tu contraseña maestra</h3>
        <p>Protegerá el acceso a tus credenciales. Los secretos se cifran con el sistema de Windows (DPAPI), ligado a tu cuenta de usuario.</p>
        <p><b>No se puede recuperar si la olvidas.</b></p>
        <input type="password" id="gate-pass1" placeholder="Contraseña maestra (mín. 8 caracteres)" />
        <input type="password" id="gate-pass2" placeholder="Repite la contraseña" />
        <button class="primary" id="gate-setup">Configurar</button>
        <div class="error" id="gate-error"></div>
      </div>`;

    document.getElementById('gate-setup').addEventListener('click', async () => {
      const p1 = document.getElementById('gate-pass1').value;
      const p2 = document.getElementById('gate-pass2').value;
      if (p1 !== p2) {
        document.getElementById('gate-error').textContent = 'Las contraseñas no coinciden.';
        return;
      }
      const res = await window.asistente.credentials.setMasterPassword(p1);
      if (!res.ok) {
        document.getElementById('gate-error').textContent = res.error;
        return;
      }
      loadCredentials();
    });
    return;
  }

  // Bloqueado: pedir contrasena
  if (!status.unlocked) {
    toolbar.innerHTML = '';
    table.innerHTML = '';
    gate.innerHTML = `
      <div class="gate">
        <h3>🔒 Credenciales bloqueadas</h3>
        <p>Ingresa tu contraseña maestra para ver y usar tus credenciales.</p>
        <input type="password" id="gate-unlock-pass" placeholder="Contraseña maestra" />
        <button class="primary" id="gate-unlock">Desbloquear</button>
        <div class="error" id="gate-error"></div>
      </div>`;

    const tryUnlock = async () => {
      const res = await window.asistente.credentials.unlock(document.getElementById('gate-unlock-pass').value);
      if (!res.ok) {
        document.getElementById('gate-error').textContent = res.error;
        return;
      }
      loadCredentials();
    };
    document.getElementById('gate-unlock').addEventListener('click', tryUnlock);
    document.getElementById('gate-unlock-pass').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') tryUnlock();
    });
    return;
  }

  // Desbloqueado: mostrar lista
  gate.innerHTML = '';
  toolbar.innerHTML = `
    <button class="secondary" id="btn-lock-creds">🔒 Bloquear</button>
    <button class="primary" id="btn-new-cred">+ Nueva credencial</button>`;

  document.getElementById('btn-lock-creds').addEventListener('click', async () => {
    await window.asistente.credentials.lock();
    loadCredentials();
  });
  document.getElementById('btn-new-cred').addEventListener('click', () => openCredModal(null));

  const rows = await window.asistente.credentials.list();
  window._creds = rows;

  if (rows.length === 0) {
    table.innerHTML = emptyState('Aún no has registrado ninguna credencial.');
    return;
  }

  table.innerHTML = buildTable(rows, [
    { key: 'service_name', label: 'Servicio' },
    { key: 'username', label: 'Usuario' },
    { key: 'project_name', label: 'Proyecto', render: (r) => r.project_name || '—' },
    {
      key: 'secret',
      label: 'Credencial',
      render: (r) => `<span class="locked" id="secret-${r.id}">🔒 Protegida</span>`
    },
    {
      key: 'actions',
      label: 'Acciones',
      render: (r) => `
        <button class="link-action" onclick="copyCred(${r.id})">Copiar</button>
        <button class="link-action" onclick="revealCred(${r.id})">Ver</button>
        <button class="link-action" onclick="editCred(${r.id})">Editar</button>
        <button class="link-action danger" onclick="deleteCred(${r.id})">Eliminar</button>`
    }
  ]);
}

window.copyCred = async (id) => {
  const res = await window.asistente.credentials.copy(id);
  alert(res.ok ? res.message : res.error);
  if (!res.ok) loadCredentials();
};

window.revealCred = async (id) => {
  const res = await window.asistente.credentials.reveal(id);
  if (!res.ok) {
    alert(res.error);
    loadCredentials();
    return;
  }
  const el = document.getElementById(`secret-${id}`);
  el.innerHTML = `<span class="secret-shown">${escapeHtml(res.secret)}</span>`;
  // Se vuelve a ocultar solo a los 15 segundos.
  setTimeout(() => {
    el.innerHTML = '🔒 Protegida';
    el.className = 'locked';
  }, 15000);
};

window.deleteCred = async (id) => {
  const cred = window._creds.find((c) => c.id === id);
  if (!confirm(`¿Eliminar la credencial de "${cred.service_name}"?\n\nEsta acción no se puede deshacer.`)) return;
  const res = await window.asistente.credentials.remove(id);
  if (!res.ok) alert(res.error);
  loadCredentials();
};

window.editCred = (id) => openCredModal(window._creds.find((c) => c.id === id));

const credModal = document.getElementById('cred-modal');

async function openCredModal(cred) {
  document.getElementById('cred-modal-title').textContent = cred ? 'Editar credencial' : 'Nueva credencial';
  document.getElementById('cred-id').value = cred ? cred.id : '';
  document.getElementById('cred-service').value = cred ? cred.service_name : '';
  document.getElementById('cred-username').value = cred ? cred.username || '' : '';
  document.getElementById('cred-secret').value = '';
  document.getElementById('cred-url').value = cred ? cred.url || '' : '';
  document.getElementById('cred-notes').value = cred ? cred.notes || '' : '';
  document.getElementById('cred-secret-hint').textContent = cred
    ? 'Déjalo vacío para conservar la credencial actual sin cambios.'
    : 'Se cifra con DPAPI de Windows. Nunca se guarda en texto plano.';

  const projects = await window.asistente.projects.list();
  const select = document.getElementById('cred-project');
  select.innerHTML =
    '<option value="">(sin proyecto)</option>' +
    projects.map((p) => `<option value="${p.id}">${escapeHtml(p.name)}</option>`).join('');
  if (cred && cred.project_id) select.value = cred.project_id;

  credModal.classList.add('open');
  document.getElementById('cred-service').focus();
}

document.getElementById('cred-cancel').addEventListener('click', () => credModal.classList.remove('open'));
credModal.addEventListener('click', (e) => {
  if (e.target === credModal) credModal.classList.remove('open');
});

document.getElementById('cred-save').addEventListener('click', async () => {
  const id = document.getElementById('cred-id').value;
  const service_name = document.getElementById('cred-service').value.trim();
  if (!service_name) {
    alert('El nombre del servicio es obligatorio.');
    return;
  }
  const projectId = document.getElementById('cred-project').value;

  const res = await window.asistente.credentials.save({
    id: id ? Number(id) : null,
    service_name,
    username: document.getElementById('cred-username').value.trim(),
    secret: document.getElementById('cred-secret').value,
    project_id: projectId ? Number(projectId) : null,
    url: document.getElementById('cred-url').value.trim(),
    notes: document.getElementById('cred-notes').value.trim()
  });

  if (!res.ok) {
    alert(res.error);
    return;
  }

  // Limpia el campo del secreto de inmediato.
  document.getElementById('cred-secret').value = '';
  credModal.classList.remove('open');
  loadCredentials();
});

async function loadTasks() {
  const rows = await window.asistente.tasks.list();
  document.getElementById('tasks-table').innerHTML = buildTable(rows, [
    { key: 'title', label: 'Título' },
    { key: 'status', label: 'Estado', render: (r) => badge(r.status || 'pendiente') },
    { key: 'due_date', label: 'Vence' },
    {
      key: 'actions',
      label: 'Acciones',
      render: (r) =>
        r.status !== 'completado'
          ? `<button class="primary" onclick="completeTask(${r.id})">Completar</button>`
          : ''
    }
  ]);
}

window.completeTask = async (id) => {
  await window.asistente.tasks.updateStatus(id, 'completado');
  loadTasks();
  loadSummary();
};

// ---- CONFIGURACIÓN / NOTIFICACIONES (Fase 10) ----
async function loadSettings() {
  const s = await window.asistente.notifications.getSettings();

  const rows = s.types
    .map(
      (t) => `
      <div class="setting-row">
        <div class="setting-info">
          <div class="setting-label">${escapeHtml(t.label)}</div>
          <div class="setting-desc">${escapeHtml(t.description)}</div>
        </div>
        <div class="setting-control">
          ${t.key === 'descargas_saturada'
            ? `<input type="number" class="threshold-input" id="threshold-input" value="${s.downloadsThreshold}" min="1" title="Umbral de archivos" />`
            : ''}
          <button class="link-action" onclick="testNotification('${t.key}')">Probar</button>
          <label class="switch">
            <input type="checkbox" ${t.enabled ? 'checked' : ''} onchange="toggleNotification('${t.key}', this.checked)" />
            <span class="slider"></span>
          </label>
        </div>
      </div>`
    )
    .join('');

  document.getElementById('settings-content').innerHTML = `
    <div class="settings-section">
      <h2>Notificaciones</h2>
      <p class="section-hint">Activa solo las que te sirvan. Puedes cambiarlas cuando quieras.</p>
      ${rows}
    </div>

    <div class="settings-section">
      <h2>Windows</h2>
      <p class="section-hint">Mi Asistente vive en la bandeja del sistema (junto al reloj). Al cerrar la ventana sigue trabajando en segundo plano; para salir del todo usa "Salir" en el menú del icono.</p>
      <div class="setting-row">
        <div class="setting-info">
          <div class="setting-label">Iniciar con Windows</div>
          <div class="setting-desc">Arranca automáticamente en la bandeja al encender el equipo.</div>
        </div>
        <div class="setting-control">
          <label class="switch">
            <input type="checkbox" id="autostart-toggle" onchange="toggleAutoStart(this.checked)" />
            <span class="slider"></span>
          </label>
        </div>
      </div>
      <div class="setting-row">
        <div class="setting-info">
          <div class="setting-label">Minimizar a la bandeja</div>
          <div class="setting-desc">Esconde la ventana ahora mismo, sin cerrar la aplicación.</div>
        </div>
        <div class="setting-control">
          <button class="secondary" onclick="window.asistente.system.minimizeToTray()">Minimizar</button>
        </div>
      </div>
    </div>

    <div class="settings-section">
      <h2>Privacidad</h2>
      <p class="section-hint">Con el modo privado activo, las notificaciones no muestran nombres de archivos ni contenido, solo te avisan que revises la app.</p>
      <div class="setting-row">
        <div class="setting-info">
          <div class="setting-label">Modo privado</div>
          <div class="setting-desc">Oculta información sensible en las notificaciones de Windows.</div>
        </div>
        <div class="setting-control">
          <label class="switch">
            <input type="checkbox" ${s.privateMode ? 'checked' : ''} onchange="togglePrivateMode(this.checked)" />
            <span class="slider"></span>
          </label>
        </div>
      </div>
    </div>

    <div class="settings-section">
      <h2>Correo y calendario (servicio en la nube)</h2>
      <p class="section-hint">Este servicio vigila tu correo y calendario 24/7 y te avisa al celular por Telegram, <b>aunque el computador esté apagado</b>. Las instrucciones para desplegarlo están en <code>cloud/README.md</code>.</p>
      <div class="setting-row">
        <div class="setting-info">
          <div class="setting-label">URL del servicio</div>
          <div class="setting-desc">Ej: https://mi-asistente.onrender.com</div>
        </div>
        <div class="setting-control">
          <input type="text" id="cloud-url" class="threshold-input" style="width:280px" placeholder="https://..." />
        </div>
      </div>
      <div class="setting-row">
        <div class="setting-info">
          <div class="setting-label">API key</div>
          <div class="setting-desc" id="cloud-key-hint">La variable API_KEY de tu servicio. Se guarda solo en tu equipo.</div>
        </div>
        <div class="setting-control">
          <input type="password" id="cloud-key" class="threshold-input" style="width:280px" placeholder="Dejar vacío para no cambiarla" />
        </div>
      </div>
      <div class="setting-row">
        <div class="setting-info">
          <div class="setting-label">Estado de la conexión</div>
          <div class="setting-desc" id="cloud-status-text">Sin comprobar.</div>
        </div>
        <div class="setting-control">
          <button class="primary" onclick="saveCloudConfig()">Guardar</button>
          <button class="secondary" onclick="checkCloudStatus()">Comprobar</button>
          <button class="secondary" onclick="testCloudNotification()">Probar celular</button>
        </div>
      </div>
    </div>

    <div class="settings-section">
      <h2>Accesos directos</h2>
      <p class="section-hint">Se crean dentro de una carpeta "Mi Asistente" en tu escritorio, para no llenarlo de iconos sueltos.</p>
      <div class="setting-row">
        <div class="setting-info">
          <div class="setting-label">Crear accesos directos principales</div>
          <div class="setting-desc">La app + Proyectos, Documentos, Descargas pendientes, Pendientes y Reportes.</div>
        </div>
        <div class="setting-control">
          <button class="secondary" onclick="doCreateShortcuts()">Crear</button>
          <button class="secondary" onclick="window.asistente.shortcuts.openFolder()">Ver carpeta</button>
        </div>
      </div>
      <div id="shortcut-list"></div>
    </div>

    <div class="settings-section">
      <h2>Backup</h2>
      <p class="section-hint">Respalda la información del asistente: proyectos, documentos, links, pendientes, etiquetas y configuración. <b>No copia tus archivos personales</b> ni las carpetas de tus proyectos.</p>
      <div class="setting-row">
        <div class="setting-info">
          <div class="setting-label">Backup automático diario</div>
          <div class="setting-desc">Un respaldo al día al abrir la app. Conserva los últimos 7.</div>
        </div>
        <div class="setting-control">
          <label class="switch">
            <input type="checkbox" id="autobackup-toggle" onchange="toggleAutoBackup(this.checked)" />
            <span class="slider"></span>
          </label>
        </div>
      </div>
      <div class="setting-row">
        <div class="setting-info">
          <div class="setting-label">Crear backup ahora</div>
          <div class="setting-desc">Se guarda en 09_REPORTES/backups.</div>
        </div>
        <div class="setting-control">
          <button class="secondary" onclick="doBackupNow()">Crear backup</button>
          <button class="secondary" onclick="window.asistente.backup.openFolder()">Ver carpeta</button>
        </div>
      </div>
      <div class="setting-row">
        <div class="setting-info">
          <div class="setting-label">Exportar a otra ubicación</div>
          <div class="setting-desc">Para llevarlo a una memoria USB u otro equipo.</div>
        </div>
        <div class="setting-control">
          <button class="secondary" onclick="doBackupExport()">Exportar...</button>
        </div>
      </div>
      <div class="setting-row">
        <div class="setting-info">
          <div class="setting-label">Restaurar backup</div>
          <div class="setting-desc">Reemplaza los datos actuales. Se crea un respaldo de seguridad antes.</div>
        </div>
        <div class="setting-control">
          <button class="secondary" onclick="doBackupRestore()">Restaurar...</button>
        </div>
      </div>
      <div id="backup-list"></div>
    </div>

    <div class="settings-section">
      <h2>Inteligencia artificial</h2>
      <p class="section-hint">El asistente funciona completamente sin internet usando reglas locales. Si quieres habilitar Claude como respaldo para preguntas que el motor local no entienda, define la variable de entorno <b>ANTHROPIC_API_KEY</b> en Windows y reinicia la app. La clave nunca se guarda en la aplicación.</p>
      <div id="ai-provider-status"></div>
    </div>`;

  const thresholdInput = document.getElementById('threshold-input');
  if (thresholdInput) {
    thresholdInput.addEventListener('change', async () => {
      const res = await window.asistente.notifications.setThreshold(thresholdInput.value);
      if (!res.ok) {
        alert(res.error);
        thresholdInput.value = s.downloadsThreshold;
      }
    });
  }

  // Refleja el estado real del inicio automatico en Windows.
  document.getElementById('autostart-toggle').checked = await window.asistente.system.getAutoStart();
  document.getElementById('autobackup-toggle').checked = await window.asistente.backup.isAutoEnabled();
  loadBackupList();
  loadShortcutList();

  const cloudConfig = await window.asistente.cloud.getConfig();
  document.getElementById('cloud-url').value = cloudConfig.url || '';
  if (cloudConfig.hasApiKey) {
    document.getElementById('cloud-key-hint').textContent = `Guardada (${cloudConfig.apiKeyPreview}). Escribe una nueva solo si quieres cambiarla.`;
  }

  const providers = await window.asistente.assistant.providers();
  document.getElementById('ai-provider-status').innerHTML = `
    <div class="setting-row">
      <div class="setting-info">
        <div class="setting-label">Motor local (reglas)</div>
        <div class="setting-desc">Siempre activo. No envía nada a internet.</div>
      </div>
      <div class="setting-control"><span class="badge completado">activo</span></div>
    </div>
    <div class="setting-row">
      <div class="setting-info">
        <div class="setting-label">Claude (opcional)</div>
        <div class="setting-desc">Respaldo para preguntas que el motor local no reconoce.</div>
      </div>
      <div class="setting-control">
        <span class="badge ${providers.claude ? 'completado' : 'archivado'}">${providers.claude ? 'configurado' : 'no configurado'}</span>
      </div>
    </div>`;
}

// ---- CONFIGURACIÓN DE LA NUBE ----
window.saveCloudConfig = async () => {
  const url = document.getElementById('cloud-url').value.trim();
  const apiKey = document.getElementById('cloud-key').value;

  const res = await window.asistente.cloud.setConfig(url, apiKey);
  if (!res.ok) {
    alert(res.error);
    return;
  }
  document.getElementById('cloud-key').value = '';
  await checkCloudStatus();
};

window.checkCloudStatus = async () => {
  const el = document.getElementById('cloud-status-text');
  el.textContent = 'Comprobando...';

  const res = await window.asistente.cloud.status();
  if (!res.ok) {
    el.textContent = `❌ ${res.error}`;
    return;
  }

  const partes = [];
  partes.push(res.auth.authorized ? '✅ Google conectado' : '⚠️ Google sin conectar');
  partes.push(res.config.telegramConfigured ? '✅ Telegram listo' : '⚠️ Telegram sin configurar');
  partes.push(res.watcher.active ? `✅ vigilando cada ${res.watcher.pollIntervalMinutes} min` : '⚠️ vigilante detenido');
  el.textContent = partes.join(' · ');
};

window.testCloudNotification = async () => {
  const res = await window.asistente.cloud.testNotification();
  alert(res.ok ? 'Mensaje enviado. Revisa tu Telegram.' : `No se pudo enviar: ${res.error}`);
};

// ---- ACCESOS DIRECTOS (punto 12) ----
async function loadShortcutList() {
  const list = await window.asistente.shortcuts.list();
  const container = document.getElementById('shortcut-list');
  if (!container) return;

  container.innerHTML =
    list.length === 0
      ? '<p class="section-hint" style="margin-top:16px">Aún no has creado accesos directos.</p>'
      : `<p class="section-hint" style="margin-top:16px">${list.length} acceso(s) directo(s): ${list
          .map((s) => escapeHtml(s.fileName.replace('.lnk', '')))
          .join(' · ')}</p>`;
}

window.doCreateShortcuts = async () => {
  const res = await window.asistente.shortcuts.createMain();
  if (!res.ok) {
    alert('No se pudieron crear los accesos directos.');
    return;
  }
  const fallidos = res.results.filter((r) => !r.ok);
  let msg = `Se crearon ${res.created} acceso(s) directo(s) en:\n${res.folder}`;
  if (fallidos.length > 0) msg += `\n\nNo se pudieron crear: ${fallidos.map((f) => f.name).join(', ')}`;
  alert(msg);
  loadShortcutList();
};

window.createProjectShortcut = async (projectId) => {
  const res = await window.asistente.shortcuts.createProject(projectId);
  if (!res.ok) {
    alert(res.error || 'No se pudo crear el acceso directo.');
    return;
  }
  alert(`Acceso directo creado para "${res.projectName}" en:\n${res.folder}`);
};

// ---- BACKUPS (Fase 11) ----
function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

async function loadBackupList() {
  const list = await window.asistente.backup.list();
  const container = document.getElementById('backup-list');
  if (!container) return;

  if (list.length === 0) {
    container.innerHTML = '<p class="section-hint" style="margin-top:16px">Todavía no hay backups guardados.</p>';
    return;
  }

  const rows = list
    .slice(0, 8)
    .map(
      (b) =>
        `<div class="setting-row">
          <div class="setting-info">
            <div class="setting-label">${escapeHtml(b.fileName)}</div>
            <div class="setting-desc">${new Date(b.createdAt).toLocaleString('es-CO')} · ${formatSize(b.sizeBytes)}</div>
          </div>
        </div>`
    )
    .join('');

  container.innerHTML = `<p class="section-hint" style="margin-top:18px">Backups guardados (${list.length}):</p>${rows}`;
}

window.toggleAutoBackup = async (enabled) => {
  await window.asistente.backup.setAuto(enabled);
};

window.doBackupNow = async () => {
  const res = await window.asistente.backup.create();
  if (!res.ok) {
    alert(`No se pudo crear el backup: ${res.error}`);
    return;
  }
  const c = res.counts;
  alert(
    `Backup creado (${formatSize(res.sizeBytes)}):\n\n` +
      `• ${c.projects} proyecto(s)\n• ${c.documents} documento(s)\n• ${c.links} link(s)\n• ${c.tasks} pendiente(s)\n\n` +
      `Nota: por seguridad, las contraseñas cifradas no se incluyen en el backup.`
  );
  loadBackupList();
};

window.doBackupExport = async () => {
  const res = await window.asistente.backup.export();
  if (res.canceled) return;
  if (!res.ok) {
    alert(`No se pudo exportar: ${res.error}`);
    return;
  }
  alert(`Backup exportado a:\n${res.filePath}\n\n(${formatSize(res.sizeBytes)})`);
};

window.doBackupRestore = async () => {
  const filePath = await window.asistente.backup.chooseFile();
  if (!filePath) return;

  const info = await window.asistente.backup.inspect(filePath);
  if (!info.ok) {
    alert(`No se pudo leer el backup: ${info.error}`);
    return;
  }

  const c = info.counts;
  const confirmed = confirm(
    `¿RESTAURAR este backup?\n\n` +
      `Creado: ${new Date(info.createdAt).toLocaleString('es-CO')}\n` +
      `Contiene: ${c.projects} proyectos, ${c.documents} documentos, ${c.links} links, ${c.tasks} pendientes\n\n` +
      `⚠️ Esto REEMPLAZA todos los datos actuales del asistente.\n` +
      `Se creará un respaldo de seguridad antes de proceder.\n\n` +
      `Tus archivos y carpetas en el disco NO se tocan.`
  );
  if (!confirmed) return;

  const res = await window.asistente.backup.restore(filePath);
  if (!res.ok) {
    alert(`Falló la restauración: ${res.error}\n\nTus datos NO fueron modificados.`);
    return;
  }

  let msg = `Restauración completada:\n\n`;
  msg += Object.entries(res.restored)
    .filter(([, n]) => n > 0)
    .map(([t, n]) => `• ${n} ${t}`)
    .join('\n');
  msg += `\n\nRespaldo previo guardado en:\n${res.safetyBackupPath}`;
  if (res.credentialsSkipped > 0) {
    msg += `\n\nNota: ${res.credentialsSkipped} credencial(es) no se restauraron. Por seguridad el cifrado está ligado a la cuenta de Windows, así que debes registrarlas de nuevo.`;
  }
  alert(msg);

  loadSummary();
  loadBackupList();
};

window.toggleAutoStart = async (enabled) => {
  const res = await window.asistente.system.setAutoStart(enabled);
  if (!res.ok) alert('No se pudo cambiar el inicio automático.');
};

window.toggleNotification = async (type, enabled) => {
  await window.asistente.notifications.setEnabled(type, enabled);
};

window.togglePrivateMode = async (enabled) => {
  await window.asistente.notifications.setPrivateMode(enabled);
};

window.testNotification = async (type) => {
  const res = await window.asistente.notifications.test(type);
  if (!res.ok) alert(res.error);
};

async function loadActivities() {
  const rows = await window.asistente.activities.list();
  document.getElementById('activities-table').innerHTML = buildTable(rows, [
    { key: 'created_at', label: 'Fecha' },
    { key: 'action_type', label: 'Acción' },
    { key: 'description', label: 'Descripción' },
    { key: 'performed_by', label: 'Por' }
  ]);
}

function loadPanel(name) {
  const loaders = {
    asistente: () => document.getElementById('chat-input').focus(),
    midia: () => loadMiDia(false),
    resumen: loadSummary,
    proyectos: loadProjects,
    documentos: loadDocuments,
    links: loadLinks,
    credenciales: loadCredentials,
    pendientes: loadTasks,
    actividad: loadActivities,
    configuracion: loadSettings
  };
  if (loaders[name]) loaders[name]();
}

document.getElementById('btn-new-project').addEventListener('click', async () => {
  const name = prompt('Nombre del proyecto:');
  if (!name) return;
  const location = prompt('Ubicación (ruta en disco):') || '';
  const description = prompt('Descripción:') || '';
  await window.asistente.projects.create({ name, location, description });
  loadProjects();
  loadSummary();
});

document.getElementById('btn-new-link').addEventListener('click', () => openLinkModal(null));

document.getElementById('btn-new-task').addEventListener('click', async () => {
  const title = prompt('¿Qué pendiente quieres registrar?');
  if (!title) return;
  const due_date = prompt('Fecha límite (opcional, YYYY-MM-DD):') || null;
  await window.asistente.tasks.create({ title, due_date });
  loadTasks();
  loadSummary();
});

// ---- MI DÍA: reuniones y correo desde la nube (fases 35-50) ----
function formatHour(iso) {
  return new Date(iso).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit', hour12: false });
}

function formatDayLabel(iso) {
  const fecha = new Date(iso);
  const hoy = new Date();
  const manana = new Date(hoy.getTime() + 86400000);

  const mismaFecha = (a, b) => a.toDateString() === b.toDateString();
  if (mismaFecha(fecha, hoy)) return 'HOY';
  if (mismaFecha(fecha, manana)) return 'MAÑANA';
  return fecha.toLocaleDateString('es-CO', { weekday: 'short', day: 'numeric', month: 'short' });
}

function getCountdown(iso) {
  const minutos = Math.round((new Date(iso) - Date.now()) / 60000);
  if (minutos < 0) return { text: 'en curso', level: 'now' };
  if (minutos < 60) return { text: `en ${minutos} min`, level: minutos <= 15 ? 'now' : 'soon' };
  const horas = Math.round(minutos / 60);
  if (horas < 24) return { text: `en ${horas} h`, level: horas <= 2 ? 'soon' : '' };
  return { text: `en ${Math.round(horas / 24)} día(s)`, level: '' };
}

function renderMeeting(event) {
  const cd = getCountdown(event.startIso);
  const proyecto = event.relatedProject;

  return `
    <div class="meeting ${cd.level}">
      <div class="meeting-time">
        <div class="hour">${formatHour(event.startIso)}</div>
        <div class="day">${formatDayLabel(event.startIso)}</div>
      </div>
      <div class="meeting-body">
        <div class="meeting-title">${escapeHtml(event.title)}</div>
        <div class="meeting-meta">
          <span class="countdown ${cd.level}">${cd.text}</span>
          ${event.durationMinutes ? `<span>⏱ ${event.durationMinutes} min</span>` : ''}
          ${event.attendees?.length ? `<span>👥 ${event.attendees.length}</span>` : ''}
          ${event.location && !event.meetingLink ? `<span>📍 ${escapeHtml(event.location)}</span>` : ''}
          ${proyecto ? `<span class="project-tag">${escapeHtml(proyecto.name)}</span>` : ''}
        </div>
        <div class="meeting-actions">
          ${event.meetingLink ? `<button class="link-action" onclick="openLink('${escapeHtml(event.meetingLink.url)}')">📹 Entrar a ${escapeHtml(event.meetingLink.service)}</button>` : ''}
          ${proyecto ? `<button class="link-action" onclick="goToProject(${proyecto.id})">Ver proyecto</button>` : ''}
        </div>
      </div>
    </div>`;
}

function renderEmail(email) {
  return `
    <div class="email-item">
      <div class="email-subject">${escapeHtml(email.subject)}</div>
      <div class="email-from">De: ${escapeHtml(email.fromEmail || email.from)}</div>
      ${email.snippet ? `<div class="email-snippet">${escapeHtml(email.snippet.slice(0, 180))}</div>` : ''}
      ${email.possibleMeeting ? `<div class="meeting-hint">📅 Parece mencionar una reunión. Revísalo y agéndala tú mismo si corresponde.</div>` : ''}
    </div>`;
}

async function loadMiDia(forceSync = false) {
  const container = document.getElementById('midia-content');
  const badge = document.getElementById('cloud-badge');
  const config = await window.asistente.cloud.getConfig();

  if (!config.configured) {
    badge.textContent = 'nube sin configurar';
    container.innerHTML = `
      <div class="gate">
        <h3>Conecta el servicio en la nube</h3>
        <p>Para ver tus reuniones y correos aquí —y recibir avisos en el celular aunque el PC esté apagado— necesitas desplegar el servicio y configurarlo en <b>Configuración → Correo y calendario</b>.</p>
        <p>Las instrucciones paso a paso están en <b>cloud/README.md</b> dentro del proyecto.</p>
      </div>`;
    return;
  }

  badge.textContent = config.lastSync
    ? `sincronizado ${new Date(config.lastSync).toLocaleString('es-CO')}`
    : 'sin sincronizar';

  if (forceSync) {
    container.innerHTML = emptyState('Sincronizando con el servicio...');
    const res = await window.asistente.cloud.sync();
    if (!res.ok) {
      container.innerHTML = `<div class="warning-banner">No se pudo sincronizar: ${escapeHtml(res.error)}</div>`;
      return;
    }
  }

  const snapshot = await window.asistente.cloud.cached();
  const events = snapshot.events || [];
  const emails = (snapshot.emails || []).filter((e) => e.isImportant || e.possibleMeeting);

  const hoy = new Date().toDateString();
  const deHoy = events.filter((e) => new Date(e.startIso).toDateString() === hoy);
  const siguientes = events.filter((e) => new Date(e.startIso).toDateString() !== hoy);

  let html = '';

  html += `<div class="grid">
    <div class="stat-card"><div class="num">${deHoy.length}</div><div class="label">📅 Reuniones hoy</div></div>
    <div class="stat-card"><div class="num">${emails.length}</div><div class="label">📧 Correos importantes</div></div>
    <div class="stat-card"><div class="num">${events.length}</div><div class="label">🔜 Próximas reuniones</div></div>
  </div>`;

  html += `<div class="day-section"><h2>Hoy</h2>`;
  html += deHoy.length > 0 ? deHoy.map(renderMeeting).join('') : emptyState('No tienes reuniones hoy.');
  html += `</div>`;

  if (siguientes.length > 0) {
    html += `<div class="day-section"><h2>Próximas</h2>${siguientes.map(renderMeeting).join('')}</div>`;
  }

  html += `<div class="day-section"><h2>Correos que requieren atención</h2>`;
  html += emails.length > 0 ? emails.map(renderEmail).join('') : emptyState('Nada pendiente en el correo.');
  html += `</div>`;

  container.innerHTML = html;
}

window.goToProject = (projectId) => {
  document.querySelector('.nav-item[data-panel="proyectos"]').click();
};

document.getElementById('btn-cloud-sync').addEventListener('click', () => loadMiDia(true));

// ---- ASISTENTE LENGUAJE NATURAL (Fase 9) ----
const SUGGESTIONS = [
  '¿Qué está pasando con mis proyectos?',
  '¿Qué tengo pendiente?',
  '¿Qué documentos tengo pendientes?',
  'Organiza mis descargas',
  '¿Qué archivos nuevos llegaron hoy?',
  'ayuda'
];

function addMessage(text, who, actionHtml = '') {
  const container = document.getElementById('chat-messages');
  const div = document.createElement('div');
  div.className = `msg ${who}`;
  div.innerHTML = `<div class="msg-bubble">${escapeHtml(text)}${actionHtml ? `<div class="msg-action">${actionHtml}</div>` : ''}</div>`;
  container.appendChild(div);
  container.scrollTop = container.scrollHeight;
  return div;
}

async function sendToAssistant(text) {
  if (!text.trim()) return;
  addMessage(text, 'user');
  document.getElementById('chat-input').value = '';

  const thinking = addMessage('...', 'bot');
  const res = await window.asistente.assistant.ask(text);
  thinking.remove();

  // Si el asistente propone una accion, se ofrece como boton: nunca se ejecuta sola.
  let actionHtml = '';
  if (res.action === 'proponer_organizacion') {
    actionHtml = `<button class="primary" onclick="assistantOrganize('${escapeHtml(res.payload.folderPath)}')">Ver propuesta de organización</button>`;
  } else if (res.action === 'abrir_carpeta_disponible') {
    actionHtml = `<button class="primary" onclick="assistantOpenFolder('${escapeHtml(res.payload.location)}')">Abrir carpeta</button>`;
  }

  addMessage(res.text, 'bot', actionHtml);
}

window.assistantOpenFolder = async (folderPath) => {
  const res = await window.asistente.assistant.openFolder(folderPath);
  if (!res.ok) alert(`No se pudo abrir la carpeta: ${res.error}`);
};

// Lleva al panel Organizar con la propuesta ya cargada, para aprobar ahi.
window.assistantOrganize = async (folderPath) => {
  document.querySelector('.nav-item[data-panel="organizar"]').click();
  document.getElementById('organize-table').innerHTML = emptyState('Analizando carpeta...');
  currentProposal = await window.asistente.files.propose(folderPath);
  renderProposal();
};

document.getElementById('chat-send').addEventListener('click', () => {
  sendToAssistant(document.getElementById('chat-input').value);
});

document.getElementById('chat-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') sendToAssistant(document.getElementById('chat-input').value);
});

async function initAssistant() {
  const providers = await window.asistente.assistant.providers();
  document.getElementById('provider-badge').textContent = providers.claude
    ? 'IA: local + Claude'
    : 'IA: local (sin conexión externa)';

  document.getElementById('chat-suggestions').innerHTML = SUGGESTIONS.map(
    (s) => `<span class="suggestion-chip" onclick="sendSuggestion(this)">${escapeHtml(s)}</span>`
  ).join('');

  const res = await window.asistente.assistant.ask('hola');
  addMessage(res.text, 'bot');
}

window.sendSuggestion = (el) => sendToAssistant(el.textContent);

// ---- DETECTOR DE PROYECTOS (Fase 6) ----
let scanResults = null;

document.getElementById('btn-scan-projects').addEventListener('click', async () => {
  const folder = await window.asistente.files.chooseFolder();
  if (!folder) return;

  document.getElementById('scan-results').innerHTML = emptyState('Analizando proyectos... esto puede tardar unos segundos.');
  scanResults = await window.asistente.projects.scan([folder]);
  renderScanResults();
});

function renderScanResults() {
  const container = document.getElementById('scan-results');
  const nuevos = scanResults.filter((p) => !p.alreadyRegistered);

  if (scanResults.length === 0) {
    container.innerHTML = emptyState('No se encontraron proyectos en esa carpeta.');
    return;
  }

  if (nuevos.length === 0) {
    container.innerHTML = emptyState(`Se encontraron ${scanResults.length} proyecto(s), todos ya registrados.`);
    return;
  }

  const rows = scanResults
    .map((p, i) => {
      const disabled = p.alreadyRegistered ? 'disabled' : 'checked';
      const label = p.alreadyRegistered ? '<span style="color:#6b7280">ya registrado</span>' : '';
      return `
      <tr>
        <td><input type="checkbox" class="scan-check" data-idx="${i}" ${disabled} /></td>
        <td>${p.name} ${label}</td>
        <td>${(p.technologies || []).join(', ') || '—'}</td>
        <td style="color:#9ca0ab">${p.location}</td>
        <td>${p.repository ? '✓' : '—'}</td>
      </tr>`;
    })
    .join('');

  container.innerHTML = `
    <p>Encontré <b>${scanResults.length}</b> proyecto(s), <b>${nuevos.length}</b> sin registrar:</p>
    <table>
      <thead><tr><th></th><th>Nombre</th><th>Tecnologías</th><th>Ubicación</th><th>Repo</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <div style="margin:16px 0">
      <button class="primary" id="btn-import-projects">Importar seleccionados</button>
    </div>
  `;

  document.getElementById('btn-import-projects').addEventListener('click', async () => {
    const approved = [];
    document.querySelectorAll('.scan-check').forEach((c) => {
      if (c.checked && !c.disabled) approved.push(scanResults[Number(c.dataset.idx)]);
    });

    if (approved.length === 0) {
      alert('No seleccionaste ningún proyecto.');
      return;
    }

    const { imported } = await window.asistente.projects.import(approved);
    alert(`${imported} proyecto(s) importados. Tus archivos originales no fueron modificados.`);
    document.getElementById('scan-results').innerHTML = '';
    scanResults = null;
    loadProjects();
    loadSummary();
  });
}

// ---- ORGANIZAR (Fase 4) ----
let currentProposal = null;

document.getElementById('btn-choose-folder').addEventListener('click', async () => {
  const folder = await window.asistente.files.chooseFolder();
  if (!folder) return;

  document.getElementById('organize-table').innerHTML = emptyState('Analizando carpeta...');
  document.getElementById('organize-summary').innerHTML = '';
  document.getElementById('organize-actions').innerHTML = '';

  currentProposal = await window.asistente.files.propose(folder);
  renderProposal();
});

function renderProposal() {
  const { folderPath, total, summary, proposals } = currentProposal;

  if (total === 0) {
    document.getElementById('organize-summary').innerHTML = `<p>No hay archivos sueltos para analizar en <b>${folderPath}</b>.</p>`;
    document.getElementById('organize-table').innerHTML = '';
    document.getElementById('organize-actions').innerHTML = '';
    return;
  }

  const summaryLines = Object.entries(summary)
    .map(([cat, count]) => `<li>${count} archivo(s) → <b>${cat.replace('_', ' ')}</b></li>`)
    .join('');

  document.getElementById('organize-summary').innerHTML = `
    <p>Encontré <b>${total}</b> archivo(s) en <b>${folderPath}</b>. Propongo:</p>
    <ul>${summaryLines}</ul>
  `;

  const rows = proposals
    .map(
      (p, i) => `
      <tr>
        <td><input type="checkbox" class="propose-check" data-idx="${i}" checked /></td>
        <td>${p.fileName}</td>
        <td>${p.category.replace('_', ' ')}</td>
        <td>${p.destinationDir}</td>
        <td style="color:#6b7280">${p.reason}</td>
      </tr>`
    )
    .join('');

  document.getElementById('organize-table').innerHTML = `
    <table>
      <thead><tr><th></th><th>Archivo</th><th>Categoría</th><th>Destino</th><th>Motivo</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
  `;

  document.getElementById('organize-actions').innerHTML = `
    <div style="margin-top:16px">
      <button class="primary" id="btn-confirm-organize">Confirmar organización</button>
    </div>
  `;

  document.getElementById('btn-confirm-organize').addEventListener('click', confirmOrganize);
}

async function confirmOrganize() {
  const checks = document.querySelectorAll('.propose-check');
  const approved = [];
  checks.forEach((c) => {
    if (c.checked) approved.push(currentProposal.proposals[Number(c.dataset.idx)]);
  });

  if (approved.length === 0) {
    alert('No seleccionaste ningún archivo.');
    return;
  }

  if (!confirm(`¿Mover ${approved.length} archivo(s) a las carpetas propuestas? Ningún archivo será sobrescrito ni eliminado.`)) {
    return;
  }

  const results = await window.asistente.files.execute(approved);
  const ok = results.filter((r) => r.ok).length;
  const failed = results.filter((r) => !r.ok);

  let msg = `${ok} archivo(s) movidos correctamente.`;
  if (failed.length > 0) msg += `\n${failed.length} fallaron:\n` + failed.map((f) => `- ${f.fileName}: ${f.error}`).join('\n');
  alert(msg);

  currentProposal = null;
  document.getElementById('organize-summary').innerHTML = '';
  document.getElementById('organize-table').innerHTML = '';
  document.getElementById('organize-actions').innerHTML = '';
  loadSummary();
}

// Fase 5: cuando el monitor de Descargas detecta un archivo nuevo, refresca en vivo
// el panel de Resumen y, si está abierto, el de Documentos.
window.asistente.downloads.onNewFile(() => {
  loadSummary();
  const docsPanel = document.getElementById('panel-documentos');
  if (docsPanel.classList.contains('active')) loadDocuments();
});

// ---- Eventos del menú de la bandeja (Fase 12) ----
window.asistente.system.onOrganizeDownloads(async () => {
  document.querySelector('.nav-item[data-panel="organizar"]').click();
  const res = await window.asistente.assistant.ask('organiza mis descargas');
  if (res.payload?.folderPath) {
    document.getElementById('organize-table').innerHTML = emptyState('Analizando carpeta...');
    currentProposal = await window.asistente.files.propose(res.payload.folderPath);
    renderProposal();
  }
});

window.asistente.system.onCredentialsLocked(() => {
  const panel = document.getElementById('panel-credenciales');
  if (panel.classList.contains('active')) loadCredentials();
});

window.asistente.system.onAutoStartChanged((enabled) => {
  const toggle = document.getElementById('autostart-toggle');
  if (toggle) toggle.checked = enabled;
});

// Carga inicial
loadSummary();
initAssistant();
