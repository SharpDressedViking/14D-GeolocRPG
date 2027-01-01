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
]);

const SW_HOSTS = new Set(['tile.openstreetmap.org']);

const SVG_NS = 'http://www.w3.org/2000/svg';

const LAYER2_FORBIDDEN_IDS = new Set([
  'document', 'window', 'navigator', 'fetch', 'localStorage', 'caches',
]);

const FORBIDDEN_NET_IDS = new Set([
  'XMLHttpRequest', 'WebSocket', 'EventSource', 'sendBeacon',
]);

const GLOBAL_OBJ_IDS = new Set(['window', 'globalThis', 'self']);

const HTML_SINKS = new Set([
  'innerHTML', 'outerHTML', 'insertAdjacentHTML',
]);

const REQUEST_CALLEES = new Set(['fetch', 'Request', 'importScripts']);

const BUILD_EXPORTS = new Set([
  'createCompanion', 'randomCompanion', 'autoSpend', 'temperament',
]);

const OWNED_ROOTS = new Set(['campaign', 'tutorial', 'journal']);
const ROOT_OWNER = {
  campaign: 'campaign.ts',
  tutorial: 'guide.ts',
  journal: 'journal.ts',
};
const ZONE_PROGRESS_FIELDS = new Set(['found', 'run', 'wave', 'cleared', 'lost']);
const MUTATING_METHODS = new Set([
  'push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill',
  'copyWithin', 'clear', 'set', 'delete', 'add',
]);
const ARRAY_CALLBACK_METHODS = new Set([
  'forEach', 'map', 'filter', 'some', 'every', 'find', 'findIndex', 'flatMap', 'reduce',
]);

function unwrapOwnedExpr(node) {
  let cur = node;
  while (
    cur && (
      cur.type === 'TSNonNullExpression' ||
      cur.type === 'TSAsExpression' ||
      cur.type === 'TSSatisfiesExpression' ||
      cur.type === 'TSTypeAssertion' ||
      cur.type === 'ParenthesizedExpression' ||
      cur.type === 'ChainExpression'
    )
  ) {
    cur = cur.expression;
  }
  return cur;
}

function memberPropName(node) {
  if (!node || node.type !== 'MemberExpression') return null;
  if (!node.computed) return node.property?.type === 'Identifier' ? node.property.name : null;
  const p = unwrapOwnedExpr(node.property);
  if (p?.type === 'Literal' && typeof p.value === 'string') return p.value;
  if (p?.type === 'TemplateLiteral' && p.expressions.length === 0) return p.quasis[0]?.value?.cooked ?? null;
  return null;
}

function isOwnedWriteAllowed(rel, path) {
  if (!path || path.length === 0) return true;
  if (rel === 'saves.ts') return true;
  const root = path[0];
  if (ROOT_OWNER[root] === rel) return true;
  if (
    rel === 'zones.ts' &&
    (root === 'campaign' || root === 'tutorial') &&
    path[1] === 'zone' &&
    path.length === 3 &&
    ZONE_PROGRESS_FIELDS.has(path[2])
  ) {
    return true;
  }
  return false;
}

export function checkOwnershipAst(rel, program, errors) {
  const scopes = [new Map()];
  const lookup = (name) => {
    for (let i = scopes.length - 1; i >= 0; i--) {
      if (scopes[i].has(name)) return scopes[i].get(name);
    }
    return null;
  };
  const bind = (name, path) => {
    scopes[scopes.length - 1].set(name, path);
  };
  const resolvePath = (raw) => {
    const node = unwrapOwnedExpr(raw);
    if (!node) return null;
    if (node.type === 'Identifier') return lookup(node.name);
    if (node.type === 'MemberExpression') {
      const objPath = resolvePath(node.object);
      const key = memberPropName(node);
      if (objPath) return key ? [...objPath, key] : [...objPath, '*'];
      if (key && OWNED_ROOTS.has(key)) return [key];
    }
    return null;
  };
  const bindPattern = (pat, path) => {
    if (!pat) return;
    if (pat.type === 'Identifier') {
      if (path) bind(pat.name, path);
      return;
    }
    if (pat.type === 'AssignmentPattern') {
      bindPattern(pat.left, path);
      return;
    }
    if (pat.type === 'ObjectPattern') {
      for (const prop of pat.properties ?? []) {
        if (prop.type === 'RestElement') {
          bindPattern(prop.argument, path);
          continue;
        }
        const key = prop.computed
          ? (unwrapOwnedExpr(prop.key)?.type === 'Literal' ? String(unwrapOwnedExpr(prop.key).value) : null)
          : (prop.key?.name ?? (prop.key?.type === 'Literal' ? String(prop.key.value) : null));
        if (path) bindPattern(prop.value, key ? [...path, key] : [...path, '*']);
        else if (key && OWNED_ROOTS.has(key)) bindPattern(prop.value, [key]);
      }
      return;
    }
    if (pat.type === 'ArrayPattern' && path) {
      for (const el of pat.elements ?? []) {
        if (el) bindPattern(el, [...path, '*']);
      }
    }
  };
  const reportIfDisallowed = (node, path, kind) => {
    if (!path || isOwnedWriteAllowed(rel, path)) return;
    errors.push(`DES-21: forbidden write (${kind}) to s.${path.join('.')} in ${rel} (line ${node.loc?.start?.line ?? '?'})`);
  };
  const reportAllPatternWrites = (pat) => {
    if (!pat) return;
    if (pat.type === 'Identifier') {
      const p = lookup(pat.name);
      if (p) reportIfDisallowed(pat, p, 'assign');
    } else if (pat.type === 'MemberExpression') {
      const p = resolvePath(pat);
      if (p) reportIfDisallowed(pat, p, 'assign');
    }
  };

  const visit = (node, extraBindings = null) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    const isScope =
      node.type === 'Program' ||
      node.type === 'BlockStatement' ||
      node.type === 'FunctionDeclaration' ||
      node.type === 'FunctionExpression' ||
      node.type === 'ArrowFunctionExpression' ||
      node.type === 'ForStatement' ||
      node.type === 'ForOfStatement' ||
      node.type === 'ForInStatement';

    if (isScope) scopes.push(new Map());
    if (extraBindings) {
      for (const [k, v] of extraBindings) bind(k, v);
    }

    if (node.type === 'VariableDeclarator') {
      if (node.init) {
        visit(node.init);
        bindPattern(node.id, resolvePath(node.init));
      }
      if (isScope) scopes.pop();
      return;
    }
    if (node.type === 'AssignmentExpression') {
      const left = unwrapOwnedExpr(node.left);
      if (left?.type === 'MemberExpression') {
        const p = resolvePath(left);
        if (p) reportIfDisallowed(node, p, node.operator);
      } else if (left?.type === 'Identifier') {
        const p = resolvePath(node.right);
        if (p) bind(left.name, p);
      } else {
        reportAllPatternWrites(left);
      }
      visit(node.left);
      visit(node.right);
      if (isScope) scopes.pop();
      return;
    }
    if (node.type === 'UpdateExpression') {
      const p = resolvePath(node.argument);
      if (p) reportIfDisallowed(node, p, node.operator);
      visit(node.argument);
      if (isScope) scopes.pop();
      return;
    }
    if (node.type === 'UnaryExpression' && node.operator === 'delete') {
      const p = resolvePath(node.argument);
      if (p) reportIfDisallowed(node, p, 'delete');
      visit(node.argument);
      if (isScope) scopes.pop();
      return;
    }
    if (node.type === 'CallExpression') {
      const callee = unwrapOwnedExpr(node.callee);
      if (callee?.type === 'MemberExpression') {
        const method = memberPropName(callee);
        const objPath = resolvePath(callee.object);
        if (method && MUTATING_METHODS.has(method) && objPath) {
          reportIfDisallowed(node, objPath, `.${method}()`);
        }
        if (
          callee.object?.type === 'Identifier' &&
          ((callee.object.name === 'Object' && (method === 'assign' || method === 'defineProperty' || method === 'defineProperties')) ||
            (callee.object.name === 'Reflect' && (method === 'set' || method === 'deleteProperty')))
        ) {
          const targetPath = resolvePath(node.arguments?.[0]);
          if (targetPath) reportIfDisallowed(node, targetPath, `${callee.object.name}.${method}()`);
        }
        if (method && ARRAY_CALLBACK_METHODS.has(method) && node.arguments?.length > 0) {
          const cb = unwrapOwnedExpr(node.arguments[0]);
          if (cb && (cb.type === 'ArrowFunctionExpression' || cb.type === 'FunctionExpression')) {
            let elemPath = objPath ? [...objPath, '*'] : null;
            const obj = unwrapExpr(callee.object);
            if (!elemPath && obj?.type === 'ArrayExpression') {
              for (const el of obj.elements ?? []) {
                const ep = resolvePath(el);
                if (ep) { elemPath = ep; break; }
              }
            }
            const firstParam = cb.params?.[0];
            const bindings = [];
            if (elemPath && firstParam) {
              const p = firstParam.type === 'AssignmentPattern' ? firstParam.left : firstParam;
              if (p.type === 'Identifier') bindings.push([p.name, elemPath]);
            }
            visit(callee.object);
            visit(cb, bindings);
            for (const arg of node.arguments.slice(1)) visit(arg);
            if (isScope) scopes.pop();
            return;
          }
        }
      }
    }

    for (const [key, val] of Object.entries(node)) {
      if (key === 'loc' || key === 'start' || key === 'end' || key === 'parent') continue;
      if (val && typeof val === 'object') visit(val);
    }
    if (isScope) scopes.pop();
  };

  visit(program);
}

const PRIVATE_KEY_MARKER = 'PRIVATE' + ' KEY';
const SRC_EXT_RE = /\.(ts|tsx|js|jsx|mjs|cjs)$/i;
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
  if (!decl.specifiers || decl.specifiers.length === 0) return true;
  return decl.specifiers.some((s) => s.importKind !== 'type');
}

function isValueExport(decl) {
  return decl.exportKind !== 'type';
}

function propNameOf(node) {
  if (!node || node.type !== 'MemberExpression') return null;
  if (!node.computed && node.property?.type === 'Identifier') return node.property.name;
  if (node.computed && node.property?.type === 'Literal' && typeof node.property.value === 'string') {
    return node.property.value;
  }
  return null;
}

function isNonReferencePosition(parent, key) {
  if (!parent) return false;
  if (parent.type === 'MemberExpression' && key === 'property' && !parent.computed) return true;
  if (parent.type === 'Property' && key === 'key' && !parent.computed) return true;
  if (parent.type === 'ImportSpecifier' && (key === 'imported' || key === 'local')) return true;
  if (parent.type === 'ExportSpecifier' && key === 'exported') return true;
  return false;
}

function unwrapExpr(node) {
  let cur = node;
  while (
    cur &&
    (cur.type === 'TSAsExpression' ||
      cur.type === 'TSSatisfiesExpression' ||
      cur.type === 'TSNonNullExpression' ||
      cur.type === 'ParenthesizedExpression')
  ) {
    cur = cur.expression;
  }
  return cur;
}

function isRequestCallee(callee) {
  const c = unwrapExpr(callee);
  if (!c) return false;
  if (c.type === 'Identifier') return REQUEST_CALLEES.has(c.name);
  if (c.type === 'MemberExpression') {
    const obj = unwrapExpr(c.object);
    if (obj?.type === 'Identifier' && GLOBAL_OBJ_IDS.has(obj.name)) {
      const prop = propNameOf(c);
      return prop !== null && REQUEST_CALLEES.has(prop);
    }
  }
  return false;
}

function collectStrings(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (node.type === 'Literal' && typeof node.value === 'string') out.push(node.value);
  else if (node.type === 'TemplateLiteral') {
    for (const q of node.quasis ?? []) {
      if (typeof q.value?.raw === 'string') out.push(q.value.raw);
    }
    for (const e of node.expressions ?? []) collectStrings(e, out);
  } else if (node.type === 'BinaryExpression' && node.operator === '+') {
    collectStrings(node.left, out);
    collectStrings(node.right, out);
  }
  return out;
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
  const re = /https?:\/\/([^\s'"`/)<>]+)([^\s'"`<>)]*)/gi;
  let m;
  while ((m = re.exec(text)) !== null) {
    const fullUrl = m[0];
    const host = m[1].toLowerCase().replace(/:\d+$/, '');
    if (host === 'www.w3.org') {
      if (fullUrl !== SVG_NS) {
        errors.push(`${rule}: disallowed www.w3.org URL "${fullUrl}" in ${file}`);
      }
      continue;
    }
    if (!allowedHosts.has(host)) {
      errors.push(`${rule}: disallowed URL host "${host}" in ${file}`);
    }
  }
}

function isSafeMapExpr(rawExpr, varInits, seen = new Set()) {
  const expr = unwrapExpr(rawExpr);
  if (!expr) return true;
  if (expr.type === 'Literal') {
    return typeof expr.value === 'string' || typeof expr.value === 'number';
  }
  if (expr.type === 'TemplateLiteral') {
    return (expr.expressions ?? []).every((e) => isSafeMapExpr(e, varInits, seen));
  }
  if (expr.type === 'ConditionalExpression') {
    return isSafeMapExpr(expr.consequent, varInits, seen) && isSafeMapExpr(expr.alternate, varInits, seen);
  }
  if (expr.type === 'BinaryExpression') {
    return isSafeMapExpr(expr.left, varInits, seen) && isSafeMapExpr(expr.right, varInits, seen);
  }
  if (expr.type === 'UnaryExpression') {
    return isSafeMapExpr(expr.argument, varInits, seen);
  }
  if (expr.type === 'MemberExpression') {
    const obj = unwrapExpr(expr.object);
    if (obj?.type === 'Identifier' && obj.name === 'Math') return true;
    const p = propNameOf(expr);
    if (p === 'icon' || p === 'length') return true;
    return false;
  }
  if (expr.type === 'CallExpression') {
    if (expr.callee?.type === 'MemberExpression') {
      const obj = expr.callee.object;
      const p = propNameOf(expr.callee);
      if (obj?.type === 'Identifier' && obj.name === 'Math') return true;
      if (p === 'toFixed' || p === 'toString' || p === 'distance') return true;
    }
    if (expr.callee?.type === 'Identifier' && (expr.callee.name === 'Number' || expr.callee.name === 'String')) {
      return (expr.arguments ?? []).every((a) => isSafeMapExpr(a, varInits, seen));
    }
    return false;
  }
  if (expr.type === 'Identifier') {
    if (seen.has(expr.name)) return false;
    const init = varInits.get(expr.name);
    if (!init) return false;
    seen.add(expr.name);
    const ok = isSafeMapExpr(init, varInits, seen);
    seen.delete(expr.name);
    return ok;
  }
  return false;
}

function checkDepSpec(srcDir, rel, layer, spec, isValue, graph, errors) {
  if (typeof spec !== 'string') return;
  if (layer === 2 && (spec.startsWith('@capacitor/') || spec.startsWith('@capgo/') || spec === 'leaflet')) {
    errors.push(`S3: layer 2 file src/${rel} imports "${spec}"`);
  }
  const target = resolveRelImport(srcDir, rel, spec);
  if (target === 'data/builds.ts' && rel !== 'build.ts') {
    errors.push(`S8: src/${rel} imports data/builds.ts outside build.ts`);
  }
  if (isValue && target) {
    const targetLayer = layerOf(target);
    if (layer !== null && targetLayer !== null && targetLayer > layer) {
      errors.push(`S1: src/${rel} (layer ${layer}) value-imports src/${target} (layer ${targetLayer})`);
    }
    if (graph.has(target)) {
      graph.get(rel).push(target);
    }
  }
}

export function checkTree(rootDir, opts = {}) {
  const errors = [];
  const srcDir = join(rootDir, 'src');
  const srcFiles = walkFiles(srcDir)
    .filter((f) => SRC_EXT_RE.test(f) && !f.endsWith('.d.ts'))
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

    // DES-21: AST-based ownership check for s.campaign, s.tutorial, s.journal
    if (rel.endsWith('.ts')) {
      checkOwnershipAst(rel, parsed.program, errors);
    }

    // S6: secret key marker text in src
    if (code.includes(PRIVATE_KEY_MARKER)) {
      errors.push(`S6: ${PRIVATE_KEY_MARKER} found in src/${rel}`);
    }

    // Pre-pass: gather string constants, var initializers, and module imports
    const stringConsts = new Map();
    const varInits = new Map();
    const storageNamespaces = new Set();
    const storageSetFns = new Set();
    const outcomeNamespaces = new Set();
    const outcomeSettleFns = new Set();
    const htmlOptionVars = new Map();

    walkAst(parsed.program, (node) => {
      if (node.type === 'ImportDeclaration' && typeof node.source?.value === 'string') {
        const target = resolveRelImport(srcDir, rel, node.source.value);
        if (target === 'storage.ts') {
          for (const s of node.specifiers ?? []) {
            if (s.type === 'ImportNamespaceSpecifier') storageNamespaces.add(s.local.name);
            else if (s.type === 'ImportSpecifier' && s.imported?.name === 'set') storageSetFns.add(s.local.name);
          }
        }
        if (target === 'outcome.ts') {
          for (const s of node.specifiers ?? []) {
            if (s.type === 'ImportNamespaceSpecifier') outcomeNamespaces.add(s.local.name);
            else if (s.type === 'ImportSpecifier' && s.imported?.name === 'settle') outcomeSettleFns.add(s.local.name);
          }
        }
      }
      if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' && node.init) {
        varInits.set(node.id.name, node.init);
        if (node.init.type === 'Literal' && typeof node.init.value === 'string') {
          stringConsts.set(node.id.name, node.init.value);
        }
        if (
          node.init.type === 'ObjectExpression' &&
          node.init.properties.some((p) => p.type === 'Property' && (p.key?.name === 'html' || p.key?.value === 'html'))
        ) {
          htmlOptionVars.set(node.id.name, node.init);
        }
      }
    });

    const isSaveKeyArg = (arg) => {
      if (!arg) return false;
      if (arg.type === 'Literal' && arg.value === 'urbanrpg.save') return true;
      if (arg.type === 'Identifier' && stringConsts.get(arg.name) === 'urbanrpg.save') return true;
      return false;
    };

    walkAst(parsed.program, (node, parent, key) => {
      // S1, S3, S8: static imports, re-exports, export *, dynamic import()
      if (node.type === 'ImportDeclaration') {
        checkDepSpec(srcDir, rel, layer, node.source?.value, isValueImport(node), graph, errors);
      }
      if (node.type === 'ExportNamedDeclaration' && node.source) {
        checkDepSpec(srcDir, rel, layer, node.source.value, isValueExport(node), graph, errors);
      }
      if (node.type === 'ExportAllDeclaration' && node.source) {
        checkDepSpec(srcDir, rel, layer, node.source.value, isValueExport(node), graph, errors);
      }
      if (node.type === 'ImportExpression' && node.source?.type === 'Literal' && typeof node.source.value === 'string') {
        checkDepSpec(srcDir, rel, layer, node.source.value, true, graph, errors);
      }

      // S4: URL string literals & template elements
      if (node.type === 'Literal' && typeof node.value === 'string') {
        checkUrls(node.value, `src/${rel}`, DES24_HOSTS, 'S4', errors);
      }
      if (node.type === 'TemplateElement' && typeof node.value?.raw === 'string') {
        checkUrls(node.value.raw, `src/${rel}`, DES24_HOSTS, 'S4', errors);
      }

      // S4: www.w3.org identifier passed to fetch / Request / importScripts
      if ((node.type === 'CallExpression' || node.type === 'NewExpression') && isRequestCallee(node.callee)) {
        for (const arg of node.arguments ?? []) {
          for (const s of collectStrings(arg)) {
            if (/www\.w3\.org/i.test(s)) {
              errors.push(`S4: www.w3.org URL passed to request call in src/${rel}`);
            }
          }
        }
      }

      // S2: localStorage outside storage.ts (bare or on window/globalThis/self)
      if (node.type === 'Identifier' && node.name === 'localStorage' && !isNonReferencePosition(parent, key)) {
        if (rel !== 'storage.ts') errors.push(`S2: localStorage used in src/${rel}`);
        if (layer === 2) errors.push(`S3: layer 2 file src/${rel} uses localStorage`);
      }
      if (
        node.type === 'MemberExpression' &&
        unwrapExpr(node.object)?.type === 'Identifier' &&
        GLOBAL_OBJ_IDS.has(unwrapExpr(node.object).name) &&
        propNameOf(node) === 'localStorage'
      ) {
        const objName = unwrapExpr(node.object).name;
        if (rel !== 'storage.ts') errors.push(`S2: ${objName}.localStorage used in src/${rel}`);
        if (layer === 2) errors.push(`S3: layer 2 file src/${rel} uses ${objName}.localStorage`);
      }

      // S2: urbanrpg.save written outside saves.ts
      if (node.type === 'CallExpression' && rel !== 'saves.ts') {
        const arg0 = node.arguments?.[0];
        if (isSaveKeyArg(arg0)) {
          const isNamedSet = node.callee?.type === 'Identifier' && storageSetFns.has(node.callee.name);
          const calleeProp = propNameOf(node.callee);
          const isMemberSet =
            node.callee?.type === 'MemberExpression' &&
            (calleeProp === 'set' || calleeProp === 'setItem') &&
            (storageNamespaces.has(node.callee.object?.name) ||
              node.callee.object?.name === 'storage' ||
              node.callee.object?.name === 'localStorage' ||
              propNameOf(node.callee.object) === 'localStorage');
          if (isNamedSet || isMemberSet) {
            errors.push(`S2: urbanrpg.save written in src/${rel}`);
          }
        }
      }

      // S3: forbidden globals & await / for await in layer 2
      if (layer === 2) {
        if (node.type === 'AwaitExpression') {
          errors.push(`S3: await used in layer 2 file src/${rel}`);
        }
        if (node.type === 'ForOfStatement' && node.await) {
          errors.push(`S3: for await used in layer 2 file src/${rel}`);
        }
        if (node.type === 'Identifier' && LAYER2_FORBIDDEN_IDS.has(node.name) && node.name !== 'localStorage') {
          const isParam = parent?.type === 'FunctionDeclaration' || parent?.type === 'FunctionExpression' || parent?.type === 'ArrowFunctionExpression';
          if (!isNonReferencePosition(parent, key) && !(isParam && key === 'params')) {
            errors.push(`S3: layer 2 file src/${rel} uses ${node.name}`);
          }
        }
        if (
          node.type === 'MemberExpression' &&
          unwrapExpr(node.object)?.type === 'Identifier' &&
          GLOBAL_OBJ_IDS.has(unwrapExpr(node.object).name) &&
          LAYER2_FORBIDDEN_IDS.has(propNameOf(node)) &&
          propNameOf(node) !== 'localStorage'
        ) {
          const objName = unwrapExpr(node.object).name;
          errors.push(`S3: layer 2 file src/${rel} uses ${objName}.${propNameOf(node)}`);
        }
      }

      // S4: fetch outside overpass.ts and update.ts; forbidden net APIs everywhere
      if (node.type === 'Identifier' && !isNonReferencePosition(parent, key)) {
        if (node.name === 'fetch' && rel !== 'overpass.ts' && rel !== 'update.ts') {
          errors.push(`S4: fetch used in src/${rel}`);
        }
        if (FORBIDDEN_NET_IDS.has(node.name)) {
          errors.push(`S4: ${node.name} used in src/${rel}`);
        }
      }
      if (node.type === 'MemberExpression') {
        const p = propNameOf(node);
        const obj = unwrapExpr(node.object);
        if (obj?.type === 'Identifier' && GLOBAL_OBJ_IDS.has(obj.name) && p === 'fetch' && rel !== 'overpass.ts' && rel !== 'update.ts') {
          errors.push(`S4: ${obj.name}.fetch used in src/${rel}`);
        }
        if (p && FORBIDDEN_NET_IDS.has(p)) {
          errors.push(`S4: ${p} used in src/${rel}`);
        }
      }

      // S5: HTML sinks outside ui/map.ts
      if (rel !== 'ui/map.ts') {
        const mp = propNameOf(node);
        if (node.type === 'MemberExpression' && mp && HTML_SINKS.has(mp)) {
          errors.push(`S5: ${mp} used in src/${rel}`);
        }
        if (
          node.type === 'CallExpression' &&
          node.callee?.type === 'MemberExpression' &&
          node.callee.object?.name === 'document' &&
          propNameOf(node.callee) === 'write'
        ) {
          errors.push(`S5: document.write used in src/${rel}`);
        }
        if (
          node.type === 'CallExpression' &&
          node.callee?.type === 'MemberExpression' &&
          propNameOf(node.callee) === 'divIcon'
        ) {
          const arg0 = node.arguments?.[0];
          if (
            arg0?.type === 'ObjectExpression' &&
            arg0.properties.some((p) => p.type === 'Property' && (p.key?.name === 'html' || p.key?.value === 'html'))
          ) {
            errors.push(`S5: Leaflet html option used in src/${rel}`);
          } else if (arg0?.type === 'Identifier' && htmlOptionVars.has(arg0.name)) {
            errors.push(`S5: Leaflet html option passed via variable in src/${rel}`);
          }
        }
      } else {
        // S5 inside ui/map.ts: only numbers, file constants, or icons
        if (node.type === 'AssignmentExpression') {
          const lp = propNameOf(node.left);
          if (lp && HTML_SINKS.has(lp) && !isSafeMapExpr(node.right, varInits)) {
            errors.push(`S5: unsafe ${lp} insertion in src/ui/map.ts`);
          }
        }
        if (
          node.type === 'CallExpression' &&
          node.callee?.type === 'MemberExpression' &&
          propNameOf(node.callee) === 'divIcon'
        ) {
          const arg0 = node.arguments?.[0];
          const obj = arg0?.type === 'ObjectExpression'
            ? arg0
            : (arg0?.type === 'Identifier' ? htmlOptionVars.get(arg0.name) : null);
          const htmlProp = obj?.properties?.find((p) => p.type === 'Property' && (p.key?.name === 'html' || p.key?.value === 'html'));
          if (htmlProp && !isSafeMapExpr(htmlProp.value, varInits)) {
            errors.push('S5: unsafe Leaflet divIcon html insertion in src/ui/map.ts');
          }
        }
      }

      // S7: outcome assigned outside combat.ts; settle called outside app.ts
      if (
        node.type === 'AssignmentExpression' &&
        node.left?.type === 'MemberExpression' &&
        propNameOf(node.left) === 'outcome' &&
        rel !== 'combat.ts'
      ) {
        errors.push(`S7: outcome assigned in src/${rel}`);
      }
      if (node.type === 'CallExpression' && rel !== 'app.ts') {
        const isBareSettle = node.callee?.type === 'Identifier' && (node.callee.name === 'settle' || outcomeSettleFns.has(node.callee.name));
        const isNsSettle =
          node.callee?.type === 'MemberExpression' &&
          node.callee.object?.type === 'Identifier' &&
          outcomeNamespaces.has(node.callee.object.name) &&
          propNameOf(node.callee) === 'settle';
        if (isBareSettle || isNsSettle) {
          errors.push(`S7: settle() called in src/${rel}`);
        }
      }

      // S8: build.ts exports
      if (rel === 'build.ts') {
        if (node.type === 'ExportAllDeclaration') {
          errors.push('S8: build.ts must not use export *');
        }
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
          if ((node.type === 'CallExpression' || node.type === 'NewExpression') && isRequestCallee(node.callee)) {
            for (const arg of node.arguments ?? []) {
              for (const s of collectStrings(arg)) {
                if (/www\.w3\.org/i.test(s)) {
                  errors.push('S4: www.w3.org URL passed to request call in sw/sw.js');
                }
              }
            }
          }
        });
      }
    } catch (e) {
      errors.push(`PARSE: cannot parse sw/sw.js: ${e.message}`);
    }
  }

  // S6: tracked secret files & key marker across all tracked files (via git ls-files)
  const privateKeyChecked = new Set();
  if (opts.checkGit !== false && existsSync(join(rootDir, '.git'))) {
    try {
      const tracked = execFileSync('git', ['ls-files'], { cwd: rootDir, encoding: 'utf8' })
        .split(/\r?\n/)
        .filter(Boolean);
      for (const f of tracked) {
        if (SECRET_EXT_RE.test(f)) {
          errors.push(`S6: tracked secret file "${f}"`);
          continue;
        }
        const full = join(rootDir, f);
        if (existsSync(full) && statSync(full).isFile()) {
          privateKeyChecked.add(f);
          if (!f.startsWith('src/') && readFileSync(full, 'utf8').includes(PRIVATE_KEY_MARKER)) {
            errors.push(`S6: ${PRIVATE_KEY_MARKER} found in ${f}`);
          }
        }
      }
    } catch (e) {
      errors.push(`S6: git ls-files failed: ${e.message}`);
    }
  }

  // S6: workflow and gradle files for hardcoded passwords / key marker
  const wfDir = join(rootDir, '.github', 'workflows');
  const checkFiles = [
    ...walkFiles(wfDir).filter((f) => /\.ya?ml$/i.test(f)),
    ...walkFiles(join(rootDir, 'android')).filter((f) => f.endsWith('.gradle')),
  ];
  for (const f of checkFiles) {
    const rel = relative(rootDir, f).replaceAll('\\', '/');
    const text = readFileSync(f, 'utf8');
    if (!privateKeyChecked.has(rel) && text.includes(PRIVATE_KEY_MARKER)) {
      errors.push(`S6: ${PRIVATE_KEY_MARKER} found in ${rel}`);
    }
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/^\s*(#|\/\/)/.test(line)) continue;
      if (/(storePassword|keyPassword|ANDROID_KEYSTORE_PASSWORD)\s*(?:[:=]\s*|\s+)\S+/.test(line)) {
        if (!/System\.getenv|secrets\.|\$\{\{\s*secrets\./.test(line)) {
          errors.push(`S6: hardcoded password in ${rel}:${i + 1}`);
        }
      }
      if (/keytool\b.*-(?:storepass|keypass)\s+\S+/.test(line)) {
        if (!/\$|\{\{\s*secrets\./.test(line)) {
          errors.push(`S6: hardcoded keytool password in ${rel}:${i + 1}`);
        }
      }
    }
  }

  // S9: WebView minimum version in index.html must match build.target in vite.config.ts (DES-60, DES-85, DES-57)
  const indexHtmlPath = join(rootDir, 'index.html');
  const viteConfigPath = join(rootDir, 'vite.config.ts');
  if (existsSync(indexHtmlPath) || existsSync(viteConfigPath)) {
    let htmlMinVer = null;
    let viteMinVer = null;
    if (existsSync(indexHtmlPath)) {
      const html = readFileSync(indexHtmlPath, 'utf8');
      const scriptRe = /<script\b(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi;
      let sm;
      while ((sm = scriptRe.exec(html)) !== null) {
        const body = sm[1];
        if (body.includes('oldWebView') || body.includes('Chrome/')) {
          const cmp = body.match(/<\s*(\d+)/);
          if (cmp) {
            htmlMinVer = Number(cmp[1]);
            break;
          }
        }
      }
      if (htmlMinVer === null) {
        errors.push('S9: cannot find WebView minimum version comparison in index.html');
      }
    } else {
      errors.push('S9: missing index.html');
    }
    if (existsSync(viteConfigPath)) {
      const viteCode = readFileSync(viteConfigPath, 'utf8');
      try {
        const viteParsed = parseSync('vite.config.ts', viteCode);
        if (viteParsed.errors && viteParsed.errors.length > 0) {
          errors.push(`PARSE: cannot parse vite.config.ts: ${viteParsed.errors[0].message ?? String(viteParsed.errors[0])}`);
        } else {
          walkAst(viteParsed.program, (node) => {
            if (node.type === 'Property' && (node.key?.name === 'build' || node.key?.value === 'build') && node.value?.type === 'ObjectExpression') {
              for (const prop of node.value.properties ?? []) {
                if (prop.type === 'Property' && (prop.key?.name === 'target' || prop.key?.value === 'target')) {
                  if (prop.value?.type === 'Literal' && typeof prop.value.value === 'string') {
                    const m = prop.value.value.match(/^chrome(\d+)$/i);
                    if (m) viteMinVer = Number(m[1]);
                  }
                }
              }
            }
          });
        }
      } catch (e) {
        errors.push(`PARSE: cannot parse vite.config.ts: ${e.message}`);
      }
      if (viteMinVer === null) {
        errors.push('S9: cannot find build.target chrome<N> in vite.config.ts');
      }
    } else {
      errors.push('S9: missing vite.config.ts');
    }
    if (htmlMinVer !== null && viteMinVer !== null && htmlMinVer !== viteMinVer) {
      errors.push(`S9: index.html WebView minimum (${htmlMinVer}) does not match vite.config.ts build.target (chrome${viteMinVer})`);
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
