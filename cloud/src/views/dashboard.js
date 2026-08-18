// Panel web del servicio. Sin dependencias de plantillas: HTML directo.

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function chip(ok, textoOk, textoNo) {
  return `<span class="chip ${ok ? 'ok' : 'no'}">${ok ? textoOk : textoNo}</span>`;
}

function renderDashboard({ status, auth, watcher, snapshot, log, redirectUri }) {
  const eventos = snapshot?.events || [];
  const correos = snapshot?.emails || [];

  const proximos = eventos
    .slice(0, 6)
    .map(
      (e) => `<div class="item">
        <div class="item-title">${escapeHtml(e.title)}</div>
        <div class="item-sub">🕐 ${escapeHtml(e.startLocal)}${
          e.meetingLink ? ` · <a href="${escapeHtml(e.meetingLink.url)}" target="_blank">${escapeHtml(e.meetingLink.service)}</a>` : ''
        }</div>
      </div>`
    )
    .join('');

  const correosImportantes = correos
    .filter((c) => c.isImportant || c.possibleMeeting)
    .slice(0, 6)
    .map(
      (c) => `<div class="item">
        <div class="item-title">${escapeHtml(c.subject)}</div>
        <div class="item-sub">De: ${escapeHtml(c.fromEmail || c.from)}${
          c.possibleMeeting ? ' · <b>posible reunión</b>' : ''
        }</div>
      </div>`
    )
    .join('');

  const bitacora = log
    .map(
      (l) => `<div class="log-row"><span class="log-time">${escapeHtml(
        new Date(l.at).toLocaleString('es-CO')
      )}</span><span class="log-type">${escapeHtml(l.type)}</span>${escapeHtml(l.message)}</div>`
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Mi Asistente — Servicio en la nube</title>
<style>
*{box-sizing:border-box}
body{font-family:"Segoe UI",system-ui,sans-serif;background:#0f1115;color:#e6e6e6;margin:0;padding:32px 20px;line-height:1.5}
.wrap{max-width:860px;margin:0 auto}
h1{font-size:22px;margin:0 0 4px}
.sub{color:#6b7280;font-size:13px;margin-bottom:26px}
.card{background:#1a1d24;border:1px solid #23262f;border-radius:10px;padding:20px 22px;margin-bottom:16px}
.card h2{font-size:15px;margin:0 0 14px}
.row{display:flex;justify-content:space-between;align-items:center;padding:9px 0;border-top:1px solid #23262f;gap:14px;flex-wrap:wrap}
.row:first-of-type{border-top:none}
.chip{font-size:11px;padding:3px 10px;border-radius:999px;font-weight:600;white-space:nowrap}
.chip.ok{background:#143a1f;color:#4ade80}
.chip.no{background:#3a2c14;color:#fbbf24}
.btn{display:inline-block;background:#6366f1;color:#fff;padding:9px 16px;border-radius:7px;text-decoration:none;font-size:13px;border:none;cursor:pointer}
.btn:hover{background:#5457e5}
.btn.sec{background:transparent;border:1px solid #23262f;color:#9ca0ab}
.btn.sec:hover{background:#23262f;color:#e6e6e6}
.item{padding:10px 0;border-top:1px solid #23262f}
.item:first-child{border-top:none}
.item-title{font-size:13.5px;font-weight:500}
.item-sub{font-size:12px;color:#9ca0ab;margin-top:2px}
.log-row{font-size:12px;padding:6px 0;border-top:1px solid #1a1d24;color:#9ca0ab}
.log-time{color:#6b7280;margin-right:10px}
.log-type{display:inline-block;background:#23262f;padding:1px 7px;border-radius:4px;margin-right:8px;font-size:10px}
code{background:#0f1115;border:1px solid #23262f;padding:2px 7px;border-radius:4px;font-size:12px;word-break:break-all}
.msg{background:#14293a;border:1px solid #1e40af;color:#93c5fd;padding:12px 16px;border-radius:8px;margin-bottom:18px;font-size:13px}
.empty{color:#6b7280;font-size:13px;padding:14px 0}
a{color:#818cf8}
</style></head><body><div class="wrap">

<h1>Mi Asistente — Servicio en la nube</h1>
<div class="sub">Vigila tu correo y calendario 24/7, aunque tu computador esté apagado.</div>

<div id="msg-slot"></div>

<div class="card">
  <h2>Estado</h2>
  <div class="row"><span>Credenciales de Google</span>${chip(status.googleConfigured, 'configuradas', 'faltan')}</div>
  <div class="row"><span>Cuenta conectada${auth.email ? ` (${escapeHtml(auth.email)})` : ''}</span>${chip(auth.authorized, 'conectada', 'sin conectar')}</div>
  <div class="row"><span>Token persistente (sobrevive reinicios)</span>${chip(auth.fromEnv, 'en variable de entorno', 'solo en disco')}</div>
  <div class="row"><span>Notificaciones a Telegram</span>${chip(status.telegramConfigured, 'configuradas', 'faltan')}</div>
  <div class="row"><span>Vigilante activo</span>${chip(watcher.active, `cada ${watcher.pollIntervalMinutes} min`, 'detenido')}</div>
  <div class="row"><span>Última revisión</span><span class="item-sub">${
    watcher.lastRun ? escapeHtml(new Date(watcher.lastRun).toLocaleString('es-CO')) : 'todavía ninguna'
  }</span></div>
  ${watcher.lastError ? `<div class="row"><span>Último error</span><span class="item-sub">${escapeHtml(watcher.lastError)}</span></div>` : ''}
  <div class="row"><span>Avisos antes de cada reunión</span><span class="item-sub">${watcher.reminderMinutes.join(', ')} minutos</span></div>
  <div class="row"><span>Zona horaria</span><span class="item-sub">${escapeHtml(watcher.timezone)}</span></div>
</div>

<div class="card">
  <h2>Acciones</h2>
  <div class="row">
    <span>${auth.authorized ? 'Tu cuenta de Google está conectada.' : 'Conecta tu cuenta de Google (solo lectura).'}</span>
    <span>
      ${
        auth.authorized
          ? `<a class="btn sec" href="/auth/desconectar" onclick="return confirm('¿Desconectar la cuenta de Google?')">Desconectar</a>`
          : `<a class="btn" href="/auth/google">Conectar Google</a>`
      }
    </span>
  </div>
  <div class="row"><span>Enviar un mensaje de prueba al celular</span><a class="btn sec" href="/probar-telegram">Probar Telegram</a></div>
  <div class="row"><span>Revisar correo y calendario ahora mismo</span><a class="btn sec" href="/revisar-ahora">Revisar ahora</a></div>
</div>

<div class="card">
  <h2>Próximas reuniones</h2>
  ${proximos || '<div class="empty">Sin reuniones próximas registradas todavía.</div>'}
</div>

<div class="card">
  <h2>Correos que requieren atención</h2>
  ${correosImportantes || '<div class="empty">Nada pendiente por ahora.</div>'}
</div>

<div class="card">
  <h2>Actividad reciente</h2>
  ${bitacora || '<div class="empty">Sin actividad registrada.</div>'}
</div>

<div class="card">
  <h2>Datos para configurar</h2>
  <div class="row"><span>URL de redirección autorizada (Google Cloud Console)</span></div>
  <div class="row"><code>${escapeHtml(redirectUri)}</code></div>
</div>

<script>
// Muestra el mensaje que venga en la URL, sin inyectar HTML.
(function () {
  var msg = new URLSearchParams(location.search).get('msg');
  if (!msg) return;
  var div = document.createElement('div');
  div.className = 'msg';
  div.textContent = msg;
  document.getElementById('msg-slot').appendChild(div);
  history.replaceState(null, '', location.pathname);
})();
</script>
</div></body></html>`;
}

module.exports = { renderDashboard };
