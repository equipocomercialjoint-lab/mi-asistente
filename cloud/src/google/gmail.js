const { google } = require('googleapis');
const { getAuthorizedClient } = require('./oauth');
const { findMeetingLink } = require('./calendar');

// ---------------------------------------------------------------------------
// Lectura de correo (puntos 35 y 40 del brief).
//
// SOLO LECTURA: no se responde, envia, reenvia, borra ni archiva nada.
// Los permisos pedidos ni siquiera lo permiten.
// ---------------------------------------------------------------------------

function getHeader(headers, name) {
  const found = (headers || []).find((h) => h.name.toLowerCase() === name.toLowerCase());
  return found ? found.value : '';
}

// Extrae el texto plano del cuerpo, recorriendo las partes MIME.
function extractBody(payload, maxChars = 2000) {
  if (!payload) return '';

  const decode = (data) => {
    try {
      return Buffer.from(data, 'base64').toString('utf-8');
    } catch {
      return '';
    }
  };

  if (payload.mimeType === 'text/plain' && payload.body?.data) {
    return decode(payload.body.data).slice(0, maxChars);
  }

  for (const part of payload.parts || []) {
    const text = extractBody(part, maxChars);
    if (text) return text;
  }

  // Si solo hay HTML, se limpian las etiquetas de forma basica.
  if (payload.mimeType === 'text/html' && payload.body?.data) {
    return decode(payload.body.data)
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, maxChars);
  }

  return '';
}

// Señales de que un correo merece atencion (punto 35).
const PALABRAS_IMPORTANTES = [
  'factura', 'cotizacion', 'cotización', 'contrato', 'propuesta', 'orden de compra',
  'pago', 'vencimiento', 'urgente', 'reunion', 'reunión', 'invitacion', 'invitación'
];

function scoreImportance(subject, snippet, labelIds) {
  const text = `${subject} ${snippet}`.toLowerCase();
  const reasons = [];

  if ((labelIds || []).includes('IMPORTANT')) reasons.push('Gmail lo marcó importante');
  if ((labelIds || []).includes('STARRED')) reasons.push('destacado');

  for (const palabra of PALABRAS_IMPORTANTES) {
    if (text.includes(palabra)) {
      reasons.push(`menciona "${palabra}"`);
      break;
    }
  }

  return { isImportant: reasons.length > 0, reasons };
}

// Detecta fechas escritas en el texto (punto 40). Deliberadamente conservador:
// solo se usa para SUGERIR, nunca para crear eventos. Un evento real del
// calendario siempre tiene prioridad (punto 47).
const MESES = {
  enero: 0, febrero: 1, marzo: 2, abril: 3, mayo: 4, junio: 5,
  julio: 6, agosto: 7, septiembre: 8, setiembre: 8, octubre: 9, noviembre: 10, diciembre: 11
};

function detectPossibleMeeting(subject, body) {
  const text = `${subject}\n${body}`;
  const lower = text.toLowerCase();

  // Requiere alguna palabra que sugiera reunion.
  if (!/\b(reuni[oó]n|invitaci[oó]n|te invitamos|agendar|cita|llamada|meet|videollamada)\b/i.test(lower)) {
    return null;
  }

  // Fecha tipo "11 de agosto" (con año opcional)
  const dateMatch = lower.match(
    /\b(\d{1,2})\s+de\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)(?:\s+de\s+(\d{4}))?/
  );

  // Hora tipo "4:00 PM", "16:00", "4 pm"
  const timeMatch = lower.match(/\b(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?|horas)?\b(?=[^\d]|$)/);
  const explicitTime = lower.match(/\b(\d{1,2}):(\d{2})\s*(a\.?m\.?|p\.?m\.?)?/);

  if (!dateMatch && !explicitTime) return null;

  let date = null;
  if (dateMatch) {
    const day = Number(dateMatch[1]);
    const month = MESES[dateMatch[2]];
    const year = dateMatch[3] ? Number(dateMatch[3]) : new Date().getFullYear();
    if (day >= 1 && day <= 31 && month !== undefined) {
      date = { day, month: month + 1, year };
    }
  }

  let time = null;
  const t = explicitTime || timeMatch;
  if (t) {
    let hour = Number(t[1]);
    const minute = t[2] ? Number(t[2]) : 0;
    const meridiem = (t[3] || '').replace(/\./g, '').toLowerCase();
    if (meridiem === 'pm' && hour < 12) hour += 12;
    if (meridiem === 'am' && hour === 12) hour = 0;
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      time = { hour, minute };
    }
  }

  if (!date && !time) return null;

  return {
    date,
    time,
    link: findMeetingLink(text),
    // Nunca se agenda solo: la app pregunta antes (punto 40).
    needsConfirmation: true
  };
}

function normalizeMessage(raw) {
  const headers = raw.payload?.headers || [];
  const subject = getHeader(headers, 'Subject') || '(sin asunto)';
  const from = getHeader(headers, 'From');
  const dateHeader = getHeader(headers, 'Date');
  const body = extractBody(raw.payload);
  const snippet = raw.snippet || '';

  const importance = scoreImportance(subject, snippet, raw.labelIds);

  return {
    id: raw.id,
    threadId: raw.threadId,
    subject,
    from,
    // Solo el nombre/correo del remitente, sin el formato completo.
    fromEmail: (from.match(/<([^>]+)>/) || [null, from])[1],
    receivedAt: dateHeader ? new Date(dateHeader).toISOString() : null,
    snippet: snippet.slice(0, 300),
    isUnread: (raw.labelIds || []).includes('UNREAD'),
    isImportant: importance.isImportant,
    importanceReasons: importance.reasons,
    possibleMeeting: detectPossibleMeeting(subject, body),
    meetingLink: findMeetingLink(body, snippet)
  };
}

// Correos recientes sin leer de la bandeja principal.
async function getRecentEmails(maxResults = 15) {
  const auth = getAuthorizedClient();
  const gmail = google.gmail({ version: 'v1', auth });

  const list = await gmail.users.messages.list({
    userId: 'me',
    q: 'is:unread in:inbox newer_than:3d',
    maxResults
  });

  const messages = list.data.messages || [];
  const results = [];

  for (const { id } of messages) {
    try {
      const full = await gmail.users.messages.get({ userId: 'me', id, format: 'full' });
      results.push(normalizeMessage(full.data));
    } catch (err) {
      console.error(`No se pudo leer el correo ${id}: ${err.message}`);
    }
  }

  return results;
}

module.exports = { getRecentEmails, detectPossibleMeeting, normalizeMessage, scoreImportance };
