/**
 * MI ASISTENTE — Acciones de ejecución
 * ------------------------------------------------------------------
 * Este archivo agrega la capacidad de EJECUTAR: enviar correos y crear
 * reuniones. Se instala como archivo aparte, junto a Codigo.gs.
 *
 * IMPORTANTE: al guardar este archivo, Google pedirá permisos NUEVOS
 * (enviar correo, modificar calendario). Hay que reautorizar ejecutando
 * cualquier función una vez.
 *
 * SEGURIDAD:
 *  - Toda petición exige la API_KEY.
 *  - La app de escritorio SIEMPRE muestra el correo completo y pide
 *    confirmación antes de llamar aquí. Este archivo es el último paso,
 *    no el que decide.
 *  - Cada acción queda registrada en la bitácora del script.
 *  - Nunca se borra ni se modifica un correo existente.
 */

// ===================================================================
// BITÁCORA
// ===================================================================

function registrarAccion(tipo, detalle) {
  const bitacora = JSON.parse(props().getProperty('bitacora_acciones') || '[]');

  bitacora.unshift({
    at: new Date().toISOString(),
    tipo: tipo,
    detalle: String(detalle).slice(0, 300)
  });

  // Se conservan las últimas 50 acciones.
  props().setProperty('bitacora_acciones', JSON.stringify(bitacora.slice(0, 50)));
  Logger.log(`[${tipo}] ${detalle}`);
}

function obtenerBitacora() {
  return JSON.parse(props().getProperty('bitacora_acciones') || '[]');
}

// ===================================================================
// ENVIAR CORREO
// ===================================================================

/**
 * Envía un correo. Los adjuntos llegan como base64 desde la app local,
 * porque Apps Script no tiene acceso al disco del usuario.
 *
 * @param {Object} datos - { para, cc, cco, asunto, cuerpo, adjuntos, responderA }
 */
function enviarCorreo(datos) {
  if (!datos || !datos.para || !datos.asunto) {
    return { ok: false, error: 'Faltan destinatario o asunto.' };
  }

  // Validación básica de correos, para no fallar a mitad del envío.
  const invalidos = String(datos.para)
    .split(',')
    .map(function (d) { return d.trim(); })
    .filter(function (d) { return d && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d); });

  if (invalidos.length > 0) {
    return { ok: false, error: `Destinatario(s) con formato inválido: ${invalidos.join(', ')}` };
  }

  try {
    const opciones = {
      name: datos.nombreRemitente || undefined,
      cc: datos.cc || undefined,
      bcc: datos.cco || undefined,
      replyTo: datos.responderA || undefined
    };

    // El cuerpo se envía como texto plano y HTML, para que se vea bien
    // en cualquier cliente de correo.
    if (datos.cuerpoHtml) {
      opciones.htmlBody = datos.cuerpoHtml;
    }

    // Adjuntos: llegan en base64 y se reconstruyen aquí.
    if (datos.adjuntos && datos.adjuntos.length > 0) {
      opciones.attachments = datos.adjuntos.map(function (a) {
        return Utilities.newBlob(
          Utilities.base64Decode(a.contenidoBase64),
          a.tipoMime || 'application/octet-stream',
          a.nombre
        );
      });
    }

    GmailApp.sendEmail(datos.para, datos.asunto, datos.cuerpo || '', opciones);

    const cuantosAdjuntos = (datos.adjuntos || []).length;
    registrarAccion(
      'correo_enviado',
      `Para: ${datos.para} | Asunto: ${datos.asunto}${cuantosAdjuntos ? ` | ${cuantosAdjuntos} adjunto(s)` : ''}`
    );

    // Aviso al celular de que se envió: trazabilidad.
    enviarTelegram(
      `📤 <b>Correo enviado</b>\n\n` +
      `Para: ${escaparHtml(datos.para)}\n` +
      `Asunto: ${escaparHtml(datos.asunto)}` +
      (cuantosAdjuntos ? `\n📎 ${cuantosAdjuntos} adjunto(s)` : '')
    );

    return { ok: true, mensaje: 'Correo enviado correctamente.' };
  } catch (err) {
    registrarAccion('error', `Fallo al enviar correo: ${err.message}`);
    return { ok: false, error: err.message };
  }
}

/**
 * Cuántos correos quedan por hoy. Gmail limita los envíos diarios
 * (100 en cuentas gratuitas, 1500 en Workspace).
 */
function cuotaCorreosRestante() {
  try {
    return MailApp.getRemainingDailyQuota();
  } catch (err) {
    return null;
  }
}

// ===================================================================
// CREAR REUNIÓN
// ===================================================================

/**
 * Crea un evento en el calendario.
 *
 * @param {Object} datos - { titulo, inicioIso, duracionMin, descripcion,
 *                           ubicacion, invitados, crearMeet, recordatorioMin }
 */
function crearReunion(datos) {
  if (!datos || !datos.titulo || !datos.inicioIso) {
    return { ok: false, error: 'Faltan título o fecha de inicio.' };
  }

  try {
    const inicio = new Date(datos.inicioIso);
    if (isNaN(inicio.getTime())) {
      return { ok: false, error: 'La fecha de inicio no es válida.' };
    }

    // Aviso, no bloqueo: puede ser legítimo registrar algo pasado.
    const esPasado = inicio.getTime() < Date.now();

    const duracion = Number(datos.duracionMin) || 60;
    const fin = new Date(inicio.getTime() + duracion * 60 * 1000);

    const opciones = {
      description: datos.descripcion || '',
      location: datos.ubicacion || ''
    };

    if (datos.invitados && datos.invitados.length > 0) {
      opciones.guests = datos.invitados.join(',');
      // Solo se avisa a los invitados si se pidió explícitamente.
      opciones.sendInvites = Boolean(datos.avisarInvitados);
    }

    const evento = CalendarApp.getDefaultCalendar().createEvent(
      datos.titulo,
      inicio,
      fin,
      opciones
    );

    if (datos.recordatorioMin) {
      evento.addPopupReminder(Number(datos.recordatorioMin));
    }

    const cuandoTexto = formatearFechaHora(inicio);

    registrarAccion(
      'reunion_creada',
      `${datos.titulo} | ${cuandoTexto} | ${duracion} min` +
      (datos.invitados && datos.invitados.length ? ` | ${datos.invitados.length} invitado(s)` : '')
    );

    enviarTelegram(
      `📅 <b>Reunión creada</b>\n\n` +
      `<b>${escaparHtml(datos.titulo)}</b>\n` +
      `🕐 ${escaparHtml(cuandoTexto)}\n` +
      `⏱ ${duracion} min` +
      (datos.invitados && datos.invitados.length ? `\n👥 ${escaparHtml(datos.invitados.join(', '))}` : '')
    );

    return {
      ok: true,
      id: evento.getId(),
      titulo: datos.titulo,
      cuando: cuandoTexto,
      esPasado: esPasado,
      mensaje: esPasado
        ? 'Reunión creada, pero ten en cuenta que la fecha ya pasó.'
        : 'Reunión creada correctamente.'
    };
  } catch (err) {
    registrarAccion('error', `Fallo al crear reunión: ${err.message}`);
    return { ok: false, error: err.message };
  }
}

/**
 * Comprueba si ya hay algo agendado en ese rango, para avisar de choques
 * ANTES de crear. La app local lo usa en la pantalla de confirmación.
 */
function verificarDisponibilidad(inicioIso, duracionMin) {
  try {
    const inicio = new Date(inicioIso);
    const fin = new Date(inicio.getTime() + (Number(duracionMin) || 60) * 60 * 1000);

    const existentes = CalendarApp.getDefaultCalendar().getEvents(inicio, fin);

    return {
      ok: true,
      libre: existentes.length === 0,
      conflictos: existentes.map(function (e) {
        return {
          titulo: e.getTitle(),
          inicio: formatearFechaHora(e.getStartTime())
        };
      })
    };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// ===================================================================
// ACCIONES DE LA APP DE ESCRITORIO
//
// NOTA: esta función NO se llama doPost. Apps Script solo admite un
// doPost por proyecto, y ese vive en Bot.gs, que decide si la petición
// viene de Telegram o de la app y la enruta aquí.
// ===================================================================

function manejarAccionApp(datos) {
  // La API key es obligatoria para cualquier acción.
  const esperada = getConfig('API_KEY');
  if (!esperada || datos.key !== esperada) {
    registrarAccion('rechazado', 'Intento de acción con API key inválida');
    return { ok: false, error: 'API key inválida.' };
  }

  switch (datos.accion) {
    case 'enviarCorreo':
      return enviarCorreo(datos.datos);

    case 'crearReunion':
      return crearReunion(datos.datos);

    case 'verificarDisponibilidad':
      return verificarDisponibilidad(datos.datos.inicioIso, datos.datos.duracionMin);

    case 'cuotaCorreos':
      return { ok: true, restantes: cuotaCorreosRestante() };

    case 'bitacora':
      return { ok: true, acciones: obtenerBitacora() };

    case 'revisarAhora':
      revisar();
      return { ok: true, mensaje: 'Revisión ejecutada.' };

    default:
      return { ok: false, error: `Acción desconocida: ${datos.accion}` };
  }
}

// ===================================================================
// PRUEBAS — ejecútalas desde el editor
// ===================================================================

/**
 * Ejecuta esta función UNA vez después de pegar este archivo.
 * Sirve para que Google te pida los permisos nuevos (enviar correo y
 * modificar calendario) y puedas aceptarlos.
 */
function autorizarPermisosNuevos() {
  // Estas dos llamadas son las que disparan la petición de permisos.
  const cuota = MailApp.getRemainingDailyQuota();
  const calendario = CalendarApp.getDefaultCalendar().getName();

  Logger.log(`Permisos concedidos correctamente.`);
  Logger.log(`Calendario predeterminado: ${calendario}`);
  Logger.log(`Correos que puedes enviar hoy: ${cuota}`);
  Logger.log(`Ya puedes usar el envío de correos y la creación de reuniones.`);
}

/**
 * Envía un correo de prueba A TI MISMO. No molesta a nadie más.
 */
function probarEnvioCorreo() {
  const yo = Session.getActiveUser().getEmail();

  const resultado = enviarCorreo({
    para: yo,
    asunto: 'Prueba de Mi Asistente',
    cuerpo: 'Si recibes este correo, el envío desde Mi Asistente funciona correctamente.'
  });

  Logger.log(JSON.stringify(resultado));
}

/**
 * Crea una reunión de prueba mañana a las 3pm y la borra enseguida.
 */
function probarCrearReunion() {
  const manana = new Date();
  manana.setDate(manana.getDate() + 1);
  manana.setHours(15, 0, 0, 0);

  const resultado = crearReunion({
    titulo: 'PRUEBA — Mi Asistente (se borra sola)',
    inicioIso: manana.toISOString(),
    duracionMin: 30,
    descripcion: 'Evento de prueba creado automáticamente.'
  });

  Logger.log(JSON.stringify(resultado));

  if (resultado.ok) {
    try {
      CalendarApp.getEventById(resultado.id).deleteEvent();
      Logger.log('Evento de prueba eliminado correctamente.');
    } catch (err) {
      Logger.log(`No se pudo borrar el evento de prueba: ${err.message}. Bórralo tú desde el calendario.`);
    }
  }
}
