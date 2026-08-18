const fs = require('fs');
const path = require('path');
const { all, run, logActivity } = require('./db/database');

// ---------------------------------------------------------------------------
// Acciones de ejecución: enviar correo y crear reuniones.
//
// FLUJO OBLIGATORIO (regla del usuario):
//   1. prepararCorreo()  -> arma el borrador y calcula adjuntos
//   2. la interfaz MUESTRA destinatario, asunto, cuerpo y adjuntos
//   3. el usuario confirma
//   4. enviarCorreo()    -> recién aquí sale
//
// Este módulo NUNCA envía sin pasar por el paso 4. La función de envío
// exige el flag 'confirmado', que solo pone la interfaz tras el "sí".
// ---------------------------------------------------------------------------

const LIMITE_ADJUNTO_MB = 20; // límite práctico de Gmail para adjuntos

function getSetting(key, fallback = null) {
  const rows = all(`SELECT value FROM settings WHERE key = ?`, [key]);
  return rows.length > 0 ? rows[0].value : fallback;
}

async function postAccion(accion, datos) {
  const url = getSetting('cloud_url', '');
  const apiKey = getSetting('cloud_api_key', '');

  if (!url || !apiKey) {
    return { ok: false, error: 'El servicio no está configurado. Ve a Configuración → Correo y calendario.' };
  }
  if (!/script\.google\.com/i.test(url)) {
    return { ok: false, error: 'Las acciones de ejecución requieren el servicio de Google Apps Script.' };
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 45000);

    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'text/plain;charset=utf-8' }, // Apps Script no admite preflight CORS
      body: JSON.stringify({ key: apiKey, accion, datos }),
      redirect: 'follow',
      signal: controller.signal
    });

    clearTimeout(timeout);

    if (!response.ok) {
      return { ok: false, error: `El servicio respondió ${response.status}.` };
    }

    return await response.json();
  } catch (err) {
    if (err.name === 'AbortError') {
      return { ok: false, error: 'El servicio no respondió a tiempo.' };
    }
    return { ok: false, error: `No se pudo conectar: ${err.message}` };
  }
}

// ---- CORREO ----

function tipoMimePorExtension(ext) {
  const mapa = {
    '.pdf': 'application/pdf',
    '.doc': 'application/msword',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.xls': 'application/vnd.ms-excel',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.zip': 'application/zip',
    '.csv': 'text/csv',
    '.txt': 'text/plain'
  };
  return mapa[ext.toLowerCase()] || 'application/octet-stream';
}

/**
 * Paso 1: arma el borrador y valida TODO antes de mostrarlo.
 * No envía nada. Devuelve exactamente lo que la interfaz debe mostrar.
 */
function prepararCorreo(borrador) {
  const errores = [];

  if (!borrador.para || !borrador.para.trim()) errores.push('Falta el destinatario.');
  if (!borrador.asunto || !borrador.asunto.trim()) errores.push('Falta el asunto.');

  const destinatarios = String(borrador.para || '')
    .split(',')
    .map((d) => d.trim())
    .filter(Boolean);

  const invalidos = destinatarios.filter((d) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d));
  if (invalidos.length > 0) errores.push(`Correo con formato inválido: ${invalidos.join(', ')}`);

  // Adjuntos: se leen del disco y se convierten a base64.
  const adjuntos = [];
  let pesoTotal = 0;

  for (const rutaArchivo of borrador.adjuntos || []) {
    if (!fs.existsSync(rutaArchivo)) {
      errores.push(`No se encuentra el archivo: ${rutaArchivo}`);
      continue;
    }

    const stat = fs.statSync(rutaArchivo);
    pesoTotal += stat.size;

    adjuntos.push({
      nombre: path.basename(rutaArchivo),
      ruta: rutaArchivo,
      tamanoBytes: stat.size,
      tipoMime: tipoMimePorExtension(path.extname(rutaArchivo))
    });
  }

  if (pesoTotal > LIMITE_ADJUNTO_MB * 1024 * 1024) {
    errores.push(
      `Los adjuntos pesan ${(pesoTotal / 1024 / 1024).toFixed(1)} MB y el límite es ${LIMITE_ADJUNTO_MB} MB.`
    );
  }

  return {
    ok: errores.length === 0,
    errores,
    borrador: {
      para: destinatarios.join(', '),
      cc: borrador.cc || '',
      cco: borrador.cco || '',
      asunto: borrador.asunto || '',
      cuerpo: borrador.cuerpo || '',
      adjuntos,
      pesoTotalBytes: pesoTotal
    }
  };
}

/**
 * Paso 4: envía. Exige 'confirmado: true', que la interfaz solo pone
 * después de mostrar el correo completo y recibir el sí del usuario.
 */
async function enviarCorreo(borrador, confirmado) {
  if (confirmado !== true) {
    return { ok: false, error: 'El envío requiere confirmación explícita del usuario.' };
  }

  const preparado = prepararCorreo(borrador);
  if (!preparado.ok) {
    return { ok: false, error: preparado.errores.join(' ') };
  }

  // Los adjuntos se leen recién ahora, para no cargarlos en memoria antes de tiempo.
  const adjuntosConContenido = preparado.borrador.adjuntos.map((a) => ({
    nombre: a.nombre,
    tipoMime: a.tipoMime,
    contenidoBase64: fs.readFileSync(a.ruta).toString('base64')
  }));

  const resultado = await postAccion('enviarCorreo', {
    para: preparado.borrador.para,
    cc: preparado.borrador.cc,
    cco: preparado.borrador.cco,
    asunto: preparado.borrador.asunto,
    cuerpo: preparado.borrador.cuerpo,
    adjuntos: adjuntosConContenido
  });

  if (resultado.ok) {
    logActivity(
      'correo_enviado',
      `Correo enviado a ${preparado.borrador.para} — "${preparado.borrador.asunto}"` +
        (adjuntosConContenido.length ? ` con ${adjuntosConContenido.length} adjunto(s)` : ''),
      null,
      null,
      'usuario'
    );
  } else {
    logActivity('error', `Fallo al enviar correo: ${resultado.error}`);
  }

  return resultado;
}

// ---- CALENDARIO ----

/**
 * Valida los datos de una reunión y comprueba choques de horario
 * ANTES de crearla, para mostrarlo en la confirmación.
 */
async function prepararReunion(datos) {
  const errores = [];

  if (!datos.titulo || !datos.titulo.trim()) errores.push('Falta el título de la reunión.');

  const inicio = new Date(datos.inicioIso);
  if (!datos.inicioIso || isNaN(inicio.getTime())) {
    errores.push('La fecha y hora no son válidas.');
  }

  const duracion = Number(datos.duracionMin) || 60;
  if (duracion < 5 || duracion > 24 * 60) errores.push('La duración debe estar entre 5 minutos y 24 horas.');

  const invitados = (datos.invitados || []).map((i) => i.trim()).filter(Boolean);
  const invalidos = invitados.filter((i) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(i));
  if (invalidos.length > 0) errores.push(`Invitado con formato inválido: ${invalidos.join(', ')}`);

  if (errores.length > 0) return { ok: false, errores };

  const esPasado = inicio.getTime() < Date.now();

  // Consulta si ya hay algo en ese horario.
  let conflictos = [];
  const disponibilidad = await postAccion('verificarDisponibilidad', {
    inicioIso: datos.inicioIso,
    duracionMin: duracion
  });
  if (disponibilidad.ok && !disponibilidad.libre) {
    conflictos = disponibilidad.conflictos || [];
  }

  return {
    ok: true,
    errores: [],
    reunion: {
      titulo: datos.titulo,
      inicioIso: datos.inicioIso,
      inicioLocal: inicio.toLocaleString('es-CO', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        hour: '2-digit',
        minute: '2-digit'
      }),
      duracionMin: duracion,
      descripcion: datos.descripcion || '',
      ubicacion: datos.ubicacion || '',
      invitados,
      avisarInvitados: Boolean(datos.avisarInvitados)
    },
    esPasado,
    conflictos
  };
}

async function crearReunion(datos, confirmado) {
  if (confirmado !== true) {
    return { ok: false, error: 'La creación de la reunión requiere confirmación.' };
  }

  const resultado = await postAccion('crearReunion', {
    titulo: datos.titulo,
    inicioIso: datos.inicioIso,
    duracionMin: datos.duracionMin,
    descripcion: datos.descripcion,
    ubicacion: datos.ubicacion,
    invitados: datos.invitados,
    avisarInvitados: datos.avisarInvitados
  });

  if (resultado.ok) {
    logActivity('reunion_creada', `Reunión creada: "${datos.titulo}" — ${resultado.cuando}`, null, null, 'usuario');
  } else {
    logActivity('error', `Fallo al crear reunión: ${resultado.error}`);
  }

  return resultado;
}

async function getCuotaCorreos() {
  return postAccion('cuotaCorreos', {});
}

async function getBitacoraRemota() {
  return postAccion('bitacora', {});
}

module.exports = {
  prepararCorreo,
  enviarCorreo,
  prepararReunion,
  crearReunion,
  getCuotaCorreos,
  getBitacoraRemota
};
