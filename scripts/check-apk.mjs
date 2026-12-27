import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const KEY_FILE_RE = /\.(jks|keystore|p12|pfx)$/i;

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

  const collectTagNames = (tag) => {
    const out = new Set();
    const re = new RegExp(`E: ${tag} \\(line=`);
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

  const initializers = new Set();
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].includes('androidx.startup.InitializationProvider')) continue;
    for (let j = i + 1; j < lines.length; j++) {
      const l2 = lines[j];
      if (/E: (provider|service|receiver|activity) /.test(l2)) break;
      const m = l2.match(/:name\(0x01010003\)="([^"]+)"/);
      if (m && m[1] !== 'androidx.startup.InitializationProvider') {
        initializers.add(m[1]);
      }
    }
    break;
  }

  const versionCodeMatch = xmlTree.match(/:versionCode\(0x0101021b\)=(\d+)/);
  const minSdkMatch = xmlTree.match(/:minSdkVersion\(0x0101020c\)=(\d+)/);
  const allowBackupMatch = xmlTree.match(/:allowBackup\(0x01010280\)=(true|false)/);
  const hasDataExtractionRules = /:dataExtractionRules\(/.test(xmlTree);
  const hasFullBackupContent = /:fullBackupContent\(/.test(xmlTree);

  return {
    versionCode: versionCodeMatch ? Number(versionCodeMatch[1]) : null,
    minSdkVersion: minSdkMatch ? Number(minSdkMatch[1]) : null,
    allowBackup: allowBackupMatch ? allowBackupMatch[1] === 'true' : null,
    hasDataExtractionRules,
    hasFullBackupContent,
    permissions: collectTagNames('uses-permission'),
    services: collectTagNames('service'),
    receivers: collectTagNames('receiver'),
    providers: collectTagNames('provider'),
    initializers: [...initializers].sort(),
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
 * Row 1 of DES-71 APK checks: merged manifest components, EmojiCompat, backup rules, minSdk, versionCode.
 */
export function checkApkManifest(parsed, allowlist, expectedVersionCode) {
  const errors = [
    ...diffSets('permission', parsed.permissions, allowlist.permissions),
    ...diffSets('service', parsed.services, allowlist.services),
    ...diffSets('receiver', parsed.receivers, allowlist.receivers),
    ...diffSets('provider', parsed.providers, allowlist.providers),
    ...diffSets('initializer', parsed.initializers, allowlist.initializers),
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
  if (parsed.minSdkVersion !== 26) {
    errors.push(`Expected minSdkVersion 26, got ${parsed.minSdkVersion} (DES-57, DES-71)`);
  }
  if (expectedVersionCode !== undefined && expectedVersionCode !== null) {
    if (parsed.versionCode !== expectedVersionCode) {
      errors.push(`Expected versionCode ${expectedVersionCode}, got ${parsed.versionCode} (DES-53, DES-71)`);
    }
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
 * Row 3 of DES-71 APK checks: signature valid and SHA-256 fingerprint matches expected.
 */
export function checkApkSignature(actualSha256, expectedSha256) {
  const norm = (s) => (s || '').replace(/[^0-9a-fA-F]/g, '').toLowerCase();
  const a = norm(actualSha256);
  const e = norm(expectedSha256);
  if (!/^[0-9a-f]{64}$/.test(a)) {
    return [`Invalid APK certificate SHA-256: "${actualSha256}" (DES-54, DES-71)`];
  }
  if (!/^[0-9a-f]{64}$/.test(e)) {
    return [`Invalid expected certificate SHA-256: "${expectedSha256}" (DES-54, DES-71)`];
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

function readApkCertSha256(apkPath) {
  const apksigner = findSdkTool('apksigner');
  const opts = { encoding: 'utf8', shell: apksigner.endsWith('.bat') };
  const out = execFileSync(apksigner, ['verify', '--print-certs', apkPath], opts);
  const m = out.match(/certificate SHA-256 digest:\s*([0-9a-fA-F:]+)/);
  if (!m) throw new Error(`Could not extract SHA-256 digest from apksigner output:\n${out}`);
  return m[1].replace(/:/g, '').toLowerCase();
}

function readManifestTree(apkPath) {
  const aapt2 = findSdkTool('aapt2');
  return execFileSync(aapt2, ['dump', 'xmltree', '--file', 'AndroidManifest.xml', apkPath], {
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
  });
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--') && i + 1 < argv.length) {
      args[a.slice(2)] = argv[++i];
    }
  }
  return args;
}

function main() {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const rootDir = path.resolve(scriptDir, '..');
  const opts = parseArgs(process.argv.slice(2));

  const apkPath = path.resolve(opts.apk || path.join(rootDir, 'android', 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk'));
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
  const zipData = readZipContents(apkPath);
  const distHashes = walkDirHashes(distDir);
  const actualCert = readApkCertSha256(apkPath);

  const errors = [
    ...checkApkManifest(parsedManifest, allowlist, expectedVersionCode),
    ...checkApkContents({
      ...zipData,
      distHashes,
      capSyncExtraFiles: allowlist.capSyncExtraFiles,
    }),
    ...checkApkSignature(actualCert, expectedCert),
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
