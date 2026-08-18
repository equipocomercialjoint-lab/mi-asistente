const { config } = require('./config');
const store = require('./store');
const telegram = require('./notify/telegram');
const calendar = require('./google/calendar');
const gmail = require('./google/gmail');

// ---------------------------------------------------------------------------
// Vigilante 24/7. Cada vuelta:
//   1. Lee proximas reuniones y manda recordatorios (1h / 15min / 5min).
//   2. Lee correos sin leer y avisa solo de los importantes.
//   3. Guarda un snapshot para que la app local lo sincronice al prender.
//
// Nunca envia, responde ni borra correos: los permisos son de solo lectura.
// ---------------------------------------------------------------------------

let timer = null;
let running = false;
let lastRun = null;
let lastError = null;

const MARGEN_MS = 90 * 1000; // tolerancia para no perder un aviso entre vueltas

// Decide si toca avisar de una reunion segun cuanto falta.
function getDueReminders(event, now = new Date()) {
  const start = new Date(event.startIso);
  const msRestantes = start.getTime() - now.getTime();
  if (msRestantes < 0) return [];

  const dueList = [];
  for (const minutos of config.reminderMinutes) {
    const objetivoMs = minutos * 60 * 1000;
    // Se dispara cuando el tiempo restante entra en la ventana del aviso.
    const dentroDeVentana = msRestantes <= objetivoMs && msRestantes > objetivoMs - config.pollIntervalMs - MARGEN_MS;
    if (dentroDeVentana && !store.hasSentReminder(event.id, minutos, event.startIso)) {
      dueList.push(minutos);
    }
  }
  return dueList;
}

async function checkCalendar() {
  const events = await calendar.getUpcomingEvents(48);
  let enviados = 0;

  for (const event of events) {
    for (const minutos of getDueReminders(event)) {
      const result = await telegram.send(telegram.formatReminder(event, minutos), { disablePreview: false });
      if (result.ok) {
        store.markReminderSent(event.id, minutos, event.startIso);
        store.addLog('recordatorio', `Aviso enviado: "${event.title}" (${minutos} min antes)`);
        enviados++;
      }
    }
  }

  return { events, remindersSent: enviados };
}

async function checkEmail() {
  const emails = await gmail.getRecentEmails(15);
  let avisados = 0;

  for (const email of emails) {
    if (store.hasSeenEmail(email.id)) continue;

    // Marcar como visto SIEMPRE, aunque no se notifique: asi un correo
    // no importante no se re-evalua en cada vuelta.
    store.markEmailSeen(email.id);

    if (!email.isImportant && !email.possibleMeeting) continue;

    const result = await telegram.send(telegram.formatImportantEmail(email));
    if (result.ok) {
      store.addLog('correo', `Aviso de correo: "${email.subject.slice(0, 60)}"`);
      avisados++;
    }
  }

  return { emails, emailsNotified: avisados };
}

// Resumen matutino, una sola vez al dia (punto 38).
async function checkDailySummary(events, emails) {
  const ahora = new Date();
  const horaLocal = Number(
    new Intl.DateTimeFormat('en-US', { timeZone: config.timezone, hour: '2-digit', hour12: false }).format(ahora)
  );

  // Solo entre 7 y 10 de la mañana.
  if (horaLocal < 7 || horaLocal >= 10) return false;

  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: config.timezone }).format(ahora);
  if (store.wasDailySummarySent(hoy)) return false;

  const eventosHoy = events.filter((e) => {
    const fecha = new Intl.DateTimeFormat('en-CA', { timeZone: config.timezone }).format(new Date(e.startIso));
    return fecha === hoy;
  });

  const importantes = emails.filter((e) => e.isImportant);
  const result = await telegram.send(telegram.formatDailySummary(eventosHoy, importantes));

  if (result.ok) {
    store.markDailySummarySent(hoy);
    store.addLog('resumen', `Resumen diario enviado (${eventosHoy.length} reuniones)`);
    return true;
  }
  return false;
}

async function runOnce() {
  if (running) return { skipped: true, reason: 'ya hay una revisión en curso' };
  if (!store.isAuthorized()) {
    return { skipped: true, reason: 'no hay cuenta de Google conectada' };
  }

  running = true;
  const inicio = Date.now();

  try {
    const cal = await checkCalendar();
    const mail = await checkEmail();

    store.saveSnapshot(mail.emails, cal.events);
    await checkDailySummary(cal.events, mail.emails);

    lastRun = new Date().toISOString();
    lastError = null;

    const resumen = {
      ok: true,
      at: lastRun,
      durationMs: Date.now() - inicio,
      events: cal.events.length,
      remindersSent: cal.remindersSent,
      emails: mail.emails.length,
      emailsNotified: mail.emailsNotified
    };

    if (resumen.remindersSent > 0 || resumen.emailsNotified > 0) {
      store.addLog('revision', `Revisión: ${resumen.remindersSent} recordatorio(s), ${resumen.emailsNotified} correo(s)`);
    }

    return resumen;
  } catch (err) {
    lastError = err.message;
    store.addLog('error', `Fallo en la revisión: ${err.message}`);
    return { ok: false, error: err.message };
  } finally {
    running = false;
  }
}

function start() {
  if (timer) return;
  // Primera revision a los 10s, para no competir con el arranque.
  setTimeout(() => runOnce(), 10000);
  timer = setInterval(() => runOnce(), config.pollIntervalMs);
  store.addLog('sistema', `Vigilante iniciado (revisión cada ${Math.round(config.pollIntervalMs / 60000)} min)`);
}

function stop() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

function getStatus() {
  return {
    active: Boolean(timer),
    running,
    lastRun,
    lastError,
    pollIntervalMinutes: Math.round(config.pollIntervalMs / 60000),
    reminderMinutes: config.reminderMinutes,
    timezone: config.timezone
  };
}

module.exports = { start, stop, runOnce, getStatus, getDueReminders };
