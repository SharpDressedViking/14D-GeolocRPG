import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { parseSync } from 'vite';

const LAYER_1_FILES = new Set(['types.ts', 'util.ts']);
const LAYER_2_FILES = new Set([
  'character.ts', 'gear.ts', 'combat.ts', 'state.ts', 'journal.ts', 'walk.ts',
  'quests.ts', 'rest.ts', 'base.ts', 'zones.ts', 'spawns.ts', 'campaign.ts',
  'guide.ts', 'tutorial.ts', 'tracking.ts', 'pois.ts', 'roads.ts',
  'build.ts', 'events.ts', 'outcome.ts',
]);
const LAYER_3_FILES = new Set([
  'offline.ts', 'update.ts', 'ui/gps.ts', 'storage.ts', 'overpass.ts',
  'places.ts', 'savedBattle.ts', 'saves.ts', 'backup.ts',
]);
const LAYER_5_FILES = new Set(['app.ts', 'main.ts']);

const ALLOWED_CYCLES = [
  new Set(['state.ts', 'guide.ts', 'walk.ts']),
  new Set(['ui/panels.ts', 'ui/story.ts']),
];

const DES24_HOSTS = new Set([
  'overpass.private.coffee',
  'ovp.dresel.systems',
  'overpass-api.de',
  'tile.openstreetmap.org',
  'sharpdressedviking.github.io',
  'github.com',
  'www.w3.org',
]);

const SW_HOSTS = new Set(['tile.openstreetmap.org', 'www.w3.org']);

const LAYER2_FORBIDDEN_IDS = new Set([
  'document', 'window', 'navigator', 'fetch', 'localStorage', 'caches',
]);

const FORBIDDEN_NET_IDS = new Set([
  'XMLHttpRequest', 'WebSocket', 'EventSource', 'sendBeacon',
]);

const HTML_SINKS = new Set([
  'innerHTML', 'outerHTML', 'insertAdjacentHTML',
]);

const BUILD_EXPORTS = new Set([
  'createCompanion', 'randomCompanion', 'autoSpend', 'temperament',
]);

const SECRET_EXT_RE = /\.(jks|keystore|p12|pfx|pem|key)$/i;

function layerOf(rel) {
  if (LAYER_1_FILES.has(rel) || rel.startsWith('data/') || rel.startsWith('i18n/')) return 1;
  if (LAYER_2_FILES.has(rel)) return 2;
  if (LAYER_3_FILES.has(rel)) return 3;
  if (rel.startsWith('ui/')) return 4;
  if (LAYER_5_FILES.has(rel)) return 5;
  return null;
}

function walkFiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walkFiles(p, out);
    else out.push(p);
  }
  return out;
}

function walkAst(node, fn, parent = null, key = null) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) walkAst(item, fn, parent, key);
    return;
  }
  if (typeof node.type === 'string') {
    fn(node, parent, key);
    for (const k of Object.keys(node)) {
      if (k === 'start' || k === 'end' || k === 'type') continue;
      walkAst(node[k], fn, node, k);
    }
  }
}

function resolveRelImport(srcDir, fromRel, spec) {
  if (!spec.startsWith('.')) return null;
  const fromDir = resolve(srcDir, fromRel, '..');
  const base = resolve(fromDir, spec);
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.js`,
    join(base, 'index.ts'),
    join(base, 'index.js'),
  ];
  for (const c of candidates) {
    if (existsSync(c) && statSync(c).isFile()) {
      return relative(srcDir, c).replaceAll('\\', '/');
    }
  }
  return null;
}

function isValueImport(decl) {
  if (decl.importKind === 'type') return false;
  if (!decl.specifiers || decl.specifiers.length === 0) return true; // side-effect import
  return decl.specifiers.some((s) => s.importKind !== 'type');
}

function findCycles(graph) {
  const index = new Map();
  const lowlink = new Map();
  const onStack = new Set();
  const stack = [];
  const sccs = [];
  let idx = 0;

  function strongConnect(v) {
    index.set(v, idx);
    lowlink.set(v, idx);
    idx++;
    stack.push(v);
    onStack.add(v);
    for (const w of graph.get(v) ?? []) {
      if (!index.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v), lowlink.get(w)));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v), index.get(w)));
      }
    }
    if (lowlink.get(v) === index.get(v)) {
      const scc = [];
      let w;
      do {
        w = stack.pop();
        onStack.delete(w);
        scc.push(w);
      } while (w !== v);
      if (scc.length > 1) sccs.push(scc);
    }
  }

  for (const v of graph.keys()) {
    if (!index.has(v)) strongConnect(v);
  }
  return sccs;
}

function checkUrls(text, file, allowedHosts, rule, errors) {
  const re = /https?:\/\/([^\s'"`/)<>]+)/gi;
  let m;
  while ((m = re.exec(text)) !== null) {
    const host = m[1].toLowerCase().replace(/:\d+$/, '');
    if (!allowedHosts.has(host)) {
      errors.push(`${rule}: disallowed URL host "${host}" in ${file}`);
    }
  }
}

export function checkTree(rootDir, opts = {}) {
  const errors = [];
  const srcDir = join(rootDir, 'src');
  const srcFiles = walkFiles(srcDir)
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts'))
    .map((f) => relative(srcDir, f).replaceAll('\\', '/'))
    .sort();

  const graph = new Map();
  for (const rel of srcFiles) graph.set(rel, []);

  for (const rel of srcFiles) {
    const full = join(srcDir, rel);
    const code = readFileSync(full, 'utf8');
    const layer = layerOf(rel);
    if (layer === null) {
      errors.push(`S1: file src/${rel} is not listed in DES-14 layers`);
    }

    let parsed;
    try {
      parsed = parseSync(rel, code);
    } catch (e) {
      errors.push(`PARSE: cannot parse src/${rel}: ${e.message}`);
      continue;
    }
    if (parsed.errors && parsed.errors.length > 0) {
      errors.push(`PARSE: syntax error in src/${rel}: ${parsed.errors[0].message ?? String(parsed.errors[0])}`);
      continue;
    }

    // Check S6: PRIVATE KEY text
    if (code.includes('PRIVATE KEY')) {
      errors.push(`S6: PRIVATE KEY found in src/${rel}`);
    }

    walkAst(parsed.program, (node, parent, key) => {
      // Imports (S1, S3, S8)
      if (node.type === 'ImportDeclaration') {
        const spec = node.source?.value;
        if (typeof spec === 'string') {
          if (layer === 2 && (spec.startsWith('@capacitor/') || spec.startsWith('@capgo/') || spec === 'leaflet')) {
            errors.push(`S3: layer 2 file src/${rel} imports "${spec}"`);
          }
          const target = resolveRelImport(srcDir, rel, spec);
          if (target === 'data/builds.ts' && rel !== 'build.ts') {
            errors.push(`S8: src/${rel} imports data/builds.ts outside build.ts`);
          }
          if (isValueImport(node) && target) {
            const targetLayer = layerOf(target);
            if (layer !== null && targetLayer !== null && targetLayer > layer) {
              errors.push(`S1: src/${rel} (layer ${layer}) value-imports src/${target} (layer ${targetLayer})`);
            }
            if (graph.has(target)) {
              graph.get(rel).push(target);
            }
          }
        }
      }

      // S4: URL string literals
      if (node.type === 'Literal' && typeof node.value === 'string') {
        checkUrls(node.value, `src/${rel}`, DES24_HOSTS, 'S4', errors);
      }
      if (node.type === 'TemplateElement' && typeof node.value?.raw === 'string') {
        checkUrls(node.value.raw, `src/${rel}`, DES24_HOSTS, 'S4', errors);
      }

      // S2: localStorage outside storage.ts
      if (node.type === 'Identifier' && node.name === 'localStorage') {
        const isPropName = parent?.type === 'MemberExpression' && key === 'property' && !parent.computed;
        const isObjKey = parent?.type === 'Property' && key === 'key' && !parent.computed;
        if (!isPropName && !isObjKey) {
          if (rel !== 'storage.ts') {
            errors.push(`S2: localStorage used in src/${rel}`);
          }
          if (layer === 2) {
            errors.push(`S3: layer 2 file src/${rel} uses localStorage`);
          }
        }
      }

      // S2: urbanrpg.save written outside saves.ts
      if (
        node.type === 'CallExpression' &&
        node.callee?.type === 'MemberExpression' &&
        (node.callee.property?.name === 'set' || node.callee.property?.name === 'setItem') &&
        node.arguments?.[0]?.type === 'Literal' &&
        node.arguments[0].value === 'urbanrpg.save' &&
        rel !== 'saves.ts'
      ) {
        errors.push(`S2: urbanrpg.save written in src/${rel}`);
      }

      // S3: forbidden globals & await in layer 2
      if (layer === 2) {
        if (node.type === 'AwaitExpression') {
          errors.push(`S3: await used in layer 2 file src/${rel}`);
        }
        if (node.type === 'Identifier' && LAYER2_FORBIDDEN_IDS.has(node.name) && node.name !== 'localStorage') {
          const isPropName = parent?.type === 'MemberExpression' && key === 'property' && !parent.computed;
          const isObjKey = parent?.type === 'Property' && key === 'key' && !parent.computed;
          const isParam = parent?.type === 'FunctionDeclaration' || parent?.type === 'FunctionExpression' || parent?.type === 'ArrowFunctionExpression';
          if (!isPropName && !isObjKey && !(isParam && key === 'params')) {
            errors.push(`S3: layer 2 file src/${rel} uses ${node.name}`);
          }
        }
      }

      // S4: fetch outside overpass.ts and update.ts; forbidden net APIs everywhere
      if (node.type === 'Identifier') {
        const isPropName = parent?.type === 'MemberExpression' && key === 'property' && !parent.computed;
        const isObjKey = parent?.type === 'Property' && key === 'key' && !parent.computed;
        if (!isPropName && !isObjKey) {
          if (node.name === 'fetch' && rel !== 'overpass.ts' && rel !== 'update.ts') {
            errors.push(`S4: fetch used in src/${rel}`);
          }
          if (FORBIDDEN_NET_IDS.has(node.name)) {
            errors.push(`S4: ${node.name} used in src/${rel}`);
          }
        }
      }

      // S5: HTML sinks outside ui/map.ts
      if (rel !== 'ui/map.ts') {
        if (node.type === 'MemberExpression' && !node.computed && HTML_SINKS.has(node.property?.name)) {
          errors.push(`S5: ${node.property.name} used in src/${rel}`);
        }
        if (
          node.type === 'CallExpression' &&
          node.callee?.type === 'MemberExpression' &&
          node.callee.object?.name === 'document' &&
          node.callee.property?.name === 'write'
        ) {
          errors.push(`S5: document.write used in src/${rel}`);
        }
        if (
          node.type === 'Property' &&
          !node.computed &&
          node.key?.name === 'html' &&
          node.parent !== undefined
        ) {
          errors.push(`S5: html option used in src/${rel}`);
        }
        if (
          node.type === 'CallExpression' &&
          node.callee?.type === 'MemberExpression' &&
          node.callee.property?.name === 'divIcon' &&
          node.arguments?.[0]?.type === 'ObjectExpression' &&
          node.arguments[0].properties.some((p) => p.type === 'Property' && (p.key?.name === 'html' || p.key?.value === 'html'))
        ) {
          errors.push(`S5: Leaflet html option used in src/${rel}`);
        }
      }

      // S7: outcome assigned outside combat.ts; settle called outside app.ts
      if (
        node.type === 'AssignmentExpression' &&
        node.left?.type === 'MemberExpression' &&
        !node.left.computed &&
        node.left.property?.name === 'outcome' &&
        rel !== 'combat.ts'
      ) {
        errors.push(`S7: outcome assigned in src/${rel}`);
      }
      if (
        node.type === 'CallExpression' &&
        node.callee?.type === 'Identifier' &&
        node.callee.name === 'settle' &&
        rel !== 'app.ts'
      ) {
        errors.push(`S7: settle() called in src/${rel}`);
      }

      // S8: build.ts exports
      if (rel === 'build.ts') {
        if (node.type === 'ExportNamedDeclaration') {
          if (node.declaration?.id?.name && !BUILD_EXPORTS.has(node.declaration.id.name)) {
            errors.push(`S8: build.ts exports disallowed symbol "${node.declaration.id.name}"`);
          }
          if (node.declaration?.declarations) {
            for (const d of node.declaration.declarations) {
              if (d.id?.name && !BUILD_EXPORTS.has(d.id.name)) {
                errors.push(`S8: build.ts exports disallowed symbol "${d.id.name}"`);
              }
            }
          }
          for (const s of node.specifiers ?? []) {
            const name = s.exported?.name;
            if (name && !BUILD_EXPORTS.has(name)) {
              errors.push(`S8: build.ts exports disallowed symbol "${name}"`);
            }
          }
        }
        if (node.type === 'ExportDefaultDeclaration') {
          errors.push('S8: build.ts must not have a default export');
        }
      }
    });
  }

  // S1: cycles check
  const sccs = findCycles(graph);
  for (const scc of sccs) {
    const sccSet = new Set(scc);
    const allowed = ALLOWED_CYCLES.some((a) => scc.every((f) => a.has(f)));
    if (!allowed) {
      errors.push(`S1: disallowed value-import cycle: ${[...sccSet].sort().join(' <-> ')}`);
    }
  }

  // S4: check sw/sw.js
  const swPath = join(rootDir, 'sw', 'sw.js');
  if (existsSync(swPath)) {
    const swCode = readFileSync(swPath, 'utf8');
    let swParsed;
    try {
      swParsed = parseSync('sw.js', swCode);
      if (swParsed.errors && swParsed.errors.length > 0) {
        errors.push(`PARSE: syntax error in sw/sw.js: ${swParsed.errors[0].message ?? String(swParsed.errors[0])}`);
      } else {
        walkAst(swParsed.program, (node) => {
          if (node.type === 'Literal' && typeof node.value === 'string') {
            checkUrls(node.value, 'sw/sw.js', SW_HOSTS, 'S4', errors);
          }
          if (node.type === 'TemplateElement' && typeof node.value?.raw === 'string') {
            checkUrls(node.value.raw, 'sw/sw.js', SW_HOSTS, 'S4', errors);
          }
        });
      }
    } catch (e) {
      errors.push(`PARSE: cannot parse sw/sw.js: ${e.message}`);
    }
  }

  // S6: tracked secret files (via git ls-files)
  if (opts.checkGit !== false && existsSync(join(rootDir, '.git'))) {
    try {
      const tracked = execFileSync('git', ['ls-files'], { cwd: rootDir, encoding: 'utf8' })
        .split(/\r?\n/)
        .filter(Boolean);
      for (const f of tracked) {
        if (SECRET_EXT_RE.test(f)) {
          errors.push(`S6: tracked secret file "${f}"`);
        }
      }
    } catch (e) {
      errors.push(`S6: git ls-files failed: ${e.message}`);
    }
  }

  // S6: workflow and gradle files for hardcoded passwords / PRIVATE KEY
  const wfDir = join(rootDir, '.github', 'workflows');
  const checkFiles = [
    ...walkFiles(wfDir).filter((f) => /\.ya?ml$/i.test(f)),
    ...walkFiles(join(rootDir, 'android')).filter((f) => f.endsWith('.gradle')),
  ];
  for (const f of checkFiles) {
    const rel = relative(rootDir, f).replaceAll('\\', '/');
    const text = readFileSync(f, 'utf8');
    if (text.includes('PRIVATE KEY')) {
      errors.push(`S6: PRIVATE KEY found in ${rel}`);
    }
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/^\s*(#|\/\/)/.test(line)) continue;
      if (/(storePassword|keyPassword|ANDROID_KEYSTORE_PASSWORD)\s*[:=]\s*\S+/.test(line)) {
        if (!/System\.getenv|secrets\.|\$\{\{\s*secrets\./.test(line)) {
          errors.push(`S6: hardcoded password in ${rel}:${i + 1}`);
        }
      }
    }
  }

  return errors;
}

if (import.meta.url === `file:///${process.argv[1].replaceAll('\\', '/')}` || process.argv[1]?.endsWith('check-static.mjs')) {
  const target = process.argv[2] ? resolve(process.argv[2]) : process.cwd();
  const errs = checkTree(target);
  if (errs.length > 0) {
    for (const e of errs) console.error(e);
    process.exit(1);
  }
  console.log('check-static: OK');
}
