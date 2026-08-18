# Mi Asistente

Asistente personal para Windows que organiza archivos, inventaría proyectos,
administra credenciales cifradas y vigila correo y calendario **24/7**,
avisando al celular por Telegram **aunque el computador esté apagado**.

Construido en dos piezas que trabajan juntas:

| Pieza | Dónde corre | Para qué |
|---|---|---|
| **App de escritorio** | Windows (Electron) | Archivos, proyectos, links, credenciales |
| **Vigilante** | Servidores de Google (Apps Script) | Correo y calendario 24/7, bot de Telegram |

---

## Por qué dos piezas

Una aplicación local no puede ejecutarse con el computador apagado. Pero un
recordatorio de reunión que solo suena si el PC está encendido no sirve de nada.

La solución fue mover la vigilancia a Google Apps Script: corre gratis en la
infraestructura de Google, dentro de la propia cuenta del usuario, sin necesidad
de Google Cloud Console, credenciales OAuth ni hosting de pago. La app de
escritorio sincroniza cuando se enciende el equipo.

---

## Qué hace

### Organización de archivos
- Vigila la carpeta de Descargas en tiempo real (`chokidar`)
- Clasifica por extensión y por palabras clave del nombre (facturas, cotizaciones, contratos)
- **Nunca mueve nada sin aprobación**: propone y espera confirmación
- Nunca sobrescribe: si el destino existe, añade sufijo numérico

### Inventario de proyectos
- Detecta proyectos en el disco (`package.json`, `.git`, `requirements.txt`)
- Registra tecnologías, estado, repositorio y notas
- Crea accesos directos en el escritorio

### Credenciales cifradas
- Cifrado con `safeStorage` de Electron (**DPAPI de Windows**), ligado a la cuenta del sistema
- Contraseña maestra con `scrypt` + salt aleatorio
- **El texto plano nunca cruza al proceso de interfaz**: copiar y revelar ocurren en el proceso principal
- Auto-bloqueo por inactividad y limpieza automática del portapapeles

### Asistente por lenguaje natural
Funciona **sin conexión a internet**, con reglas locales:

> *"¿Qué tengo pendiente?"* · *"¿Dónde está el proyecto del parqueadero?"*
> *"Organiza mis descargas"* · *"Busca todo lo relacionado con Movistar"*

Hay una capa `AIProvider` para enchufar Claude, OpenAI o un modelo local como
respaldo, pero **nada depende de una API externa** para funcionar.

### Correo y calendario 24/7
- Recordatorios **60, 15 y 5 minutos** antes de cada reunión
- Botón directo para entrar a Google Meet, Teams, Zoom, Cal.com, Webex o Jitsi
- Detecta correos importantes y filtra el ruido
- Detecta reuniones mencionadas en el texto de un correo y **pregunta antes de agendar**
- Resumen del día cada mañana

### Bot conversacional de Telegram
```
Tú:  hoy
Bot: 📅 Tu día
     🔹 09:00 — Reunión comercial
     🔹 14:00 — Llamada cliente

Tú:  agenda reunión mañana 3pm con Juan
Bot: 📅 ¿Creo esta reunión?
     Juan — mar 19 de agosto, 15:00
     [✅ Crear]  [❌ Cancelar]
```

---

## Decisiones de seguridad

- **Permisos mínimos**: el vigilante solo pide lectura de Gmail y Calendar. Las
  capacidades de escritura viven en un archivo aparte, para que activarlas sea
  una decisión consciente.
- **Nada de credenciales en el código**: todo va en variables de entorno o en
  las Propiedades del script.
- **Confirmación obligatoria antes de enviar un correo**: la interfaz muestra
  destinatario, asunto, cuerpo y adjuntos, y solo envía tras un "sí" explícito.
- **El bot solo responde a un chat ID autorizado**. Las respuestas siempre se
  envían por Telegram, nunca en el cuerpo de la respuesta HTTP: aunque alguien
  descubriera la URL del servicio, no obtendría ningún dato.
- **Backup automático antes de cualquier restauración**, para que una operación
  equivocada nunca sea irreversible.

---

## Arquitectura

```
Asistente-Personal/
├── src/
│   ├── main/                  proceso principal de Electron
│   │   ├── main.js            arranque, bandeja, instancia única
│   │   ├── fileManager.js     clasificación y movimiento de archivos
│   │   ├── downloadWatcher.js vigilancia de Descargas
│   │   ├── credentialManager.js  cifrado DPAPI + contraseña maestra
│   │   ├── projectScanner.js  detección de proyectos
│   │   ├── assistant.js       motor de lenguaje natural
│   │   ├── ai/                capa intercambiable de proveedores de IA
│   │   ├── backupManager.js   respaldo y restauración
│   │   ├── cloudSync.js       sincronización con el vigilante
│   │   └── db/                SQLite (sql.js)
│   └── renderer/              interfaz
│
├── apps-script/               vigilante 24/7 (Google Apps Script)
│   ├── Codigo.gs              correo, calendario y recordatorios
│   ├── Acciones.gs            enviar correos, crear reuniones
│   ├── Bot.gs                 bot conversacional de Telegram
│   └── test*.js               pruebas ejecutables fuera de Google
│
└── cloud/                     alternativa autoalojada (Node + Express)
```

**Nota sobre `doPost`:** Apps Script solo admite uno por proyecto. Vive en
`Bot.gs` y enruta según la forma del mensaje: si trae `update_id` es de
Telegram; si trae `{key, accion}` es de la app de escritorio.

---

## Pruebas

77 verificaciones automáticas, sin llamar a servicios externos:

```bash
node apps-script/test.js       # vigilante: fechas, enlaces, recordatorios
node apps-script/test-bot.js   # bot: intenciones, seguridad, confirmaciones
cd cloud && npm test           # servicio autoalojado
npx electron test/credentials.test.js   # cifrado
npx electron test/backup.test.js        # respaldo y restauración
```

Cubren los casos que de verdad importan:
- Que **ningún recordatorio se pierda ni se duplique** aunque los disparadores de
  Google se atrasen
- Que el secreto cifrado **no aparezca en el archivo de base de datos**
- Que el bot **ignore mensajes de chats no autorizados**
- Que restaurar un backup corrupto **deje los datos intactos**

---

## Instalación

### App de escritorio

```bash
npm install
npm run icons     # genera los iconos por código, sin dependencias
npm start
```

Para generar el instalador de Windows:

```bash
npm run build     # produce dist/MiAsistente-Setup-x.y.z.exe
```

### Vigilante

Ver [`apps-script/INSTRUCCIONES.md`](apps-script/INSTRUCCIONES.md) — unos 10
minutos, sin necesidad de Google Cloud Console.

---

## Stack

**Escritorio:** Electron · Node.js · SQLite (sql.js) · chokidar
**Nube:** Google Apps Script · Express (alternativa) · API de Telegram
**Integraciones:** Gmail, Google Calendar, Google Drive

---

## Estado

En uso diario. Vigilando tres cuentas de correo, con el bot conversacional
activo y el instalador de Windows funcionando.
