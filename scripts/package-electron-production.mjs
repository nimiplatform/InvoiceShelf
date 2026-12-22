import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { copyFile, cp, mkdir, mkdtemp, open, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packager } from '@electron/packager';
import { prepareElectronIcons } from './app-icons.mjs';
import { build } from 'esbuild';

const APP_EXECUTABLE_NAME = 'invoiceshelf-nimi-shell';
const APP_PRODUCT_NAME = 'InvoiceShelf';

function resolveWindowsResourceVersion(appVersion) {
  const semverPattern = /^(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)(?:-[0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*)?(?:\+[0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*)?$/u;
  if (typeof appVersion !== 'string' || !semverPattern.test(appVersion)) {
    throw new Error(`Windows production packaging requires an exact semantic App version: ${String(appVersion)}`);
  }
  const coreComponents = appVersion.split(/[+-]/u, 1)[0].split('.');
  if (coreComponents.some((component) => BigInt(component) > 65535n)) {
    throw new Error(`Windows production packaging requires App version core components in the 0..65535 range: ${appVersion}`);
  }
  return `${coreComponents.join('.')}.0`;
}

function resolveWindowsPhpDirectoryForPackaging(appRoot) {
  if (process.env.INVOICESHELF_PHP_BIN?.trim()) {
    const explicitBin = process.env.INVOICESHELF_PHP_BIN.trim();
    if (!existsSync(explicitBin)) {
      throw new Error(`INVOICESHELF_PHP_BIN points to a missing PHP binary: ${explicitBin}`);
    }
    return path.dirname(explicitBin);
  }
  const localDir = path.join(appRoot, '.nimi', 'local', 'php');
  if (existsSync(path.join(localDir, 'php.exe'))) {
    return localDir;
  }
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  if (localAppData) {
    const wingetRoot = path.join(localAppData, 'Microsoft', 'WinGet', 'Packages');
    if (existsSync(wingetRoot)) {
      const dirs = readdirSync(wingetRoot, { withFileTypes: true })
        .filter((d) => d.isDirectory() && d.name.startsWith('PHP.PHP.'))
        .map((d) => d.name)
        .sort((a, b) => (a.includes('8.5') ? 0 : 1) - (b.includes('8.5') ? 0 : 1) || b.localeCompare(a));
      for (const dir of dirs) {
        const candidateDir = path.join(wingetRoot, dir);
        if (existsSync(path.join(candidateDir, 'php.exe'))) {
          return candidateDir;
        }
      }
    }
  }
  throw new Error(
    'Could not locate a Windows PHP 8.5 (or 8.4.1+) installation to bundle inside the Electron production package. '
    + 'Set INVOICESHELF_PHP_BIN or stage PHP under .nimi/local/php/.',
  );
}

function findMacosPhpExecutable(rootDir) {
  for (const rel of ['php', path.join('bin', 'php')]) {
    const candidate = path.join(rootDir, rel);
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function resolveMacosPhpDirectoryForPackaging(appRoot) {
  if (process.env.INVOICESHELF_MACOS_PHP_DIR?.trim()) {
    const explicitDir = path.resolve(process.env.INVOICESHELF_MACOS_PHP_DIR.trim());
    if (!findMacosPhpExecutable(explicitDir)) {
      throw new Error(
        `INVOICESHELF_MACOS_PHP_DIR (${explicitDir}) does not contain a relocatable php binary at php or bin/php.`,
      );
    }
    return explicitDir;
  }
  if (process.env.INVOICESHELF_PHP_BIN?.trim()) {
    const explicitBin = path.resolve(process.env.INVOICESHELF_PHP_BIN.trim());
    if (!existsSync(explicitBin)) {
      throw new Error(`INVOICESHELF_PHP_BIN points to a missing PHP binary: ${explicitBin}`);
    }
    const parent = path.dirname(explicitBin);
    return path.basename(parent) === 'bin' ? path.dirname(parent) : parent;
  }
  for (const candidateDir of [
    path.join(appRoot, '.nimi', 'local', 'php-darwin-arm64'),
    path.join(appRoot, '.nimi', 'local', 'php'),
  ]) {
    if (findMacosPhpExecutable(candidateDir)) {
      return candidateDir;
    }
  }
  throw new Error(
    'macOS (macos-aarch64) production packaging requires an explicitly staged relocatable PHP 8.5 (or 8.4.1+) arm64 runtime. '
    + 'Set INVOICESHELF_MACOS_PHP_DIR (or INVOICESHELF_PHP_BIN) or stage it at .nimi/local/php-darwin-arm64/. '
    + 'Host Homebrew PHP is intentionally not auto-bundled because its dylib load paths are not relocatable.',
  );
}

const MACOS_BUILD = process.platform === 'darwin' && process.arch === 'arm64';
const NATIVE_PLATFORM = MACOS_BUILD ? 'darwin' : 'win32';
const NATIVE_ARCH = MACOS_BUILD ? 'arm64' : 'x64';
const NATIVE_BINDING_PACKAGE = MACOS_BUILD
  ? '@nimiplatform/kit-protected-local-darwin-arm64'
  : '@nimiplatform/kit-protected-local-win32-x64';
const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputRoot = path.join(appRoot, 'dist-electron-package');
const requireFromApp = createRequire(path.join(appRoot, 'package.json'));

if (!MACOS_BUILD && (process.platform !== 'win32' || process.arch !== 'x64')) {
  throw new Error('Electron production packaging requires a windows-x86_64 or macos-aarch64 build host.');
}

const appPackage = JSON.parse(await readFile(path.join(appRoot, 'package.json'), 'utf8'));
const APP_VERSION = appPackage.version;
const RESOURCE_VERSION = MACOS_BUILD ? APP_VERSION : resolveWindowsResourceVersion(APP_VERSION);
for (const sectionName of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
  if (Object.hasOwn(appPackage[sectionName] || {}, NATIVE_BINDING_PACKAGE)) {
    throw new Error('The protected native binding must arrive through the Kit optional dependency.');
  }
}

const electronPackage = JSON.parse(await readFile(requireFromApp.resolve('electron/package.json'), 'utf8'));
const kitEntry = requireFromApp.resolve('@nimiplatform/kit/shell/electron/main');
const kitRoot = await findPackageRoot(kitEntry, '@nimiplatform/kit');
const kitPackage = JSON.parse(await readFile(path.join(kitRoot, 'package.json'), 'utf8'));
if (!Object.hasOwn(kitPackage.optionalDependencies || {}, NATIVE_BINDING_PACKAGE)) {
  throw new Error('Kit does not declare the current-platform protected native binding as optional.');
}
const requireFromKit = createRequire(path.join(kitRoot, 'package.json'));
const nativeEntry = requireFromKit.resolve(NATIVE_BINDING_PACKAGE);
const nativePackageRoot = await findPackageRoot(nativeEntry, NATIVE_BINDING_PACKAGE);

await rm(outputRoot, { recursive: true, force: true });
const stagingParent = path.join(appRoot, '.nimi', 'local', 'build');
await mkdir(stagingParent, { recursive: true });
const stagingRoot = await realpath(await mkdtemp(path.join(stagingParent, 'electron-')));
const productionSourceRoot = path.join(stagingRoot, 'app');
const packagerTempRoot = path.join(stagingRoot, 'packager');
let packageCompleted = false;

const INVOICESHELF_UPSTREAM_FILES = [
  'artisan',
  'composer.json',
  'composer.lock',
  'version.md',
  'LICENSE',
];

const INVOICESHELF_UPSTREAM_DIRS = [
  'app',
  'bootstrap',
  'config',
  'database',
  'lang',
  'public',
  'resources/views',
  'resources/static',
  'routes',
  'vendor',
];

const WINDOWS_PHP_REQUIRED_EXTS = [
  'fileinfo',
  'gd',
  'intl',
  'mbstring',
  'pdo_sqlite',
  'sqlite3',
  'curl',
  'openssl',
  'zip',
  'exif',
  'sodium',
];

const INVOICESHELF_REQUIRED_PHP_MODULES = [
  'bcmath',
  'ctype',
  'curl',
  'dom',
  'exif',
  'fileinfo',
  'filter',
  'gd',
  'hash',
  'iconv',
  'intl',
  'json',
  'mbstring',
  'openssl',
  'pdo',
  'pdo_sqlite',
  'session',
  'sodium',
  'sqlite3',
  'tokenizer',
  'xml',
  'zip',
  'zlib',
];

const MIN_PHP_VERSION = [8, 4, 1];
const MIN_SQLITE_VERSION = [3, 35, 0];

try {
  const icons = prepareElectronIcons(appRoot, { required: true });
  const mainBundlePath = path.join(appRoot, 'dist-electron/main.js');
  await build({
    entryPoints: [path.join(appRoot, 'src-electron/main.ts')],
    outfile: mainBundlePath,
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    external: ['electron', 'original-fs', 'sharp', 'wlipsync', '@nimiplatform/kit-protected-local-win32-x64', '@nimiplatform/kit-protected-local-darwin-arm64'],
    banner: {
      js: "import { createRequire as __nimiCreateRequire } from 'node:module'; const require = __nimiCreateRequire(import.meta.url);",
    },
    define: { __NIMI_ELECTRON_PRODUCTION__: 'true' },
    logLevel: 'silent',
  });
  await verifyNodeSyntax(mainBundlePath);

  const rendererDist = path.join(appRoot, 'dist', 'renderer');
  const overlayBundlePath = await realpath(path.join(rendererDist, '_nimi', 'nimi-overlay.js'));
  const overlayBundleSource = await readFile(overlayBundlePath, 'utf8');
  if (overlayBundleSource.includes('"shellVersion":"dev"') || overlayBundleSource.includes('shellVersion: "dev"')) {
    throw new Error('Production overlay bundle must not contain development shellVersion "dev". Run scripts/build-overlay.mjs --production.');
  }
  await realpath(path.join(appRoot, 'dist-electron', 'preload.cjs'));

  const composerAutoloadSrc = path.join(appRoot, 'vendor', 'autoload.php');
  if (!existsSync(composerAutoloadSrc)) {
    throw new Error(
      `Upstream InvoiceShelf Composer packages are missing (${composerAutoloadSrc}). Run "pnpm run build:invoiceshelf-runtime" (or "composer install --no-dev") before packaging.`,
    );
  }
  const viteManifestSrc = path.join(appRoot, 'public', 'build', 'manifest.json');
  if (!existsSync(viteManifestSrc)) {
    throw new Error(
      `Upstream InvoiceShelf Vite frontend bundle is missing (${viteManifestSrc}). Run "pnpm run build:invoiceshelf-runtime" (or "pnpm run build:frontend") before packaging.`,
    );
  }

  const preloadCheck = await build({
    entryPoints: [path.join(appRoot, 'src-electron/preload.cts')],
    outfile: path.join(stagingRoot, 'preload-check.cjs'),
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    external: ['electron'],
    metafile: true,
    write: false,
    logLevel: 'silent',
  });
  for (const output of Object.values(preloadCheck.metafile?.outputs || {})) {
    for (const imp of output.imports || []) {
      if (imp.external && imp.path.startsWith('@nimiplatform/')) {
        throw new Error(`Electron preload bundle must not retain external Nimi import: ${imp.path}`);
      }
    }
  }

  await mkdir(path.join(productionSourceRoot, 'dist-electron'), { recursive: true });
  const productionManifest = {
    name: appPackage.name,
    version: APP_VERSION,
    type: 'module',
    main: 'dist-electron/main.js',
    ...(appPackage.license ? { license: appPackage.license } : {}),
    ...(appPackage.author ? { author: appPackage.author } : {}),
  };
  await writeFile(path.join(productionSourceRoot, 'package.json'), `${JSON.stringify(productionManifest, null, 2)}\n`);
  await cp(rendererDist, path.join(productionSourceRoot, 'dist', 'renderer'), { recursive: true, force: false });
  await copyFile(path.join(appRoot, 'LICENSE'), path.join(productionSourceRoot, 'LICENSE'));
  await copyFile(mainBundlePath, path.join(productionSourceRoot, 'dist-electron', 'main.js'));
  await copyFile(path.join(appRoot, 'dist-electron', 'preload.cjs'), path.join(productionSourceRoot, 'dist-electron', 'preload.cjs'));
  await copyFile(icons.png, path.join(productionSourceRoot, 'dist-electron', 'app-icon.png'));
  await copyFile(icons.macPng, path.join(productionSourceRoot, 'dist-electron', 'app-icon-macos.png'));
  await copyFile(icons.ico, path.join(productionSourceRoot, 'dist-electron', 'app-icon.ico'));

  const installedNativePackage = path.join(productionSourceRoot, 'node_modules', ...NATIVE_BINDING_PACKAGE.split('/'));
  const nativeDestination = MACOS_BUILD
    ? path.join(stagingRoot, 'nimi-native', 'protected-local')
    : installedNativePackage;
  await mkdir(path.dirname(nativeDestination), { recursive: true });
  await cp(nativePackageRoot, nativeDestination, { recursive: true, dereference: true, force: false });

  // Stage self-contained upstream InvoiceShelf PHP + Laravel + Vite + SQLite runtime as extraResource
  const runtimeResource = path.join(stagingRoot, 'invoiceshelf-runtime');
  const appResource = path.join(runtimeResource, 'invoiceshelf');
  const phpResource = path.join(runtimeResource, 'php');
  await mkdir(appResource, { recursive: true });
  await mkdir(phpResource, { recursive: true });

  await copyFile(
    path.join(appRoot, 'src-electron', 'invoiceshelf-router.php'),
    path.join(runtimeResource, 'invoiceshelf-router.php'),
  );
  await copyFile(
    path.join(appRoot, 'src-electron', 'invoiceshelf-bootstrap.php'),
    path.join(runtimeResource, 'invoiceshelf-bootstrap.php'),
  );

  for (const file of INVOICESHELF_UPSTREAM_FILES) {
    const srcFile = path.join(appRoot, file);
    if (!existsSync(srcFile)) {
      throw new Error(`Required upstream InvoiceShelf file is missing: ${srcFile}`);
    }
    await copyFile(srcFile, path.join(appResource, file));
  }

  for (const dir of INVOICESHELF_UPSTREAM_DIRS) {
    const srcDir = path.join(appRoot, dir);
    if (!existsSync(srcDir)) {
      throw new Error(`Required upstream InvoiceShelf directory is missing: ${srcDir}`);
    }
    const dstDir = path.join(appResource, dir);
    await mkdir(path.dirname(dstDir), { recursive: true });
    await cp(srcDir, dstDir, {
      recursive: true,
      dereference: true,
      filter: (sourcePath) => {
        const base = path.basename(sourcePath);
        if (base === '.git' || base === '.github' || base === 'Thumbs.db' || base === 'hot') {
          return false;
        }
        return true;
      },
    });
  }

  if (!MACOS_BUILD) {
    const phpSourceDir = resolveWindowsPhpDirectoryForPackaging(appRoot);
    const phpEntries = await readdir(phpSourceDir, { withFileTypes: true });
    for (const entry of phpEntries) {
      if (entry.isFile()) {
        const lower = entry.name.toLowerCase();
        if (lower === 'php.exe' || lower === 'license.txt' || lower.endsWith('.dll')) {
          await copyFile(path.join(phpSourceDir, entry.name), path.join(phpResource, entry.name));
        }
      }
    }
    if (!existsSync(path.join(phpResource, 'php.exe'))) {
      throw new Error(`Staged Windows PHP runtime is missing php.exe (source: ${phpSourceDir}).`);
    }
    if (!existsSync(path.join(phpResource, 'php8.dll')) && !existsSync(path.join(phpResource, 'php8ts.dll'))) {
      throw new Error(`Staged Windows PHP runtime is missing php8.dll / php8ts.dll (source: ${phpSourceDir}).`);
    }
    const phpExtSrc = path.join(phpSourceDir, 'ext');
    if (!existsSync(phpExtSrc)) {
      throw new Error(`Windows PHP extension directory not found at ${phpExtSrc}.`);
    }
    const phpExtDst = path.join(phpResource, 'ext');
    await mkdir(phpExtDst, { recursive: true });
    const missingDlls = [];
    for (const extName of WINDOWS_PHP_REQUIRED_EXTS) {
      const dllName = `php_${extName}.dll`;
      const candidate = path.join(phpExtSrc, dllName);
      if (!existsSync(candidate)) {
        missingDlls.push(dllName);
        continue;
      }
      await copyFile(candidate, path.join(phpExtDst, dllName));
    }
    if (missingDlls.length > 0) {
      throw new Error(`Missing required Windows PHP extension DLL(s) in ${phpExtSrc}: ${missingDlls.join(', ')}`);
    }
    await verifyStagedPhpRuntime(phpResource, stagingRoot, { macos: false, label: 'staged Windows PHP' });
  } else {
    const macPhpSourceDir = resolveMacosPhpDirectoryForPackaging(appRoot);
    await cp(macPhpSourceDir, phpResource, { recursive: true, dereference: true });
    await verifyMacosPhpRelocatable(phpResource);
    await verifyStagedPhpRuntime(phpResource, stagingRoot, { macos: true, label: 'staged macOS PHP' });
  }

  await mkdir(packagerTempRoot, { recursive: true });

  const cachedElectronZipDir = await findCachedElectronZipDir(electronPackage.version, NATIVE_PLATFORM, NATIVE_ARCH);
  const packagePaths = await packager({
    dir: productionSourceRoot,
    icon: MACOS_BUILD ? icons.icns : icons.ico,
    platform: NATIVE_PLATFORM,
    arch: NATIVE_ARCH,
    appBundleId: 'ai.nimi.apps.io.github.nimiplatform.invoiceshelf',
    name: APP_EXECUTABLE_NAME,
    executableName: APP_EXECUTABLE_NAME,
    appVersion: RESOURCE_VERSION,
    buildVersion: RESOURCE_VERSION,
    electronVersion: electronPackage.version,
    ...(cachedElectronZipDir ? { electronZipDir: cachedElectronZipDir } : {}),
    out: outputRoot,
    tmpdir: packagerTempRoot,
    overwrite: false,
    asar: { unpack: '*.{node,dylib,dll}' },
    extraResource: MACOS_BUILD
      ? [path.join(stagingRoot, 'nimi-native'), runtimeResource]
      : [runtimeResource],
    prune: false,
    quiet: true,
    derefSymlinks: true,
    ...(MACOS_BUILD ? {
      osxSign: {
        identity: '-',
        identityValidation: false,
        preAutoEntitlements: false,
        preEmbedProvisioningProfile: false,
        strictVerify: true,
        continueOnError: false,
        optionsForFile: () => ({ entitlements: [], hardenedRuntime: false, timestamp: 'none' }),
      },
    } : {}),
    beforeAsar: [async ({ buildPath }) => {
      const packagedManifestPath = path.join(buildPath, 'package.json');
      const packagedManifest = JSON.parse(await readFile(packagedManifestPath, 'utf8'));
      packagedManifest.version = APP_VERSION;
      await writeFile(packagedManifestPath, `${JSON.stringify(packagedManifest, null, 2)}\n`);
    }],
    win32metadata: {
      ...(appPackage.author ? {} : { CompanyName: APP_PRODUCT_NAME }),
      ProductName: APP_PRODUCT_NAME,
      FileDescription: APP_PRODUCT_NAME,
      InternalName: APP_EXECUTABLE_NAME,
      OriginalFilename: `${APP_EXECUTABLE_NAME}.exe`,
      'requested-execution-level': 'asInvoker',
    },
  });

  if (!Array.isArray(packagePaths) || packagePaths.length !== 1) {
    throw new Error('Electron packager returned an ambiguous production package.');
  }
  const expectedPackageRoot = path.join(outputRoot, `${APP_EXECUTABLE_NAME}-${NATIVE_PLATFORM}-${NATIVE_ARCH}`);
  if (path.resolve(packagePaths[0]).toLowerCase() !== path.resolve(expectedPackageRoot).toLowerCase()) {
    throw new Error('Electron packager returned an unexpected production package path.');
  }
  await realpath(MACOS_BUILD
    ? path.join(expectedPackageRoot, `${APP_EXECUTABLE_NAME}.app`, 'Contents', 'MacOS', APP_EXECUTABLE_NAME)
    : path.join(expectedPackageRoot, `${APP_EXECUTABLE_NAME}.exe`));
  const resourcesRoot = MACOS_BUILD
    ? path.join(expectedPackageRoot, `${APP_EXECUTABLE_NAME}.app`, 'Contents', 'Resources')
    : path.join(expectedPackageRoot, 'resources');
  await assertCleanAppBundle(resourcesRoot, stagingRoot);
  packageCompleted = true;
  process.stdout.write(`[nimi-app] Electron production package: ${expectedPackageRoot}\n`);
} finally {
  const cleanupTasks = [rm(stagingRoot, { recursive: true, force: true })];
  if (!packageCompleted) cleanupTasks.push(rm(outputRoot, { recursive: true, force: true }));
  await Promise.all(cleanupTasks);
}

async function verifyNodeSyntax(scriptPath) {
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--check', scriptPath], { stdio: 'inherit', windowsHide: true });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0) { resolve(); return; }
      reject(new Error(`Node syntax check failed for ${scriptPath} (${signal || `exit ${String(code)}`}).`));
    });
  });
}

async function listAsarPaths(asarPath) {
  const handle = await open(asarPath, 'r');
  try {
    const headerPrefix = Buffer.alloc(16);
    const prefixRead = await handle.read(headerPrefix, 0, 16, 0);
    if (prefixRead.bytesRead !== 16) throw new Error('Invalid app.asar header.');
    const jsonLength = headerPrefix.readUInt32LE(12);
    if (jsonLength === 0 || jsonLength > 64 * 1024 * 1024) throw new Error('Invalid app.asar header length.');
    const jsonBuffer = Buffer.alloc(jsonLength);
    const jsonRead = await handle.read(jsonBuffer, 0, jsonLength, 16);
    if (jsonRead.bytesRead !== jsonLength) throw new Error('Truncated app.asar header.');
    const root = JSON.parse(jsonBuffer.toString('utf8'));
    const entries = [];
    const walk = (node, prefix) => {
      for (const [name, child] of Object.entries(node?.files || {})) {
        const next = prefix ? `${prefix}/${name}` : name;
        if (child && typeof child === 'object' && child.files) walk(child, next);
        else entries.push(next);
      }
    };
    walk(root, '');
    return entries;
  } finally {
    await handle.close();
  }
}

async function listTreePaths(rootDir, prefix = '') {
  let items;
  try {
    items = await readdir(rootDir, { withFileTypes: true });
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
  const paths = [];
  for (const item of items) {
    const rel = prefix ? `${prefix}/${item.name}` : item.name;
    if (item.isDirectory()) paths.push(...(await listTreePaths(path.join(rootDir, item.name), rel)));
    else paths.push(rel);
  }
  return paths;
}

async function execCapture(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      ...options,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      resolve({ code, signal, stdout, stderr });
    });
  });
}

function compareSemverTuple(actualVersion, minTuple) {
  const parts = actualVersion.split(/[^0-9]+/u).filter(Boolean).map((p) => Number.parseInt(p, 10));
  for (let i = 0; i < minTuple.length; i += 1) {
    const a = parts[i] ?? 0;
    const b = minTuple[i] ?? 0;
    if (a > b) return 1;
    if (a < b) return -1;
  }
  return 0;
}

function escapeIniPath(value) {
  return value.replace(/\\/gu, '/').replace(/"/gu, '\\"');
}

async function verifyMacosPhpRelocatable(phpResourceDir) {
  const phpBin = findMacosPhpExecutable(phpResourceDir);
  if (!phpBin) {
    throw new Error(`Staged macOS PHP runtime in ${phpResourceDir} is missing php or bin/php.`);
  }
  const treePaths = await listTreePaths(phpResourceDir);
  const machTargets = [
    phpBin,
    ...treePaths
      .filter((rel) => rel.endsWith('.dylib') || rel.endsWith('.so'))
      .map((rel) => path.join(phpResourceDir, rel)),
  ];
  const allowedPrefixes = ['/usr/lib/', '/System/Library/', '@rpath/', '@loader_path/', '@executable_path/'];
  for (const target of machTargets) {
    const res = await execCapture('otool', ['-L', target]);
    if (res.code !== 0) {
      throw new Error(`otool -L failed for ${target}: ${res.stderr.trim() || `exit ${String(res.code)}`}`);
    }
    const lines = res.stdout.split(/\r?\n/u).slice(1);
    for (const rawLine of lines) {
      const dep = rawLine.trim().split(/\s+/u)[0];
      if (!dep) continue;
      if (path.resolve(dep) === path.resolve(target)) continue;
      if (!allowedPrefixes.some((prefix) => dep.startsWith(prefix))) {
        throw new Error(
          `Non-relocatable macOS library dependency in ${target}: ${dep}. Bundle a static or @loader_path/@rpath-rewritten PHP arm64 build.`,
        );
      }
    }
  }
}

async function verifyStagedPhpRuntime(phpResourceDir, tempRoot, { macos, label }) {
  const phpBin = macos
    ? findMacosPhpExecutable(phpResourceDir)
    : path.join(phpResourceDir, 'php.exe');
  if (!phpBin || !existsSync(phpBin)) {
    throw new Error(`Cannot probe ${label}: PHP executable missing under ${phpResourceDir}.`);
  }

  const probeIniPath = path.join(tempRoot, `probe-${macos ? 'macos' : 'win32'}-${Date.now()}.ini`);
  const iniLines = [
    '[PHP]',
    'engine = On',
    'display_startup_errors = On',
    'error_reporting = E_ALL',
    'date.timezone = "UTC"',
  ];

  if (!macos) {
    const extDir = path.join(phpResourceDir, 'ext');
    iniLines.push(`extension_dir = "${escapeIniPath(extDir)}"`);
    for (const extName of WINDOWS_PHP_REQUIRED_EXTS) {
      iniLines.push(`extension=${extName}`);
    }
  } else {
    const extDir = [path.join(phpResourceDir, 'ext'), path.join(path.dirname(phpBin), 'ext')]
      .find((dir) => existsSync(dir));
    if (extDir) {
      const sharedExts = WINDOWS_PHP_REQUIRED_EXTS.filter((ext) => existsSync(path.join(extDir, `${ext}.so`)));
      if (sharedExts.length > 0) {
        iniLines.push(`extension_dir = "${escapeIniPath(extDir)}"`);
        for (const ext of sharedExts) {
          iniLines.push(`extension=${ext}.so`);
        }
      }
    }
  }

  await writeFile(probeIniPath, `${iniLines.join('\n')}\n`, 'utf8');

  const systemRoot = process.env.SYSTEMROOT || 'C:\\Windows';
  const probeEnv = macos
    ? {
        PATH: `${path.dirname(phpBin)}:/usr/bin:/bin`,
        PHP_INI_SCAN_DIR: '',
      }
    : {
        SYSTEMROOT: systemRoot,
        TEMP: process.env.TEMP,
        TMP: process.env.TMP,
        PATH: `${phpResourceDir};${path.join(systemRoot, 'System32')};${systemRoot}`,
        PHP_INI_SCAN_DIR: '',
      };

  const modulesRes = await execCapture(phpBin, ['-n', '-c', probeIniPath, '-m'], { env: probeEnv });
  if (modulesRes.code !== 0) {
    throw new Error(
      `Post-stage PHP module probe failed for ${label} (${modulesRes.signal || `exit ${String(modulesRes.code)}`}): ${modulesRes.stderr.trim() || modulesRes.stdout.trim()}`,
    );
  }
  const combinedWarnings = `${modulesRes.stderr}\n${modulesRes.stdout}`;
  if (/PHP Startup:|Unable to load dynamic library|PHP Warning:/iu.test(combinedWarnings)) {
    throw new Error(`Post-stage PHP module probe reported startup warnings for ${label}:\n${combinedWarnings.trim()}`);
  }

  const loadedModules = new Set(
    modulesRes.stdout
      .split(/\r?\n/u)
      .map((line) => line.trim().toLowerCase())
      .filter((line) => line.length > 0 && !line.startsWith('[')),
  );

  const requiredModules = macos
    ? INVOICESHELF_REQUIRED_PHP_MODULES
    : [...new Set([...INVOICESHELF_REQUIRED_PHP_MODULES, ...WINDOWS_PHP_REQUIRED_EXTS])];
  const missingModules = requiredModules.filter((mod) => !loadedModules.has(mod));
  if (missingModules.length > 0) {
    throw new Error(
      `Post-stage PHP module probe for ${label} is missing required module(s): ${missingModules.join(', ')}`,
    );
  }

  const versionRes = await execCapture(
    phpBin,
    ['-n', '-c', probeIniPath, '-r', "echo PHP_VERSION . '|' . (new PDO('sqlite::memory:'))->query('select sqlite_version()')->fetchColumn();"],
    { env: probeEnv },
  );
  if (versionRes.code !== 0) {
    throw new Error(
      `Post-stage PHP version/SQLite probe failed for ${label}: ${versionRes.stderr.trim() || versionRes.stdout.trim()}`,
    );
  }
  const [phpVersion = '', sqliteVersion = ''] = versionRes.stdout.trim().split('|');
  if (compareSemverTuple(phpVersion, MIN_PHP_VERSION) < 0) {
    throw new Error(`${label} version ${phpVersion} is below required PHP ${MIN_PHP_VERSION.join('.')}.`);
  }
  if (compareSemverTuple(sqliteVersion, MIN_SQLITE_VERSION) < 0) {
    throw new Error(`${label} SQLite version ${sqliteVersion} is below required SQLite ${MIN_SQLITE_VERSION.join('.')}.`);
  }
  process.stdout.write(
    `[nimi-app] Verified ${label}: PHP ${phpVersion}, SQLite ${sqliteVersion}, ${requiredModules.length}/${requiredModules.length} required modules loaded.\n`,
  );
}

async function assertCleanAppBundle(resourcesRoot, tempRoot) {
  const asarPaths = await listAsarPaths(path.join(resourcesRoot, 'app.asar'));
  const unpackedPaths = await listTreePaths(path.join(resourcesRoot, 'app.asar.unpacked'));
  const allPaths = [...asarPaths, ...unpackedPaths];
  const forbiddenPatterns = [
    /(?:^|\/)@electron-internal(?:\/|$)/,
    /(?:^|\/)node_modules\/typescript(?:\/|$)/,
    /(?:^|\/)@img\/sharp-/,
    ...(MACOS_BUILD
      ? [/\.dll$/i, /(?:^|\/)kit-protected-local-win32-x64(?:\/|$)/, /win32-x64.*\.node$/i, /linux-.*\.node$/i]
      : [/\.dylib$/i, /(?:^|\/)kit-protected-local-darwin-arm64(?:\/|$)/, /darwin-arm64.*\.node$/i, /linux-.*\.node$/i]),
  ];
  for (const entryPath of allPaths) {
    for (const pattern of forbiddenPatterns) {
      if (pattern.test(entryPath)) {
        throw new Error(`Unexpected contaminated payload entry in Electron bundle: ${entryPath}`);
      }
    }
  }

  if (!MACOS_BUILD) {
    const hasUnpackedNativeBinding = unpackedPaths.some(
      (entryPath) => entryPath.includes('kit-protected-local-win32-x64') && entryPath.toLowerCase().endsWith('.node'),
    );
    if (!hasUnpackedNativeBinding) {
      throw new Error('Windows Electron package is missing unpacked @nimiplatform/kit-protected-local-win32-x64 .node binding.');
    }
  }

  const packagedRuntime = path.join(resourcesRoot, 'invoiceshelf-runtime');
  for (const requiredRel of [
    'invoiceshelf-router.php',
    'invoiceshelf-bootstrap.php',
    path.join('invoiceshelf', 'vendor', 'autoload.php'),
    path.join('invoiceshelf', 'public', 'build', 'manifest.json'),
  ]) {
    const full = path.join(packagedRuntime, requiredRel);
    if (!existsSync(full)) {
      throw new Error(`Packaged InvoiceShelf bundle is missing required runtime asset: ${full}`);
    }
  }
  await verifyStagedPhpRuntime(path.join(packagedRuntime, 'php'), tempRoot, {
    macos: MACOS_BUILD,
    label: `packaged ${MACOS_BUILD ? 'macOS' : 'Windows'} PHP`,
  });
}

async function findCachedElectronZipDir(version, platform, arch) {
  if (process.env.ELECTRON_ZIP_DIR) {
    return process.env.ELECTRON_ZIP_DIR;
  }
  const zipName = `electron-v${version}-${platform}-${arch}.zip`;
  const cacheRoot = process.platform === 'win32'
    ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'electron', 'Cache')
    : process.platform === 'darwin'
      ? path.join(process.env.HOME || '', 'Library', 'Caches', 'electron')
      : path.join(process.env.XDG_CACHE_HOME || path.join(process.env.HOME || '', '.cache'), 'electron');
  let entries;
  try {
    entries = await readdir(cacheRoot, { withFileTypes: true });
  } catch {
    return undefined;
  }
  for (const entry of entries) {
    if (entry.isFile() && entry.name === zipName) {
      return cacheRoot;
    }
    if (entry.isDirectory()) {
      const candidateDir = path.join(cacheRoot, entry.name);
      try {
        await realpath(path.join(candidateDir, zipName));
        return candidateDir;
      } catch {
        // Continue searching cache buckets.
      }
    }
  }
  return undefined;
}

async function findPackageRoot(entry, expectedName) {
  let current = path.dirname(await realpath(entry));
  for (;;) {
    const manifestPath = path.join(current, 'package.json');
    try {
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
      if (manifest.name === expectedName) return current;
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
    const parent = path.dirname(current);
    if (parent === current) throw new Error(`Unable to locate installed package ${expectedName}.`);
    current = parent;
  }
}
