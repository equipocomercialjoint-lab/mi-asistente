// Prueba la logica pura de Codigo.gs simulando las APIs de Google.
// No llama a Gmail, Calendar ni Telegram: solo verifica los algoritmos.
// Ejecutar: node apps-script/test.js

const fs = require('fs');
const path = require('path');
const assert = require('assert');

// ---- Simulacion minima del entorno de Apps Script ----
const propiedades = {};

global.PropertiesService = {
  getScriptProperties: () => ({
    getProperty: (k) => (k in propiedades ? propiedades[k] : null),
    setProperty: (k, v) => {
      propiedades[k] = String(v);
    },
    setProperties: (obj) => Object.assign(propiedades, obj),
    deleteProperty: (k) => delete propiedades[k],
    deleteAllProperties: () => Object.keys(propiedades).forEach((k) => delete propiedades[k]),
    getProperties: () => ({ ...propiedades })
  })
};

const mensajesEnviados = [];
global.UrlFetchApp = {
  fetch: () => ({ getContentText: () => JSON.stringify({ ok: true, result: { message_id: 1 } }) })
};

global.Logger = { log: () => {} };
global.Session = { getScriptTimeZone: () => 'America/Bogota', getActiveUser: () => ({ getEmail: () => 'test@wjc.com' }) };
global.Utilities = {
  formatDate: (fecha, _tz, formato) => {
    // 'u' = día de la semana ISO (1 = lunes ... 7 = domingo)
    const isoDow = fecha.getDay() === 0 ? 7 : fecha.getDay();
    const dos = (n) => String(n).padStart(2, '0');

    if (formato === 'u|d|M|HH|mm') {
      return `${isoDow}|${fecha.getDate()}|${fecha.getMonth() + 1}|${dos(fecha.getHours())}|${dos(fecha.getMinutes())}`;
    }
    if (formato === 'HH:mm') return `${dos(fecha.getHours())}:${dos(fecha.getMinutes())}`;
    if (formato === 'yyyy-MM-dd') return fecha.toISOString().slice(0, 10);
    if (formato === 'H') return String(fecha.getHours());
    return fecha.toString();
  },
  getUuid: () => 'uuid-simulado'
};
global.CalendarApp = { getDefaultCalendar: () => ({ getEvents: () => [] }) };
global.GmailApp = { search: () => [] };
global.ScriptApp = { getProjectTriggers: () => [], deleteTrigger: () => {}, newTrigger: () => ({ timeBased: () => ({ everyMinutes: () => ({ create: () => {} }), everyDays: () => ({ atHour: () => ({ create: () => {} }) }) }) }) };
global.ContentService = { createTextOutput: (t) => ({ setMimeType: () => t }), MimeType: { JSON: 'json' } };

// ---- Carga el codigo real ----
const codigo = fs.readFileSync(path.join(__dirname, 'Codigo.gs'), 'utf-8');
eval(codigo);

// ---- Utilidades de prueba ----
let pasadas = 0;
let falladas = 0;

function test(nombre, fn) {
  try {
    fn();
    console.log(`  OK   ${nombre}`);
    pasadas++;
  } catch (err) {
    console.log(`  FAIL ${nombre}`);
    console.log(`       ${err.message}`);
    falladas++;
  }
}

// ===================================================================
console.log('\n=== DETECCIÓN DE ENLACES DE REUNIÓN ===');

test('detecta Google Meet', () => {
  assert.strictEqual(buscarEnlaceReunion('Únete a https://meet.google.com/abc-defg-hij').servicio, 'Google Meet');
});

test('detecta Zoom', () => {
  assert.strictEqual(buscarEnlaceReunion('https://us02web.zoom.us/j/8412345678').servicio, 'Zoom');
});

test('detecta Teams', () => {
  assert.strictEqual(
    buscarEnlaceReunion('https://teams.microsoft.com/l/meetup-join/19%3ameeting_x').servicio,
    'Microsoft Teams'
  );
});

test('detecta Cal.com (el que usa el usuario)', () => {
  const r = buscarEnlaceReunion('https://app.cal.com/video/n44bWVfVgyj8yaZfyy6f6w');
  assert.ok(r, 'debía detectar el enlace de Cal.com');
  assert.strictEqual(r.servicio, 'Cal.com');
});

test('detecta Cal.com sin subdominio app', () => {
  assert.strictEqual(buscarEnlaceReunion('https://cal.com/video/abc123').servicio, 'Cal.com');
});

test('detecta Jitsi', () => {
  assert.strictEqual(buscarEnlaceReunion('https://meet.jit.si/MiSala').servicio, 'Jitsi');
});

test('no inventa enlaces', () => {
  assert.strictEqual(buscarEnlaceReunion('Reunión en la sala de juntas'), null);
});

test('no confunde la web de cal.com con una videollamada', () => {
  assert.strictEqual(buscarEnlaceReunion('Agenda en https://cal.com/jonathan'), null);
});

test('tolera texto vacío', () => {
  assert.strictEqual(buscarEnlaceReunion(''), null);
  assert.strictEqual(buscarEnlaceReunion(null), null);
});

// ===================================================================
console.log('\n=== DETECCIÓN DE REUNIONES EN CORREOS ===');

test('detecta el ejemplo literal del brief', () => {
  const r = detectarPosibleReunion('Invitación', 'Te invitamos a una reunión el martes 11 de agosto a las 4:00 PM.');
  assert.ok(r, 'debería detectar algo');
  assert.strictEqual(r.fecha.dia, 11);
  assert.strictEqual(r.fecha.mes, 8);
  assert.strictEqual(r.hora.hora, 16);
});

test('convierte AM correctamente', () => {
  const r = detectarPosibleReunion('Reunión', 'La cita es el 5 de septiembre a las 9:30 am');
  assert.strictEqual(r.hora.hora, 9);
  assert.strictEqual(r.hora.minuto, 30);
});

test('12:00 pm sigue siendo mediodía', () => {
  const r = detectarPosibleReunion('Reunión', 'Reunión el 3 de marzo a las 12:00 pm');
  assert.strictEqual(r.hora.hora, 12);
});

test('12:00 am es medianoche', () => {
  const r = detectarPosibleReunion('Reunión', 'Reunión el 3 de marzo a las 12:00 am');
  assert.strictEqual(r.hora.hora, 0);
});

test('ignora correo comercial sin reunión', () => {
  assert.strictEqual(detectarPosibleReunion('Promoción', 'Descuentos del 50% hasta el 15 de agosto'), null);
});

test('no detecta si falta fecha y hora', () => {
  assert.strictEqual(detectarPosibleReunion('Reunión', 'Deberíamos agendar una reunión pronto'), null);
});

// ===================================================================
console.log('\n=== IMPORTANCIA DE CORREOS ===');

test('detecta cotización', () => {
  assert.ok(esImportante('Cotización Movistar', 'Adjunto valores').importante);
});

test('detecta factura', () => {
  assert.ok(esImportante('Su factura de agosto', '').importante);
});

test('ignora newsletter', () => {
  assert.ok(!esImportante('Novedades de la semana', 'Mira lo nuevo').importante);
});

// ===================================================================
console.log('\n=== ANTI-DUPLICADOS ===');

test('marca y reconoce un aviso', () => {
  assert.ok(!yaAvisado('clave-x'));
  marcarAvisado('clave-x');
  assert.ok(yaAvisado('clave-x'));
});

test('limpia marcas antiguas y conserva las nuevas', () => {
  const p = PropertiesService.getScriptProperties();
  p.setProperty('visto_vieja', String(Date.now() - 10 * 24 * 60 * 60 * 1000));
  p.setProperty('visto_nueva', String(Date.now()));
  limpiarMarcasViejas();
  assert.strictEqual(p.getProperty('visto_vieja'), null, 'la vieja debía borrarse');
  assert.ok(p.getProperty('visto_nueva') !== null, 'la nueva debía conservarse');
});

// ===================================================================
console.log('\n=== VENTANA DE RECORDATORIOS ===');

// Replica la condición exacta que usa revisarCalendario()
function caeEnVentana(minutosRestantes, minutosAviso) {
  const MARGEN_MS = 6 * 60 * 1000;
  const faltanMs = minutosRestantes * 60 * 1000;
  const objetivoMs = minutosAviso * 60 * 1000;
  return faltanMs <= objetivoMs && faltanMs > objetivoMs - MARGEN_MS;
}

test('avisa cuando faltan 58 min (aviso de 60)', () => {
  assert.ok(caeEnVentana(58, 60));
});

test('no avisa cuando faltan 50 min (ya pasó la ventana de 60)', () => {
  assert.ok(!caeEnVentana(50, 60));
});

test('avisa cuando faltan 13 min (aviso de 15)', () => {
  assert.ok(caeEnVentana(13, 15));
});

test('avisa cuando faltan 3 min (aviso de 5)', () => {
  assert.ok(caeEnVentana(3, 5));
});

test('no avisa con 3 horas por delante', () => {
  assert.ok(!caeEnVentana(180, 60));
});

// La ventana es a propósito más ancha que el intervalo del disparador (6 min
// contra 5), porque los disparadores de Apps Script no son puntuales: pueden
// correr con 1-2 min de desfase. Es preferible calcular de más y deduplicar
// que arriesgarse a PERDER un aviso. El anti-duplicados es el que garantiza
// que solo salga uno. Esta prueba simula el flujo completo, con dedup.
function simularDisparadores(minutosIniciales, pasoMin) {
  const enviados = { 60: 0, 15: 0, 5: 0 };
  const marcados = {};

  for (let restantes = minutosIniciales; restantes >= 0; restantes -= pasoMin) {
    [60, 15, 5].forEach((nivel) => {
      if (!caeEnVentana(restantes, nivel)) return;
      const clave = `rec_evento1_${nivel}`;
      if (marcados[clave]) return; // mismo dedup que usa revisarCalendario()
      marcados[clave] = true;
      enviados[nivel]++;
    });
  }
  return enviados;
}

test('cada aviso sale exactamente una vez (disparador cada 5 min)', () => {
  const e = simularDisparadores(90, 5);
  assert.deepStrictEqual(e, { 60: 1, 15: 1, 5: 1 }, `salieron ${JSON.stringify(e)}`);
});

test('cada aviso sale exactamente una vez aunque el disparador se atrase', () => {
  // Simula desfase: el disparador corre cada 6 min en vez de 5.
  const e = simularDisparadores(90, 6);
  assert.deepStrictEqual(e, { 60: 1, 15: 1, 5: 1 }, `salieron ${JSON.stringify(e)}`);
});

test('no se pierde ningún aviso con desfases irregulares', () => {
  // Peor caso realista: los disparadores caen en momentos arbitrarios.
  const enviados = { 60: 0, 15: 0, 5: 0 };
  const marcados = {};
  const momentos = [88, 81, 74, 68, 61, 57, 49, 42, 36, 29, 21, 16, 11, 7, 2];

  momentos.forEach((restantes) => {
    [60, 15, 5].forEach((nivel) => {
      if (!caeEnVentana(restantes, nivel)) return;
      const clave = `${nivel}`;
      if (marcados[clave]) return;
      marcados[clave] = true;
      enviados[nivel]++;
    });
  });

  assert.strictEqual(enviados[60], 1, 'el aviso de 60 min debía salir una vez');
  assert.strictEqual(enviados[15], 1, 'el aviso de 15 min debía salir una vez');
  assert.strictEqual(enviados[5], 1, 'el aviso de 5 min debía salir una vez');
});

// ===================================================================
console.log('\n=== MENSAJES ===');

test('el recordatorio incluye lo esencial', () => {
  const msg = mensajeRecordatorio(
    {
      titulo: 'Revisión Parqueadero',
      inicio: new Date('2026-08-20T15:00:00'),
      duracionMin: 60,
      ubicacion: '',
      invitados: [{ email: 'ana@x.com', nombre: 'Ana' }],
      enlace: { servicio: 'Google Meet', url: 'https://meet.google.com/abc' }
    },
    15
  );
  assert.ok(msg.includes('Revisión Parqueadero'));
  assert.ok(msg.includes('15 minutos'));
  assert.ok(msg.includes('meet.google.com/abc'));
  assert.ok(msg.includes('Ana'));
});

test('escapa HTML peligroso', () => {
  const msg = mensajeRecordatorio(
    { titulo: '<script>alert(1)</script>', inicio: new Date(), invitados: [], ubicacion: '', enlace: null },
    5
  );
  assert.ok(!msg.includes('<script>'));
  assert.ok(msg.includes('&lt;script&gt;'));
});

test('una hora se muestra como "1 hora"', () => {
  const msg = mensajeRecordatorio({ titulo: 'X', inicio: new Date(), invitados: [], ubicacion: '', enlace: null }, 60);
  assert.ok(msg.includes('1 hora'));
});

// ===================================================================
console.log(`\n${'='.repeat(46)}`);
console.log(`RESULTADO: ${pasadas} pasadas, ${falladas} falladas`);
console.log('='.repeat(46));
process.exit(falladas > 0 ? 1 : 0);
