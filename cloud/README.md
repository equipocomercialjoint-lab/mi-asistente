# Mi Asistente — Servicio en la nube

Vigila tu correo y calendario **24/7**, y te avisa al celular por Telegram
aunque tu computador esté apagado.

Tu aplicación de escritorio sigue funcionando igual: cuando prendes el PC,
se sincroniza con este servicio y ve todo lo que pasó mientras no estabas.

---

## Qué hace y qué NO hace

**Hace:**
- Lee tus próximas reuniones del calendario
- Te avisa 60, 15 y 5 minutos antes de cada una (configurable)
- Detecta correos importantes (facturas, cotizaciones, contratos)
- Detecta posibles reuniones mencionadas en el texto de un correo
- Te manda un resumen cada mañana
- Reconoce enlaces de Google Meet, Teams, Zoom y Webex

**No hace (por diseño):**
- No envía, responde, reenvía, archiva ni borra correos
- No crea ni modifica eventos del calendario
- No guarda el contenido completo de tus correos

Los permisos que pide a Google son **solo de lectura**. Aunque alguien
robara el token, no podría mandar un correo desde tu cuenta.

---

## Puesta en marcha

### Paso 1 — Telegram (2 minutos)

1. En Telegram, busca **@BotFather** y escríbele `/newbot`
2. Dale un nombre (ej: `Mi Asistente`) y un usuario (ej: `mi_asistente_wjc_bot`)
3. Te devuelve un **token**. Ese es tu `TELEGRAM_BOT_TOKEN`
4. Busca tu bot recién creado y escríbele cualquier cosa (ej: "hola").
   **Este paso es obligatorio**: Telegram no deja que un bot te escriba primero.
5. Para saber tu `TELEGRAM_CHAT_ID`, abre en el navegador:
   ```
   https://api.telegram.org/bot<TU_TOKEN>/getUpdates
   ```
   Busca `"chat":{"id":123456789` — ese número es tu chat ID.

### Paso 2 — Google Cloud Console (10 minutos)

1. Entra a https://console.cloud.google.com/
2. Crea un proyecto nuevo (ej: `mi-asistente`)
3. Ve a **APIs y servicios → Biblioteca** y habilita:
   - **Gmail API**
   - **Google Calendar API**
4. Ve a **APIs y servicios → Pantalla de consentimiento de OAuth**
   - Tipo: **Externo**
   - Llena nombre de la app y tu correo
   - En **Usuarios de prueba**, agrega tu propio correo de Gmail
   - No necesitas publicar la app ni pasar verificación: con tu correo
     como usuario de prueba es suficiente para uso personal
5. Ve a **APIs y servicios → Credenciales → Crear credenciales →
   ID de cliente de OAuth**
   - Tipo: **Aplicación web**
   - En **URIs de redireccionamiento autorizados**, agrega exactamente:
     ```
     https://TU-SERVICIO.onrender.com/auth/google/callback
     ```
     (el panel del servicio te muestra esta URL exacta)
6. Copia el **Client ID** y el **Client Secret**

### Paso 3 — Desplegar en Render

1. Sube este proyecto a un repositorio de GitHub
2. En Render: **New → Blueprint**, apunta al repositorio
   (o **New → Web Service** con `Root Directory: cloud`)
3. En **Environment**, define:

   | Variable | Valor |
   |---|---|
   | `GOOGLE_CLIENT_ID` | del paso 2 |
   | `GOOGLE_CLIENT_SECRET` | del paso 2 |
   | `TELEGRAM_BOT_TOKEN` | del paso 1 |
   | `TELEGRAM_CHAT_ID` | del paso 1 |

   `ENCRYPTION_KEY` y `API_KEY` se generan solas si usas el Blueprint.
   Si creaste el servicio a mano, genera cada una con:
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

4. Espera el despliegue y entra a la URL del servicio
5. Pulsa **Conectar Google** y autoriza con tu cuenta
6. Te mostrará el **GOOGLE_REFRESH_TOKEN** una sola vez.
   Guárdalo como variable de entorno en Render (ver la advertencia de abajo)
7. Pulsa **Probar Telegram** para confirmar que te llega el mensaje

---

## Advertencia importante sobre el plan gratuito de Render

El plan gratuito tiene dos limitaciones que afectan directamente a este servicio:

1. **El disco se borra en cada reinicio.** Por eso, después de conectar tu
   cuenta, debes guardar el `GOOGLE_REFRESH_TOKEN` como variable de entorno.
   Si no lo haces, tendrás que volver a autorizar cada vez que Render reinicie.

2. **El servicio se duerme tras 15 minutos sin tráfico.** Un servicio dormido
   **no vigila nada**, así que no te llegarán recordatorios.

   Opciones:
   - **Plan `starter` de Render** (unos 7 USD/mes): siempre despierto. Es la
     única forma de garantizar que no se pierda un recordatorio.
   - **Servicio de ping gratuito** (UptimeRobot, cron-job.org) que llame a
     `/health` cada 10 minutos. Funciona, pero no está garantizado.

Si los recordatorios de reunión te importan de verdad, el plan `starter`
es la opción honesta.

---

## Endpoints

| Ruta | Descripción |
|---|---|
| `GET /` | Panel web de estado y configuración |
| `GET /health` | Salud del servicio (para monitoreo y pings) |
| `GET /auth/google` | Inicia la autorización con Google |
| `GET /api/status` | Estado (requiere `x-api-key`) |
| `GET /api/sync` | Datos para la app local (requiere `x-api-key`) |
| `POST /api/check` | Fuerza una revisión (requiere `x-api-key`) |
| `POST /api/test-notification` | Mensaje de prueba (requiere `x-api-key`) |

---

## Pruebas

```bash
npm test
```

Cubre cifrado de tokens, detección de enlaces de reunión, interpretación de
fechas en correos, lógica de recordatorios y anti-duplicados. No hace llamadas
reales a Google ni a Telegram.

---

## Ejecutar en local

```bash
cp .env.example .env    # y llena las variables
npm install
npm start
```

Para probar OAuth en local, agrega también
`http://localhost:3000/auth/google/callback` como URI de redirección
autorizada en Google Cloud Console.
