/**
 * MI ASISTENTE — Vigilante de correo y calendario
 * ------------------------------------------------------------------
 * Corre en los servidores de Google 24/7, gratis, aunque tu computador
 * esté apagado. Te avisa por Telegram.
 *
 * No requiere Google Cloud Console ni OAuth: el script se ejecuta dentro
 * de tu propia cuenta, así que ya tiene acceso a tu Gmail y Calendar.
 *
 * SOLO LECTURA: no envía, responde, borra ni archiva correos, y no crea
 * ni modifica eventos del calendario.
 *
 * Instalación: ver INSTRUCCIONES.md
 */

// ===================================================================
// CONFIGURACIÓN
// Los valores se guardan en Propiedades del script, NUNCA en el código.
// ===================================================================

const CONFIG = {
  // Minutos antes de una reunión en los que avisar.
  recordatorios: [60, 15, 5],

  // Hora (0-23) a la que enviar el resumen diario.
  horaResumenDiario: 7,

  // Palabras que marcan un correo como importante.
  palabrasImportantes: [
    'factura', 'cotizacion', 'cotización', 'contrato', 'propuesta',
    'orden de compra', 'pago', 'vencimiento', 'urgente'
  ],

  // Cuántas horas hacia adelante mirar en el calendario.
  horasAdelante: 48,

  // Máximo de correos a revisar por vuelta.
  maxCorreos: 15
};

function props() {
  return PropertiesService.getScriptProperties();
}

function getConfig(clave) {
  return props().getProperty(clave);
}

// ===================================================================
// TELEGRAM
// ===================================================================

function enviarTelegram(mensaje) {
  const token = getConfig('TELEGRAM_BOT_TOKEN');
  const chatId = getConfig('TELEGRAM_CHAT_ID');

  if (!token || !chatId) {
    Logger.log('Telegram no está configurado. Revisa las Propiedades del script.');
    return false;
  }

  try {
    const respuesta = UrlFetchApp.fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'post',
      contentType: 'application/json',
      muteHttpExceptions: true,
      payload: JSON.stringify({
        chat_id: chatId,
        text: mensaje,
        parse_mode: 'HTML',
        disable_web_page_preview: true
      })
    });

    const datos = JSON.parse(respuesta.getContentText());
    if (!datos.ok) {
      Logger.log(`Telegram rechazó el mensaje: ${datos.description}`);
      return false;
    }
    return true;
  } catch (err) {
    Logger.log(`Error enviando a Telegram: ${err.message}`);
    return false;
  }
}

function escaparHtml(texto) {
  return String(texto == null ? '' : texto)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Etiqueta de la cuenta, para distinguir el origen cuando vigilas varias
 * cuentas y todas avisan al mismo Telegram.
 *
 * Usa ETIQUETA_CUENTA si la configuraste (ej: "Ventas"); si no, el correo.
 */
function etiquetaCuenta() {
  const manual = getConfig('ETIQUETA_CUENTA');
  if (manual) return manual;

  try {
    const correo = Session.getActiveUser().getEmail();
    // Solo la parte antes de la arroba, para que el mensaje no quede largo.
    return correo ? correo.split('@')[0] : 'cuenta';
  } catch (err) {
    return 'cuenta';
  }
}

/** Encabezado que se antepone a cada aviso. */
function encabezadoCuenta() {
  return `<i>📮 ${escaparHtml(etiquetaCuenta())}</i>\n\n`;
}

// ===================================================================
// ANTI-DUPLICADOS
// Evita repetir el mismo aviso en cada vuelta del disparador.
// ===================================================================

function yaAvisado(clave) {
  return props().getProperty(`visto_${clave}`) !== null;
}

function marcarAvisado(clave) {
  props().setProperty(`visto_${clave}`, String(Date.now()));
}

/**
 * Limpia marcas de más de 7 días. Las Propiedades tienen límite de tamaño,
 * así que hay que barrer de vez en cuando.
 */
function limpiarMarcasViejas() {
  const todas = props().getProperties();
  const limite = Date.now() - 7 * 24 * 60 * 60 * 1000;
  let borradas = 0;

  for (const clave in todas) {
    if (clave.indexOf('visto_') !== 0) continue;
    const cuando = Number(todas[clave]);
    if (!isNaN(cuando) && cuando < limite) {
      props().deleteProperty(clave);
      borradas++;
    }
  }

  Logger.log(`Marcas antiguas eliminadas: ${borradas}`);

  // Si el bot conversacional está instalado, aprovecha para limpiar
  // sus solicitudes de confirmación caducadas.
  if (typeof limpiarPendientes === 'function') {
    limpiarPendientes();
  }

  return borradas;
}

// ===================================================================
// ENLACES DE REUNIÓN
// ===================================================================

const PATRONES_ENLACE = [
  { servicio: 'Google Meet', regex: /https:\/\/meet\.google\.com\/[a-z0-9-]+/i },
  { servicio: 'Microsoft Teams', regex: /https:\/\/teams\.(?:microsoft|live)\.com\/l\/meetup-join\/[^\s"'<>]+/i },
  { servicio: 'Zoom', regex: /https:\/\/[\w.-]*zoom\.us\/j\/[^\s"'<>]+/i },
  { servicio: 'Cal.com', regex: /https:\/\/(?:app\.)?cal\.com\/video\/[^\s"'<>]+/i },
  { servicio: 'Webex', regex: /https:\/\/[\w.-]*webex\.com\/[^\s"'<>]+/i },
  { servicio: 'Whereby', regex: /https:\/\/whereby\.com\/[^\s"'<>]+/i },
  { servicio: 'Jitsi', regex: /https:\/\/meet\.jit\.si\/[^\s"'<>]+/i },
  { servicio: 'Skype', regex: /https:\/\/join\.skype\.com\/[^\s"'<>]+/i }
];

function buscarEnlaceReunion(texto) {
  if (!texto) return null;
  for (const patron of PATRONES_ENLACE) {
    const encontrado = texto.match(patron.regex);
    if (encontrado) return { servicio: patron.servicio, url: encontrado[0] };
  }
  return null;
}

// ===================================================================
// CALENDARIO
// ===================================================================

function obtenerProximosEventos() {
  const ahora = new Date();
  const hasta = new Date(ahora.getTime() + CONFIG.horasAdelante * 60 * 60 * 1000);

  const eventos = CalendarApp.getDefaultCalendar().getEvents(ahora, hasta);

  return eventos.map(function (ev) {
    const descripcion = ev.getDescription() || '';
    const ubicacion = ev.getLocation() || '';
    const inicio = ev.getStartTime();
    const fin = ev.getEndTime();

    let invitados = [];
    try {
      invitados = ev.getGuestList().map(function (g) {
        return { email: g.getEmail(), nombre: g.getName() || null };
      });
    } catch (err) {
      // Algunos eventos no permiten leer invitados
    }

    return {
      id: ev.getId(),
      titulo: ev.getTitle() || '(sin título)',
      inicio: inicio,
      inicioIso: inicio.toISOString(),
      finIso: fin ? fin.toISOString() : null,
      duracionMin: fin ? Math.round((fin - inicio) / 60000) : null,
      ubicacion: ubicacion,
      esTodoElDia: ev.isAllDayEvent(),
      invitados: invitados,
      enlace: buscarEnlaceReunion(descripcion + ' ' + ubicacion)
    };
  });
}

// Los nombres de día y mes se arman a mano: Utilities.formatDate usa el
// idioma de la cuenta de Google, que suele ser inglés, y salían fechas
// mezcladas del tipo "Tue 18 de August".
const DIAS_ES = ['', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];
const DIAS_ES_CORTO = ['', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'];
const MESES_ES = ['', 'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
                  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** Devuelve las partes de una fecha en la zona horaria del script. */
function partesFecha(fecha) {
  // 'u' = día de la semana como número (1 = lunes ... 7 = domingo)
  const p = Utilities.formatDate(fecha, Session.getScriptTimeZone(), 'u|d|M|HH|mm').split('|');
  return {
    diaSemana: Number(p[0]),
    dia: Number(p[1]),
    mes: Number(p[2]),
    hora: p[3],
    minuto: p[4]
  };
}

function formatearHora(fecha) {
  const p = partesFecha(fecha);
  return `${p.hora}:${p.minuto}`;
}

function formatearFechaHora(fecha) {
  const p = partesFecha(fecha);
  return `${DIAS_ES_CORTO[p.diaSemana]} ${p.dia} de ${MESES_ES[p.mes]}, ${p.hora}:${p.minuto}`;
}

/** Nombre largo del día, para los encabezados de la lista de reuniones. */
function formatearDiaLargo(fecha) {
  const p = partesFecha(fecha);
  return `${DIAS_ES[p.diaSemana]} ${p.dia} de ${MESES_ES[p.mes]}`;
}

function mensajeRecordatorio(evento, minutosAntes) {
  const icono = minutosAntes >= 60 ? '🔔' : minutosAntes >= 15 ? '⏰' : '🚨';
  const cuando = minutosAntes >= 60
    ? `en ${Math.round(minutosAntes / 60)} hora(s)`
    : `en ${minutosAntes} minutos`;

  let msg = encabezadoCuenta();
  msg += `${icono} <b>Reunión ${cuando}</b>\n\n`;
  msg += `<b>${escaparHtml(evento.titulo)}</b>\n`;
  msg += `🕐 ${escaparHtml(formatearFechaHora(evento.inicio))}\n`;

  if (evento.duracionMin) msg += `⏱ ${evento.duracionMin} min\n`;
  if (evento.ubicacion && !evento.enlace) msg += `📍 ${escaparHtml(evento.ubicacion)}\n`;

  if (evento.invitados.length > 0) {
    const nombres = evento.invitados.slice(0, 4).map(function (g) {
      return escaparHtml(g.nombre || g.email);
    });
    msg += `👥 ${nombres.join(', ')}`;
    if (evento.invitados.length > 4) msg += ` y ${evento.invitados.length - 4} más`;
    msg += '\n';
  }

  if (evento.enlace) {
    msg += `\n📹 <a href="${escaparHtml(evento.enlace.url)}">Entrar a ${escaparHtml(evento.enlace.servicio)}</a>`;
  }

  return msg;
}

function revisarCalendario() {
  const eventos = obtenerProximosEventos();
  const ahora = Date.now();
  let enviados = 0;

  // Ventana de tolerancia: el disparador corre cada 5 min, así que se acepta
  // un margen para no perder un aviso que caiga justo entre dos vueltas.
  const MARGEN_MS = 6 * 60 * 1000;

  eventos.forEach(function (evento) {
    if (evento.esTodoElDia) return;

    const faltanMs = evento.inicio.getTime() - ahora;
    if (faltanMs < 0) return;

    CONFIG.recordatorios.forEach(function (minutos) {
      const objetivoMs = minutos * 60 * 1000;
      const enVentana = faltanMs <= objetivoMs && faltanMs > objetivoMs - MARGEN_MS;
      if (!enVentana) return;

      const clave = `rec_${evento.id}_${minutos}_${evento.inicioIso}`;
      if (yaAvisado(clave)) return;

      if (enviarTelegram(mensajeRecordatorio(evento, minutos))) {
        marcarAvisado(clave);
        enviados++;
        Logger.log(`Recordatorio enviado: "${evento.titulo}" (${minutos} min antes)`);
      }
    });
  });

  return { eventos: eventos.length, recordatoriosEnviados: enviados };
}

// ===================================================================
// CORREO
// ===================================================================

function esImportante(asunto, cuerpo) {
  const texto = (asunto + ' ' + cuerpo).toLowerCase();
  const razones = [];

  for (const palabra of CONFIG.palabrasImportantes) {
    if (texto.indexOf(palabra) !== -1) {
      razones.push(`menciona "${palabra}"`);
      break;
    }
  }

  return { importante: razones.length > 0, razones: razones };
}

const MESES = {
  enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6,
  julio: 7, agosto: 8, septiembre: 9, setiembre: 9, octubre: 10,
  noviembre: 11, diciembre: 12
};

/**
 * Detecta una posible reunión mencionada en el texto de un correo.
 * Deliberadamente conservador: solo SUGIERE. Nunca agenda nada.
 * Un evento real del calendario siempre tiene prioridad.
 */
function detectarPosibleReunion(asunto, cuerpo) {
  const texto = (asunto + '\n' + cuerpo).toLowerCase();

  if (!/\b(reuni[oó]n|invitaci[oó]n|te invitamos|agendar|cita|llamada|videollamada)\b/.test(texto)) {
    return null;
  }

  const fechaMatch = texto.match(
    /\b(\d{1,2})\s+de\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)/
  );
  const horaMatch = texto.match(/\b(\d{1,2}):(\d{2})\s*(a\.?m\.?|p\.?m\.?)?/);

  if (!fechaMatch && !horaMatch) return null;

  let fecha = null;
  if (fechaMatch) {
    fecha = { dia: Number(fechaMatch[1]), mes: MESES[fechaMatch[2]] };
  }

  let hora = null;
  if (horaMatch) {
    let h = Number(horaMatch[1]);
    const m = Number(horaMatch[2]);
    const meridiano = (horaMatch[3] || '').replace(/\./g, '');
    if (meridiano === 'pm' && h < 12) h += 12;
    if (meridiano === 'am' && h === 12) h = 0;
    hora = { hora: h, minuto: m };
  }

  return { fecha: fecha, hora: hora };
}

function mensajeCorreoImportante(correo) {
  let msg = encabezadoCuenta();
  msg += `📧 <b>Correo importante</b>\n\n`;
  msg += `<b>${escaparHtml(correo.asunto)}</b>\n`;
  msg += `De: ${escaparHtml(correo.de)}\n`;

  if (correo.razones.length > 0) {
    msg += `<i>(${escaparHtml(correo.razones.join(', '))})</i>\n`;
  }

  msg += `\n${escaparHtml(correo.resumen)}`;

  if (correo.posibleReunion) {
    msg += `\n\n📅 <b>Parece contener una reunión.</b> Revísalo y agéndala tú mismo si corresponde.`;
  }

  return msg;
}

function revisarCorreo() {
  const hilos = GmailApp.search('is:unread in:inbox newer_than:2d', 0, CONFIG.maxCorreos);
  let avisados = 0;
  const importantes = [];

  hilos.forEach(function (hilo) {
    const mensajes = hilo.getMessages();
    const mensaje = mensajes[mensajes.length - 1];
    const id = mensaje.getId();

    if (yaAvisado(`mail_${id}`)) return;

    const asunto = mensaje.getSubject() || '(sin asunto)';
    const de = mensaje.getFrom();
    const cuerpo = mensaje.getPlainBody().slice(0, 1500);

    // Marcar SIEMPRE, aunque no se notifique: así un correo no importante
    // no se vuelve a evaluar en cada vuelta.
    marcarAvisado(`mail_${id}`);

    const evaluacion = esImportante(asunto, cuerpo);
    const posibleReunion = detectarPosibleReunion(asunto, cuerpo);

    if (!evaluacion.importante && !posibleReunion) return;

    const correo = {
      asunto: asunto,
      de: de,
      resumen: cuerpo.slice(0, 200).replace(/\s+/g, ' ').trim(),
      razones: evaluacion.razones,
      posibleReunion: posibleReunion
    };

    importantes.push(correo);

    if (enviarTelegram(mensajeCorreoImportante(correo))) {
      avisados++;
      Logger.log(`Aviso de correo: "${asunto}"`);
    }
  });

  return { correosAvisados: avisados, importantes: importantes };
}

// ===================================================================
// RESUMEN DIARIO
// ===================================================================

function enviarResumenDiario() {
  const hoy = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');

  if (props().getProperty('ultimo_resumen') === hoy) {
    Logger.log('El resumen diario ya se envió hoy.');
    return false;
  }

  const inicioDia = new Date();
  inicioDia.setHours(0, 0, 0, 0);
  const finDia = new Date();
  finDia.setHours(23, 59, 59, 999);

  const eventosHoy = CalendarApp.getDefaultCalendar().getEvents(inicioDia, finDia);
  const sinLeer = GmailApp.search('is:unread in:inbox', 0, 20);

  let importantes = 0;
  sinLeer.forEach(function (hilo) {
    const m = hilo.getMessages()[hilo.getMessageCount() - 1];
    if (esImportante(m.getSubject() || '', m.getPlainBody().slice(0, 500)).importante) {
      importantes++;
    }
  });

  const fechaTexto = formatearDiaLargo(new Date());

  let msg = encabezadoCuenta();
  msg += `☀️ <b>Buenos días</b>\n<i>${escaparHtml(fechaTexto)}</i>\n\n`;

  if (eventosHoy.length === 0) {
    msg += `📅 Hoy no tienes reuniones agendadas.\n`;
  } else {
    msg += `📅 <b>Tienes ${eventosHoy.length} reunión(es) hoy:</b>\n`;
    eventosHoy.forEach(function (ev) {
      const hora = ev.isAllDayEvent() ? 'todo el día' : formatearHora(ev.getStartTime());
      msg += `• <b>${escaparHtml(hora)}</b> — ${escaparHtml(ev.getTitle())}\n`;
    });
  }

  if (importantes > 0) {
    msg += `\n📧 <b>${importantes} correo(s) importante(s) sin leer</b>`;
  }

  if (enviarTelegram(msg)) {
    props().setProperty('ultimo_resumen', hoy);
    Logger.log(`Resumen diario enviado (${eventosHoy.length} reuniones).`);
    return true;
  }
  return false;
}

// ===================================================================
// FUNCIÓN PRINCIPAL — la que ejecuta el disparador cada 5 minutos
// ===================================================================

function revisar() {
  const inicio = Date.now();

  try {
    const cal = revisarCalendario();
    const mail = revisarCorreo();

    // El resumen diario se manda a la hora configurada.
    const horaActual = Number(Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'H'));
    if (horaActual === CONFIG.horaResumenDiario) {
      enviarResumenDiario();
    }

    // Guarda el estado para que la app de escritorio lo consulte.
    guardarSnapshot(cal, mail);

    Logger.log(
      `Revisión completa en ${Date.now() - inicio}ms — ` +
      `${cal.eventos} evento(s), ${cal.recordatoriosEnviados} recordatorio(s), ` +
      `${mail.correosAvisados} correo(s) avisado(s)`
    );
  } catch (err) {
    Logger.log(`ERROR en la revisión: ${err.message}`);
    // Un fallo puntual no debe romper el disparador.
  }
}

function guardarSnapshot(cal, mail) {
  try {
    const eventos = obtenerProximosEventos().slice(0, 20).map(function (e) {
      return {
        id: e.id,
        title: e.titulo,
        startIso: e.inicioIso,
        endIso: e.finIso,
        durationMinutes: e.duracionMin,
        location: e.ubicacion,
        startLocal: formatearFechaHora(e.inicio),
        attendees: e.invitados.map(function (g) {
          return { email: g.email, name: g.nombre };
        }),
        meetingLink: e.enlace ? { service: e.enlace.servicio, url: e.enlace.url } : null
      };
    });

    const correos = mail.importantes.map(function (c) {
      return {
        subject: c.asunto,
        from: c.de,
        fromEmail: c.de,
        snippet: c.resumen,
        isImportant: c.razones.length > 0,
        importanceReasons: c.razones,
        possibleMeeting: c.posibleReunion
      };
    });

    // Las Propiedades tienen límite de 9 KB por valor: se recorta si hace falta.
    const snapshot = JSON.stringify({ updatedAt: new Date().toISOString(), events: eventos, emails: correos });
    if (snapshot.length < 9000) {
      props().setProperty('snapshot', snapshot);
    } else {
      props().setProperty(
        'snapshot',
        JSON.stringify({ updatedAt: new Date().toISOString(), events: eventos.slice(0, 8), emails: correos.slice(0, 5) })
      );
    }
  } catch (err) {
    Logger.log(`No se pudo guardar el snapshot: ${err.message}`);
  }
}

// ===================================================================
// API PARA LA APP DE ESCRITORIO
// Se activa al publicar el script como aplicación web.
// ===================================================================

function doGet(e) {
  const clave = (e && e.parameter && e.parameter.key) || '';
  const esperada = getConfig('API_KEY');

  if (!esperada || clave !== esperada) {
    return ContentService.createTextOutput(
      JSON.stringify({ ok: false, error: 'API key inválida.' })
    ).setMimeType(ContentService.MimeType.JSON);
  }

  const accion = (e.parameter.accion || 'sync');

  if (accion === 'status') {
    return ContentService.createTextOutput(JSON.stringify({
      ok: true,
      config: {
        telegramConfigured: Boolean(getConfig('TELEGRAM_BOT_TOKEN') && getConfig('TELEGRAM_CHAT_ID')),
        googleAuthorized: true
      },
      auth: { authorized: true, email: Session.getActiveUser().getEmail() },
      watcher: {
        active: ScriptApp.getProjectTriggers().length > 0,
        pollIntervalMinutes: 5,
        reminderMinutes: CONFIG.recordatorios,
        timezone: Session.getScriptTimeZone(),
        lastRun: props().getProperty('ultima_revision')
      }
    })).setMimeType(ContentService.MimeType.JSON);
  }

  const guardado = props().getProperty('snapshot');
  const snapshot = guardado ? JSON.parse(guardado) : { updatedAt: null, events: [], emails: [] };

  return ContentService.createTextOutput(JSON.stringify({
    ok: true,
    updatedAt: snapshot.updatedAt,
    events: snapshot.events || [],
    emails: snapshot.emails || []
  })).setMimeType(ContentService.MimeType.JSON);
}

// ===================================================================
// INSTALACIÓN — ejecuta estas funciones una sola vez desde el editor
// ===================================================================

/**
 * PASO 1: pon aquí tus datos, ejecuta esta función UNA vez, y luego
 * BORRA los valores de este bloque y vuelve a guardar el archivo.
 * Los datos quedan en las Propiedades del script, no en el código.
 */
function configurarUnaVez() {
  const TELEGRAM_BOT_TOKEN = '';   // el token que te dio @BotFather
  const TELEGRAM_CHAT_ID = '';     // tu chat id
  const API_KEY = '';              // invéntate una clave larga para la app de escritorio

  // Nombre corto de ESTA cuenta, para saber de dónde viene cada aviso
  // cuando vigilas varias cuentas con el mismo Telegram.
  // Ejemplos: 'Comercial', 'Ventas', 'Personal'
  const ETIQUETA_CUENTA = '';

  if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) {
    throw new Error('Llena TELEGRAM_BOT_TOKEN y TELEGRAM_CHAT_ID antes de ejecutar.');
  }

  const valores = {
    TELEGRAM_BOT_TOKEN: TELEGRAM_BOT_TOKEN,
    TELEGRAM_CHAT_ID: TELEGRAM_CHAT_ID,
    API_KEY: API_KEY || Utilities.getUuid()
  };

  if (ETIQUETA_CUENTA) valores.ETIQUETA_CUENTA = ETIQUETA_CUENTA;

  props().setProperties(valores);

  Logger.log('Configuración guardada. AHORA BORRA los valores de esta función y guarda el archivo.');
  Logger.log(`Cuenta vigilada: ${Session.getActiveUser().getEmail()}`);
  Logger.log(`Etiqueta en los avisos: ${etiquetaCuenta()}`);
  Logger.log(`Tu API_KEY es: ${props().getProperty('API_KEY')}`);
}

/**
 * Comprueba en qué cuenta de Google está corriendo este script.
 * Útil cuando tienes varias sesiones abiertas y no sabes en cuál quedó.
 */
function queCuentaEsEsta() {
  const correo = Session.getActiveUser().getEmail();
  Logger.log(`Este script vigila la cuenta: ${correo}`);
  Logger.log(`Calendario predeterminado: ${CalendarApp.getDefaultCalendar().getName()}`);
  Logger.log(`Etiqueta configurada: ${etiquetaCuenta()}`);
  return correo;
}

/**
 * PASO 2: crea el disparador que ejecuta la revisión cada 5 minutos.
 */
function instalarDisparadores() {
  // Elimina disparadores previos para no duplicarlos.
  ScriptApp.getProjectTriggers().forEach(function (t) {
    ScriptApp.deleteTrigger(t);
  });

  ScriptApp.newTrigger('revisar').timeBased().everyMinutes(5).create();
  ScriptApp.newTrigger('limpiarMarcasViejas').timeBased().everyDays(1).atHour(3).create();

  Logger.log('Disparadores instalados: revisión cada 5 min, limpieza diaria a las 3am.');
}

/**
 * PASO 3: comprueba que todo funciona.
 */
function probarTodo() {
  Logger.log('--- Comprobando configuración ---');
  Logger.log(`Telegram configurado: ${Boolean(getConfig('TELEGRAM_BOT_TOKEN') && getConfig('TELEGRAM_CHAT_ID'))}`);
  Logger.log(`Zona horaria: ${Session.getScriptTimeZone()}`);
  Logger.log(`Disparadores activos: ${ScriptApp.getProjectTriggers().length}`);

  Logger.log('--- Enviando mensaje de prueba ---');
  const ok = enviarTelegram('✅ <b>Prueba de Mi Asistente</b>\n\nSi ves esto, las notificaciones funcionan correctamente.');
  Logger.log(`Mensaje enviado: ${ok}`);

  Logger.log('--- Leyendo calendario ---');
  const eventos = obtenerProximosEventos();
  Logger.log(`Próximos eventos (48h): ${eventos.length}`);
  eventos.slice(0, 5).forEach(function (e) {
    Logger.log(`  • ${formatearFechaHora(e.inicio)} — ${e.titulo}${e.enlace ? ' [' + e.enlace.servicio + ']' : ''}`);
  });

  Logger.log('--- Leyendo correo ---');
  const hilos = GmailApp.search('is:unread in:inbox newer_than:2d', 0, 5);
  Logger.log(`Correos sin leer (2 días): ${hilos.length}`);

  Logger.log('--- Listo ---');
}

/**
 * Envía el resumen diario ahora mismo, para probarlo sin esperar.
 */
function probarResumenDiario() {
  props().deleteProperty('ultimo_resumen');
  enviarResumenDiario();
}

/**
 * Borra toda la configuración. Úsalo si quieres empezar de cero.
 */
function borrarTodo() {
  props().deleteAllProperties();
  ScriptApp.getProjectTriggers().forEach(function (t) {
    ScriptApp.deleteTrigger(t);
  });
  Logger.log('Configuración y disparadores eliminados.');
}
