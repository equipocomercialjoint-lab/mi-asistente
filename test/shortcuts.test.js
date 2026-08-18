// Prueba de accesos directos. Usa la base real en modo lectura.
// Ejecutar: npx electron test/shortcuts.test.js
const { app } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');

app.whenReady().then(async () => {
  const db = require('../src/main/db/database');
  const dbPath = path.join(os.homedir(), 'Desktop', 'ASISTENTE PERSONAL', '10_CONFIGURACION', 'asistente.db');
  await db.initDatabase(dbPath);

  const sc = require('../src/main/shortcutManager');
  console.log('=== PRUEBA DE ACCESOS DIRECTOS ===');

  const res = sc.createMainShortcuts();
  console.log(`Creados: ${res.created} en ${res.folder}`);
  res.results.forEach((r) => console.log(`  ${r.ok ? 'OK  ' : 'FAIL'} ${r.name}`));

  // Acceso directo a un proyecto real
  const proj = db.all("SELECT id, name FROM projects WHERE name LIKE '%pos-cafeteria%' LIMIT 1")[0];
  if (proj) {
    const pr = sc.createProjectShortcut(proj.id);
    console.log(`Proyecto: ${pr.ok ? 'OK' : 'FAIL'} — ${pr.projectName || pr.error}`);
  }

  // Proyecto con carpeta inexistente debe fallar limpiamente
  const fantasma = db.all("SELECT id FROM projects WHERE location = 'C:/proyectos/parqueadero' LIMIT 1")[0];
  if (fantasma) {
    const gr = sc.createProjectShortcut(fantasma.id);
    console.log(`Carpeta inexistente (esperado ok:false): ${JSON.stringify({ ok: gr.ok, error: gr.error })}`);
  }

  const list = sc.listShortcuts();
  console.log(`Lista final (${list.length}):`);
  list.forEach((s) => console.log(`  - ${s.fileName}`));

  // Verifica que los .lnk son archivos reales con contenido
  const first = list[0];
  if (first) {
    console.log(`Tamaño de "${first.fileName}": ${fs.statSync(first.filePath).size} bytes`);
  }

  console.log('=== FIN ===');
  app.exit(0);
});
