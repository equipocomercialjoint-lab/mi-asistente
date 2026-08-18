/**
 * MI ASISTENTE — Bot conversacional de Telegram
 * ------------------------------------------------------------------
 * Permite PREGUNTARLE al asistente desde el celular:
 *   "¿qué tengo hoy?"  "reuniones"  "correos"  "enlace"
 *   "agenda reunión mañana 3pm con Juan"
 *
 * SEGURIDAD:
 *  - Solo responde al TELEGRAM_CHAT_ID configurado. Cualquier otro chat
 *    se ignora en silencio.
 *  - La respuesta SIEMPRE se envía con sendMessage al chat configurado,
 *    nunca en el cuerpo de la respuesta HTTP. Así, aunque alguien
 *    descubriera la URL y enviara una petición falsa, no recibiría
 *    ningún dato: el mensaje llegaría a tu Telegram, no al suyo.
 *  - Crear reuniones exige confirmación con botón.
 *
 * Instalación: pegar como archivo nuevo y ejecutar instalarWebhook().
 */

// ===================================================================
// ENRUTADOR — un único doPost para todo el proyecto
// ===================================================================

/**
 * Apps Script solo admite un doPost por proyecto. Este decide si la
 * petición viene de Telegram o de la app de escritorio.
 *
 * IMPORTANTE: al pegar este archivo, el doPost de Acciones.gs debe
 * renombrarse a manejarAccionApp (ya viene así en la versión nueva).
 */
function doPost(e) {
  function responder(obj) {
    return ContentService.createTextOutput(JSON.stringify(obj))
      .setMimeType(ContentService.MimeType.JSON);
  }

  let datos;
  try {
    datos = JSON.parse(e.postData.contents);
  } catch (err) {
    return responder({ ok: false, error: 'Cuerpo no válido.' });
  }

  // Telegram siempre manda 'update_id'.
  if (datos.update_id !== undefined) {
    try {
      manejarActualizacionTelegram(datos);
    } catch (err) {
      Logger.log(`Error atendiendo Telegram: ${err.message}`);
    }
    // A Telegram se le responde vacío y rápido; el mensaje real va aparte.
    return ContentService.createTextOutput('');
  }

  // Si no, es la app de escritorio (definida en Acciones.gs).
  if (typeof manejarAccionApp === 'function') {
    return responder(manejarAccionApp(datos));
  }

  return responder({ ok: false, error: 'Acción no reconocida.' });
}

// ===================================================================
// ENVÍO CON BOTONES
// ===================================================================

function enviarTelegramConBotones(mensaje, botones) {
  const token = getConfig('TELEGRAM_BOT_TOKEN');
  const chatId = getConfig('TELEGRAM_CHAT_ID');
  if (!token || !chatId) return false;

  try {
    const respuesta = UrlFetchApp.fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'post',
      contentType: 'application/json',
      muteHttpExceptions: true,
      payload: JSON.stringify({
        chat_id: chatId,
        text: mensaje,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        reply_markup: { inline_keyboard: botones }
      })
    });
    return JSON.parse(respuesta.getContentText()).ok === true;
  } catch (err) {
    Logger.log(`Error enviando botones: ${err.message}`);
    return false;
  }
}

/** Quita los botones de un mensaje ya enviado, tras pulsarlos. */
function editarBotones(messageId, botones) {
  const token = getConfig('TELEGRAM_BOT_TOKEN');
  const chatId = getConfig('TELEGRAM_CHAT_ID');
  if (!token || !chatId) return;

  try {
    UrlFetchApp.fetch(`https://api.telegram.org/bot${token}/editMessageReplyMarkup`, {
      method: 'post',
      contentType: 'application/json',
      muteHttpExceptions: true,
      payload: JSON.stringify({
        chat_id: chatId,
        message_id: messageId,
        reply_markup: { inline_keyboard: botones || [] }
      })
    });
  } catch (err) {
    Logger.log(`Error editando botones: ${err.message}`);
  }
}

/** Confirma a Telegram que se recibió el clic (quita el "reloj" del botón). */
function responderCallback(callbackId, texto) {
  const token = getConfig('TELEGRAM_BOT_TOKEN');
  if (!token) return;

  try {
    UrlFetchApp.fetch(`https://api.telegram.org/bot${token}/answerCallbackQuery`, {
      method: 'post',
      contentType: 'application/json',
      muteHttpExceptions: true,
      payload: JSON.stringify({ callback_query_id: callbackId, text: texto || '' })
    });
  } catch (err) {
    Logger.log(`Error respondiendo callback: ${err.message}`);
  }
}

// ===================================================================
// ATENCIÓN DE MENSAJES
// ===================================================================

function manejarActualizacionTelegram(update) {
  const chatIdConfigurado = String(getConfig('TELEGRAM_CHAT_ID') || '');

  // --- Clic en un botón ---
  if (update.callback_query) {
    const cq = update.callback_query;
    if (String(cq.message.chat.id) !== chatIdConfigurado) return; // ajeno: ignorar
    manejarBoton(cq);
    return;
  }

  // --- Mensaje de texto ---
  if (!update.message || !update.message.text) return;

  const chatId = String(update.message.chat.id);
  if (chatId !== chatIdConfigurado) {
    // Alguien más encontró el bot. No se responde ni se filtra nada.
    Logger.log(`Mensaje ignorado de chat no autorizado: ${chatId}`);
    return;
  }

  const texto = update.message.text.trim();
  registrarAccion('consulta_telegram', texto.slice(0, 100));

  responderConsulta(texto);
}

// ===================================================================
// INTERPRETACIÓN DE LO QUE ESCRIBES
// ===================================================================

// EL ORDEN IMPORTA: gana el primero que coincide.
// 'agendar' va antes que 'reuniones' porque "agenda una reunión" contiene
// la palabra "agenda", que también dispararía la consulta de agenda.
// 'semana' va antes que 'reuniones' por la misma razón.
const PATRONES_BOT = [
  { intencion: 'ayuda', regex: /^\/?(ayuda|help|start|comandos|qu[eé] puedes hacer)/i },

  // Agendar: verbo + sustantivo, o sustantivo + una referencia temporal.
  { intencion: 'agendar', regex: /\b(agenda(r)?|crea(r)?|programa(r)?|apunta(r)?|ag[eé]ndame)\b.*\b(reuni[oó]n|cita|llamada|evento)\b/i },
  { intencion: 'agendar', regex: /\b(reuni[oó]n|cita|llamada|evento)\b.*\b(ma[ñn]ana|hoy|lunes|martes|mi[eé]rcoles|miercoles|jueves|viernes|s[aá]bado|sabado|domingo)\b/i },
  { intencion: 'agendar', regex: /\b(reuni[oó]n|cita|llamada|evento)\b.*\b\d{1,2}\s*(de\s+[a-zá-ú]+|[:.]\d{2}|am|pm)/i },

  { intencion: 'hoy', regex: /\b(hoy|d[ií]a de hoy|qu[eé] tengo hoy|mi d[ií]a)\b/i },
  { intencion: 'proxima', regex: /\b(pr[oó]xima reuni[oó]n|siguiente reuni[oó]n|qu[eé] sigue|lo que sigue)\b/i },
  { intencion: 'enlace', regex: /\b(enlace|link|url|c[oó]mo entro|d[oó]nde es)\b/i },
  { intencion: 'semana', regex: /\b(semana|pr[oó]ximos d[ií]as)\b/i },
  { intencion: 'correos', regex: /\b(correos?|emails?|mail|bandeja|mensajes)\b/i },
  { intencion: 'reuniones', regex: /\b(reuniones|agenda|calendario|citas|eventos)\b/i }
];

function interpretar(texto) {
  for (const p of PATRONES_BOT) {
    if (p.regex.test(texto)) return p.intencion;
  }
  return 'desconocido';
}

// ===================================================================
// RESPUESTAS
// ===================================================================

function responderConsulta(texto) {
  const intencion = interpretar(texto);

  switch (intencion) {
    case 'ayuda':      return enviarAyuda();
    case 'hoy':        return responderHoy();
    case 'proxima':    return responderProxima();
    case 'enlace':     return responderEnlace();
    case 'reuniones':  return responderReuniones();
    case 'semana':     return responderReuniones(168);
    case 'correos':    return responderCorreos();
    case 'agendar':    return prepararAgendar(texto);
    default:
      return enviarTelegram(
        `${encabezadoCuenta()}No entendí eso.\n\nEscribe <b>ayuda</b> para ver qué puedo hacer.`
      );
  }
}

function enviarAyuda() {
  let msg = `${encabezadoCuenta()}<b>Esto es lo que puedo hacer:</b>\n\n`;
  msg += `📅 <b>hoy</b> — tus reuniones y correos de hoy\n`;
  msg += `⏭ <b>próxima</b> — cuál es tu siguiente reunión\n`;
  msg += `🔗 <b>enlace</b> — el link de tu próxima reunión\n`;
  msg += `📋 <b>reuniones</b> — las próximas 48 horas\n`;
  msg += `🗓 <b>semana</b> — los próximos 7 días\n`;
  msg += `📧 <b>correos</b> — importantes sin leer\n\n`;
  msg += `<b>Para agendar:</b>\n`;
  msg += `<i>agenda reunión mañana 3pm con Juan</i>\n`;
  msg += `<i>crea cita el viernes 10:00 revisión comercial</i>\n\n`;
  msg += `Siempre te pido confirmación antes de crear algo.`;
  return enviarTelegram(msg);
}

function responderHoy() {
  const inicio = new Date();
  inicio.setHours(0, 0, 0, 0);
  const fin = new Date();
  fin.setHours(23, 59, 59, 999);

  const eventos = CalendarApp.getDefaultCalendar().getEvents(inicio, fin);
  const ahora = Date.now();

  let msg = `${encabezadoCuenta()}📅 <b>Tu día</b>\n\n`;

  if (eventos.length === 0) {
    msg += `No tienes reuniones hoy.\n`;
  } else {
    for (const ev of eventos) {
      const empieza = ev.getStartTime();
      const pasada = empieza.getTime() < ahora;
      const hora = ev.isAllDayEvent() ? 'todo el día' : formatearHora(empieza);
      msg += `${pasada ? '✔️' : '🔹'} <b>${escaparHtml(hora)}</b> — ${escaparHtml(ev.getTitle())}\n`;
    }
  }

  // Correos importantes de hoy
  const hilos = GmailApp.search('is:unread in:inbox newer_than:1d', 0, 10);
  let importantes = 0;
  for (const hilo of hilos) {
    const m = hilo.getMessages()[hilo.getMessageCount() - 1];
    if (esImportante(m.getSubject() || '', m.getPlainBody().slice(0, 400)).importante) importantes++;
  }

  msg += `\n📧 ${hilos.length} correo(s) sin leer`;
  if (importantes > 0) msg += `, <b>${importantes} importante(s)</b>`;

  return enviarTelegram(msg);
}

function proximoEvento() {
  const eventos = obtenerProximosEventos();
  const ahora = Date.now();
  return eventos.filter((e) => !e.esTodoElDia && e.inicio.getTime() > ahora)[0] || null;
}

function responderProxima() {
  const ev = proximoEvento();
  if (!ev) {
    return enviarTelegram(`${encabezadoCuenta()}No tienes reuniones próximas en las siguientes 48 horas.`);
  }

  const faltanMin = Math.round((ev.inicio.getTime() - Date.now()) / 60000);
  const cuando =
    faltanMin < 60 ? `en ${faltanMin} min` :
    faltanMin < 1440 ? `en ${Math.round(faltanMin / 60)} h` :
    `en ${Math.round(faltanMin / 1440)} día(s)`;

  let msg = `${encabezadoCuenta()}⏭ <b>Tu próxima reunión</b>\n\n`;
  msg += `<b>${escaparHtml(ev.titulo)}</b>\n`;
  msg += `🕐 ${escaparHtml(formatearFechaHora(ev.inicio))} (${cuando})\n`;
  if (ev.duracionMin) msg += `⏱ ${ev.duracionMin} min\n`;
  if (ev.ubicacion && !ev.enlace) msg += `📍 ${escaparHtml(ev.ubicacion)}\n`;
  if (ev.invitados.length > 0) {
    msg += `👥 ${escaparHtml(ev.invitados.slice(0, 4).map((g) => g.nombre || g.email).join(', '))}\n`;
  }

  if (ev.enlace) {
    return enviarTelegramConBotones(msg, [[{ text: `📹 Entrar a ${ev.enlace.servicio}`, url: ev.enlace.url }]]);
  }
  return enviarTelegram(msg);
}

function responderEnlace() {
  const ev = proximoEvento();
  if (!ev) return enviarTelegram(`${encabezadoCuenta()}No tienes reuniones próximas.`);
  if (!ev.enlace) {
    return enviarTelegram(
      `${encabezadoCuenta()}<b>${escaparHtml(ev.titulo)}</b> no tiene enlace de videollamada.` +
      (ev.ubicacion ? `\n📍 ${escaparHtml(ev.ubicacion)}` : '')
    );
  }

  const msg =
    `${encabezadoCuenta()}🔗 <b>${escaparHtml(ev.titulo)}</b>\n` +
    `🕐 ${escaparHtml(formatearFechaHora(ev.inicio))}\n\n` +
    `${escaparHtml(ev.enlace.url)}`;

  return enviarTelegramConBotones(msg, [[{ text: `📹 Entrar a ${ev.enlace.servicio}`, url: ev.enlace.url }]]);
}

function responderReuniones(horas) {
  const desde = new Date();
  const hasta = new Date(Date.now() + (horas || 48) * 60 * 60 * 1000);
  const eventos = CalendarApp.getDefaultCalendar().getEvents(desde, hasta);

  if (eventos.length === 0) {
    return enviarTelegram(`${encabezadoCuenta()}No tienes reuniones en las próximas ${horas || 48} horas.`);
  }

  let msg = `${encabezadoCuenta()}📋 <b>Próximas ${eventos.length} reunión(es)</b>\n\n`;
  let diaAnterior = '';

  for (const ev of eventos.slice(0, 15)) {
    const dia = formatearDiaLargo(ev.getStartTime());
    if (dia !== diaAnterior) {
      msg += `\n<b>${escaparHtml(dia)}</b>\n`;
      diaAnterior = dia;
    }
    const hora = ev.isAllDayEvent() ? 'todo el día' : formatearHora(ev.getStartTime());
    msg += `  🔹 ${escaparHtml(hora)} — ${escaparHtml(ev.getTitle())}\n`;
  }

  return enviarTelegram(msg);
}

function responderCorreos() {
  const hilos = GmailApp.search('is:unread in:inbox newer_than:3d', 0, 15);

  if (hilos.length === 0) {
    return enviarTelegram(`${encabezadoCuenta()}No tienes correos sin leer de los últimos 3 días. 🎉`);
  }

  const importantes = [];
  for (const hilo of hilos) {
    const m = hilo.getMessages()[hilo.getMessageCount() - 1];
    const asunto = m.getSubject() || '(sin asunto)';
    const cuerpo = m.getPlainBody().slice(0, 500);
    if (esImportante(asunto, cuerpo).importante) {
      importantes.push({ asunto: asunto, de: m.getFrom() });
    }
  }

  let msg = `${encabezadoCuenta()}📧 <b>${hilos.length} correo(s) sin leer</b>\n`;

  if (importantes.length === 0) {
    msg += `\nNinguno parece urgente.`;
  } else {
    msg += `\n<b>${importantes.length} requieren atención:</b>\n\n`;
    for (const c of importantes.slice(0, 8)) {
      msg += `• <b>${escaparHtml(c.asunto.slice(0, 60))}</b>\n  <i>${escaparHtml(c.de.slice(0, 45))}</i>\n`;
    }
  }

  return enviarTelegram(msg);
}

// ===================================================================
// AGENDAR DESDE TELEGRAM (con confirmación)
// ===================================================================

const DIAS_SEMANA = {
  domingo: 0, lunes: 1, martes: 2, 'miércoles': 3, miercoles: 3,
  jueves: 4, viernes: 5, 'sábado': 6, sabado: 6
};

const MESES_BOT = {
  enero: 0, febrero: 1, marzo: 2, abril: 3, mayo: 4, junio: 5,
  julio: 6, agosto: 7, septiembre: 8, setiembre: 8, octubre: 9, noviembre: 10, diciembre: 11
};

/**
 * Interpreta cuándo quiere el usuario la reunión.
 * Devuelve una fecha o null si no logra deducirla.
 */
function interpretarFecha(texto) {
  const t = texto.toLowerCase();
  const ahora = new Date();
  let fecha = null;

  // "mañana" / "hoy" / "pasado mañana"
  if (/\bpasado ma[ñn]ana\b/.test(t)) {
    fecha = new Date(ahora);
    fecha.setDate(fecha.getDate() + 2);
  } else if (/\bma[ñn]ana\b/.test(t)) {
    fecha = new Date(ahora);
    fecha.setDate(fecha.getDate() + 1);
  } else if (/\bhoy\b/.test(t)) {
    fecha = new Date(ahora);
  }

  // Día de la semana: "el viernes"
  if (!fecha) {
    for (const nombre in DIAS_SEMANA) {
      if (new RegExp(`\\b${nombre}\\b`).test(t)) {
        fecha = new Date(ahora);
        const objetivo = DIAS_SEMANA[nombre];
        let suma = (objetivo - fecha.getDay() + 7) % 7;
        if (suma === 0) suma = 7; // "el viernes" dicho un viernes = el siguiente
        fecha.setDate(fecha.getDate() + suma);
        break;
      }
    }
  }

  // Fecha explícita: "20 de agosto"
  if (!fecha) {
    const m = t.match(/\b(\d{1,2})\s+de\s+([a-zá-ú]+)/);
    if (m && MESES_BOT[m[2]] !== undefined) {
      fecha = new Date(ahora.getFullYear(), MESES_BOT[m[2]], Number(m[1]));
      if (fecha < ahora) fecha.setFullYear(fecha.getFullYear() + 1);
    }
  }

  if (!fecha) return null;

  // Hora. Se prueban tres formas, de la más explícita a la más suelta:
  //   1. "15:30", "3:30 pm"     → hora con minutos
  //   2. "3pm", "10 am"          → hora con meridiano
  //   3. "a las 3", "a las 10"   → hora suelta, pero precedida de "a las"
  //      (se exige ese "a las" para no confundir con "reunión de 30 minutos")
  const conMinutos = t.match(/\b(\d{1,2})[:.](\d{2})\s*(a\.?m\.?|p\.?m\.?)?/);
  const conMeridiano = t.match(/\b(\d{1,2})\s*(a\.?m\.?|p\.?m\.?)\b/);
  const traLas = t.match(/\ba\s+las\s+(\d{1,2})\b(?!\s*[:.]\d)/);

  let hora = null;
  let minuto = 0;
  let meridiano = '';

  if (conMinutos) {
    hora = Number(conMinutos[1]);
    minuto = Number(conMinutos[2]);
    meridiano = (conMinutos[3] || '').replace(/\./g, '');
  } else if (conMeridiano) {
    hora = Number(conMeridiano[1]);
    meridiano = (conMeridiano[2] || '').replace(/\./g, '');
  } else if (traLas) {
    hora = Number(traLas[1]);
  }

  if (hora !== null) {
    if (meridiano === 'pm' && hora < 12) hora += 12;
    if (meridiano === 'am' && hora === 12) hora = 0;
    // Sin am/pm y hora baja: se asume tarde. Nadie agenda a las 3 de la mañana.
    if (!meridiano && hora >= 1 && hora <= 7) hora += 12;
  }

  if (hora === null) return null;
  if (hora < 0 || hora > 23 || minuto < 0 || minuto > 59) return null;

  fecha.setHours(hora, minuto, 0, 0);
  return fecha;
}

/** Saca un título razonable del texto, quitando las palabras de mando. */
function extraerTitulo(texto) {
  let t = texto
    .replace(/\b(agenda(r)?|crea(r)?|programa(r)?|apunta(r)?|nueva|una|un)\b/gi, ' ')
    .replace(/\b(reuni[oó]n|cita|llamada|evento)\b/gi, ' ')
    .replace(/\b(pasado ma[ñn]ana|ma[ñn]ana|hoy|lunes|martes|mi[eé]rcoles|miercoles|jueves|viernes|s[aá]bado|sabado|domingo)\b/gi, ' ')
    .replace(/\b\d{1,2}[:.]\d{2}\s*(a\.?m\.?|p\.?m\.?)?/gi, ' ')
    .replace(/\b(a\s+las\s+)?\d{1,2}\s*(a\.?m\.?|p\.?m\.?|h(?:oras)?)\b/gi, ' ')
    .replace(/\b\d{1,2}\s+de\s+[a-zá-ú]+/gi, ' ')
    .replace(/\b(el|la|los|las|de|del|para|a|en|con)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return t.length >= 3 ? t.charAt(0).toUpperCase() + t.slice(1) : 'Reunión';
}

function prepararAgendar(texto) {
  const fecha = interpretarFecha(texto);

  if (!fecha) {
    return enviarTelegram(
      `${encabezadoCuenta()}Entendí que quieres agendar algo, pero no logré deducir la fecha y hora.\n\n` +
      `Prueba así:\n<i>agenda reunión mañana 3pm con Juan</i>\n<i>crea cita el viernes 10:00 revisión</i>`
    );
  }

  const titulo = extraerTitulo(texto);
  const duracion = 60;

  // Se guarda pendiente hasta que confirmes con el botón.
  const id = Utilities.getUuid().slice(0, 8);
  props().setProperty(
    `pendiente_${id}`,
    JSON.stringify({ titulo: titulo, inicioIso: fecha.toISOString(), duracionMin: duracion, creado: Date.now() })
  );

  // ¿Choca con algo?
  const fin = new Date(fecha.getTime() + duracion * 60000);
  const choques = CalendarApp.getDefaultCalendar().getEvents(fecha, fin);

  let msg = `${encabezadoCuenta()}📅 <b>¿Creo esta reunión?</b>\n\n`;
  msg += `<b>${escaparHtml(titulo)}</b>\n`;
  msg += `🕐 ${escaparHtml(formatearFechaHora(fecha))}\n`;
  msg += `⏱ ${duracion} min\n`;

  if (choques.length > 0) {
    msg += `\n⚠️ <b>Ya tienes algo a esa hora:</b>\n`;
    for (const c of choques.slice(0, 3)) msg += `• ${escaparHtml(c.getTitle())}\n`;
  }

  return enviarTelegramConBotones(msg, [
    [
      { text: '✅ Crear', callback_data: `crear_${id}` },
      { text: '❌ Cancelar', callback_data: `cancelar_${id}` }
    ]
  ]);
}

function manejarBoton(cq) {
  const dato = cq.data || '';
  const messageId = cq.message.message_id;

  if (dato.indexOf('cancelar_') === 0) {
    const id = dato.replace('cancelar_', '');
    props().deleteProperty(`pendiente_${id}`);
    editarBotones(messageId, []);
    responderCallback(cq.id, 'Cancelado');
    enviarTelegram(`${encabezadoCuenta()}❌ Cancelado, no creé nada.`);
    return;
  }

  if (dato.indexOf('crear_') === 0) {
    const id = dato.replace('crear_', '');
    const guardado = props().getProperty(`pendiente_${id}`);

    if (!guardado) {
      responderCallback(cq.id, 'Esa solicitud ya expiró');
      editarBotones(messageId, []);
      enviarTelegram(`${encabezadoCuenta()}Esa solicitud ya no está disponible. Pídemelo de nuevo.`);
      return;
    }

    const datos = JSON.parse(guardado);
    props().deleteProperty(`pendiente_${id}`);
    editarBotones(messageId, []);

    const resultado = crearReunion(datos);
    responderCallback(cq.id, resultado.ok ? 'Reunión creada' : 'Error');

    if (!resultado.ok) {
      enviarTelegram(`${encabezadoCuenta()}❌ No pude crearla: ${escaparHtml(resultado.error)}`);
    }
    // Si salió bien, crearReunion() ya manda su propio aviso.
    return;
  }

  responderCallback(cq.id, '');
}

/** Limpia solicitudes pendientes de más de 1 hora. */
function limpiarPendientes() {
  const todas = props().getProperties();
  const limite = Date.now() - 60 * 60 * 1000;
  let borradas = 0;

  for (const clave in todas) {
    if (clave.indexOf('pendiente_') !== 0) continue;
    try {
      if (JSON.parse(todas[clave]).creado < limite) {
        props().deleteProperty(clave);
        borradas++;
      }
    } catch (err) {
      props().deleteProperty(clave);
      borradas++;
    }
  }

  Logger.log(`Solicitudes pendientes limpiadas: ${borradas}`);
  return borradas;
}

// ===================================================================
// INSTALACIÓN DEL WEBHOOK
// ===================================================================

/**
 * PASO FINAL: conecta Telegram con este script.
 *
 * Antes de ejecutarla hay que publicar el proyecto:
 *   Implementar → Nueva implementación → Aplicación web
 *   Ejecutar como: Yo · Acceso: Cualquier usuario
 *
 * Luego pega aquí la URL y ejecuta esta función.
 */
function instalarWebhook() {
  const URL_APLICACION_WEB = '';  // pega aquí la URL /exec de tu implementación

  if (!URL_APLICACION_WEB) {
    throw new Error('Pega la URL de tu aplicación web en URL_APLICACION_WEB antes de ejecutar.');
  }

  const token = getConfig('TELEGRAM_BOT_TOKEN');
  if (!token) throw new Error('No hay TELEGRAM_BOT_TOKEN configurado. Ejecuta configurarUnaVez primero.');

  const respuesta = UrlFetchApp.fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
    method: 'post',
    contentType: 'application/json',
    muteHttpExceptions: true,
    payload: JSON.stringify({
      url: URL_APLICACION_WEB,
      allowed_updates: ['message', 'callback_query'],
      drop_pending_updates: true
    })
  });

  const datos = JSON.parse(respuesta.getContentText());
  Logger.log(JSON.stringify(datos));

  if (datos.ok) {
    props().setProperty('webhook_url', URL_APLICACION_WEB);
    Logger.log('Webhook instalado. Ya puedes escribirle al bot desde Telegram.');
    enviarTelegram(
      `${encabezadoCuenta()}🤖 <b>Ya puedes hablarme</b>\n\n` +
      `Escríbeme <b>ayuda</b> para ver qué puedo hacer.`
    );
  } else {
    Logger.log(`Falló la instalación del webhook: ${datos.description}`);
  }

  return datos;
}

/** Muestra el estado actual del webhook. Útil para diagnosticar. */
function verEstadoWebhook() {
  const token = getConfig('TELEGRAM_BOT_TOKEN');
  if (!token) throw new Error('No hay TELEGRAM_BOT_TOKEN configurado.');

  const respuesta = UrlFetchApp.fetch(`https://api.telegram.org/bot${token}/getWebhookInfo`);
  const datos = JSON.parse(respuesta.getContentText());

  Logger.log(JSON.stringify(datos, null, 2));

  if (datos.result) {
    Logger.log(`URL: ${datos.result.url || '(ninguna)'}`);
    Logger.log(`Pendientes: ${datos.result.pending_update_count}`);
    if (datos.result.last_error_message) {
      Logger.log(`ÚLTIMO ERROR: ${datos.result.last_error_message}`);
    }
  }

  return datos;
}

/** Desconecta el bot conversacional. Los avisos automáticos siguen igual. */
function quitarWebhook() {
  const token = getConfig('TELEGRAM_BOT_TOKEN');
  if (!token) throw new Error('No hay TELEGRAM_BOT_TOKEN configurado.');

  const respuesta = UrlFetchApp.fetch(`https://api.telegram.org/bot${token}/deleteWebhook`, { method: 'post' });
  props().deleteProperty('webhook_url');
  Logger.log(respuesta.getContentText());
  return JSON.parse(respuesta.getContentText());
}
