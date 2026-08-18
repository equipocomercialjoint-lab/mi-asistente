const { config } = require('../config');
const store = require('../store');

// ---------------------------------------------------------------------------
// Notificaciones al celular via Telegram.
//
// Se eligio Telegram porque es gratis, instantaneo, no requiere aprobacion
// comercial (a diferencia de WhatsApp Business API) y funciona con el PC
// apagado, que es justo el objetivo de este servicio.
// ---------------------------------------------------------------------------

const API_BASE = 'https://api.telegram.org/bot';

function isConfigured() {
  return Boolean(config.telegram.botToken && config.telegram.chatId);
}

// Escapa lo que Telegram interpreta como formato en modo HTML.
function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function send(text, options = {}) {
  if (!isConfigured()) {
    return { ok: false, error: 'Telegram no está configurado (faltan TELEGRAM_BOT_TOKEN o TELEGRAM_CHAT_ID).' };
  }

  try {
    const response = await fetch(`${API_BASE}${config.telegram.botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        chat_id: config.telegram.chatId,
        text,
        parse_mode: 'HTML',
        disable_web_page_preview: options.disablePreview ?? true
      })
    });

    const data = await response.json();

    if (!data.ok) {
      store.addLog('error', `Telegram rechazó el mensaje: ${data.description}`);
      return { ok: false, error: data.description };
    }

    return { ok: true, messageId: data.result.message_id };
  } catch (err) {
    store.addLog('error', `Fallo al enviar a Telegram: ${err.message}`);
    return { ok: false, error: err.message };
  }
}

// ---- Plantillas de mensaje ----

function formatReminder(event, minutesBefore) {
  const icono = minutesBefore >= 60 ? '🔔' : minutesBefore >= 15 ? '⏰' : '🚨';
  const cuando =
    minutesBefore >= 60
      ? `en ${Math.round(minutesBefore / 60)} hora(s)`
      : `en ${minutesBefore} minutos`;

  let msg = `${icono} <b>Reunión ${cuando}</b>\n\n`;
  msg += `<b>${escapeHtml(event.title)}</b>\n`;
  msg += `🕐 ${escapeHtml(event.startLocal)}\n`;

  if (event.durationMinutes) msg += `⏱ ${event.durationMinutes} min\n`;
  if (event.location && !event.meetingLink) msg += `📍 ${escapeHtml(event.location)}\n`;

  const invitados = (event.attendees || []).filter((a) => a.email);
  if (invitados.length > 0) {
    const nombres = invitados.slice(0, 4).map((a) => escapeHtml(a.name || a.email));
    msg += `👥 ${nombres.join(', ')}`;
    if (invitados.length > 4) msg += ` y ${invitados.length - 4} más`;
    msg += '\n';
  }

  if (event.meetingLink) {
    msg += `\n📹 <a href="${escapeHtml(event.meetingLink.url)}">Entrar a ${escapeHtml(event.meetingLink.service)}</a>`;
  }

  return msg;
}

function formatImportantEmail(email) {
  let msg = `📧 <b>Correo importante</b>\n\n`;
  msg += `<b>${escapeHtml(email.subject)}</b>\n`;
  msg += `De: ${escapeHtml(email.fromEmail || email.from)}\n`;
  if (email.importanceReasons.length > 0) {
    msg += `<i>(${escapeHtml(email.importanceReasons.join(', '))})</i>\n`;
  }
  msg += `\n${escapeHtml(email.snippet.slice(0, 200))}`;

  if (email.possibleMeeting) {
    msg += `\n\n📅 <b>Parece contener una reunión.</b> Revísalo en Mi Asistente para agendarla.`;
  }

  return msg;
}

function formatDailySummary(events, importantEmails) {
  const hoy = new Date().toLocaleDateString('es-CO', {
    timeZone: config.timezone,
    weekday: 'long',
    day: 'numeric',
    month: 'long'
  });

  let msg = `☀️ <b>Buenos días</b>\n<i>${escapeHtml(hoy)}</i>\n\n`;

  if (events.length === 0) {
    msg += `📅 Hoy no tienes reuniones agendadas.\n`;
  } else {
    msg += `📅 <b>Tienes ${events.length} reunión(es) hoy:</b>\n`;
    for (const e of events) {
      const hora = new Intl.DateTimeFormat('es-CO', {
        timeZone: config.timezone,
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      }).format(new Date(e.startIso));
      msg += `• <b>${escapeHtml(hora)}</b> — ${escapeHtml(e.title)}\n`;
    }
  }

  if (importantEmails.length > 0) {
    msg += `\n📧 <b>${importantEmails.length} correo(s) importante(s) sin leer</b>\n`;
    for (const e of importantEmails.slice(0, 4)) {
      msg += `• ${escapeHtml(e.subject.slice(0, 60))}\n`;
    }
  }

  return msg;
}

function formatEventChange(event, tipo, detalle) {
  if (tipo === 'cancelada') {
    return `❌ <b>Reunión cancelada</b>\n\n<b>${escapeHtml(event.title)}</b>\n🕐 ${escapeHtml(event.startLocal)}`;
  }
  return (
    `⚠️ <b>Cambio de reunión</b>\n\n<b>${escapeHtml(event.title)}</b>\n` +
    `${escapeHtml(detalle)}\n🕐 Ahora: ${escapeHtml(event.startLocal)}`
  );
}

module.exports = {
  isConfigured,
  send,
  formatReminder,
  formatImportantEmail,
  formatDailySummary,
  formatEventChange,
  escapeHtml
};
