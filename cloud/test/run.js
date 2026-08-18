// Pruebas de la logica del servicio en la nube (sin llamar a Google ni Telegram).
// Ejecutar: npm test
process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || 'clave-de-prueba-para-tests-1234567890';
process.env.API_KEY = process.env.API_KEY || 'api-key-de-prueba';
process.env.DATA_DIR = process.env.DATA_DIR || require('path').join(require('os').tmpdir(), `cloud_test_${Date.now()}`);
process.env.POLL_INTERVAL_MS = '300000';
process.env.TIMEZONE = 'America/Bogota';

const assert = require('assert');
const fs = require('fs');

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

// ---------------------------------------------------------------
console.log('\n=== CIFRADO DE TOKENS ===');
const { encrypt, decrypt, safeCompare } = require('../src/crypto');

test('cifra y descifra correctamente', () => {
  const original = 'refresh-token-secreto-1//abc123';
  assert.strictEqual(decrypt(encrypt(original)), original);
});

test('el texto cifrado no contiene el original', () => {
  const original = 'token-super-secreto';
  assert.ok(!encrypt(original).includes(original));
});

test('dos cifrados del mismo texto son distintos (IV aleatorio)', () => {
  assert.notStrictEqual(encrypt('mismo'), encrypt('mismo'));
});

test('detecta manipulación del dato cifrado', () => {
  const cifrado = encrypt('dato');
  const partes = cifrado.split('.');
  const alterado = `${partes[0]}.${partes[1]}.${Buffer.from('otracosa').toString('base64')}`;
  assert.throws(() => decrypt(alterado));
});

test('comparación segura funciona', () => {
  assert.ok(safeCompare('abc', 'abc'));
  assert.ok(!safeCompare('abc', 'abd'));
  assert.ok(!safeCompare('abc', 'abcd'));
  assert.ok(!safeCompare(null, 'abc'));
});

// ---------------------------------------------------------------
console.log('\n=== DETECCIÓN DE ENLACES DE REUNIÓN ===');
const { findMeetingLink, normalizeEvent } = require('../src/google/calendar');

test('detecta Google Meet', () => {
  const r = findMeetingLink('Únete: https://meet.google.com/abc-defg-hij');
  assert.strictEqual(r.service, 'Google Meet');
});

test('detecta Zoom', () => {
  const r = findMeetingLink('https://us02web.zoom.us/j/8412345678?pwd=xyz');
  assert.strictEqual(r.service, 'Zoom');
});

test('detecta Teams', () => {
  const r = findMeetingLink('https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc');
  assert.strictEqual(r.service, 'Microsoft Teams');
});

test('no inventa enlaces donde no hay', () => {
  assert.strictEqual(findMeetingLink('Reunión en la sala de juntas'), null);
});

// ---------------------------------------------------------------
console.log('\n=== NORMALIZACIÓN DE EVENTOS ===');

test('evento con hora normal', () => {
  const e = normalizeEvent({
    id: 'ev1',
    summary: 'Revisión comercial',
    start: { dateTime: '2026-08-20T15:00:00-05:00', timeZone: 'America/Bogota' },
    end: { dateTime: '2026-08-20T16:00:00-05:00' },
    hangoutLink: 'https://meet.google.com/xyz-abcd-efg',
    attendees: [{ email: 'cliente@empresa.com', responseStatus: 'accepted' }],
    status: 'confirmed'
  });
  assert.strictEqual(e.title, 'Revisión comercial');
  assert.strictEqual(e.durationMinutes, 60);
  assert.strictEqual(e.meetingLink.service, 'Google Meet');
  assert.strictEqual(e.attendees.length, 1);
  assert.ok(!e.isAllDay);
});

test('evento de día completo', () => {
  const e = normalizeEvent({
    id: 'ev2',
    summary: 'Festivo',
    start: { date: '2026-08-20' },
    end: { date: '2026-08-20' },
    status: 'confirmed'
  });
  assert.ok(e.isAllDay);
});

test('evento sin fecha de inicio se descarta', () => {
  assert.strictEqual(normalizeEvent({ id: 'x', summary: 'raro', start: {} }), null);
});

test('detecta enlace en la descripción si no hay hangoutLink', () => {
  const e = normalizeEvent({
    id: 'ev3',
    summary: 'Llamada',
    start: { dateTime: '2026-08-20T10:00:00-05:00' },
    end: { dateTime: '2026-08-20T10:30:00-05:00' },
    description: 'Conéctate a https://us02web.zoom.us/j/999888777',
    status: 'confirmed'
  });
  assert.strictEqual(e.meetingLink.service, 'Zoom');
});

// ---------------------------------------------------------------
console.log('\n=== DETECCIÓN DE REUNIONES EN CORREOS ===');
const { detectPossibleMeeting, scoreImportance } = require('../src/google/gmail');

test('detecta el ejemplo del brief', () => {
  const r = detectPossibleMeeting(
    'Invitación',
    'Te invitamos a una reunión el martes 11 de agosto a las 4:00 PM.'
  );
  assert.ok(r, 'debería detectar la reunión');
  assert.strictEqual(r.date.day, 11);
  assert.strictEqual(r.date.month, 8);
  assert.strictEqual(r.time.hour, 16);
  assert.ok(r.needsConfirmation);
});

test('convierte AM/PM correctamente', () => {
  const r = detectPossibleMeeting('Reunión', 'La reunión es el 5 de septiembre a las 9:30 am');
  assert.strictEqual(r.time.hour, 9);
  assert.strictEqual(r.time.minute, 30);
});

test('no detecta reunión en un correo cualquiera', () => {
  assert.strictEqual(detectPossibleMeeting('Promoción', 'Descuentos del 50% en toda la tienda'), null);
});

test('no detecta si menciona reunión pero sin fecha ni hora', () => {
  assert.strictEqual(detectPossibleMeeting('Reunión', 'Deberíamos agendar una reunión pronto'), null);
});

test('marca importante por palabra clave', () => {
  const r = scoreImportance('Cotización proyecto Movistar', 'Adjunto la cotización', []);
  assert.ok(r.isImportant);
});

test('marca importante por etiqueta de Gmail', () => {
  const r = scoreImportance('Hola', 'saludos', ['IMPORTANT']);
  assert.ok(r.isImportant);
});

test('no marca importante un correo trivial', () => {
  const r = scoreImportance('Newsletter semanal', 'Novedades de la semana', []);
  assert.ok(!r.isImportant);
});

// ---------------------------------------------------------------
console.log('\n=== LÓGICA DE RECORDATORIOS ===');
const store = require('../src/store');
const watcher = require('../src/watcher');

function eventoEn(minutos) {
  return {
    id: `ev-${minutos}`,
    title: 'Reunión de prueba',
    startIso: new Date(Date.now() + minutos * 60 * 1000).toISOString()
  };
}

test('avisa a los 60 minutos', () => {
  store._reset();
  const due = watcher.getDueReminders(eventoEn(59));
  assert.ok(due.includes(60), `esperaba 60, obtuve ${JSON.stringify(due)}`);
});

test('avisa a los 15 minutos', () => {
  store._reset();
  const due = watcher.getDueReminders(eventoEn(14));
  assert.ok(due.includes(15));
});

test('avisa a los 5 minutos', () => {
  store._reset();
  const due = watcher.getDueReminders(eventoEn(4));
  assert.ok(due.includes(5));
});

test('no avisa si falta mucho', () => {
  store._reset();
  assert.strictEqual(watcher.getDueReminders(eventoEn(300)).length, 0);
});

test('no repite un aviso ya enviado', () => {
  store._reset();
  const ev = eventoEn(14);
  const primera = watcher.getDueReminders(ev);
  assert.ok(primera.includes(15));
  store.markReminderSent(ev.id, 15, ev.startIso);
  assert.ok(!watcher.getDueReminders(ev).includes(15));
});

test('no avisa de reuniones ya pasadas', () => {
  store._reset();
  assert.strictEqual(watcher.getDueReminders(eventoEn(-30)).length, 0);
});

// ---------------------------------------------------------------
console.log('\n=== ALMACÉN ===');

test('no notifica dos veces el mismo correo', () => {
  store._reset();
  assert.ok(!store.hasSeenEmail('msg1'));
  store.markEmailSeen('msg1');
  assert.ok(store.hasSeenEmail('msg1'));
});

test('el token se guarda cifrado y se recupera', () => {
  store._reset();
  delete require.cache[require.resolve('../src/config')];
  store.saveRefreshToken('mi-refresh-token-123', 'test@wjc.com');
  assert.strictEqual(store.getRefreshToken(), 'mi-refresh-token-123');
  assert.ok(store.isAuthorized());
});

test('el resumen diario no se repite el mismo día', () => {
  store._reset();
  assert.ok(!store.wasDailySummarySent('2026-08-20'));
  store.markDailySummarySent('2026-08-20');
  assert.ok(store.wasDailySummarySent('2026-08-20'));
  assert.ok(!store.wasDailySummarySent('2026-08-21'));
});

// ---------------------------------------------------------------
console.log('\n=== PLANTILLAS DE MENSAJE ===');
const telegram = require('../src/notify/telegram');

test('el recordatorio incluye título, hora y enlace', () => {
  const msg = telegram.formatReminder(
    {
      title: 'Revisión Parqueadero',
      startLocal: 'mar, 20 ago, 03:00 p. m.',
      durationMinutes: 60,
      attendees: [{ email: 'a@b.com', name: 'Ana' }],
      meetingLink: { service: 'Google Meet', url: 'https://meet.google.com/abc' }
    },
    15
  );
  assert.ok(msg.includes('Revisión Parqueadero'));
  assert.ok(msg.includes('15 minutos'));
  assert.ok(msg.includes('meet.google.com/abc'));
  assert.ok(msg.includes('Ana'));
});

test('escapa HTML para no romper el formato de Telegram', () => {
  const msg = telegram.formatReminder(
    { title: 'Reunión <script>alert(1)</script>', startLocal: 'hoy', attendees: [] },
    5
  );
  assert.ok(!msg.includes('<script>'));
  assert.ok(msg.includes('&lt;script&gt;'));
});

// ---------------------------------------------------------------
try {
  fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true });
} catch {}

console.log(`\n${'='.repeat(46)}`);
console.log(`RESULTADO: ${pasadas} pasadas, ${falladas} falladas`);
console.log('='.repeat(46));
process.exit(falladas > 0 ? 1 : 0);
