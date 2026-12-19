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
  if (process.env.INVOICESHELF_PHP_BIN && existsSync(process.env.INVOICESHELF_PHP_BIN)) {
    return process.env.INVOICESHELF_PHP_BIN;
  }
  const exeName = process.platform === 'win32' ? 'php.exe' : 'php';
  const localBundled = path.join(appRoot, '.nimi', 'local', 'php', exeName);
  if (existsSync(localBundled)) {
    return localBundled;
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

async function ensureComposerPhpIni(phpBin) {
  const localDir = path.join(appRoot, '.local');
  await mkdir(localDir, { recursive: true });
  const iniPath = path.join(localDir, 'composer-php.ini');
  const phpExtDir = path.join(path.dirname(phpBin), 'ext');
  const lines = [
    '[PHP]',
    'memory_limit = 512M',
    'error_reporting = E_ALL & ~E_DEPRECATED',
    'date.timezone = "UTC"',
  ];
  if (existsSync(phpExtDir)) {
    lines.push(`extension_dir = "${escapeIniValue(phpExtDir)}"`);
    for (const ext of WINDOWS_PHP_EXTENSIONS) {
      if (existsSync(path.join(phpExtDir, `php_${ext}.dll`))) {
        lines.push(`extension=${ext}`);
      }
    }
  }
  await writeFile(iniPath, `${lines.join('\n')}\n`, 'utf8');
  return iniPath;
}

const autoloadPath = path.join(appRoot, 'vendor', 'autoload.php');
if (!existsSync(autoloadPath)) {
  const phpBin = resolvePhpBin();
  const phpIniPath = await ensureComposerPhpIni(phpBin);
  const composerPhar = path.join(appRoot, '.local', 'composer.phar');
  if (!existsSync(composerPhar)) {
    await mkdir(path.dirname(composerPhar), { recursive: true });
    process.stdout.write('[invoiceshelf] Downloading composer.phar...\n');
    const resp = await fetch('https://getcomposer.org/download/latest-stable/composer.phar');
    if (!resp.ok) {
      throw new Error(`Failed to download composer.phar (HTTP ${resp.status})`);
    }
    await writeFile(composerPhar, Buffer.from(await resp.arrayBuffer()));
  }

  process.stdout.write(`[invoiceshelf] Installing upstream InvoiceShelf Composer packages via ${phpBin}...\n`);
  const composerRes = spawnSync(
    phpBin,
    [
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
      env: {
        ...process.env,
        COMPOSER_ALLOW_SUPERUSER: '1',
      },
    },
  );
  if (composerRes.status !== 0) {
    throw composerRes.error || new Error(`Composer install failed with exit code ${String(composerRes.status)}`);
  }

  process.stdout.write('[invoiceshelf] Running Laravel package:discover...\n');
  const discoverRes = spawnSync(
    phpBin,
    ['-c', phpIniPath, 'artisan', 'package:discover', '--ansi'],
    {
      cwd: appRoot,
      stdio: 'inherit',
      windowsHide: true,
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

process.stdout.write('[invoiceshelf] Upstream InvoiceShelf PHP 8.5 + Composer + Vue/Vite runtime verified.\n');
