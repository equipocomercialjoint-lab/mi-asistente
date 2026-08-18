const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('asistente', {
  version: '0.1.0',
  summary: {
    get: () => ipcRenderer.invoke('summary:get')
  },
  projects: {
    list: () => ipcRenderer.invoke('projects:list'),
    create: (project) => ipcRenderer.invoke('projects:create', project),
    scan: (rootFolders) => ipcRenderer.invoke('projects:scan', rootFolders),
    import: (approvedProjects) => ipcRenderer.invoke('projects:import', approvedProjects)
  },
  documents: {
    list: (filter) => ipcRenderer.invoke('documents:list', filter),
    updateStatus: (id, status) => ipcRenderer.invoke('documents:updateStatus', { id, status })
  },
  links: {
    list: () => ipcRenderer.invoke('links:list'),
    create: (link) => ipcRenderer.invoke('links:create', link),
    update: (link) => ipcRenderer.invoke('links:update', link),
    remove: (id) => ipcRenderer.invoke('links:delete', id),
    open: (url) => ipcRenderer.invoke('links:open', url),
    categories: () => ipcRenderer.invoke('links:categories')
  },
  credentials: {
    status: () => ipcRenderer.invoke('credentials:status'),
    setMasterPassword: (password) => ipcRenderer.invoke('credentials:setMasterPassword', password),
    unlock: (password) => ipcRenderer.invoke('credentials:unlock', password),
    lock: () => ipcRenderer.invoke('credentials:lock'),
    list: () => ipcRenderer.invoke('credentials:list'),
    save: (cred) => ipcRenderer.invoke('credentials:save', cred),
    remove: (id) => ipcRenderer.invoke('credentials:delete', id),
    copy: (id) => ipcRenderer.invoke('credentials:copy', id),
    reveal: (id) => ipcRenderer.invoke('credentials:reveal', id)
  },
  tasks: {
    list: (filter) => ipcRenderer.invoke('tasks:list', filter),
    create: (task) => ipcRenderer.invoke('tasks:create', task),
    updateStatus: (id, status) => ipcRenderer.invoke('tasks:updateStatus', { id, status })
  },
  activities: {
    list: () => ipcRenderer.invoke('activities:list')
  },
  files: {
    chooseFolder: () => ipcRenderer.invoke('files:chooseFolder'),
    propose: (folderPath) => ipcRenderer.invoke('files:propose', folderPath),
    execute: (approvedItems) => ipcRenderer.invoke('files:execute', approvedItems)
  },
  notifications: {
    getSettings: () => ipcRenderer.invoke('notifications:getSettings'),
    setEnabled: (type, enabled) => ipcRenderer.invoke('notifications:setEnabled', { type, enabled }),
    setPrivateMode: (enabled) => ipcRenderer.invoke('notifications:setPrivateMode', enabled),
    setThreshold: (value) => ipcRenderer.invoke('notifications:setThreshold', value),
    test: (type) => ipcRenderer.invoke('notifications:test', type)
  },
  assistant: {
    ask: (text) => ipcRenderer.invoke('assistant:ask', text),
    providers: () => ipcRenderer.invoke('assistant:providers'),
    openFolder: (folderPath) => ipcRenderer.invoke('assistant:openFolder', folderPath)
  },
  downloads: {
    onNewFile: (callback) => ipcRenderer.on('downloads:new-file', (_e, data) => callback(data))
  },
  cloud: {
    getConfig: () => ipcRenderer.invoke('cloud:getConfig'),
    setConfig: (url, apiKey) => ipcRenderer.invoke('cloud:setConfig', { url, apiKey }),
    status: () => ipcRenderer.invoke('cloud:status'),
    sync: () => ipcRenderer.invoke('cloud:sync'),
    cached: () => ipcRenderer.invoke('cloud:cached'),
    forceCheck: () => ipcRenderer.invoke('cloud:forceCheck'),
    testNotification: () => ipcRenderer.invoke('cloud:testNotification')
  },
  shortcuts: {
    createMain: () => ipcRenderer.invoke('shortcuts:createMain'),
    createProject: (projectId) => ipcRenderer.invoke('shortcuts:createProject', projectId),
    list: () => ipcRenderer.invoke('shortcuts:list'),
    openFolder: () => ipcRenderer.invoke('shortcuts:openFolder')
  },
  backup: {
    create: () => ipcRenderer.invoke('backup:create'),
    list: () => ipcRenderer.invoke('backup:list'),
    export: () => ipcRenderer.invoke('backup:export'),
    chooseFile: () => ipcRenderer.invoke('backup:chooseFile'),
    inspect: (filePath) => ipcRenderer.invoke('backup:inspect', filePath),
    restore: (filePath) => ipcRenderer.invoke('backup:restore', filePath),
    openFolder: () => ipcRenderer.invoke('backup:openFolder'),
    isAutoEnabled: () => ipcRenderer.invoke('backup:isAutoEnabled'),
    setAuto: (enabled) => ipcRenderer.invoke('backup:setAuto', enabled)
  },
  system: {
    getAutoStart: () => ipcRenderer.invoke('system:getAutoStart'),
    setAutoStart: (enabled) => ipcRenderer.invoke('system:setAutoStart', enabled),
    minimizeToTray: () => ipcRenderer.invoke('system:minimizeToTray'),
    onOrganizeDownloads: (callback) => ipcRenderer.on('tray:organize-downloads', () => callback()),
    onCredentialsLocked: (callback) => ipcRenderer.on('tray:credentials-locked', () => callback()),
    onAutoStartChanged: (callback) => ipcRenderer.on('tray:autostart-changed', (_e, enabled) => callback(enabled))
  }
});
