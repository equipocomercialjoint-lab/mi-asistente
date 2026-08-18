// Prueba del asistente de lenguaje natural contra la base real (solo lectura).
// Ejecutar: npx electron test/assistant.test.js
const { app } = require('electron');
const path = require('path');
const os = require('os');

const PREGUNTAS = [
  'hola',
  'ayuda',
  '¿Qué está pasando con mis proyectos?',
  '¿Qué tengo pendiente?',
  '¿Qué documentos tengo pendientes?',
  '¿Qué archivos nuevos llegaron hoy?',
  'Organiza mis descargas',
  'Muéstrame los proyectos que tengo activos',
  '¿Dónde está el proyecto del parqueadero?',
  'busca el proyecto pos-cafeteria',
  'Muéstrame los links del proyecto pos-cafeteria',
  'Busca todo lo relacionado con Movistar',
  'sdfghjkl'
];

app.whenReady().then(async () => {
  const db = require('../src/main/db/database');
  const dbPath = path.join(os.homedir(), 'Desktop', 'ASISTENTE PERSONAL', '10_CONFIGURACION', 'asistente.db');
  await db.initDatabase(dbPath);

  const assistant = require('../src/main/assistant');
  console.log('Proveedores activos:', JSON.stringify(assistant.getActiveProviders()));
  console.log('');

  for (const pregunta of PREGUNTAS) {
    const res = await assistant.ask(pregunta);
    console.log(`YO: ${pregunta}`);
    console.log(`   [intent: ${res.intent} | proveedor: ${res.provider}]`);
    console.log(`ASISTENTE: ${res.text.split('\n').join('\n           ')}`);
    if (res.action) console.log(`   >> acción sugerida: ${res.action}`);
    console.log('');
  }

  app.quit();
});
