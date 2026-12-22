import { spawnSync } from 'node:child_process';
import { createReadStream, realpathSync, statSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distRendererDir = path.join(appRoot, 'dist', 'renderer');
const DEV_PORT = 4457;

const buildResult = spawnSync(
  process.execPath,
  [path.join(appRoot, 'scripts', 'build-overlay.mjs')],
  { cwd: appRoot, stdio: 'inherit', windowsHide: true },
);
if (buildResult.status !== 0) {
  process.exit(buildResult.status ?? 1);
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function resolveDevStaticFile(baseDir, rawPathname) {
  const rawLower = rawPathname.toLowerCase();
  if (rawLower.includes('%5c') || rawLower.includes('%00') || rawPathname.includes('\\')) {
    return null;
  }
  let decoded;
  try {
    decoded = decodeURIComponent(rawPathname);
  } catch {
    return null;
  }
  if (!decoded.startsWith('/') || decoded.includes('\0') || decoded.includes('\\') || decoded.includes(':')) {
    return null;
  }
  const normalized = decoded === '/' ? '/index.html' : decoded;
  const segments = normalized.slice(1).split('/');
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..' || segment.startsWith('.') || segment.endsWith('.') || segment.endsWith(' ')) {
      return null;
    }
  }
  let realBase;
  let realCandidate;
  try {
    realBase = realpathSync(baseDir);
    realCandidate = realpathSync(path.join(realBase, ...segments));
  } catch {
    return null;
  }
  const relative = path.relative(realBase, realCandidate);
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    return null;
  }
  try {
    return statSync(realCandidate).isFile() ? realCandidate : null;
  } catch {
    return null;
  }
}

const server = http.createServer((req, res) => {
  const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${DEV_PORT}`);
  const candidate = resolveDevStaticFile(distRendererDir, reqUrl.pathname);
  if (!candidate) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }
  const ext = path.extname(candidate).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
  });
  createReadStream(candidate).pipe(res);
});

server.listen(DEV_PORT, '127.0.0.1', () => {
  process.stdout.write(`[invoiceshelf] Dev overlay asset server listening on http://127.0.0.1:${DEV_PORT}\n`);
});

const shutdown = () => {
  server.close(() => process.exit(0));
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
