const fs = require('fs');
const path = require('path');

const IGNORED_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', '.next', '.vercel',
  'venv', '__pycache__', '.cache', 'coverage', '.turbo'
]);

const PROJECT_MARKERS = [
  'package.json', 'requirements.txt', 'pyproject.toml', '.git',
  'pubspec.yaml', 'go.mod', 'Cargo.toml'
];

const TECH_HINTS = {
  react: 'React', next: 'Next.js', vue: 'Vue', express: 'Express',
  '@supabase/supabase-js': 'Supabase', vercel: 'Vercel', electron: 'Electron',
  typescript: 'TypeScript', tailwindcss: 'TailwindCSS', vite: 'Vite',
  flask: 'Flask', django: 'Django', fastapi: 'FastAPI'
};

function readGitRemote(gitDir) {
  try {
    const configPath = path.join(gitDir, 'config');
    if (!fs.existsSync(configPath)) return null;
    const content = fs.readFileSync(configPath, 'utf-8');
    const match = content.match(/url\s*=\s*(.+)/);
    return match ? match[1].trim() : null;
  } catch {
    return null;
  }
}

function detectTechFromPackageJson(pkgPath) {
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
    const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
    const technologies = new Set();
    for (const dep of Object.keys(deps)) {
      const key = Object.keys(TECH_HINTS).find((h) => dep.toLowerCase().includes(h));
      if (key) technologies.add(TECH_HINTS[key]);
    }
    if (deps.react || deps.next) technologies.add('Node.js');
    return { name: pkg.name || null, description: pkg.description || null, technologies: [...technologies] };
  } catch {
    return { name: null, description: null, technologies: [] };
  }
}

function folderNewestMtime(folderPath) {
  let newest = 0;
  try {
    const entries = fs.readdirSync(folderPath, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory() && IGNORED_DIRS.has(entry.name)) continue;
      const full = path.join(folderPath, entry.name);
      try {
        const stat = fs.statSync(full);
        if (stat.mtimeMs > newest) newest = stat.mtimeMs;
      } catch {
        /* ignora archivos bloqueados/inaccesibles */
      }
    }
  } catch {
    /* ignora carpetas sin permiso de lectura */
  }
  return newest ? new Date(newest).toISOString() : null;
}

// Analiza una carpeta candidata y devuelve la ficha de proyecto, o null si no lo es.
function detectProjectAt(folderPath) {
  let entries;
  try {
    entries = fs.readdirSync(folderPath);
  } catch {
    return null;
  }

  const hasMarker = PROJECT_MARKERS.some((m) => entries.includes(m));
  if (!hasMarker) return null;

  const folderName = path.basename(folderPath);
  let name = folderName;
  let description = null;
  let technologies = [];
  let repository = null;
  let source = 'auto_scan_generico';

  const pkgPath = path.join(folderPath, 'package.json');
  if (entries.includes('package.json')) {
    const pkgInfo = detectTechFromPackageJson(pkgPath);
    if (pkgInfo.name) name = pkgInfo.name;
    description = pkgInfo.description;
    technologies = pkgInfo.technologies;
    source = 'auto_scan_node';
  }

  if (entries.includes('requirements.txt') || entries.includes('pyproject.toml')) {
    technologies.push('Python');
    source = entries.includes('package.json') ? source : 'auto_scan_python';
  }

  if (entries.includes('.git')) {
    repository = readGitRemote(path.join(folderPath, '.git'));
    technologies.push('Git');
  }

  // Si hay carpeta .claude o menciones de Claude Code en README, se marca como tal.
  const readmeFile = entries.find((e) => /^readme/i.test(e));
  let notes = '';
  if (readmeFile) {
    try {
      const readmeContent = fs.readFileSync(path.join(folderPath, readmeFile), 'utf-8').slice(0, 500);
      notes = readmeContent.replace(/\s+/g, ' ').trim();
    } catch {
      /* no critico */
    }
  }

  return {
    name,
    location: folderPath,
    description: description || notes.slice(0, 200) || '',
    technologies: [...new Set(technologies)],
    repository,
    lastModified: folderNewestMtime(folderPath),
    source,
    notes
  };
}

// Escanea las carpetas indicadas (NO todo el disco) hasta cierta profundidad,
// buscando marcadores de proyecto. No modifica ningun archivo original.
function scanForProjects(rootFolders, maxDepth = 3) {
  const found = [];
  const visited = new Set();

  function walk(folderPath, depth) {
    if (depth > maxDepth) return;
    if (visited.has(folderPath)) return;
    visited.add(folderPath);

    const project = detectProjectAt(folderPath);
    if (project) {
      found.push(project);
      return; // no seguir bajando dentro de un proyecto ya detectado
    }

    let entries;
    try {
      entries = fs.readdirSync(folderPath, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (IGNORED_DIRS.has(entry.name)) continue;
      if (entry.name.startsWith('.') && entry.name !== '.') continue;
      walk(path.join(folderPath, entry.name), depth + 1);
    }
  }

  for (const root of rootFolders) {
    walk(root, 0);
  }

  return found;
}

module.exports = { scanForProjects, detectProjectAt };
