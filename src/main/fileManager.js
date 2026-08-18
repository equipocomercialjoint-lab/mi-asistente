const fs = require('fs');
const path = require('path');
const { getRootPath } = require('./folderStructure');

// ---- Reglas de clasificacion (Nivel 1: analizar) ----
// No es exhaustivo a proposito: lo que no calza en una regla clara
// cae en 03_DESCARGAS_PENDIENTES para revision manual, nunca se adivina.

const EXT_GROUPS = {
  documento: ['.pdf', '.doc', '.docx', '.odt'],
  hoja_calculo: ['.xls', '.xlsx', '.csv', '.ods'],
  imagen: ['.png', '.jpg', '.jpeg', '.jfif', '.gif', '.webp', '.svg', '.bmp'],
  video: ['.mp4', '.mov', '.avi', '.mkv'],
  comprimido: ['.zip', '.rar', '.7z'],
  instalador: ['.exe', '.msi'],
  codigo: ['.js', '.ts', '.py', '.json', '.html', '.css', '.jsx', '.tsx']
};

const KEYWORD_SUBCATEGORY = [
  { keyword: 'factura', subfolder: 'Facturas' },
  { keyword: 'cotiza', subfolder: 'Cotizaciones' },
  { keyword: 'contrato', subfolder: 'Contratos' },
  { keyword: 'informe', subfolder: 'Informes' }
];

function extGroup(ext) {
  ext = ext.toLowerCase();
  for (const [group, list] of Object.entries(EXT_GROUPS)) {
    if (list.includes(ext)) return group;
  }
  return null;
}

// Devuelve { category, destinationDir, reason } para un archivo dado.
function classifyFile(filePath) {
  const fileName = path.basename(filePath);
  const ext = path.extname(fileName);
  const group = extGroup(ext);
  const root = getRootPath();
  const lowerName = fileName.toLowerCase();

  if (group === 'documento' || group === 'hoja_calculo') {
    const match = KEYWORD_SUBCATEGORY.find((k) => lowerName.includes(k.keyword));
    const subfolder = match ? match.subfolder : group === 'hoja_calculo' ? 'Hojas de calculo' : 'General';
    return {
      category: match ? match.subfolder.toLowerCase() : group,
      destinationDir: path.join(root, '02_DOCUMENTOS', subfolder),
      reason: match ? `Nombre contiene "${match.keyword}"` : `Extensión ${ext} → Documentos`
    };
  }

  if (group === 'imagen') {
    return {
      category: 'imagen',
      destinationDir: path.join(root, '02_DOCUMENTOS', 'Imagenes'),
      reason: `Extensión ${ext} → Imágenes`
    };
  }

  if (group === 'video') {
    return {
      category: 'video',
      destinationDir: path.join(root, '02_DOCUMENTOS', 'Videos'),
      reason: `Extensión ${ext} → Videos`
    };
  }

  if (group === 'comprimido') {
    return {
      category: 'comprimido',
      destinationDir: path.join(root, '03_DESCARGAS_PENDIENTES', 'Comprimidos'),
      reason: 'Archivo comprimido: requiere revisión manual antes de clasificar su contenido'
    };
  }

  if (group === 'instalador') {
    return {
      category: 'instalador',
      destinationDir: path.join(root, '03_DESCARGAS_PENDIENTES', 'Instaladores'),
      reason: 'Instalador: nunca se ejecuta automáticamente, requiere revisión manual'
    };
  }

  if (group === 'codigo') {
    return {
      category: 'codigo',
      destinationDir: path.join(root, '03_DESCARGAS_PENDIENTES', 'Codigo'),
      reason: 'Archivo de código suelto: requiere revisión manual (podría ser parte de un proyecto)'
    };
  }

  return {
    category: 'sin_clasificar',
    destinationDir: path.join(root, '03_DESCARGAS_PENDIENTES'),
    reason: `Extensión ${ext || '(sin extensión)'} no reconocida`
  };
}

// Nivel 1 + 2: analiza una carpeta y genera propuesta de organizacion, sin mover nada.
function proposeOrganization(folderPath) {
  if (!fs.existsSync(folderPath)) {
    throw new Error(`La carpeta no existe: ${folderPath}`);
  }

  const root = getRootPath();
  const entries = fs.readdirSync(folderPath, { withFileTypes: true });
  const proposals = [];

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const fullPath = path.join(folderPath, entry.name);

    // No proponer mover archivos que ya viven dentro de ASISTENTE PERSONAL
    if (fullPath.startsWith(root)) continue;

    const { category, destinationDir, reason } = classifyFile(fullPath);
    const stat = fs.statSync(fullPath);

    proposals.push({
      fileName: entry.name,
      originalPath: fullPath,
      destinationDir,
      destinationPath: path.join(destinationDir, entry.name),
      category,
      reason,
      sizeBytes: stat.size,
      modifiedAt: stat.mtime.toISOString()
    });
  }

  const summary = {};
  for (const p of proposals) {
    summary[p.category] = (summary[p.category] || 0) + 1;
  }

  return { folderPath, total: proposals.length, summary, proposals };
}

// Nivel 3: mueve solo los archivos que el usuario aprobo explicitamente.
// Nunca sobrescribe: si el destino ya existe, agrega sufijo numerico.
function executeMoves(approvedItems) {
  const results = [];

  for (const item of approvedItems) {
    try {
      if (!fs.existsSync(item.destinationDir)) {
        fs.mkdirSync(item.destinationDir, { recursive: true });
      }

      let destPath = item.destinationPath;
      if (fs.existsSync(destPath)) {
        const ext = path.extname(destPath);
        const base = destPath.slice(0, -ext.length || undefined);
        let n = 1;
        while (fs.existsSync(`${base} (${n})${ext}`)) n++;
        destPath = `${base} (${n})${ext}`;
      }

      fs.renameSync(item.originalPath, destPath);
      results.push({ ...item, destinationPath: destPath, ok: true });
    } catch (err) {
      results.push({ ...item, ok: false, error: err.message });
    }
  }

  return results;
}

module.exports = { classifyFile, proposeOrganization, executeMoves };
