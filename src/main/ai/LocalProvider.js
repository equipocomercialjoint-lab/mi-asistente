const { AIProvider } = require('./AIProvider');

// ---------------------------------------------------------------------------
// Proveedor LOCAL: reglas + coincidencia de palabras clave. Cero red, cero API.
// Es el proveedor por defecto y cubre todas las consultas del punto 13 del brief.
// ---------------------------------------------------------------------------

// Cada patron se evalua en orden; el primero que coincide gana.
// 'capture' extrae la entidad relevante del texto (ej: nombre de proyecto).
const RULES = [
  {
    intent: 'saludo',
    patterns: [/^\s*(hola|buenos d[ií]as|buenas tardes|buenas noches|hey|qu[eé] tal)\b/i]
  },
  {
    intent: 'ayuda',
    patterns: [/\b(ayuda|qu[eé] puedes hacer|qu[eé] sabes hacer|comandos|opciones)\b/i]
  },
  {
    intent: 'resumen_general',
    patterns: [
      /\bqu[eé] est[aá] pasando\b/i,
      /\bc[oó]mo va todo\b/i,
      /\bres[uú]men\b/i,
      /\bqu[eé] tengo hoy\b/i,
      /\balgo importante hoy\b/i
    ]
  },
  // IMPORTANTE: documentos_pendientes va ANTES que listar_pendientes,
  // si no la regla generica /pendientes/ se traga las preguntas de documentos.
  {
    intent: 'documentos_pendientes',
    patterns: [
      /\bdocumentos? (que )?(todav[ií]a )?no (he )?(revisad|le[ií]d)/i,
      /\bdocumentos?\b.*\bpendientes?\b/i,
      /\bpendientes?\b.*\bdocumentos?\b/i,
      /\bqu[eé] documentos? tengo\b/i,
      /\bdocumentos? sin revisar\b/i
    ]
  },
  {
    intent: 'listar_pendientes',
    patterns: [
      /\bqu[eé] tengo pendiente\b/i,
      /\bmis pendientes\b/i,
      /\btareas pendientes\b/i,
      /\bqu[eé] me falta\b/i,
      /\bpendientes\b/i
    ]
  },
  {
    intent: 'archivos_nuevos',
    patterns: [
      /\barchivos? nuevos?\b/i,
      /\bqu[eé] lleg[oó] hoy\b/i,
      /\bqu[eé] descargu[eé]\b/i,
      /\bnuevas descargas\b/i
    ]
  },
  {
    intent: 'organizar_descargas',
    patterns: [
      /\borganiza(r)? (mis )?(las )?descargas\b/i,
      /\blimpia(r)? (mis )?descargas\b/i,
      /\bordena(r)? (mis )?descargas\b/i
    ]
  },
  {
    intent: 'listar_proyectos',
    patterns: [
      /\b(mis|los|qu[eé]) proyectos( activos| tengo| hay)?\b/i,
      /\bproyectos activos\b/i,
      /\blista(r)? proyectos\b/i,
      /\bproyectos (en|de) claude code\b/i
    ]
  },
  // links_de_proyecto va ANTES que buscar_proyecto: "links del proyecto X"
  // contiene la palabra "proyecto" y si no, buscar_proyecto se lo lleva.
  {
    intent: 'links_de_proyecto',
    patterns: [
      /\blinks? (?:de|del|para) (?:la |el )?(?:proyecto )?(?<entity>.+?)\??$/i,
      /\benlaces? (?:de|del) (?:la |el )?(?:proyecto )?(?<entity>.+?)\??$/i
    ]
  },
  {
    intent: 'listar_links',
    patterns: [/\b(mis|los|qu[eé]) links?\b/i, /\benlaces guardados\b/i]
  },
  {
    intent: 'buscar_proyecto',
    patterns: [
      /\bd[oó]nde est[aá] (?:el |la )?(?:proyecto )?(?<entity>.+?)\??$/i,
      /\bbusca(?:r)? (?:el )?proyecto (?<entity>.+?)\??$/i,
      /\babre? (?:el )?proyecto (?<entity>.+?)\??$/i,
      /\bproyecto (?<entity>.+?)\??$/i
    ]
  },
  {
    intent: 'buscar_todo',
    patterns: [
      /\bbusca(r)? (todo (lo )?relacionado con|todos los archivos (de|relacionados con)) (?<entity>.+?)\??$/i,
      /\bqu[eé] tengo (de|sobre|relacionado con) (?<entity>.+?)\??$/i,
      /\bbusca(r)? (?<entity>.+?)\??$/i
    ]
  }
];

// Limpia la entidad capturada: quita signos y articulos sobrantes al inicio
// ("del parqueadero" -> "parqueadero") para que la busqueda LIKE acierte.
function cleanEntity(raw) {
  if (!raw) return null;
  let entity = raw.trim().replace(/[?¿.!,]+$/, '').trim();
  entity = entity.replace(/^(?:de\s+la|de\s+el|del|de|la|el|los|las|mi|mis)\s+/i, '').trim();
  return entity || null;
}

class LocalProvider extends AIProvider {
  get name() {
    return 'local';
  }

  isAvailable() {
    return true; // siempre disponible: no requiere red ni configuracion
  }

  async parseIntent(text) {
    const clean = String(text || '').trim();
    if (!clean) return { intent: 'desconocido', entities: {}, confidence: 0 };

    for (const rule of RULES) {
      for (const pattern of rule.patterns) {
        const match = clean.match(pattern);
        if (!match) continue;

        const entity = cleanEntity(match.groups?.entity);
        return {
          intent: rule.intent,
          entities: entity ? { query: entity } : {},
          confidence: entity ? 0.8 : 0.9
        };
      }
    }

    return { intent: 'desconocido', entities: { query: clean }, confidence: 0 };
  }
}

module.exports = { LocalProvider };
