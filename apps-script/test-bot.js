// Prueba la lógica del bot conversacional simulando las APIs de Google.
// Ejecutar: node apps-script/test-bot.js

const fs = require('fs');
const path = require('path');
const assert = require('assert');

// ---- Simulación del entorno de Apps Script ----
const propiedades = {};
const enviados = [];

global.PropertiesService = {
  getScriptProperties: () => ({
    getProperty: (k) => (k in propiedades ? propiedades[k] : null),
    setProperty: (k, v) => { propiedades[k] = String(v); },
    setProperties: (o) => Object.assign(propiedades, o),
    deleteProperty: (k) => delete propiedades[k],
    deleteAllProperties: () => Object.keys(propiedades).forEach((k) => delete propiedades[k]),
    getProperties: () => ({ ...propiedades })
  })
};

global.Logger = { log: () => {} };
global.Session = {
  getScriptTimeZone: () => 'America/Bogota',
  getActiveUser: () => ({ getEmail: () => 'tucuenta@gmail.com' })
};

global.Utilities = {
  formatDate: (fecha, _tz, formato) => {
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
  getUuid: () => `uuid-${Math.random().toString(36).slice(2, 10)}`,
  newBlob: () => ({}),
  base64Decode: () => []
};

let eventosSimulados = [];
global.CalendarApp = {
  getDefaultCalendar: () => ({
    getEvents: (desde, hasta) =>
      eventosSimulados.filter((e) => e.getStartTime() >= desde && e.getStartTime() <= hasta),
    getName: () => 'calendario',
    createEvent: (titulo, inicio) => ({ getId: () => 'ev-nuevo', getTitle: () => titulo, getStartTime: () => inicio, addPopupReminder: () => {} })
  }),
  getEventById: () => ({ deleteEvent: () => {} })
};

let hilosSimulados = [];
global.GmailApp = {
  search: () => hilosSimulados,
  sendEmail: () => {}
};
global.MailApp = { getRemainingDailyQuota: () => 100 };

global.UrlFetchApp = {
  fetch: (url, opciones) => {
    if (opciones && opciones.payload) {
      try {
        const cuerpo = JSON.parse(opciones.payload);
        if (cuerpo.text) enviados.push({ texto: cuerpo.text, botones: cuerpo.reply_markup });
      } catch {}
    }
    return { getContentText: () => JSON.stringify({ ok: true, result: { message_id: 1 } }) };
  }
};

global.ScriptApp = {
  getProjectTriggers: () => [],
  deleteTrigger: () => {},
  newTrigger: () => ({ timeBased: () => ({ everyMinutes: () => ({ create: () => {} }), everyDays: () => ({ atHour: () => ({ create: () => {} }) }) }) })
};
global.ContentService = {
  createTextOutput: (t) => ({ setMimeType: () => t }),
  MimeType: { JSON: 'json' }
};

// ---- Cargar los tres archivos reales ----
const dir = __dirname;
eval(fs.readFileSync(path.join(dir, 'Codigo.gs'), 'utf-8'));
eval(fs.readFileSync(path.join(dir, 'Acciones.gs'), 'utf-8'));
eval(fs.readFileSync(path.join(dir, 'Bot.gs'), 'utf-8'));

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

function crearEventoSimulado(titulo, inicio, duracionMin = 60) {
  const fin = new Date(inicio.getTime() + duracionMin * 60000);
  return {
    getId: () => `ev-${titulo}`,
    getTitle: () => titulo,
    getStartTime: () => inicio,
    getEndTime: () => fin,
    getDescription: () => '',
    getLocation: () => '',
    isAllDayEvent: () => false,
    getGuestList: () => []
  };
}

// Configuración base
propiedades.TELEGRAM_BOT_TOKEN = 'token-prueba';
propiedades.TELEGRAM_CHAT_ID = '123456789';
propiedades.ETIQUETA_CUENTA = 'Comercial';
propiedades.API_KEY = 'clave-prueba';

// ===================================================================
console.log('\n=== INTERPRETACIÓN DE INTENCIONES ===');

test('"hoy" pide el día', () => assert.strictEqual(interpretar('hoy'), 'hoy'));
test('"¿qué tengo hoy?" pide el día', () => assert.strictEqual(interpretar('¿qué tengo hoy?'), 'hoy'));
test('"ayuda" pide ayuda', () => assert.strictEqual(interpretar('ayuda'), 'ayuda'));
test('"/start" pide ayuda', () => assert.strictEqual(interpretar('/start'), 'ayuda'));
test('"próxima reunión" pide la siguiente', () => assert.strictEqual(interpretar('cuál es mi próxima reunión'), 'proxima'));
test('"enlace" pide el link', () => assert.strictEqual(interpretar('dame el enlace'), 'enlace'));
test('"correos" pide el correo', () => assert.strictEqual(interpretar('qué correos tengo'), 'correos'));
test('"reuniones" pide la agenda', () => assert.strictEqual(interpretar('mis reuniones'), 'reuniones'));
test('"semana" pide 7 días', () => assert.strictEqual(interpretar('reuniones de la semana'), 'semana'));
test('"agenda reunión mañana 3pm" quiere agendar', () =>
  assert.strictEqual(interpretar('agenda reunión mañana 3pm con Juan'), 'agendar'));
test('texto sin sentido cae en desconocido', () =>
  assert.strictEqual(interpretar('asdfgh qwerty'), 'desconocido'));

// ===================================================================
console.log('\n=== INTERPRETACIÓN DE FECHAS ===');

function soloFecha(d) {
  return d ? `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}` : null;
}

test('"mañana 3pm" → mañana a las 15:00', () => {
  const f = interpretarFecha('agenda reunión mañana 3pm');
  const esperado = new Date();
  esperado.setDate(esperado.getDate() + 1);
  assert.strictEqual(f.getDate(), esperado.getDate());
  assert.strictEqual(f.getHours(), 15);
  assert.strictEqual(f.getMinutes(), 0);
});

test('"mañana 15:30" respeta los minutos', () => {
  const f = interpretarFecha('agenda reunión mañana 15:30');
  assert.strictEqual(f.getHours(), 15);
  assert.strictEqual(f.getMinutes(), 30);
});

test('"hoy a las 10 am" → hoy 10:00', () => {
  const f = interpretarFecha('agenda llamada hoy a las 10 am');
  assert.strictEqual(f.getHours(), 10);
});

test('"a las 3" sin am/pm asume tarde', () => {
  const f = interpretarFecha('agenda reunión mañana a las 3');
  assert.strictEqual(f.getHours(), 15, 'debería asumir 3pm, no 3am');
});

test('"a las 10" sin am/pm se queda en la mañana', () => {
  const f = interpretarFecha('agenda reunión mañana a las 10');
  assert.strictEqual(f.getHours(), 10);
});

test('"12:00 pm" es mediodía', () => {
  const f = interpretarFecha('agenda reunión mañana 12:00 pm');
  assert.strictEqual(f.getHours(), 12);
});

test('"12:00 am" es medianoche', () => {
  const f = interpretarFecha('agenda reunión mañana 12:00 am');
  assert.strictEqual(f.getHours(), 0);
});

test('"pasado mañana" suma 2 días', () => {
  const f = interpretarFecha('agenda reunión pasado mañana 9am');
  const esperado = new Date();
  esperado.setDate(esperado.getDate() + 2);
  assert.strictEqual(f.getDate(), esperado.getDate());
});

test('día de la semana cae en el futuro', () => {
  const f = interpretarFecha('agenda reunión el viernes 10:00');
  assert.ok(f > new Date(), 'la fecha debe ser futura');
  assert.strictEqual(f.getDay(), 5, 'debe caer en viernes');
});

test('"20 de diciembre 4pm" funciona', () => {
  const f = interpretarFecha('agenda reunión 20 de diciembre 4pm');
  assert.strictEqual(f.getDate(), 20);
  assert.strictEqual(f.getMonth(), 11);
  assert.strictEqual(f.getHours(), 16);
});

test('fecha pasada del año salta al siguiente', () => {
  const f = interpretarFecha('agenda reunión 5 de enero 9am');
  assert.ok(f > new Date(), 'debe ir al año siguiente si ya pasó');
});

test('sin hora devuelve null', () => {
  assert.strictEqual(interpretarFecha('agenda reunión mañana'), null);
});

test('sin fecha devuelve null', () => {
  assert.strictEqual(interpretarFecha('agenda una reunión'), null);
});

// ===================================================================
console.log('\n=== EXTRACCIÓN DEL TÍTULO ===');

test('saca "Juan" de la frase', () => {
  const t = extraerTitulo('agenda reunión mañana 3pm con Juan');
  assert.ok(t.toLowerCase().includes('juan'), `obtuve "${t}"`);
});

test('saca "revisión comercial"', () => {
  const t = extraerTitulo('crea cita el viernes 10:00 revisión comercial');
  assert.ok(t.toLowerCase().includes('revisión comercial'), `obtuve "${t}"`);
});

test('sin descripción usa "Reunión"', () => {
  assert.strictEqual(extraerTitulo('agenda reunión mañana 3pm'), 'Reunión');
});

// ===================================================================
console.log('\n=== SEGURIDAD ===');

test('ignora mensajes de un chat ajeno', () => {
  enviados.length = 0;
  manejarActualizacionTelegram({
    update_id: 1,
    message: { chat: { id: 999999999 }, text: 'hoy' }
  });
  assert.strictEqual(enviados.length, 0, 'no debió responder a un chat ajeno');
});

test('atiende al chat autorizado', () => {
  enviados.length = 0;
  eventosSimulados = [];
  hilosSimulados = [];
  manejarActualizacionTelegram({
    update_id: 2,
    message: { chat: { id: 123456789 }, text: 'ayuda' }
  });
  assert.strictEqual(enviados.length, 1, 'debió responder');
  assert.ok(enviados[0].texto.includes('Esto es lo que puedo hacer'));
});

test('ignora clics de botón ajenos', () => {
  enviados.length = 0;
  manejarActualizacionTelegram({
    update_id: 3,
    callback_query: { id: 'x', data: 'crear_abc', message: { chat: { id: 888 }, message_id: 1 } }
  });
  assert.strictEqual(enviados.length, 0);
});

// ===================================================================
console.log('\n=== RESPUESTAS ===');

test('"hoy" sin reuniones lo dice', () => {
  enviados.length = 0;
  eventosSimulados = [];
  hilosSimulados = [];
  responderHoy();
  assert.ok(enviados[0].texto.includes('No tienes reuniones hoy'));
});

test('"hoy" lista las reuniones', () => {
  enviados.length = 0;
  const hoy3pm = new Date();
  hoy3pm.setHours(15, 0, 0, 0);
  eventosSimulados = [crearEventoSimulado('Revisión comercial', hoy3pm)];
  hilosSimulados = [];
  responderHoy();
  assert.ok(enviados[0].texto.includes('Revisión comercial'), enviados[0].texto);
});

test('la respuesta lleva la etiqueta de la cuenta', () => {
  enviados.length = 0;
  eventosSimulados = [];
  hilosSimulados = [];
  responderHoy();
  assert.ok(enviados[0].texto.includes('📮 Comercial'), enviados[0].texto);
});

test('"próxima" sin reuniones lo dice', () => {
  enviados.length = 0;
  eventosSimulados = [];
  responderProxima();
  assert.ok(enviados[0].texto.includes('No tienes reuniones próximas'));
});

test('"próxima" muestra el botón de la videollamada', () => {
  enviados.length = 0;
  const en2h = new Date(Date.now() + 2 * 60 * 60 * 1000);
  const ev = crearEventoSimulado('Llamada cliente', en2h);
  ev.getDescription = () => 'Únete a https://meet.google.com/abc-defg-hij';
  eventosSimulados = [ev];
  responderProxima();
  assert.ok(enviados[0].botones, 'debía traer botón');
  assert.ok(JSON.stringify(enviados[0].botones).includes('meet.google.com'));
});

// ===================================================================
console.log('\n=== AGENDAR CON CONFIRMACIÓN ===');

test('pide confirmación antes de crear', () => {
  enviados.length = 0;
  eventosSimulados = [];
  prepararAgendar('agenda reunión mañana 3pm con Juan');
  assert.ok(enviados[0].texto.includes('¿Creo esta reunión?'), enviados[0].texto);
  assert.ok(enviados[0].botones, 'debía traer botones');
  const b = JSON.stringify(enviados[0].botones);
  assert.ok(b.includes('crear_'), 'falta botón de crear');
  assert.ok(b.includes('cancelar_'), 'falta botón de cancelar');
});

test('NO crea nada hasta confirmar', () => {
  const antes = Object.keys(propiedades).filter((k) => k.indexOf('pendiente_') === 0).length;
  prepararAgendar('agenda reunión mañana 4pm revisión');
  const despues = Object.keys(propiedades).filter((k) => k.indexOf('pendiente_') === 0).length;
  assert.strictEqual(despues, antes + 1, 'debía quedar pendiente, no creado');
});

test('avisa si choca con otra reunión', () => {
  enviados.length = 0;
  const manana3pm = new Date();
  manana3pm.setDate(manana3pm.getDate() + 1);
  manana3pm.setHours(15, 0, 0, 0);
  eventosSimulados = [crearEventoSimulado('Ya ocupado', manana3pm)];
  prepararAgendar('agenda reunión mañana 3pm');
  assert.ok(enviados[0].texto.includes('Ya tienes algo a esa hora'), enviados[0].texto);
});

test('cancelar borra la solicitud pendiente', () => {
  enviados.length = 0;
  eventosSimulados = [];
  prepararAgendar('agenda reunión mañana 5pm prueba');
  const clave = Object.keys(propiedades).filter((k) => k.indexOf('pendiente_') === 0).pop();
  const id = clave.replace('pendiente_', '');

  manejarActualizacionTelegram({
    update_id: 9,
    callback_query: { id: 'cb1', data: `cancelar_${id}`, message: { chat: { id: 123456789 }, message_id: 5 } }
  });

  assert.strictEqual(propiedades[clave], undefined, 'la solicitud debió borrarse');
});

test('confirmar crea la reunión', () => {
  enviados.length = 0;
  eventosSimulados = [];
  prepararAgendar('agenda reunión mañana 6pm importante');
  const clave = Object.keys(propiedades).filter((k) => k.indexOf('pendiente_') === 0).pop();
  const id = clave.replace('pendiente_', '');

  enviados.length = 0;
  manejarActualizacionTelegram({
    update_id: 10,
    callback_query: { id: 'cb2', data: `crear_${id}`, message: { chat: { id: 123456789 }, message_id: 6 } }
  });

  assert.strictEqual(propiedades[clave], undefined, 'la pendiente debió consumirse');
  const textos = enviados.map((e) => e.texto).join('\n');
  assert.ok(textos.includes('Reunión creada'), textos);
});

test('una solicitud expirada no crea nada', () => {
  enviados.length = 0;
  manejarActualizacionTelegram({
    update_id: 11,
    callback_query: { id: 'cb3', data: 'crear_noexiste', message: { chat: { id: 123456789 }, message_id: 7 } }
  });
  const textos = enviados.map((e) => e.texto).join('\n');
  assert.ok(textos.includes('ya no está disponible'), textos);
});

test('limpia pendientes viejas', () => {
  propiedades['pendiente_vieja'] = JSON.stringify({ titulo: 'X', creado: Date.now() - 2 * 60 * 60 * 1000 });
  propiedades['pendiente_nueva'] = JSON.stringify({ titulo: 'Y', creado: Date.now() });
  limpiarPendientes();
  assert.strictEqual(propiedades['pendiente_vieja'], undefined, 'la vieja debía borrarse');
  assert.ok(propiedades['pendiente_nueva'] !== undefined, 'la nueva debía quedarse');
});

// ===================================================================
console.log('\n=== ENRUTADOR doPost ===');

test('enruta una actualización de Telegram', () => {
  enviados.length = 0;
  eventosSimulados = [];
  hilosSimulados = [];
  doPost({ postData: { contents: JSON.stringify({ update_id: 20, message: { chat: { id: 123456789 }, text: 'ayuda' } }) } });
  assert.ok(enviados.length > 0, 'debió atender el mensaje');
});

test('enruta una acción de la app de escritorio', () => {
  const r = doPost({ postData: { contents: JSON.stringify({ key: 'clave-prueba', accion: 'cuotaCorreos' }) } });
  const datos = JSON.parse(r);
  assert.strictEqual(datos.ok, true);
  assert.strictEqual(datos.restantes, 100);
});

test('rechaza una acción con API key incorrecta', () => {
  const r = doPost({ postData: { contents: JSON.stringify({ key: 'mala', accion: 'cuotaCorreos' }) } });
  assert.strictEqual(JSON.parse(r).ok, false);
});

test('un mensaje de Telegram NUNCA devuelve datos en la respuesta HTTP', () => {
  eventosSimulados = [crearEventoSimulado('Reunión secreta', new Date(Date.now() + 3600000))];
  const r = doPost({ postData: { contents: JSON.stringify({ update_id: 21, message: { chat: { id: 123456789 }, text: 'hoy' } }) } });
  assert.ok(!String(r).includes('secreta'), 'la respuesta HTTP no debe filtrar datos');
});

// ===================================================================
console.log(`\n${'='.repeat(48)}`);
console.log(`RESULTADO: ${pasadas} pasadas, ${falladas} falladas`);
console.log('='.repeat(48));
process.exit(falladas > 0 ? 1 : 0);
