import path from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { app, BrowserWindow, ipcMain, Menu, net, protocol, session, webContents } from 'electron';
import { configureNimiElectronAppHostProfile } from '@nimiplatform/kit/shell/electron/host-profile';
import type { NimiElectronAppBusinessServices } from '@nimiplatform/kit/shell/electron/main';
import {
  hasUnsafeRawRequestPath,
  InvoiceShelfBackend,
  isInvoiceShelfApiPath,
  isInvoiceShelfBlockedStaticPath,
  renderBackendErrorPageHtml,
  resolveInvoiceShelfAppRoot,
  resolveStaticFileInside,
} from './backend.js';
import { BillingCompanion } from './billing-companion.js';

declare const __NIMI_ELECTRON_PRODUCTION__: boolean;

// Bind user data, session data and temp to the Nimi-assigned Host profile before
// any session, window, or companion process initializes.
try {
  configureNimiElectronAppHostProfile(app);
} catch (error) {
  process.stderr.write(`[nimi-app-host-profile] ${error instanceof Error ? error.message : String(error)}\n`);
  app.exit(78);
  throw error;
}

const {
  createNimiElectronAppChromeHost,
  isAllowedElectronRendererUrl,
  NIMI_ELECTRON_APP_ASSET_PROTOCOL_REGISTRATION,
  registerNimiElectronAppBridge,
} = await import('@nimiplatform/kit/shell/electron/main');

const APP_ID = 'io.github.nimiplatform.invoiceshelf';
const NATIVE_BUNDLE_IDENTIFIER = 'ai.nimi.apps.io.github.nimiplatform.invoiceshelf';
const IS_PRODUCTION_BUNDLE = typeof __NIMI_ELECTRON_PRODUCTION__ !== 'undefined'
  && __NIMI_ELECTRON_PRODUCTION__;
const currentDir = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(currentDir, '..');
const appIconPath = path.join(
  currentDir,
  process.platform === 'win32'
    ? 'app-icon.ico'
    : process.platform === 'darwin'
      ? 'app-icon-macos.png'
      : 'app-icon.png',
);
if (IS_PRODUCTION_BUNDLE && !existsSync(appIconPath)) {
  throw new Error('Packaged App icon is missing.');
}
const windowIcon = existsSync(appIconPath) ? appIconPath : undefined;
const preloadPath = path.join(currentDir, 'preload.cjs');
const productionRendererUrl = 'https://invoiceshelf.invalid/';
const developmentRendererUrl = readDevelopmentRendererUrl();
const rendererUrl = developmentRendererUrl || productionRendererUrl;
const allowedRendererUrls = [rendererUrl];

let resettingRenderer = false;
let resettingRendererPromise: Promise<void> | undefined;
let quitting = false;
let backend: InvoiceShelfBackend | undefined;
let backendStartupError: string | null = null;
let backendStartPromise: Promise<void> | undefined;
let activeSessionServices: NimiElectronAppBusinessServices | undefined;
let companion: BillingCompanion | undefined;

app.setName('InvoiceShelf');
if (process.platform === 'win32') {
  app.setAppUserModelId(IS_PRODUCTION_BUNDLE ? NATIVE_BUNDLE_IDENTIFIER : `ai.nimi.dev.apps.${APP_ID}`);
}

const chromeHost = createNimiElectronAppChromeHost({
  metadata: { name: 'InvoiceShelf', version: '3.0.0' },
  allowedRendererUrls,
  app,
  titleBarStyle: 'native',
  menu: {
    buildFromTemplate: (template) => Menu.buildFromTemplate(template as Electron.MenuItemConstructorOptions[]),
    setApplicationMenu: (menu) => Menu.setApplicationMenu(menu as Electron.Menu | null),
  },
});

protocol.registerSchemesAsPrivileged([
  NIMI_ELECTRON_APP_ASSET_PROTOCOL_REGISTRATION,
]);

function startCompanionIfReady(): void {
  companion?.stop();
  companion = undefined;
  if (!activeSessionServices || !backend || backendStartupError || quitting) {
    return;
  }
  const nextCompanion = new BillingCompanion(activeSessionServices.integration, backend);
  companion = nextCompanion;
  void nextCompanion.serve().catch((error: unknown) => {
    process.stderr.write(
      `[invoiceshelf-billing-companion] ${error instanceof Error ? error.message : 'Unavailable'}\n`,
    );
  });
}

async function startInvoiceShelfBackend(rendererOrigin: string): Promise<void> {
  if (backendStartPromise) {
    return backendStartPromise;
  }
  const task = (async () => {
    companion?.stop();
    companion = undefined;
    backend?.stop();
    backend = undefined;
    backendStartupError = null;

    const nextBackend = new InvoiceShelfBackend({
      appRoot,
      userDataDir: app.getPath('userData'),
      packaged: IS_PRODUCTION_BUNDLE,
      rendererOrigin,
      injectNimiOverlay: true,
      autoSetupLocalUser: true,
      autoLoginLocalUser: true,
    });
    backend = nextBackend;

    try {
      const { systemInfo } = await nextBackend.waitForReady();
      if (backend !== nextBackend || quitting) {
        nextBackend.stop();
        return;
      }
      process.stdout.write(
        `[invoiceshelf-backend] Ready: InvoiceShelf ${systemInfo.invoiceshelf_version} (PHP ${systemInfo.php_version}, SQLite ${systemInfo.sqlite_version})\n`,
      );
      startCompanionIfReady();
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      process.stderr.write(`[invoiceshelf-backend] ${message}\n`);
      nextBackend.stop();
      if (backend === nextBackend) {
        backend = undefined;
        backendStartupError = message;
      }
    }
  })();
  backendStartPromise = task;
  try {
    await task;
  } finally {
    if (backendStartPromise === task) {
      backendStartPromise = undefined;
    }
  }
}

async function buildProtocolCookieHeader(url: string, requestCookie: string | null): Promise<string> {
  const stored = await session.defaultSession.cookies.get({ url });
  const pairs = new Map<string, string>();
  for (const cookie of stored) {
    pairs.set(cookie.name, cookie.value);
  }
  if (requestCookie) {
    for (const part of requestCookie.split(';')) {
      const idx = part.indexOf('=');
      if (idx > 0) {
        const name = part.slice(0, idx).trim();
        const value = part.slice(idx + 1).trim();
        if (name && !pairs.has(name)) {
          pairs.set(name, value);
        }
      }
    }
  }
  return Array.from(pairs.entries()).map(([k, v]) => `${k}=${v}`).join('; ');
}

async function persistProtocolSetCookies(originUrl: string, headers: Headers): Promise<void> {
  const setCookies = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [];
  for (const raw of setCookies) {
    const parts = raw.split(';').map((p) => p.trim()).filter(Boolean);
    const first = parts.shift();
    if (!first) continue;
    const eq = first.indexOf('=');
    if (eq <= 0) continue;
    const name = first.slice(0, eq).trim();
    const value = first.slice(eq + 1).trim();
    if (!name) continue;
    let cookiePath = '/';
    let httpOnly = false;
    let secure = originUrl.startsWith('https://');
    let sameSite: 'unspecified' | 'no_restriction' | 'lax' | 'strict' = 'lax';
    let expirationDate: number | undefined;
    let remove = false;
    for (const attr of parts) {
      const [rawKey, ...rest] = attr.split('=');
      const key = (rawKey ?? '').trim().toLowerCase();
      const val = rest.join('=').trim();
      if (key === 'path' && val) cookiePath = val;
      else if (key === 'httponly') httpOnly = true;
      else if (key === 'secure') secure = true;
      else if (key === 'samesite') {
        const lower = val.toLowerCase();
        if (lower === 'strict') sameSite = 'strict';
        else if (lower === 'none') sameSite = 'no_restriction';
        else sameSite = 'lax';
      } else if (key === 'max-age') {
        const secs = Number.parseInt(val, 10);
        if (Number.isFinite(secs)) {
          if (secs <= 0) remove = true;
          else expirationDate = Math.floor(Date.now() / 1000) + secs;
        }
      } else if (key === 'expires') {
        const ms = Date.parse(val);
        if (Number.isFinite(ms)) {
          if (ms <= Date.now()) remove = true;
          else expirationDate = Math.floor(ms / 1000);
        }
      }
    }
    if (remove || value === 'deleted') {
      await session.defaultSession.cookies.remove(originUrl, name).catch(() => {});
    } else {
      await session.defaultSession.cookies.set({
        url: originUrl,
        name,
        value,
        path: cookiePath,
        httpOnly,
        secure: originUrl.startsWith('https://') ? secure : false,
        sameSite,
        ...(expirationDate !== undefined ? { expirationDate } : {}),
      }).catch(() => {});
    }
  }
}

void app.whenReady().then(async () => {
  if (process.platform === 'darwin' && !IS_PRODUCTION_BUNDLE && windowIcon) {
    app.dock?.setIcon(windowIcon);
  }

  const renderer = new URL(rendererUrl);
  const dataDir = path.join(app.getPath('userData'), 'invoiceshelf-data');
  const phpErrorLogPath = path.join(dataDir, 'php-errors.log');

  const makeBackendErrorResponse = (pathname: string, message: string): Response => {
    if (isInvoiceShelfApiPath(pathname)) {
      return Response.json(
        { error: message },
        {
          status: 503,
          headers: {
            'content-security-policy': "sandbox; default-src 'none'",
            'x-content-type-options': 'nosniff',
          },
        },
      );
    }
    return new Response(
      renderBackendErrorPageHtml({
        message,
        logPath: phpErrorLogPath,
      }),
      {
        status: 503,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'",
          'x-content-type-options': 'nosniff',
          'cache-control': 'no-store',
        },
      },
    );
  };

  registerNimiElectronAppBridge({
    chromeHost,
    appId: APP_ID,
    allowedRendererUrls,
    assetMediaPlatform: { protocol, webRequest: session.defaultSession.webRequest, webContents },
    ipcMain,
    onSessionReady: (services) => {
      activeSessionServices = services;
      startCompanionIfReady();
    },
    onSessionInvalidated: () => {
      companion?.stop();
      companion = undefined;
      activeSessionServices = undefined;
      void resetAccountScopedRenderer();
    },
  });

  const overlayBaseDir = path.join(appRoot, 'dist', 'renderer');
  const publicDir = path.join(resolveInvoiceShelfAppRoot(appRoot, IS_PRODUCTION_BUNDLE), 'public');
  const storagePublicDir = path.join(dataDir, 'storage', 'app', 'public');
  const storageMediaDir = path.join(dataDir, 'storage', 'app', 'media');

  protocol.handle(renderer.protocol.slice(0, -1), async (request) => {
    const url = new URL(request.url);
    if (url.host !== renderer.host) {
      return new Response(null, { status: 403 });
    }

    if (hasUnsafeRawRequestPath(url.pathname)) {
      return new Response('Bad Request', {
        status: 400,
        headers: {
          'content-type': 'text/plain; charset=utf-8',
          'x-content-type-options': 'nosniff',
        },
      });
    }

    if (url.pathname === '/_nimi/retry-backend') {
      if (request.method !== 'POST') {
        return new Response(null, { status: 405 });
      }
      const origin = request.headers.get('origin');
      if ((origin && origin !== renderer.origin) || request.headers.get('sec-fetch-site') === 'cross-site') {
        return new Response(null, { status: 403 });
      }
      await startInvoiceShelfBackend(renderer.origin);
      return new Response(null, {
        status: 303,
        headers: { location: `${renderer.origin}/` },
      });
    }

    // Serve our on-demand Nimi overlay assets under /_nimi/* (except /_nimi/api/* and /_nimi/session-bootstrap)
    if (
      url.pathname.startsWith('/_nimi/')
      && !url.pathname.startsWith('/_nimi/api/')
      && url.pathname !== '/_nimi/session-bootstrap'
    ) {
      if (developmentRendererUrl) {
        return net.fetch(request, { bypassCustomProtocolHandlers: true });
      }
      const overlayFile = resolveStaticFileInside(overlayBaseDir, url.pathname);
      if (overlayFile) {
        return net.fetch(pathToFileURL(overlayFile).href);
      }
      return new Response(null, { status: 404 });
    }

    // Serve static upstream Vite build assets, favicons, and userData uploads directly from disk
    // in parallel so assets never bottleneck the single-threaded loopback PHP built-in server.
    if (
      (request.method === 'GET' || request.method === 'HEAD')
      && url.pathname !== '/'
      && !isInvoiceShelfApiPath(url.pathname)
      && !isInvoiceShelfBlockedStaticPath(url.pathname)
    ) {
      if (url.pathname.startsWith('/storage/')) {
        const storageAsset = resolveStaticFileInside(storagePublicDir, url.pathname.slice('/storage'.length));
        if (storageAsset) {
          return net.fetch(pathToFileURL(storageAsset).href);
        }
      }
      if (url.pathname.startsWith('/media/')) {
        const mediaAsset = resolveStaticFileInside(storageMediaDir, url.pathname.slice('/media'.length));
        if (mediaAsset) {
          return net.fetch(pathToFileURL(mediaAsset).href);
        }
      }
      const publicAsset = resolveStaticFileInside(publicDir, url.pathname);
      if (publicAsset) {
        return net.fetch(pathToFileURL(publicAsset).href);
      }
    }

    if (isInvoiceShelfApiPath(url.pathname)) {
      const origin = request.headers.get('origin');
      if ((origin && origin !== renderer.origin) || request.headers.get('sec-fetch-site') === 'cross-site') {
        return new Response(null, { status: 403 });
      }
    }

    if (!backend || backendStartupError) {
      return makeBackendErrorResponse(
        url.pathname,
        backendStartupError || 'InvoiceShelf local PHP + Laravel + SQLite service is not running.',
      );
    }

    try {
      const cookieHeader = await buildProtocolCookieHeader(request.url, request.headers.get('cookie'));
      const response = await backend.proxyRequest(
        url.pathname,
        url.search,
        request,
        renderer.origin,
        cookieHeader || undefined,
      );
      await persistProtocolSetCookies(renderer.origin, response.headers);
      return response;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      process.stderr.write(`[invoiceshelf-proxy] ${message}\n`);
      return makeBackendErrorResponse(
        url.pathname,
        `InvoiceShelf local PHP + Laravel + SQLite service is temporarily unavailable: ${message}`,
      );
    }
  });

  await startInvoiceShelfBackend(renderer.origin);
  await createMainWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !resettingRenderer && BrowserWindow.getAllWindows().length === 0) {
    app.quit();
  }
});

app.on('before-quit', () => {
  quitting = true;
  activeSessionServices = undefined;
  companion?.stop();
  companion = undefined;
  backend?.stop();
  backend = undefined;
});

async function resetAccountScopedRenderer(): Promise<void> {
  if (quitting) {
    return;
  }
  if (resettingRendererPromise) {
    return resettingRendererPromise;
  }
  const windows = BrowserWindow.getAllWindows();
  if (windows.length === 0) {
    return;
  }
  resettingRenderer = true;
  const task = (async () => {
    try {
      for (const win of windows) {
        if (!win.isDestroyed()) {
          win.destroy();
        }
      }
      if (!quitting) {
        await createMainWindow();
      }
    } catch (error: unknown) {
      process.stderr.write(`[nimi-app-session-reset] ${error instanceof Error ? error.message : String(error)}\n`);
    } finally {
      resettingRenderer = false;
      resettingRendererPromise = undefined;
    }
  })();
  resettingRendererPromise = task;
  return task;
}

async function createMainWindow(): Promise<void> {
  const win = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 480,
    minHeight: 600,
    title: 'InvoiceShelf',
    icon: windowIcon,
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  chromeHost.bindWindow(win);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => {
    try {
      const parsed = new URL(url);
      if (!isAllowedElectronRendererUrl(url, allowedRendererUrls) || isInvoiceShelfApiPath(parsed.pathname)) {
        event.preventDefault();
      }
    } catch {
      event.preventDefault();
    }
  });
  try {
    await win.loadURL(rendererUrl);
  } catch (error) {
    if (!win.isDestroyed()) {
      throw error;
    }
  }
}

function readDevelopmentRendererUrl(): string {
  const flag = '--nimi-dev-renderer-url';
  const prefix = '--nimi-dev-renderer-url=';
  const hasDevelopmentRendererArgument = process.argv.some((value) => value === flag || value.startsWith(prefix));
  if (IS_PRODUCTION_BUNDLE && hasDevelopmentRendererArgument) {
    throw new Error('The production Electron bundle rejects --nimi-dev-renderer-url.');
  }
  if (process.argv.includes(flag)) {
    throw new Error('Nimi development renderer URL is missing.');
  }
  const values = process.argv.filter((value) => value.startsWith(prefix));
  if (values.length === 0) {
    return '';
  }
  if (values.length !== 1) {
    throw new Error('Nimi development renderer URL must be singular.');
  }
  const selected = values[0];
  if (!selected) {
    throw new Error('Nimi development renderer URL is missing.');
  }
  const raw = selected.slice(prefix.length);
  const parsed = new URL(raw);
  if (
    parsed.protocol !== 'http:'
    || !['127.0.0.1', 'localhost', '[::1]', '::1'].includes(parsed.hostname.toLowerCase())
    || !parsed.port
    || parsed.username
    || parsed.password
    || (parsed.pathname !== '/' && parsed.pathname !== '')
    || parsed.search
    || parsed.hash
  ) {
    throw new Error('Nimi development renderer URL must be exact loopback.');
  }
  return parsed.origin;
}
