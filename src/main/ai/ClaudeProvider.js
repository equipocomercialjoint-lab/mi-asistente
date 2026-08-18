const { AIProvider } = require('./AIProvider');

// ---------------------------------------------------------------------------
// Proveedor CLAUDE (opcional). Se activa solo si existe ANTHROPIC_API_KEY en el
// entorno. La clave NUNCA se guarda en el codigo ni en la base de datos.
//
// Se usa unicamente como respaldo cuando el proveedor local no entiende la
// consulta, para no enviar a la red cosas que se resuelven en el equipo.
// ---------------------------------------------------------------------------

const INTENT_LIST = [
  'resumen_general', 'listar_pendientes', 'documentos_pendientes', 'archivos_nuevos',
  'organizar_descargas', 'listar_proyectos', 'buscar_proyecto', 'links_de_proyecto',
  'listar_links', 'buscar_todo', 'ayuda', 'saludo', 'desconocido'
];

class ClaudeProvider extends AIProvider {
  constructor() {
    super();
    this.apiKey = process.env.ANTHROPIC_API_KEY || null;
    this.model = process.env.ANTHROPIC_MODEL || 'claude-sonnet-5';
  }

  get name() {
    return 'claude';
  }

  isAvailable() {
    return Boolean(this.apiKey);
  }

  async parseIntent(text) {
    if (!this.isAvailable()) {
      return { intent: 'desconocido', entities: {}, confidence: 0 };
    }

    const systemPrompt =
      `Eres un clasificador de intenciones para un asistente personal de archivos y proyectos. ` +
      `Responde SOLO con JSON valido: {"intent": "<una de: ${INTENT_LIST.join(', ')}>", "entities": {"query": "<texto o null>"}}. ` +
      `No agregues explicaciones.`;

    try {
      const response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': this.apiKey,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify({
          model: this.model,
          max_tokens: 200,
          system: systemPrompt,
          messages: [{ role: 'user', content: text }]
        })
      });

      if (!response.ok) {
        return { intent: 'desconocido', entities: {}, confidence: 0, error: `API respondio ${response.status}` };
      }

      const data = await response.json();
      const raw = data.content?.[0]?.text?.trim() || '';
      const parsed = JSON.parse(raw);

      if (!INTENT_LIST.includes(parsed.intent)) {
        return { intent: 'desconocido', entities: {}, confidence: 0 };
      }

      return { intent: parsed.intent, entities: parsed.entities || {}, confidence: 0.9 };
    } catch (err) {
      // Ante cualquier fallo de red o parseo, se degrada silenciosamente al local.
      return { intent: 'desconocido', entities: {}, confidence: 0, error: err.message };
    }
  }
}

module.exports = { ClaudeProvider };
