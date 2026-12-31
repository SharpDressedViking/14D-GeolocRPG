import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const KEY_FILE_RE = /\.(jks|keystore|p12|pfx|pem|key|bks)$/i;
const APP_ID = 'io.github.sharpdressedviking.urbanquest';
const PROVA_APP_ID = `${APP_ID}.prova`;

export const EXPECTED_BACKUP_DOMAINS = [
  'root',
  'file',
  'database',
  'sharedpref',
  'external',
  'device_root',
  'device_file',
  'device_database',
  'device_sharedpref',
];

export const EXPECTED_CAPACITOR_CONFIG = {
  appendUserAgent: 'UrbanQuest',
  updater: {
    autoUpdate: false,
    statsUrl: '',
    resetWhenUpdate: true,
    builtinMinimum: false,
    appReadyTimeout: 15000,
  },
};

function findSdkTool(name) {
  const sdk =
    process.env.ANDROID_HOME ||
    process.env.ANDROID_SDK_ROOT ||
    (process.platform === 'win32'
      ? path.join(process.env.LOCALAPPDATA || '', 'Android', 'Sdk')
      : path.join(os.homedir(), 'Android', 'Sdk'));
  const buildToolsDir = path.join(sdk, 'build-tools');
  if (fs.existsSync(buildToolsDir)) {
    const versions = fs.readdirSync(buildToolsDir).sort().reverse();
    for (const v of versions) {
      for (const ext of process.platform === 'win32' ? ['.exe', '.bat', ''] : ['']) {
        const candidate = path.join(buildToolsDir, v, name + ext);
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  }
  return name;
}

/**
 * Parses `aapt2 dump xmltree --file AndroidManifest.xml <apk>` output.
 */
export function parseManifestXmlTree(xmlTree) {
  const lines = xmlTree.split(/\r?\n/);

  const collectTagNames = (tags) => {
    const out = new Set();
    const tagList = Array.isArray(tags) ? tags : [tags];
    const re = new RegExp(`E: (${tagList.join('|')}) \\(line=`);
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (!re.test(l)) continue;
      const indent = l.length - l.trimStart().length;
      for (let j = i + 1; j < lines.length; j++) {
        const l2 = lines[j];
        if (l2.trimStart().startsWith('E:') && l2.length - l2.trimStart().length <= indent) break;
        const m = l2.match(/:name\(0x01010003\)="([^"]+)"/);
        if (m) {
          out.add(m[1]);
          break;
        }
      }
    }
    return [...out].sort();
  };

  // Capture maxSdkVersion on WRITE_EXTERNAL_STORAGE (or any permission declaring it).
  const permissionMaxSdk = {};
  const permRe = /E: (uses-permission|uses-permission-sdk-23|uses-permission-sdk-m) \(line=/;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (!permRe.test(l)) continue;
    const indent = l.length - l.trimStart().length;
    let name = null;
    let maxSdk = null;
    for (let j = i + 1; j < lines.length; j++) {
      const l2 = lines[j];
      if (l2.trimStart().startsWith('E:') && l2.length - l2.trimStart().length <= indent) break;
      const nm = l2.match(/:name\(0x01010003\)="([^"]+)"/);
      if (nm) name = nm[1];
      const ms = l2.match(/:maxSdkVersion\(0x01010271\)=(\d+)/);
      if (ms) maxSdk = Number(ms[1]);
    }
    if (name) {
      permissionMaxSdk[name] = maxSdk;
    }
  }

  const initializers = new Set();
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].includes('androidx.startup.InitializationProvider')) continue;
    const providerIndent = lines[i].length - lines[i].trimStart().length;
    for (let j = i + 1; j < lines.length; j++) {
      const l2 = lines[j];
      if (l2.trimStart().startsWith('E:') && l2.length - l2.trimStart().length <= providerIndent) break;
      const m = l2.match(/:name\(0x01010003\)="([^"]+)"/);
      if (m && m[1] !== 'androidx.startup.InitializationProvider') {
        initializers.add(m[1]);
      }
    }
    break;
  }

  const versionCodeMatch = xmlTree.match(/:versionCode\(0x0101021b\)=(\d+)/);
  const minSdkMatch = xmlTree.match(/:minSdkVersion\(0x0101020c\)=(\d+)/);
  const targetSdkMatch = xmlTree.match(/:targetSdkVersion\(0x01010270\)=(\d+)/);
  const allowBackupMatch = xmlTree.match(/:allowBackup\(0x01010280\)=(true|false)/);
  const dataExtractionMatch = xmlTree.match(/:dataExtractionRules\([^)]+\)=@(0x[0-9a-fA-F]+)/);
  const fullBackupMatch = xmlTree.match(/:fullBackupContent\([^)]+\)=@(0x[0-9a-fA-F]+)/);

  return {
    versionCode: versionCodeMatch ? Number(versionCodeMatch[1]) : null,
    minSdkVersion: minSdkMatch ? Number(minSdkMatch[1]) : null,
    targetSdkVersion: targetSdkMatch ? Number(targetSdkMatch[1]) : null,
    allowBackup: allowBackupMatch ? allowBackupMatch[1] === 'true' : null,
    hasDataExtractionRules: Boolean(dataExtractionMatch || /:dataExtractionRules\(/.test(xmlTree)),
    hasFullBackupContent: Boolean(fullBackupMatch || /:fullBackupContent\(/.test(xmlTree)),
    dataExtractionRulesResId: dataExtractionMatch ? dataExtractionMatch[1].toLowerCase() : null,
    fullBackupContentResId: fullBackupMatch ? fullBackupMatch[1].toLowerCase() : null,
    permissionMaxSdk,
    permissions: collectTagNames(['uses-permission', 'uses-permission-sdk-23', 'uses-permission-sdk-m']),
    services: collectTagNames('service'),
    receivers: collectTagNames('receiver'),
    providers: collectTagNames('provider'),
    initializers: [...initializers].sort(),
  };
}

/**
 * Parses an aapt2 xmltree dump of a backup rules XML resource (data_extraction_rules or backup_rules).
 * Returns { rootTag, excludes: [{ domain, path }] }.
 */
export function parseBackupRulesXmlTree(xmlTree, containerTag) {
  const lines = xmlTree.split(/\r?\n/);
  const excludes = [];
  const containerRe = new RegExp(`E: ${containerTag} \\(line=`);
  let inContainer = false;
  let containerIndent = -1;

  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const trimmed = l.trimStart();
    const indent = l.length - trimmed.length;
    if (inContainer && trimmed.startsWith('E:') && indent <= containerIndent) {
      inContainer = false;
    }
    if (containerRe.test(l)) {
      inContainer = true;
      containerIndent = indent;
      continue;
    }
    if (!inContainer) continue;
    if (/E: exclude \(line=/.test(l)) {
      const exclIndent = indent;
      let domain = null;
      let exclPath = null;
      for (let j = i + 1; j < lines.length; j++) {
        const l2 = lines[j];
        const t2 = l2.trimStart();
        const ind2 = l2.length - t2.length;
        if (t2.startsWith('E:') && ind2 <= exclIndent) break;
        const dm = l2.match(/domain="([^"]+)"/);
        if (dm) domain = dm[1];
        const pm = l2.match(/path="([^"]+)"/);
        if (pm) exclPath = pm[1];
      }
      excludes.push({ domain, path: exclPath });
    }
  }
  return { foundContainer: xmlTree.includes(`E: ${containerTag} (`), excludes };
}

function validateBackupRules(label, parsedRules) {
  const errors = [];
  if (!parsedRules) {
    errors.push(`Missing or unreadable ${label} XML in APK (DES-57, DES-71)`);
    return errors;
  }
  if (!parsedRules.foundContainer) {
    errors.push(`${label} is missing its expected container element (DES-57, DES-71)`);
    return errors;
  }
  const seen = new Set();
  for (const ex of parsedRules.excludes) {
    if (ex.path === '.' && ex.domain) {
      seen.add(ex.domain);
    }
  }
  for (const domain of EXPECTED_BACKUP_DOMAINS) {
    if (!seen.has(domain)) {
      errors.push(`${label} missing <exclude domain="${domain}" path="." /> (DES-57, DES-71)`);
    }
  }
  return errors;
}

/**
 * Adapts the release manifest allowlist for the prova variant (DES-71).
 */
export function buildAllowlistForVariant(baseAllowlist, prova) {
  if (!prova) return baseAllowlist;
  const mapName = (name) => (name.includes(APP_ID) ? name.replaceAll(APP_ID, PROVA_APP_ID) : name);
  return {
    ...baseAllowlist,
    permissions: baseAllowlist.permissions.map(mapName).sort(),
    services: baseAllowlist.services.map(mapName).sort(),
    receivers: baseAllowlist.receivers.map(mapName).sort(),
    providers: baseAllowlist.providers.map(mapName).sort(),
    initializers: [...baseAllowlist.initializers].sort(),
  };
}

function diffSets(label, actual, expected) {
  const errors = [];
  const actSet = new Set(actual);
  const expSet = new Set(expected);
  for (const x of actSet) {
    if (!expSet.has(x)) errors.push(`Unexpected ${label} in APK manifest: ${x} (DES-71)`);
  }
  for (const x of expSet) {
    if (!actSet.has(x)) errors.push(`Missing ${label} in APK manifest: ${x} (DES-71)`);
  }
  return errors;
}

/**
 * Row 1 of DES-71 APK checks: merged manifest components, EmojiCompat, backup rules, minSdk, targetSdk, maxSdkVersion, versionCode, app label.
 */
export function checkApkManifest(
  parsed,
  allowlist,
  expectedVersionCode,
  { prova = false, backupRules = null, appLabel = null } = {},
) {
  const effectiveAllowlist = buildAllowlistForVariant(allowlist, prova);
  const errors = [
    ...diffSets('permission', parsed.permissions, effectiveAllowlist.permissions),
    ...diffSets('service', parsed.services, effectiveAllowlist.services),
    ...diffSets('receiver', parsed.receivers, effectiveAllowlist.receivers),
    ...diffSets('provider', parsed.providers, effectiveAllowlist.providers),
    ...diffSets('initializer', parsed.initializers, effectiveAllowlist.initializers),
  ];

  if (parsed.initializers.includes('androidx.emoji2.text.EmojiCompatInitializer')) {
    errors.push('EmojiCompatInitializer must be absent from APK manifest (DES-24, DES-71)');
  }
  if (parsed.allowBackup !== true) {
    errors.push(`Expected android:allowBackup=true, got ${parsed.allowBackup} (DES-57, DES-71)`);
  }
  if (!parsed.hasDataExtractionRules) {
    errors.push('Missing android:dataExtractionRules in APK manifest (DES-57, DES-71)');
  }
  if (!parsed.hasFullBackupContent) {
    errors.push('Missing android:fullBackupContent in APK manifest (DES-57, DES-71)');
  }
  if (backupRules) {
    errors.push(...validateBackupRules('data_extraction_rules.xml', backupRules.dataExtractionRules));
    errors.push(...validateBackupRules('backup_rules.xml', backupRules.fullBackupContent));
  }
  if (parsed.permissionMaxSdk?.['android.permission.WRITE_EXTERNAL_STORAGE'] !== 28) {
    const got = parsed.permissionMaxSdk?.['android.permission.WRITE_EXTERNAL_STORAGE'];
    errors.push(`Expected WRITE_EXTERNAL_STORAGE maxSdkVersion=28, got ${got} (DES-57, DES-71)`);
  }
  if (parsed.minSdkVersion !== 26) {
    errors.push(`Expected minSdkVersion 26, got ${parsed.minSdkVersion} (DES-57, DES-71)`);
  }
  if (parsed.targetSdkVersion !== 37) {
    errors.push(`Expected targetSdkVersion 37, got ${parsed.targetSdkVersion} (DES-57, DES-71)`);
  }
  if (expectedVersionCode === undefined || expectedVersionCode === null || !Number.isInteger(expectedVersionCode)) {
    errors.push('Expected versionCode was not provided (DES-53, DES-71)');
  } else if (parsed.versionCode !== expectedVersionCode) {
    errors.push(`Expected versionCode ${expectedVersionCode}, got ${parsed.versionCode} (DES-53, DES-71)`);
  }
  const expectedLabel = prova ? 'Urban Quest prova' : 'Urban Quest';
  if (appLabel !== null && appLabel !== expectedLabel) {
    errors.push(`Expected app label "${expectedLabel}", got "${appLabel}" (DES-51, DES-71)`);
  }
  return errors;
}

function walkDirHashes(dir, base = dir, out = new Map()) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkDirHashes(full, base, out);
    else if (entry.isFile()) {
      const rel = path.relative(base, full).replace(/\\/g, '/');
      out.set(rel, createHash('sha256').update(fs.readFileSync(full)).digest('hex'));
    }
  }
  return out;
}

/**
 * Row 2 of DES-71 APK checks: assets/public == dist (modulo cap sync extras), DES-57 config, no key files.
 */
export function checkApkContents({ apkEntries, apkPublicHashes, distHashes, capacitorConfig, capSyncExtraFiles }) {
  const errors = [];
  const extraAllowed = new Set(capSyncExtraFiles || []);

  for (const entry of apkEntries) {
    if (KEY_FILE_RE.test(entry)) {
      errors.push(`Key file found inside APK: ${entry} (DES-71, INV-26)`);
    }
  }

  for (const [rel, hash] of distHashes.entries()) {
    if (!apkPublicHashes.has(rel)) {
      errors.push(`Missing dist file in APK assets/public: ${rel} (DES-71)`);
    } else if (apkPublicHashes.get(rel) !== hash) {
      errors.push(`File differs between dist and APK assets/public: ${rel} (DES-71)`);
    }
  }
  for (const rel of apkPublicHashes.keys()) {
    if (!distHashes.has(rel) && !extraAllowed.has(rel)) {
      errors.push(`Unexpected extra file in APK assets/public: ${rel} (DES-71)`);
    }
  }

  if (!capacitorConfig) {
    errors.push('Missing assets/capacitor.config.json in APK (DES-57, DES-71)');
  } else {
    if (capacitorConfig.appendUserAgent !== EXPECTED_CAPACITOR_CONFIG.appendUserAgent) {
      errors.push(
        `Unexpected appendUserAgent "${capacitorConfig.appendUserAgent}", expected "${EXPECTED_CAPACITOR_CONFIG.appendUserAgent}" (DES-57)`,
      );
    }
    const upd = capacitorConfig.plugins?.CapacitorUpdater || {};
    for (const [k, v] of Object.entries(EXPECTED_CAPACITOR_CONFIG.updater)) {
      if (upd[k] !== v) {
        errors.push(`CapacitorUpdater.${k} mismatch: got ${JSON.stringify(upd[k])}, expected ${JSON.stringify(v)} (DES-57)`);
      }
    }
  }
  return errors;
}

/**
 * Row 3 of DES-71 APK checks: signature valid, exactly one signer, and SHA-256 fingerprint matches expected
 * (or differs from DES-54 release fingerprint when `prova` is true).
 */
export function checkApkSignature(actualSha256OrList, expectedSha256, { prova = false } = {}) {
  const norm = (s) => (s || '').replace(/[^0-9a-fA-F]/g, '').toLowerCase();
  const list = Array.isArray(actualSha256OrList) ? actualSha256OrList : [actualSha256OrList];
  if (list.length !== 1) {
    return [`Expected exactly 1 APK signer, found ${list.length} (DES-54, DES-71)`];
  }
  const a = norm(list[0]);
  const e = norm(expectedSha256);
  if (!/^[0-9a-f]{64}$/.test(a)) {
    return [`Invalid APK certificate SHA-256: "${list[0]}" (DES-54, DES-71)`];
  }
  if (!/^[0-9a-f]{64}$/.test(e)) {
    return [`Invalid expected certificate SHA-256: "${expectedSha256}" (DES-54, DES-71)`];
  }
  if (prova) {
    if (a === e) {
      return [`Prova APK must not be signed with the DES-54 release certificate (${a}) (DES-51, DES-71)`];
    }
    return [];
  }
  if (a !== e) {
    return [`APK signing certificate mismatch: got ${a}, expected ${e} (DES-54, DES-71)`];
  }
  return [];
}

function readZipContents(apkPath) {
  const py = [
    'import json, hashlib, zipfile, sys',
    'z = zipfile.ZipFile(sys.argv[1])',
    'names = z.namelist()',
    'pub = {}',
    'for n in names:',
    '    if n.startswith("assets/public/") and not n.endswith("/"):',
    '        pub[n[len("assets/public/"):]] = hashlib.sha256(z.read(n)).hexdigest()',
    'cfg = json.loads(z.read("assets/capacitor.config.json").decode("utf-8")) if "assets/capacitor.config.json" in names else None',
    'print(json.dumps({"names": names, "pub": pub, "cfg": cfg}))',
  ].join('\n');
  const out = execFileSync(process.platform === 'win32' ? 'python' : 'python3', ['-c', py, apkPath], {
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
  });
  const parsed = JSON.parse(out);
  return {
    apkEntries: parsed.names,
    apkPublicHashes: new Map(Object.entries(parsed.pub)),
    capacitorConfig: parsed.cfg,
  };
}

function readApkCertSha256s(apkPath) {
  const apksigner = findSdkTool('apksigner');
  const opts = { encoding: 'utf8', shell: apksigner.endsWith('.bat') };
  const out = execFileSync(apksigner, ['verify', '--print-certs', apkPath], opts);
  const digests = [...out.matchAll(/certificate SHA-256 digest:\s*([0-9a-fA-F:]+)/g)].map((m) =>
    m[1].replace(/:/g, '').toLowerCase(),
  );
  if (digests.length === 0) {
    throw new Error(`Could not extract SHA-256 digest from apksigner output:\n${out}`);
  }
  return digests;
}

function readManifestTree(apkPath) {
  const aapt2 = findSdkTool('aapt2');
  return execFileSync(aapt2, ['dump', 'xmltree', '--file', 'AndroidManifest.xml', apkPath], {
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
  });
}

function readXmlResourceMap(apkPath) {
  const aapt2 = findSdkTool('aapt2');
  const out = execFileSync(aapt2, ['dump', 'resources', apkPath], {
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
  });
  const map = new Map();
  let currentId = null;
  for (const line of out.split(/\r?\n/)) {
    const rm = line.match(/resource (0x[0-9a-fA-F]+) xml\//);
    if (rm) {
      currentId = rm[1].toLowerCase();
      continue;
    }
    if (currentId) {
      if (/\bresource 0x/.test(line)) {
        currentId = null;
        continue;
      }
      const fm = line.match(/\(file\) (res\/[^\s]+)/);
      if (fm) {
        map.set(currentId, fm[1]);
        currentId = null;
      }
    }
  }
  return map;
}

function readBackupRulesFromApk(apkPath, parsedManifest) {
  const aapt2 = findSdkTool('aapt2');
  const resMap = readXmlResourceMap(apkPath);
  const load = (resId, containerTag) => {
    if (!resId) return null;
    const filePath = resMap.get(resId.toLowerCase());
    if (!filePath) return null;
    try {
      const tree = execFileSync(aapt2, ['dump', 'xmltree', '--file', filePath, apkPath], {
        encoding: 'utf8',
        maxBuffer: 10 * 1024 * 1024,
      });
      return parseBackupRulesXmlTree(tree, containerTag);
    } catch {
      return null;
    }
  };
  return {
    dataExtractionRules: load(parsedManifest.dataExtractionRulesResId, 'cloud-backup'),
    fullBackupContent: load(parsedManifest.fullBackupContentResId, 'full-backup-content'),
  };
}

function readAppLabel(apkPath) {
  const aapt2 = findSdkTool('aapt2');
  const out = execFileSync(aapt2, ['dump', 'badging', apkPath], {
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
  });
  const m = out.match(/^application-label:'([^']*)'/m);
  return m ? m[1] : null;
}

function parseArgs(argv) {
  const args = { prova: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--prova') {
      args.prova = true;
    } else if (a.startsWith('--') && i + 1 < argv.length) {
      args[a.slice(2)] = argv[++i];
    }
  }
  return args;
}

function main() {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const rootDir = path.resolve(scriptDir, '..');
  const opts = parseArgs(process.argv.slice(2));
  const prova = Boolean(opts.prova);

  const defaultApk = prova
    ? path.join(rootDir, 'android', 'app', 'build', 'outputs', 'apk', 'prova', 'app-prova.apk')
    : path.join(rootDir, 'android', 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');
  const apkPath = path.resolve(opts.apk || defaultApk);
  const distDir = path.resolve(opts.dist || path.join(rootDir, 'dist'));
  const allowlistPath = path.resolve(opts.allowlist || path.join(rootDir, 'tests', 'product', 'apk-manifest.json'));
  const certArg = opts['expected-cert'] || path.join(rootDir, 'android', 'signing-cert.sha256');
  const expectedCert = fs.existsSync(certArg) ? fs.readFileSync(certArg, 'utf8').trim() : certArg.trim();
  const expectedVersionCode =
    opts['expected-version-code'] !== undefined
      ? Number(opts['expected-version-code'])
      : process.env.APP_VERSION_CODE
        ? Number(process.env.APP_VERSION_CODE)
        : undefined;

  if (!fs.existsSync(apkPath)) {
    console.error(`check-apk: FAILED — missing APK at ${apkPath}`);
    process.exit(1);
  }
  const allowlist = JSON.parse(fs.readFileSync(allowlistPath, 'utf8'));
  const xmlTree = readManifestTree(apkPath);
  const parsedManifest = parseManifestXmlTree(xmlTree);
  const backupRules = readBackupRulesFromApk(apkPath, parsedManifest);
  const appLabel = readAppLabel(apkPath);
  const zipData = readZipContents(apkPath);
  const distHashes = walkDirHashes(distDir);
  let actualCerts = null;
  let signatureReadErrors = [];
  try {
    actualCerts = readApkCertSha256s(apkPath);
  } catch (err) {
    signatureReadErrors = [`APK signature verification failed: ${(err.stderr || err.message || '').trim()}`];
  }

  const errors = [
    ...checkApkManifest(parsedManifest, allowlist, expectedVersionCode, { prova, backupRules, appLabel }),
    ...checkApkContents({
      ...zipData,
      distHashes,
      capSyncExtraFiles: allowlist.capSyncExtraFiles,
    }),
    ...(actualCerts ? checkApkSignature(actualCerts, expectedCert, { prova }) : signatureReadErrors),
  ];

  if (errors.length > 0) {
    console.error('check-apk: FAILED');
    for (const err of errors) console.error(`  - ${err}`);
    process.exit(1);
  }
  console.log('check-apk: OK');
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main();
}
