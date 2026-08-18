# Mi Asistente — Vigilante en Google Apps Script

Vigila tu correo y calendario **24/7 gratis**, en los servidores de Google,
aunque tu computador esté apagado. Te avisa por Telegram.

**Ventaja sobre la versión en Render:** no necesitas Google Cloud Console,
ni credenciales OAuth, ni pagar hosting. El script corre dentro de tu propia
cuenta, así que ya tiene acceso a tu Gmail y Calendar.

---

## Qué hace

- Te avisa **60, 15 y 5 minutos** antes de cada reunión, con botón para
  entrar a la videollamada
- Detecta correos importantes (facturas, cotizaciones, contratos, urgentes)
- Detecta reuniones mencionadas en el texto de un correo y **te pregunta**
  (nunca agenda solo)
- Te manda un resumen cada mañana a las 7am
- Reconoce enlaces de Google Meet, Teams, Zoom y Webex

**Lo que NO hace:** no envía, responde, reenvía, archiva ni borra correos,
y no crea ni modifica eventos del calendario. Solo lee.

---

---

## ⚠️ Si vigilas VARIAS cuentas de Google

El script vigila **únicamente la cuenta en la que fue creado**. No puede ver
las demás aunque estén abiertas en el mismo navegador.

Para vigilar varias cuentas: **repite la instalación en cada una**, usando
**el mismo token de bot y el mismo chat ID**. Así todos los avisos llegan a
tu mismo Telegram.

Para saber de qué cuenta viene cada aviso, en el Paso 4 pon una
**etiqueta** distinta en cada script:

| Cuenta | Etiqueta sugerida |
|---|---|
| cuenta-de-trabajo@gmail.com | `Comercial` |
| cuenta-de-ventas@gmail.com | `Ventas` |
| cuenta-personal@gmail.com | `Personal` |

Los mensajes llegarán así:

```
📮 Ventas
⏰ Reunión en 15 minutos
Revisión con cliente
```

**Para saber en qué cuenta quedó un script:** ejecuta la función
`queCuentaEsEsta` y mira el registro. También puedes ver la foto de perfil
arriba a la derecha del editor.

---

## Instalación (unos 10 minutos la primera cuenta, 3 las siguientes)

### Paso 1 — Crear tu bot de Telegram (2 min)

1. En Telegram busca **@BotFather** y escríbele `/newbot`
2. Dale un nombre (ej: `Mi Asistente`) y un usuario (ej: `mi_asistente_wjc_bot`)
3. Te devuelve un **token** largo. Guárdalo.
4. **Busca tu bot recién creado y escríbele "hola".**
   Este paso es obligatorio: Telegram no permite que un bot escriba primero.
5. Abre esta URL en el navegador, reemplazando `<TU_TOKEN>`:
   ```
   https://api.telegram.org/bot<TU_TOKEN>/getUpdates
   ```
6. Busca `"chat":{"id":123456789` — ese número es tu **chat ID**

### Paso 2 — Crear el script

1. Entra a **https://script.google.com** con tu cuenta de Gmail
2. Pulsa **Nuevo proyecto**
3. Ponle nombre: `Mi Asistente`
4. Borra todo el contenido del editor
5. Copia **todo** el contenido de `Codigo.gs` y pégalo ahí
6. Guarda (Ctrl+S)

### Paso 3 — Ajustar la zona horaria

1. En el menú izquierdo, ve a **⚙️ Configuración del proyecto**
2. En **Zona horaria**, elige `(GMT-05:00) Bogotá`
3. Guarda

### Paso 4 — Configurar tus datos

1. Vuelve al editor y busca la función `configurarUnaVez()` (al final del archivo)
2. Rellena las líneas:
   ```javascript
   const TELEGRAM_BOT_TOKEN = 'el token del paso 1';
   const TELEGRAM_CHAT_ID = 'tu chat id del paso 1';
   const API_KEY = 'inventa-una-clave-larga-aqui-123456';
   const ETIQUETA_CUENTA = 'Comercial';   // cámbiala en cada cuenta
   ```

   El token, el chat ID y la API key son **los mismos en las tres cuentas**.
   Lo único que cambia es la `ETIQUETA_CUENTA`.
3. Guarda (Ctrl+S)
4. Arriba, en el selector de funciones, elige **configurarUnaVez** y pulsa **Ejecutar**
5. Google te pedirá permisos: acepta
   - Verá una advertencia de "app no verificada": es normal, es **tu propio
     script**. Pulsa **Configuración avanzada → Ir a Mi Asistente (no seguro)**
6. **IMPORTANTE:** vuelve a la función, **borra los tres valores**
   (déjalos como `''`) y guarda otra vez.
   Los datos ya quedaron guardados en las Propiedades del script; así no
   quedan escritos en el código.

### Paso 5 — Comprobar que funciona

1. Selecciona la función **probarTodo** y pulsa **Ejecutar**
2. Deberías recibir un mensaje de prueba en Telegram
3. En **Registro de ejecución** verás tus próximos eventos y correos

### Paso 6 — Activar la vigilancia

1. Selecciona la función **instalarDisparadores** y pulsa **Ejecutar**
2. Listo: el script revisará cada 5 minutos, para siempre, gratis

---

## Comprobar que sigue vivo

En **script.google.com → tu proyecto → Ejecuciones** ves cada corrida.
Si algo falla, aparece marcado en rojo con el detalle.

---

## Conectar con la app de escritorio (opcional)

Si quieres ver las reuniones dentro de Mi Asistente en tu PC:

1. En el editor, pulsa **Implementar → Nueva implementación**
2. Tipo: **Aplicación web**
3. Ejecutar como: **Yo**
4. Quién tiene acceso: **Cualquier usuario**
   (queda protegido por tu `API_KEY`, sin ella no devuelve nada)
5. Copia la **URL de la aplicación web**
6. En Mi Asistente (tu PC): **Configuración → Correo y calendario**
   - URL del servicio: la URL copiada
   - API key: la que pusiste en el paso 4

---

## Ajustes que puedes cambiar

Al inicio de `Codigo.gs`, en el bloque `CONFIG`:

```javascript
recordatorios: [60, 15, 5],      // minutos antes de avisar
horaResumenDiario: 7,            // hora del resumen matutino
horasAdelante: 48,               // cuánto mirar hacia adelante
maxCorreos: 15                   // correos por revisión
```

También puedes agregar palabras a `palabrasImportantes` para que detecte
términos propios de tu negocio (nombres de clientes, por ejemplo).

Después de cambiar algo, guarda. No hace falta reinstalar los disparadores.

---

## Límites de la cuenta gratuita

Google da 90 minutos diarios de ejecución de disparadores en cuentas
personales. Con revisión cada 5 minutos (288 corridas al día, de pocos
segundos cada una) se está holgadamente dentro del límite.

Si alguna vez lo excedieras, cambia `everyMinutes(5)` por `everyMinutes(10)`
en `instalarDisparadores()` y vuelve a ejecutarla.

---

## Funciones útiles del editor

| Función | Para qué |
|---|---|
| `probarTodo` | Comprueba configuración, manda mensaje de prueba y lista tus eventos |
| `probarResumenDiario` | Envía el resumen matutino ahora, sin esperar |
| `revisar` | Ejecuta una revisión completa manualmente |
| `limpiarMarcasViejas` | Limpia marcas antiguas (ya corre sola cada noche) |
| `borrarTodo` | Borra configuración y disparadores, para empezar de cero |

---

## Pruebas

La lógica (detección de fechas, enlaces, ventanas de recordatorio) está
cubierta por pruebas automáticas que corren fuera de Google:

```bash
node apps-script/test.js
```

27 verificaciones, incluyendo que ningún recordatorio se pierda ni se
duplique aunque los disparadores de Google se atrasen.
