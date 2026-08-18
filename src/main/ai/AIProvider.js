// ---------------------------------------------------------------------------
// Capa de abstraccion de IA (punto 28 del brief).
//
// El asistente NO depende de ninguna API externa para funcionar. El proveedor
// local resuelve por reglas todas las tareas simples (clasificar, buscar,
// organizar). Los proveedores remotos son opcionales y se enchufan aqui.
//
// Contrato: un proveedor recibe texto libre y devuelve
//   { intent: string, entities: object, confidence: number }
// ---------------------------------------------------------------------------

class AIProvider {
  get name() {
    throw new Error('Un proveedor debe declarar su nombre.');
  }

  // Indica si el proveedor esta listo para usarse (ej: tiene API key configurada).
  isAvailable() {
    return false;
  }

  // Analiza el texto del usuario y devuelve la intencion detectada.
  async parseIntent(_text) {
    throw new Error('parseIntent() no implementado.');
  }
}

module.exports = { AIProvider };
