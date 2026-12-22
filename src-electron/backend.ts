import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

export interface InvoiceShelfSystemInfo {
  readonly invoiceshelf_version: string;
  readonly php_version: string;
  readonly sqlite_version: string;
  readonly user_count: number;
  readonly customer_count: number;
  readonly invoice_count: number;
  readonly payment_count: number;
}

export interface InvoiceShelfBootstrapInfo {
  readonly ok: boolean;
  readonly invoiceshelf_version: string;
  readonly php_version: string;
  readonly sqlite_version: string;
  readonly user_count: number;
  readonly company_id: number;
  readonly company_name: string;
}

export interface InvoiceShelfBackendOptions {
  readonly appRoot: string;
  readonly userDataDir: string;
  readonly packaged: boolean;
  readonly rendererOrigin?: string;
  readonly phpBin?: string;
  readonly injectNimiOverlay?: boolean;
  readonly autoSetupLocalUser?: boolean;
  readonly autoLoginLocalUser?: boolean;
}

export interface InvoiceShelfReadyState {
  readonly port: number;
  readonly pid: number;
  readonly dataDir: string;
  readonly dbPath: string;
  readonly envPath: string;
  readonly companyId: number;
  readonly systemInfo: InvoiceShelfSystemInfo;
}

const FORWARDED_REQUEST_HEADERS = [
  'content-type',
  'accept',
  'accept-language',
  'cookie',
  'range',
  'if-none-match',
  'if-modified-since',
  'x-requested-with',
  'x-csrf-token',
  'x-xsrf-token',
  'authorization',
  'company',
  'origin',
  'referer',
] as const;

export const REQUIRED_WINDOWS_EXTENSIONS = [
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
] as const;

const PROTECTED_STATIC_PREFIXES = [
  '/app/',
  '/bootstrap/',
  '/config/',
  '/database/',
  '/resources/',
  '/routes/',
  '/storage/logs/',
  '/storage/framework/',
  '/vendor/',
  '/tests/',
  '/src-electron/',
  '/src-nimi/',
] as const;

const BLOCKED_STATIC_EXTENSIONS = new Set([
  '.php',
  '.phtml',
  '.phar',
  '.php5',
  '.php7',
  '.php8',
  '.inc',
  '.htaccess',
  '.htpasswd',
  '.ini',
  '.db',
  '.db-wal',
  '.db-shm',
  '.db-journal',
  '.sqlite',
  '.sqlite3',
  '.sql',
  '.log',
  '.env',
  '.sh',
  '.bat',
  '.cmd',
  '.exe',
  '.dll',
]);

export function isInvoiceShelfInternalApiPath(pathname: string): boolean {
  return pathname.startsWith('/_nimi/api/');
}

export function isInvoiceShelfApiPath(pathname: string): boolean {
  return pathname.startsWith('/api/') || pathname.startsWith('/_nimi/api/');
}

function isPathWithinDir(targetPath: string, baseDir: string): boolean {
  const prefix = baseDir.endsWith(path.sep) ? baseDir : `${baseDir}${path.sep}`;
  return process.platform === 'win32'
    ? targetPath.toLowerCase().startsWith(prefix.toLowerCase())
    : targetPath.startsWith(prefix);
}

export function hasUnsafeRawRequestPath(urlPathname: string): boolean {
  if (!urlPathname || urlPathname.includes('\0') || urlPathname.includes('\\')) {
    return true;
  }
  const rawLower = urlPathname.toLowerCase();
  if (rawLower.includes('%5c') || rawLower.includes('%00')) {
    return true;
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPathname);
  } catch {
    return true;
  }
  if (!decoded.startsWith('/') || decoded.includes('\0') || decoded.includes('\\') || decoded.includes(':')) {
    return true;
  }
  return decoded.split('/').some((segment) => segment === '..');
}

export function isInvoiceShelfBlockedStaticPath(pathname: string): boolean {
  if (!pathname || !pathname.startsWith('/') || pathname.includes('\0') || pathname.includes('\\') || pathname.includes(':')) {
    return true;
  }
  const segments = pathname.split('/');
  for (let i = 1; i < segments.length; i += 1) {
    const seg = segments[i] ?? '';
    if (seg === '.' || seg === '..' || seg.startsWith('.') || seg.endsWith('.') || seg.endsWith(' ')) {
      return true;
    }
  }
  const lower = pathname.toLowerCase();
  const trimmedLower = lower.replace(/[. \t]+$/u, '');
  for (const prefix of PROTECTED_STATIC_PREFIXES) {
    if (lower.startsWith(prefix) || trimmedLower === prefix.slice(0, -1)) {
      return true;
    }
  }
  if (
    trimmedLower === '/.env'
    || trimmedLower === '/.env.example'
    || trimmedLower === '/artisan'
    || trimmedLower === '/composer.json'
    || trimmedLower === '/composer.lock'
    || trimmedLower === '/php.ini'
    || trimmedLower === '/php-errors.log'
    || trimmedLower === '/.htaccess'
    || trimmedLower === '/.htpasswd'
    || trimmedLower === '/web.config'
  ) {
    return true;
  }
  const ext = path.posix.extname(trimmedLower);
  return BLOCKED_STATIC_EXTENSIONS.has(ext);
}

export function resolveStaticFileInside(baseDir: string, urlPathname: string): string | null {
  if (!urlPathname.startsWith('/') || urlPathname === '/' || hasUnsafeRawRequestPath(urlPathname)) {
    return null;
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPathname);
  } catch {
    return null;
  }
  const segments = decoded.slice(1).split('/');
  if (segments.length === 0) {
    return null;
  }
  for (const segment of segments) {
    if (
      !segment
      || segment === '.'
      || segment === '..'
      || segment.startsWith('.')
      || segment.endsWith('.')
      || segment.endsWith(' ')
    ) {
      return null;
    }
  }

  let realBase: string;
  try {
    realBase = realpathSync(baseDir);
  } catch {
    return null;
  }

  const candidate = path.join(realBase, ...segments);
  let realCandidate: string;
  try {
    realCandidate = realpathSync(candidate);
  } catch {
    return null;
  }

  if (!isPathWithinDir(realCandidate, realBase)) {
    return null;
  }
  const relative = path.relative(realBase, realCandidate);
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    return null;
  }

  const relPosix = `/${relative.split(path.sep).join('/')}`;
  if (isInvoiceShelfBlockedStaticPath(relPosix)) {
    return null;
  }

  const baseName = path.basename(realCandidate);
  const ext = path.extname(realCandidate).toLowerCase();
  if (baseName.startsWith('.') || BLOCKED_STATIC_EXTENSIONS.has(ext)) {
    return null;
  }

  try {
    return statSync(realCandidate).isFile() ? realCandidate : null;
  } catch {
    return null;
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;')
    .replace(/'/gu, '&#39;');
}

export function renderBackendErrorPageHtml(details: {
  readonly title?: string;
  readonly message: string;
  readonly logPath?: string;
  readonly retryPath?: string;
}): string {
  const title = details.title?.trim() || 'InvoiceShelf local service could not start';
  const message = details.message.trim() || 'InvoiceShelf local PHP + Laravel + SQLite service is currently unavailable.';
  const retryPath = details.retryPath?.trim() || '/_nimi/retry-backend';
  const logBlock = details.logPath
    ? `<p class="meta">PHP error log: <code>${escapeHtml(details.logPath)}</code></p>`
    : '';

  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(title)} — InvoiceShelf</title>`,
    '<style>',
    ':root { color-scheme: light dark; font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }',
    'body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px; background: #f8fafc; color: #0f172a; }',
    '.card { width: min(640px, 100%); background: #ffffff; border: 1px solid #cbd5e1; border-radius: 12px; padding: 24px 28px; box-shadow: 0 12px 32px rgba(15, 23, 42, 0.08); }',
    'h1 { margin: 0 0 12px; font-size: 20px; line-height: 1.3; }',
    'p { margin: 0 0 12px; line-height: 1.5; font-size: 14px; }',
    'pre { margin: 0 0 16px; padding: 12px; border-radius: 8px; background: #fef2f2; color: #991b1b; border: 1px solid #fecaca; white-space: pre-wrap; word-break: break-word; font-size: 13px; }',
    '.meta { color: #475569; font-size: 13px; }',
    'code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12.5px; }',
    '.actions { display: flex; gap: 10px; margin-top: 16px; }',
    'button { border: 0; border-radius: 8px; padding: 9px 16px; font-size: 14px; font-weight: 600; background: #4c3cd6; color: #ffffff; cursor: pointer; }',
    'button:hover { background: #3d2ec4; }',
    '@media (prefers-color-scheme: dark) {',
    '  body { background: #0f172a; color: #f1f5f9; }',
    '  .card { background: #1e293b; border-color: #334155; }',
    '  pre { background: #450a0a; color: #fecaca; border-color: #7f1d1d; }',
    '  .meta { color: #94a3b8; }',
    '}',
    '</style>',
    '</head>',
    '<body>',
    '<main class="card" role="alert">',
    `<h1>${escapeHtml(title)}</h1>`,
    '<p>InvoiceShelf could not start its local embedded PHP + Laravel + SQLite service. Your existing local billing database (<code>database.sqlite</code>) has not been modified or removed.</p>',
    `<pre>${escapeHtml(message)}</pre>`,
    logBlock,
    '<p class="meta">Check that the bundled PHP runtime, required extensions, and Composer vendor packages are intact, or retry starting the local service below.</p>',
    `<form class="actions" method="post" action="${escapeHtml(retryPath)}">`,
    '<button type="submit">Retry Startup</button>',
    '</form>',
    '</main>',
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

function escapeIniValue(value: string): string {
  return value.replace(/\\/gu, '/').replace(/"/gu, '\\"');
}

function toPosixPath(value: string): string {
  return value.replace(/\\/gu, '/');
}

export function resolvePhpBinaryPath(
  appRoot: string,
  packaged: boolean,
  explicitBin?: string,
  resourcesPath = process.resourcesPath,
): string {
  if (explicitBin !== undefined) {
    const trimmed = explicitBin.trim();
    if (!trimmed || !existsSync(trimmed)) {
      throw new Error(`Configured InvoiceShelf PHP binary was not found at ${trimmed || '(empty path)'}.`);
    }
    return trimmed;
  }
  const envBin = process.env.INVOICESHELF_PHP_BIN?.trim();
  if (envBin) {
    if (!existsSync(envBin)) {
      throw new Error(`INVOICESHELF_PHP_BIN points to a missing PHP binary: ${envBin}.`);
    }
    return envBin;
  }

  const exeName = process.platform === 'win32' ? 'php.exe' : 'php';
  if (packaged) {
    const bundledRoot = path.join(resourcesPath, 'invoiceshelf-runtime', 'php');
    const bundledCandidates = process.platform === 'win32'
      ? [path.join(bundledRoot, 'php.exe')]
      : [path.join(bundledRoot, 'php'), path.join(bundledRoot, 'bin', 'php')];
    for (const candidate of bundledCandidates) {
      if (existsSync(candidate)) {
        return candidate;
      }
    }
    throw new Error(
      `Bundled InvoiceShelf PHP runtime was not found at ${bundledCandidates[0]}. Reinstall InvoiceShelf or rebuild this target with a self-contained PHP runtime.`,
    );
  }

  const localCandidates = process.platform === 'win32'
    ? [path.join(appRoot, '.nimi', 'local', 'php', 'php.exe')]
    : [
        path.join(appRoot, '.nimi', 'local', 'php-darwin-arm64', 'php'),
        path.join(appRoot, '.nimi', 'local', 'php-darwin-arm64', 'bin', 'php'),
        path.join(appRoot, '.nimi', 'local', 'php', 'php'),
        path.join(appRoot, '.nimi', 'local', 'php', 'bin', 'php'),
      ];
  for (const localBundled of localCandidates) {
    if (existsSync(localBundled)) {
      return localBundled;
    }
  }

  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    if (localAppData) {
      const wingetRoot = path.join(localAppData, 'Microsoft', 'WinGet', 'Packages');
      if (existsSync(wingetRoot)) {
        try {
          const entries = readdirSync(wingetRoot, { withFileTypes: true })
            .filter((entry) => entry.isDirectory() && entry.name.startsWith('PHP.PHP.'))
            .map((entry) => entry.name)
            .sort((a, b) => {
              const a85 = a.includes('8.5') ? 0 : 1;
              const b85 = b.includes('8.5') ? 0 : 1;
              return a85 - b85 || b.localeCompare(a);
            });
          for (const dirName of entries) {
            const candidate = path.join(wingetRoot, dirName, 'php.exe');
            if (existsSync(candidate)) {
              return candidate;
            }
          }
        } catch {
          // Fall through to PATH lookup below.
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

export function resolveInvoiceShelfAppRoot(appRoot: string, packaged: boolean): string {
  if (packaged) {
    return path.join(process.resourcesPath, 'invoiceshelf-runtime', 'invoiceshelf');
  }
  return appRoot;
}

export function resolveInvoiceShelfRouterPath(appRoot: string, packaged: boolean): string {
  if (packaged) {
    return path.join(process.resourcesPath, 'invoiceshelf-runtime', 'invoiceshelf-router.php');
  }
  return path.join(appRoot, 'src-electron', 'invoiceshelf-router.php');
}

export function resolveInvoiceShelfBootstrapPath(appRoot: string, packaged: boolean): string {
  if (packaged) {
    return path.join(process.resourcesPath, 'invoiceshelf-runtime', 'invoiceshelf-bootstrap.php');
  }
  return path.join(appRoot, 'src-electron', 'invoiceshelf-bootstrap.php');
}

export function buildPhpIniContent(
  phpBin: string,
  dataDir: string,
  options: { readonly packaged?: boolean } = {},
): string {
  const phpDir = path.dirname(phpBin);
  const isWindowsPhp = process.platform === 'win32' || phpBin.toLowerCase().endsWith('.exe');
  const sessionsDir = path.join(dataDir, 'storage', 'framework', 'sessions');
  const lines = [
    '[PHP]',
    'engine = On',
    'output_buffering = 4096',
    'error_reporting = E_ALL & ~E_DEPRECATED',
    'display_errors = Off',
    'display_startup_errors = Off',
    'log_errors = On',
    `error_log = "${escapeIniValue(path.join(dataDir, 'php-errors.log'))}"`,
    `session.save_path = "${escapeIniValue(sessionsDir)}"`,
    'memory_limit = 512M',
    'max_execution_time = 90',
    'upload_max_filesize = 32M',
    'post_max_size = 32M',
    'date.timezone = "UTC"',
  ];

  if (isWindowsPhp) {
    const extDir = path.join(phpDir, 'ext');
    if (options.packaged && !existsSync(extDir)) {
      throw new Error(`Bundled Windows PHP extensions directory is missing at ${extDir}.`);
    }
    if (existsSync(extDir)) {
      const missing: string[] = [];
      lines.push(`extension_dir = "${escapeIniValue(extDir)}"`);
      for (const ext of REQUIRED_WINDOWS_EXTENSIONS) {
        const dllName = `php_${ext}.dll`;
        const dllPath = path.join(extDir, dllName);
        if (existsSync(dllPath)) {
          lines.push(`extension=${ext}`);
        } else if (options.packaged) {
          missing.push(dllName);
        }
      }
      if (missing.length > 0) {
        throw new Error(`Bundled Windows PHP is missing required extension DLL(s) in ${extDir}: ${missing.join(', ')}`);
      }
    }
  } else {
    const candidateExtDirs = [path.join(phpDir, 'ext'), path.join(phpDir, '..', 'ext')];
    const extDir = candidateExtDirs.find((dir) => existsSync(dir));
    if (extDir) {
      const sharedExts = REQUIRED_WINDOWS_EXTENSIONS.filter((ext) => existsSync(path.join(extDir, `${ext}.so`)));
      if (sharedExts.length > 0) {
        lines.push(`extension_dir = "${escapeIniValue(extDir)}"`);
        for (const ext of sharedExts) {
          lines.push(`extension=${ext}.so`);
        }
      }
    }
  }

  return `${lines.join('\n')}\n`;
}

function extractExistingAppKey(envText: string): string | null {
  const match = /^APP_KEY=(base64:[A-Za-z0-9+/=]{20,})$/mu.exec(envText);
  return match?.[1] ?? null;
}

export function buildLaravelEnvContent(options: {
  readonly appKey: string;
  readonly dbPath: string;
  readonly mediaRoot: string;
  readonly rendererOrigin: string;
}): string {
  const parsedOrigin = new URL(options.rendererOrigin);
  const isHttps = parsedOrigin.protocol === 'https:';
  const statefulHosts = Array.from(
    new Set([
      parsedOrigin.host,
      'invoiceshelf.invalid',
      '127.0.0.1:4457',
      '127.0.0.1',
      'localhost',
    ]),
  ).join(',');

  return [
    'APP_NAME="InvoiceShelf"',
    'APP_ENV=production',
    'APP_DEBUG=false',
    `APP_KEY=${options.appKey}`,
    'APP_TIMEZONE=UTC',
    `APP_URL=${parsedOrigin.origin}`,
    'APP_LOCALE=en',
    `FORCE_HTTPS=${isHttps ? 'true' : 'false'}`,
    '',
    'DB_CONNECTION=sqlite',
    `DB_DATABASE="${toPosixPath(options.dbPath)}"`,
    'DB_FOREIGN_KEYS=true',
    'DB_BUSY_TIMEOUT=5000',
    'DB_JOURNAL_MODE=wal',
    'DB_SYNCHRONOUS=normal',
    '',
    'SESSION_DRIVER=file',
    'SESSION_LIFETIME=10080',
    'SESSION_DOMAIN=null',
    `SESSION_SECURE_COOKIE=${isHttps ? 'true' : 'false'}`,
    'SESSION_SAME_SITE=lax',
    `SANCTUM_STATEFUL_DOMAINS="${statefulHosts}"`,
    `SANCTUM_STATEFUL_DOMAIN="${statefulHosts}"`,
    'TRUSTED_PROXIES="*"',
    '',
    'CACHE_STORE=file',
    'QUEUE_CONNECTION=sync',
    'FILESYSTEM_DISK=local',
    'MEDIA_DISK=local',
    `INVOICESHELF_MEDIA_ROOT="${toPosixPath(options.mediaRoot)}"`,
    'MAIL_MAILER=log',
    'LOG_CHANNEL=single',
    'LOG_LEVEL=warning',
    '',
    'DOMPDF_ENABLE_REMOTE=false',
    'CONTAINERIZED=true',
    'INVOICESHELF_ANNOUNCEMENTS_FEED=false',
    '',
  ].join('\n');
}

async function allocateLoopbackPort(): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close();
        reject(new Error('Failed to allocate loopback port for InvoiceShelf PHP server.'));
        return;
      }
      const { port } = address;
      server.close((closeErr) => {
        if (closeErr) reject(closeErr);
        else resolve(port);
      });
    });
  });
}

async function delay(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    throw signal.reason ?? new Error('Aborted');
  }
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason ?? new Error('Aborted'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export class InvoiceShelfBackend {
  private child?: ChildProcessWithoutNullStreams;
  private childExitPromise?: Promise<void>;
  private readonly lifetime = new AbortController();
  private readonly hostKey = randomBytes(32).toString('hex');
  private readonly ready: Promise<InvoiceShelfReadyState>;
  private readonly laravelRoot: string;
  private readonly publicDir: string;
  private readonly dataDir: string;
  private readonly rendererOrigin: string;

  constructor(private readonly options: InvoiceShelfBackendOptions) {
    this.laravelRoot = resolveInvoiceShelfAppRoot(options.appRoot, options.packaged);
    this.publicDir = path.join(this.laravelRoot, 'public');
    this.dataDir = path.join(options.userDataDir, 'invoiceshelf-data');
    this.rendererOrigin = options.rendererOrigin || 'https://invoiceshelf.invalid';
    this.ready = this.start();
    this.ready.catch(() => this.stop());
  }

  getDataDir(): string {
    return this.dataDir;
  }

  getPublicDir(): string {
    return this.publicDir;
  }

  getPid(): number | undefined {
    return this.child?.pid;
  }

  private buildBasePhpEnv(dataDir: string, phpBin: string): Record<string, string | undefined> {
    const cacheDir = path.join(dataDir, 'cache');
    const phpDir = path.dirname(phpBin);
    const basePath = process.env.PATH ?? '';
    const phpPathEnv = phpDir && phpDir !== '.'
      ? (basePath ? `${phpDir}${path.delimiter}${basePath}` : phpDir)
      : basePath;
    return {
      HOME: process.env.HOME,
      USERPROFILE: process.env.USERPROFILE,
      SYSTEMROOT: process.env.SYSTEMROOT,
      TEMP: process.env.TEMP,
      TMP: process.env.TMP,
      TMPDIR: process.env.TMPDIR,
      PATH: phpPathEnv,
      PHP_INI_SCAN_DIR: '',
      TZ: process.env.TZ || 'UTC',
      INVOICESHELF_APP_ROOT: this.laravelRoot,
      INVOICESHELF_DATA_DIR: dataDir,
      INVOICESHELF_NIMI_HOST_KEY: this.hostKey,
      INVOICESHELF_NIMI_OVERLAY: this.options.injectNimiOverlay === false ? '0' : '1',
      INVOICESHELF_AUTO_LOGIN: this.options.autoLoginLocalUser === false ? '0' : '1',
      INVOICESHELF_AUTO_SETUP: this.options.autoSetupLocalUser === false ? '0' : '1',
      APP_SERVICES_CACHE: path.join(cacheDir, 'services.php'),
      APP_PACKAGES_CACHE: path.join(cacheDir, 'packages.php'),
      APP_CONFIG_CACHE: path.join(cacheDir, 'config.php'),
      APP_ROUTES_CACHE: path.join(cacheDir, 'routes-v7.php'),
      APP_EVENTS_CACHE: path.join(cacheDir, 'events.php'),
    };
  }

  private async prepareDataDir(): Promise<{
    dataDir: string;
    dbPath: string;
    envPath: string;
    phpIniPath: string;
    phpBin: string;
  }> {
    const dataDir = this.dataDir;
    const subdirs = [
      path.join('storage', 'app', 'public'),
      path.join('storage', 'app', 'media'),
      path.join('storage', 'app', 'templates', 'pdf'),
      path.join('storage', 'fonts'),
      path.join('storage', 'framework', 'cache', 'data'),
      path.join('storage', 'framework', 'sessions'),
      path.join('storage', 'framework', 'testing'),
      path.join('storage', 'framework', 'views'),
      path.join('storage', 'logs'),
      'cache',
    ];
    await mkdir(dataDir, { recursive: true, mode: 0o700 });
    await Promise.all(
      subdirs.map((sub) => mkdir(path.join(dataDir, sub), { recursive: true, mode: 0o700 })),
    );

    const dbPath = path.join(dataDir, 'database.sqlite');
    if (!existsSync(dbPath)) {
      await writeFile(dbPath, Buffer.alloc(0), { mode: 0o600 });
    }

    const envPath = path.join(dataDir, '.env');
    let appKey: string | null = null;
    if (existsSync(envPath)) {
      try {
        const existingEnv = await readFile(envPath, 'utf8');
        appKey = extractExistingAppKey(existingEnv);
      } catch {
        appKey = null;
      }
    }
    if (!appKey) {
      appKey = `base64:${randomBytes(32).toString('base64')}`;
    }

    const envContent = buildLaravelEnvContent({
      appKey,
      dbPath,
      mediaRoot: path.join(dataDir, 'storage', 'app', 'media'),
      rendererOrigin: this.rendererOrigin,
    });
    await writeFile(envPath, envContent, { encoding: 'utf8', mode: 0o600 });

    const phpBin = resolvePhpBinaryPath(this.options.appRoot, this.options.packaged, this.options.phpBin);
    const phpIniPath = path.join(dataDir, 'php.ini');
    await writeFile(
      phpIniPath,
      buildPhpIniContent(phpBin, dataDir, { packaged: this.options.packaged }),
      { encoding: 'utf8', mode: 0o600 },
    );

    return { dataDir, dbPath, envPath, phpIniPath, phpBin };
  }

  private async runPhpCli(
    phpBin: string,
    phpIniPath: string,
    args: readonly string[],
    dataDir: string,
    label: string,
  ): Promise<{ stdout: string; stderr: string }> {
    return new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
      const child = spawn(phpBin, ['-n', '-c', phpIniPath, ...args], {
        cwd: this.laravelRoot,
        stdio: 'pipe',
        windowsHide: true,
        env: this.buildBasePhpEnv(dataDir, phpBin),
      });

      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk: Buffer) => {
        stdout += chunk.toString('utf8');
      });
      child.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8');
      });

      const onAbort = () => {
        try {
          child.kill();
        } catch {
          // Ignore kill failure during abort.
        }
        reject(this.lifetime.signal.reason ?? new Error(`${label} aborted.`));
      };
      this.lifetime.signal.addEventListener('abort', onAbort, { once: true });

      child.once('error', (error) => {
        this.lifetime.signal.removeEventListener('abort', onAbort);
        reject(new Error(`Failed to execute ${label} (${phpBin}): ${error.message}`));
      });

      child.once('exit', (code, signal) => {
        this.lifetime.signal.removeEventListener('abort', onAbort);
        if (code !== 0) {
          reject(
            new Error(
              `${label} failed (${signal || `exit ${String(code)}`}): ${(stderr || stdout).trim()}`,
            ),
          );
          return;
        }
        resolve({ stdout, stderr });
      });
    });
  }

  private async start(): Promise<InvoiceShelfReadyState> {
    const autoloadPath = path.join(this.laravelRoot, 'vendor', 'autoload.php');
    if (!existsSync(autoloadPath)) {
      throw new Error(
        `Upstream InvoiceShelf Composer packages not found at ${autoloadPath}. Run "pnpm run build:invoiceshelf-runtime" (or "composer install --no-dev") first.`,
      );
    }
    if (this.options.packaged) {
      const viteManifestPath = path.join(this.publicDir, 'build', 'manifest.json');
      if (!existsSync(viteManifestPath)) {
        throw new Error(
          `Bundled InvoiceShelf frontend assets not found at ${viteManifestPath}. Rebuild the InvoiceShelf production package.`,
        );
      }
    }
    const routerPath = resolveInvoiceShelfRouterPath(this.options.appRoot, this.options.packaged);
    if (!existsSync(routerPath)) {
      throw new Error(`InvoiceShelf PHP router script not found at ${routerPath}.`);
    }
    const bootstrapPath = resolveInvoiceShelfBootstrapPath(this.options.appRoot, this.options.packaged);
    if (!existsSync(bootstrapPath)) {
      throw new Error(`InvoiceShelf PHP bootstrap script not found at ${bootstrapPath}.`);
    }

    const { dataDir, dbPath, envPath, phpIniPath, phpBin } = await this.prepareDataDir();
    this.lifetime.signal.throwIfAborted();

    // 1. Run real Laravel SQLite migrations against userData/invoiceshelf-data/database.sqlite
    await this.runPhpCli(
      phpBin,
      phpIniPath,
      [path.join(this.laravelRoot, 'artisan'), 'migrate', '--force', '--no-interaction'],
      dataDir,
      'InvoiceShelf artisan migrate --force',
    );
    this.lifetime.signal.throwIfAborted();

    // 2. Seed currencies/countries/local owner & mark installation complete on fresh SQLite DB
    const bootstrapResult = await this.runPhpCli(
      phpBin,
      phpIniPath,
      [bootstrapPath],
      dataDir,
      'InvoiceShelf bootstrap',
    );
    this.lifetime.signal.throwIfAborted();

    let bootstrapInfo: InvoiceShelfBootstrapInfo;
    try {
      const parsed = JSON.parse(bootstrapResult.stdout.trim()) as Partial<InvoiceShelfBootstrapInfo>;
      if (!parsed?.ok || typeof parsed.invoiceshelf_version !== 'string') {
        throw new Error(`Invalid bootstrap payload: ${bootstrapResult.stdout.trim()}`);
      }
      bootstrapInfo = parsed as InvoiceShelfBootstrapInfo;
    } catch (error) {
      throw new Error(
        `Could not parse InvoiceShelf bootstrap output: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    const port = await allocateLoopbackPort();
    this.lifetime.signal.throwIfAborted();

    // 3. Spawn real loopback PHP built-in server with our custom host-keyed Laravel router
    const child = spawn(
      phpBin,
      ['-n', '-c', phpIniPath, '-S', `127.0.0.1:${port}`, '-t', this.publicDir, routerPath],
      {
        cwd: this.laravelRoot,
        stdio: 'pipe',
        windowsHide: true,
        env: this.buildBasePhpEnv(dataDir, phpBin),
      },
    );
    this.child = child;
    this.childExitPromise = new Promise<void>((resolve) => {
      child.once('exit', () => resolve());
      child.once('error', () => resolve());
    });

    let stderrTail = '';
    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      stderrTail = `${stderrTail}${text}`.slice(-4096);
    });
    child.stdout.on('data', () => {
      // Drain stdout so the PHP built-in server never blocks on a full pipe.
    });

    let exitedReason = '';
    child.once('error', (error) => {
      exitedReason = `Failed to spawn PHP (${phpBin}): ${error.message}`;
    });
    child.once('exit', (code, signal) => {
      exitedReason = `InvoiceShelf PHP server exited unexpectedly (${signal || `code ${String(code)}`}). ${stderrTail.trim()}`;
    });

    const systemInfo = await this.waitForHealth(port, () => exitedReason);
    return {
      port,
      pid: child.pid ?? 0,
      dataDir,
      dbPath,
      envPath,
      companyId: bootstrapInfo.company_id,
      systemInfo,
    };
  }

  private async waitForHealth(
    port: number,
    getExitedReason: () => string,
  ): Promise<InvoiceShelfSystemInfo> {
    const deadline = Date.now() + 30_000;
    const healthUrl = `http://127.0.0.1:${port}/_nimi/api/health`;
    const headers = { 'x-nimi-host-key': this.hostKey };
    let lastError = 'InvoiceShelf PHP server did not respond in time.';

    while (Date.now() < deadline) {
      this.lifetime.signal.throwIfAborted();
      const exited = getExitedReason();
      if (exited) {
        throw new Error(exited);
      }

      try {
        const resp = await fetch(healthUrl, {
          method: 'GET',
          headers,
          redirect: 'manual',
          signal: AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(5_000)]),
        });
        if (resp.status === 200) {
          const payload = (await resp.json()) as Partial<InvoiceShelfSystemInfo> & { ok?: boolean };
          if (payload?.ok && typeof payload.invoiceshelf_version === 'string') {
            return {
              invoiceshelf_version: payload.invoiceshelf_version,
              php_version: String(payload.php_version ?? ''),
              sqlite_version: String(payload.sqlite_version ?? ''),
              user_count: Number(payload.user_count ?? 0),
              customer_count: Number(payload.customer_count ?? 0),
              invoice_count: Number(payload.invoice_count ?? 0),
              payment_count: Number(payload.payment_count ?? 0),
            };
          }
          lastError = 'InvoiceShelf /_nimi/api/health returned unexpected payload.';
        } else {
          lastError = `InvoiceShelf /_nimi/api/health returned HTTP ${resp.status}`;
        }
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
      }

      await delay(120, this.lifetime.signal);
    }

    throw new Error(`InvoiceShelf PHP backend startup timed out after 30s: ${lastError}`);
  }

  async waitForReady(): Promise<InvoiceShelfReadyState> {
    return this.ready;
  }

  async waitForPort(): Promise<number> {
    const state = await this.ready;
    return state.port;
  }

  async apiRequest(
    pathname: string,
    search = '',
    init: {
      readonly method?: string;
      readonly body?: string;
      readonly headers?: Record<string, string>;
      readonly signal?: AbortSignal;
    } = {},
  ): Promise<Response> {
    const { port } = await this.ready;
    const signal = init.signal
      ? AbortSignal.any([init.signal, this.lifetime.signal])
      : this.lifetime.signal;
    signal.throwIfAborted();

    const targetUrl = new URL(`http://127.0.0.1:${port}`);
    targetUrl.pathname = pathname;
    targetUrl.search = search;

    const headers = new Headers(init.headers);
    headers.set('x-nimi-host-key', this.hostKey);
    if (init.body !== undefined && !headers.has('content-type')) {
      headers.set('content-type', 'application/json');
    }

    return fetch(targetUrl, {
      method: init.method ?? 'GET',
      headers,
      ...(init.body !== undefined ? { body: init.body } : {}),
      signal,
      redirect: 'manual',
    });
  }

  async proxyRequest(
    pathname: string,
    search: string,
    request: Request,
    forwardedOrigin: string,
    cookieHeaderOverride?: string,
  ): Promise<Response> {
    const { port } = await this.ready;
    const signal = AbortSignal.any([request.signal, this.lifetime.signal]);
    signal.throwIfAborted();

    const targetUrl = new URL(`http://127.0.0.1:${port}`);
    targetUrl.pathname = pathname;
    targetUrl.search = search;

    const parsedOrigin = new URL(forwardedOrigin);
    const headers = new Headers();
    for (const name of FORWARDED_REQUEST_HEADERS) {
      const value = request.headers.get(name);
      if (value) {
        headers.set(name, value);
      }
    }
    if (cookieHeaderOverride) {
      headers.set('cookie', cookieHeaderOverride);
    }
    if (!headers.has('referer')) {
      const ref = typeof request.referrer === 'string' && request.referrer.startsWith(parsedOrigin.origin)
        ? request.referrer
        : `${parsedOrigin.origin}/`;
      headers.set('referer', ref);
    }
    headers.set('x-nimi-host-key', this.hostKey);
    headers.set('x-nimi-forwarded-host', parsedOrigin.host);
    headers.set('x-forwarded-host', parsedOrigin.host);
    headers.set('x-forwarded-proto', parsedOrigin.protocol.slice(0, -1));

    const hasBody = request.method !== 'GET' && request.method !== 'HEAD' && request.body !== null;
    const upstream = await fetch(targetUrl, {
      method: request.method,
      headers,
      ...(hasBody ? { body: request.body, duplex: 'half' } : {}),
      signal,
      redirect: 'manual',
    } as RequestInit);

    const responseHeaders = new Headers(upstream.headers);
    responseHeaders.delete('content-encoding');
    responseHeaders.delete('content-length');
    responseHeaders.delete('transfer-encoding');
    responseHeaders.set('x-content-type-options', 'nosniff');

    // Preserve multiple Set-Cookie headers cleanly for Laravel sessions & XSRF-TOKEN cookies.
    const setCookies = typeof upstream.headers.getSetCookie === 'function'
      ? upstream.headers.getSetCookie()
      : [];
    if (setCookies.length > 0 && !isInvoiceShelfInternalApiPath(pathname)) {
      responseHeaders.delete('set-cookie');
      for (const cookie of setCookies) {
        responseHeaders.append('set-cookie', cookie);
      }
    }

    const location = responseHeaders.get('location');
    if (location) {
      try {
        const resolved = new URL(location, targetUrl);
        if (resolved.host === targetUrl.host) {
          responseHeaders.set(
            'location',
            `${parsedOrigin.origin}${resolved.pathname}${resolved.search}${resolved.hash}`,
          );
        }
      } catch {
        // Keep relative location header intact.
      }
    }

    if (isInvoiceShelfInternalApiPath(pathname)) {
      responseHeaders.delete('set-cookie');
      responseHeaders.set('content-security-policy', "sandbox; default-src 'none'");
    }

    return new Response(upstream.body, {
      status: upstream.status,
      headers: responseHeaders,
    });
  }

  stop(): void {
    if (this.lifetime.signal.aborted) {
      return;
    }
    this.lifetime.abort();
    if (this.child && !this.child.killed) {
      try {
        this.child.kill();
      } catch {
        // Ignore already-exited child errors.
      }
    }
  }

  async stopAndWait(): Promise<void> {
    this.stop();
    if (this.childExitPromise) {
      await Promise.race([
        this.childExitPromise,
        new Promise<void>((resolve) => setTimeout(resolve, 5_000)),
      ]);
    }
  }
}
