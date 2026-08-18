const { google } = require('googleapis');
const { getAuthorizedClient } = require('./oauth');
const { config } = require('../config');

// ---------------------------------------------------------------------------
// Lectura del calendario (puntos 36, 41 y 48 del brief).
//
// Los eventos oficiales del calendario tienen PRIORIDAD sobre fechas que
// aparezcan sueltas en el texto de un correo (punto 47).
// Las horas se manejan siempre como instantes absolutos (ISO con zona), y se
// formatean a la zona local al mostrar, para no equivocarse con reuniones
// creadas en otra zona horaria (punto 48).
// ---------------------------------------------------------------------------

// Reconoce enlaces de videollamada (punto 41).
const MEETING_LINK_PATTERNS = [
  { service: 'Google Meet', regex: /https:\/\/meet\.google\.com\/[a-z0-9-]+/i },
  { service: 'Microsoft Teams', regex: /https:\/\/teams\.(?:microsoft|live)\.com\/l\/meetup-join\/[^\s"'<>]+/i },
  { service: 'Zoom', regex: /https:\/\/[\w.-]*zoom\.us\/j\/[^\s"'<>]+/i },
  { service: 'Cal.com', regex: /https:\/\/(?:app\.)?cal\.com\/video\/[^\s"'<>]+/i },
  { service: 'Webex', regex: /https:\/\/[\w.-]*webex\.com\/[^\s"'<>]+/i },
  { service: 'Whereby', regex: /https:\/\/whereby\.com\/[^\s"'<>]+/i },
  { service: 'Jitsi', regex: /https:\/\/meet\.jit\.si\/[^\s"'<>]+/i },
  { service: 'Skype', regex: /https:\/\/join\.skype\.com\/[^\s"'<>]+/i }
];

function findMeetingLink(...texts) {
  const haystack = texts.filter(Boolean).join('\n');
  for (const { service, regex } of MEETING_LINK_PATTERNS) {
    const match = haystack.match(regex);
    if (match) return { service, url: match[0] };
  }
  return null;
}

function formatInTimezone(isoString, timezone = config.timezone) {
  try {
    return new Intl.DateTimeFormat('es-CO', {
      timeZone: timezone,
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    }).format(new Date(isoString));
  } catch {
    return isoString;
  }
}

function normalizeEvent(raw) {
  // Un evento de dia completo trae 'date' en vez de 'dateTime'.
  const isAllDay = Boolean(raw.start?.date);
  const startIso = raw.start?.dateTime || (raw.start?.date ? `${raw.start.date}T00:00:00Z` : null);
  const endIso = raw.end?.dateTime || (raw.end?.date ? `${raw.end.date}T23:59:59Z` : null);

  if (!startIso) return null;

  const link =
    (raw.hangoutLink ? { service: 'Google Meet', url: raw.hangoutLink } : null) ||
    findMeetingLink(raw.location, raw.description) ||
    (raw.conferenceData?.entryPoints || [])
      .filter((e) => e.entryPointType === 'video' && e.uri)
      .map((e) => ({ service: raw.conferenceData.conferenceSolution?.name || 'Videollamada', url: e.uri }))[0] ||
    null;

  const durationMinutes =
    endIso && startIso ? Math.round((new Date(endIso) - new Date(startIso)) / 60000) : null;

  return {
    id: raw.id,
    title: raw.summary || '(sin título)',
    description: raw.description || '',
    location: raw.location || '',
    startIso,
    endIso,
    isAllDay,
    durationMinutes,
    // La zona en la que se creó el evento, para avisar si difiere de la tuya.
    originalTimezone: raw.start?.timeZone || null,
    startLocal: formatInTimezone(startIso),
    status: raw.status,
    organizer: raw.organizer?.email || null,
    attendees: (raw.attendees || []).map((a) => ({
      email: a.email,
      name: a.displayName || null,
      response: a.responseStatus
    })),
    meetingLink: link,
    htmlLink: raw.htmlLink || null,
    // Sirve para detectar cambios de horario (punto 42).
    updatedAt: raw.updated || null,
    isCancelled: raw.status === 'cancelled'
  };
}

// Eventos desde ahora hasta N horas adelante.
async function getUpcomingEvents(hoursAhead = 48, maxResults = 30) {
  const auth = getAuthorizedClient();
  const calendar = google.calendar({ version: 'v3', auth });

  const now = new Date();
  const timeMax = new Date(now.getTime() + hoursAhead * 60 * 60 * 1000);

  const response = await calendar.events.list({
    calendarId: 'primary',
    timeMin: now.toISOString(),
    timeMax: timeMax.toISOString(),
    singleEvents: true,      // expande series recurrentes en instancias sueltas
    orderBy: 'startTime',
    maxResults
  });

  return (response.data.items || [])
    .map(normalizeEvent)
    .filter((e) => e && !e.isCancelled);
}

// Eventos de hoy, para el resumen matutino (punto 38).
async function getTodayEvents() {
  const auth = getAuthorizedClient();
  const calendar = google.calendar({ version: 'v3', auth });

  // El "hoy" se calcula en la zona horaria del usuario, no en UTC.
  const now = new Date();
  const local = new Date(now.toLocaleString('en-US', { timeZone: config.timezone }));
  const offsetMs = now.getTime() - local.getTime();

  const startLocal = new Date(local);
  startLocal.setHours(0, 0, 0, 0);
  const endLocal = new Date(local);
  endLocal.setHours(23, 59, 59, 999);

  const response = await calendar.events.list({
    calendarId: 'primary',
    timeMin: new Date(startLocal.getTime() + offsetMs).toISOString(),
    timeMax: new Date(endLocal.getTime() + offsetMs).toISOString(),
    singleEvents: true,
    orderBy: 'startTime',
    maxResults: 30
  });

  return (response.data.items || [])
    .map(normalizeEvent)
    .filter((e) => e && !e.isCancelled);
}

module.exports = { getUpcomingEvents, getTodayEvents, findMeetingLink, formatInTimezone, normalizeEvent };
