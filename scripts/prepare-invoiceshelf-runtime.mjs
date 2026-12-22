import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const WINDOWS_PHP_EXTENSIONS = [
  'openssl',
  'mbstring',
  'zip',
  'curl',
  'fileinfo',
  'gd',
  'intl',
  'pdo_sqlite',
  'sqlite3',
  'exif',
  'sodium',
];

function escapeIniValue(value) {
  return value.replace(/\\/gu, '/').replace(/"/gu, '\\"');
}

export function resolvePhpBin() {
  if (process.env.INVOICESHELF_PHP_BIN?.trim()) {
    const explicitBin = process.env.INVOICESHELF_PHP_BIN.trim();
    if (!existsSync(explicitBin)) {
      throw new Error(`INVOICESHELF_PHP_BIN points to a missing PHP binary: ${explicitBin}`);
    }
    return explicitBin;
  }
  const exeName = process.platform === 'win32' ? 'php.exe' : 'php';
  const localCandidates = process.platform === 'win32'
    ? [path.join(appRoot, '.nimi', 'local', 'php', 'php.exe')]
    : [
        path.join(appRoot, '.nimi', 'local', 'php-darwin-arm64', 'php'),
        path.join(appRoot, '.nimi', 'local', 'php-darwin-arm64', 'bin', 'php'),
        path.join(appRoot, '.nimi', 'local', 'php', 'php'),
        path.join(appRoot, '.nimi', 'local', 'php', 'bin', 'php'),
      ];
  for (const candidate of localCandidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const wingetRoot = path.join(localAppData, 'Microsoft', 'WinGet', 'Packages');
    if (existsSync(wingetRoot)) {
      const dirs = readdirSync(wingetRoot, { withFileTypes: true })
        .filter((d) => d.isDirectory() && d.name.startsWith('PHP.PHP.'))
        .map((d) => d.name)
        .sort((a, b) => (a.includes('8.5') ? 0 : 1) - (b.includes('8.5') ? 0 : 1) || b.localeCompare(a));
      for (const dir of dirs) {
        const candidate = path.join(wingetRoot, dir, 'php.exe');
        if (existsSync(candidate)) {
          return candidate;
        }
      }
    }
  } else {
    for (const candidate of ['/opt/homebrew/bin/php', '/usr/local/bin/php', '/usr/bin/php']) {
      if (existsSync(candidate)) {
        return candidate;
      }
    }
  }
  return exeName;
}

function hasSystemComposer() {
  const composerCmd = process.platform === 'win32' ? 'composer.bat' : 'composer';
  const probe = spawnSync(composerCmd, ['--version'], { stdio: 'ignore', windowsHide: true });
  return probe.status === 0 ? composerCmd : null;
}

async function ensureComposerPhpIni(phpBin) {
  const localDir = path.join(appRoot, '.local');
  await mkdir(localDir, { recursive: true });
  const iniPath = path.join(localDir, 'composer-php.ini');
  const phpDir = path.dirname(phpBin);
  const isWindowsPhp = process.platform === 'win32' || phpBin.toLowerCase().endsWith('.exe');
  const lines = [
    '[PHP]',
    'memory_limit = 512M',
    'error_reporting = E_ALL & ~E_DEPRECATED',
    'date.timezone = "UTC"',
  ];
  if (isWindowsPhp) {
    const phpExtDir = path.join(phpDir, 'ext');
    if (existsSync(phpExtDir)) {
      lines.push(`extension_dir = "${escapeIniValue(phpExtDir)}"`);
      for (const ext of WINDOWS_PHP_EXTENSIONS) {
        if (existsSync(path.join(phpExtDir, `php_${ext}.dll`))) {
          lines.push(`extension=${ext}`);
        }
      }
    }
  } else {
    const phpExtDir = [path.join(phpDir, 'ext'), path.join(phpDir, '..', 'ext')].find((dir) => existsSync(dir));
    if (phpExtDir) {
      const sharedExts = WINDOWS_PHP_EXTENSIONS.filter((ext) => existsSync(path.join(phpExtDir, `${ext}.so`)));
      if (sharedExts.length > 0) {
        lines.push(`extension_dir = "${escapeIniValue(phpExtDir)}"`);
        for (const ext of sharedExts) {
          lines.push(`extension=${ext}.so`);
        }
      }
    }
  }
  await writeFile(iniPath, `${lines.join('\n')}\n`, 'utf8');
  return iniPath;
}

function buildPhpToolEnv(phpBin, extra = {}) {
  const phpDir = path.dirname(phpBin);
  const basePath = process.env.PATH ?? '';
  const pathValue = phpDir && phpDir !== '.'
    ? (basePath ? `${phpDir}${path.delimiter}${basePath}` : phpDir)
    : basePath;
  return {
    ...process.env,
    PATH: pathValue,
    PHP_INI_SCAN_DIR: '',
    ...extra,
  };
}

const autoloadPath = path.join(appRoot, 'vendor', 'autoload.php');
if (!existsSync(autoloadPath)) {
  const phpBin = resolvePhpBin();
  const phpCheck = spawnSync(phpBin, ['-v'], { stdio: 'ignore', windowsHide: true });
  if (phpCheck.status !== 0) {
    throw new Error(
      `PHP 8.4+ is required to prepare InvoiceShelf Composer packages (${autoloadPath}), but "${phpBin}" could not be executed. `
      + 'Install PHP 8.5 (or 8.4.1+) or set INVOICESHELF_PHP_BIN, or run "composer install --no-dev" beforehand.',
    );
  }
  const phpIniPath = await ensureComposerPhpIni(phpBin);
  const phpEnv = buildPhpToolEnv(phpBin, { COMPOSER_ALLOW_SUPERUSER: '1' });

  const systemComposer = hasSystemComposer();
  const explicitComposerPhar = process.env.INVOICESHELF_COMPOSER_PHAR?.trim();
  if (explicitComposerPhar && !existsSync(explicitComposerPhar)) {
    throw new Error(`INVOICESHELF_COMPOSER_PHAR points to a missing file: ${explicitComposerPhar}`);
  }

  if (systemComposer && !explicitComposerPhar) {
    process.stdout.write('[invoiceshelf] Installing upstream InvoiceShelf Composer packages via system Composer...\n');
    const composerRes = spawnSync(
      systemComposer,
      [
        'install',
        '--no-dev',
        '--no-interaction',
        '--no-progress',
        '--no-scripts',
        '--ignore-platform-reqs',
      ],
      {
        cwd: appRoot,
        stdio: 'inherit',
        windowsHide: true,
        env: phpEnv,
      },
    );
    if (composerRes.status !== 0) {
      throw composerRes.error || new Error(`Composer install failed with exit code ${String(composerRes.status)}`);
    }
  } else {
    const composerPhar = explicitComposerPhar || path.join(appRoot, '.local', 'composer.phar');
    if (!existsSync(composerPhar)) {
      await mkdir(path.dirname(composerPhar), { recursive: true });
      process.stdout.write('[invoiceshelf] Downloading composer.phar...\n');
      let resp;
      try {
        resp = await fetch('https://getcomposer.org/download/latest-stable/composer.phar');
      } catch (error) {
        throw new Error(
          `InvoiceShelf Composer packages are missing (${autoloadPath}) and composer.phar could not be downloaded (${error instanceof Error ? error.message : String(error)}). `
          + 'Install Composer or provide INVOICESHELF_COMPOSER_PHAR / .local/composer.phar (or run "composer install --no-dev") and re-run "pnpm run build:invoiceshelf-runtime".',
        );
      }
      if (!resp.ok) {
        throw new Error(
          `InvoiceShelf Composer packages are missing (${autoloadPath}) and downloading composer.phar failed (HTTP ${resp.status}). `
          + 'Install Composer or provide INVOICESHELF_COMPOSER_PHAR / .local/composer.phar and re-run "pnpm run build:invoiceshelf-runtime".',
        );
      }
      await writeFile(composerPhar, Buffer.from(await resp.arrayBuffer()));
    }

    process.stdout.write(`[invoiceshelf] Installing upstream InvoiceShelf Composer packages via ${phpBin}...\n`);
    const composerRes = spawnSync(
      phpBin,
      [
        '-n',
        '-c',
        phpIniPath,
        composerPhar,
        'install',
        '--no-dev',
        '--no-interaction',
        '--no-progress',
        '--no-scripts',
        '--ignore-platform-reqs',
      ],
      {
        cwd: appRoot,
        stdio: 'inherit',
        windowsHide: true,
        env: phpEnv,
      },
    );
    if (composerRes.status !== 0) {
      throw composerRes.error || new Error(`Composer install failed with exit code ${String(composerRes.status)}`);
    }
  }

  if (!existsSync(autoloadPath)) {
    throw new Error(`Composer completed but ${autoloadPath} is still missing.`);
  }

  process.stdout.write('[invoiceshelf] Running Laravel package:discover...\n');
  const discoverRes = spawnSync(
    phpBin,
    ['-n', '-c', phpIniPath, 'artisan', 'package:discover', '--ansi'],
    {
      cwd: appRoot,
      stdio: 'inherit',
      windowsHide: true,
      env: phpEnv,
    },
  );
  if (discoverRes.status !== 0) {
    throw discoverRes.error || new Error(`artisan package:discover failed with exit code ${String(discoverRes.status)}`);
  }
}

const viteManifestPath = path.join(appRoot, 'public', 'build', 'manifest.json');
if (!existsSync(viteManifestPath)) {
  const viteCliPath = path.join(appRoot, 'node_modules', 'vite', 'bin', 'vite.js');
  if (!existsSync(viteCliPath)) {
    throw new Error(`Vite CLI not found at ${viteCliPath}. Run pnpm install first.`);
  }
  process.stdout.write('[invoiceshelf] Building real upstream InvoiceShelf Vue/Vite frontend (public/build/)...\n');
  const viteRes = spawnSync(process.execPath, [viteCliPath, 'build'], {
    cwd: appRoot,
    stdio: 'inherit',
    windowsHide: true,
  });
  if (viteRes.status !== 0) {
    throw viteRes.error || new Error(`Upstream InvoiceShelf Vite build failed with exit code ${String(viteRes.status)}`);
  }
  if (!existsSync(viteManifestPath)) {
    throw new Error(`Upstream Vite build finished without generating ${viteManifestPath}.`);
  }
}

process.stdout.write('[invoiceshelf] Upstream InvoiceShelf PHP + Composer + Vue/Vite runtime verified.\n');
