import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDatabase } from './db.mjs';
import { createEngine } from './engine.mjs';
import { generateBslDebugModule } from './bslGenerator.mjs';
import { compileLabel } from './labels.mjs';
import { parseBarcode } from './gs1.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '../public');

export function createAppServer() {
  const db = createDatabase();
  const engine = createEngine(db);

  const server = http.createServer(async (req, res) => {
    // CORS headers for Android / local development
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, If-None-Match');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;

    try {
      // ======================================================================
      // 1. ПРОТОКОЛ 1С HTTP-СЕРВИСА: /hs/mobile_platform/v1/*
      // ======================================================================
      if (pathname === '/hs/mobile_platform/v1/auth' && req.method === 'POST') {
        const body = await readJson(req);
        const result = engine.authenticate(body);
        return sendJson(res, result.ok ? 200 : 401, result);
      }

      if (pathname === '/hs/mobile_platform/v1/config/qr' && req.method === 'GET') {
        const host = req.headers.host || 'localhost:3100';
        return sendJson(res, 200, {
          protocolVersion: '1.0',
          baseUrl: `http://${host}/hs/mobile_platform/v1`,
          timeoutMs: 5000,
          offlineQueueEnabled: true,
          qrPayload: JSON.stringify({
            v: 1,
            url: `http://${host}/hs/mobile_platform/v1`
          })
        });
      }

      if (pathname === '/hs/mobile_platform/v1/session/restore' && req.method === 'GET') {
        const auth = requireAuth(req, engine);
        if (!auth) return sendJson(res, 401, { error: 'Требуется авторизация' });
        const deviceId = url.searchParams.get('deviceId') || auth.deviceId;
        return sendJson(res, 200, engine.restoreSession(auth, deviceId));
      }

      if (pathname === '/hs/mobile_platform/v1/operation/start' && req.method === 'POST') {
        const auth = requireAuth(req, engine);
        if (!auth) return sendJson(res, 401, { error: 'Требуется авторизация' });
        const body = await readJson(req);
        return sendJson(res, 200, engine.startOperation(auth, body));
      }

      if (pathname === '/hs/mobile_platform/v1/form/event' && req.method === 'POST') {
        const auth = requireAuth(req, engine);
        if (!auth) return sendJson(res, 401, { error: 'Требуется авторизация' });
        const body = await readJson(req);
        const result = engine.handleFormEvent(auth, {
          ...body,
          ifNoneMatch: req.headers['if-none-match']
        });
        if (result.notModified) {
          res.writeHead(304, { ETag: result.etag });
          res.end();
          return;
        }
        if (result.etag) res.setHeader('ETag', result.etag);
        return sendJson(res, 200, result);
      }

      // ======================================================================
      // 2. ADMIN / КОНСТРУКТОР 1С API: /api/admin/*
      // ======================================================================
      if (pathname === '/api/admin/state' && req.method === 'GET') {
        return sendJson(res, 200, {
          operations: Array.from(db.operations.values()),
          users: db.users,
          groups: db.groups,
          warehouses: db.warehouses,
          nomenclature: db.nomenclature,
          partners: db.partners,
          documents: db.documents,
          activeSessions: Array.from(db.sessions.values()).map((s) => ({
            sessionId: s.sessionId,
            userName: s.userName,
            deviceId: s.deviceId,
            operationCode: s.operationCode,
            formId: s.formId,
            updatedAt: s.updatedAt
          })),
          telemetry: db.telemetry
        });
      }

      if (pathname === '/api/admin/operations' && req.method === 'POST') {
        const body = await readJson(req);
        if (!body.code || !body.name) {
          return sendJson(res, 400, { error: 'Укажите code и name операции' });
        }
        const saved = db.saveOperation(body);
        return sendJson(res, 200, saved);
      }

      if (pathname.startsWith('/api/admin/operations/') && pathname.endsWith('/revisions') && req.method === 'GET') {
        const code = pathname.split('/')[4];
        return sendJson(res, 200, db.operationRevisions.get(code) || []);
      }

      if (pathname.startsWith('/api/admin/operations/') && pathname.endsWith('/rollback') && req.method === 'POST') {
        const code = pathname.split('/')[4];
        const { version } = await readJson(req);
        const restored = db.rollbackOperation(code, version);
        if (!restored) return sendJson(res, 404, { error: 'Версия не найдена' });
        return sendJson(res, 200, restored);
      }

      if (pathname.startsWith('/api/admin/operations/') && pathname.endsWith('/bsl') && req.method === 'GET') {
        const code = pathname.split('/')[4];
        const op = db.operations.get(code);
        if (!op) return sendJson(res, 404, { error: 'Операция не найдена' });
        return sendJson(res, 200, { code: op.code, bsl: generateBslDebugModule(op) });
      }

      if (pathname === '/api/admin/labels/compile' && req.method === 'POST') {
        const body = await readJson(req);
        return sendJson(res, 200, { format: body.format || 'ZPL', raw: compileLabel(body) });
      }

      if (pathname === '/api/admin/barcode/parse' && req.method === 'POST') {
        const { code } = await readJson(req);
        return sendJson(res, 200, parseBarcode(code));
      }

      if (pathname === '/api/admin/partners/reset-stoplist' && req.method === 'POST') {
        for (const p of db.partners) p.inStopList = false;
        return sendJson(res, 200, { ok: true, partners: db.partners });
      }

      // ======================================================================
      // 3. STATIC WEB UI (Конструктор + Эмулятор ТСД)
      // ======================================================================
      return serveStatic(pathname, res);
    } catch (err) {
      return sendJson(res, 500, { error: err.message });
    }
  });

  return { server, db, engine };
}

function requireAuth(req, engine) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return null;
  return engine.verifyToken(header.slice(7));
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => { data += chunk; });
    req.on('end', () => {
      if (!data) return resolve({});
      try { resolve(JSON.parse(data)); } catch (e) { reject(new Error('Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg'
};

function serveStatic(pathname, res) {
  const rel = pathname === '/' ? '/index.html' : pathname;
  const fullPath = path.resolve(PUBLIC_DIR, `.${rel}`);
  if (!fullPath.startsWith(PUBLIC_DIR) || !fs.existsSync(fullPath)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }
  const ext = path.extname(fullPath);
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(fullPath).pipe(res);
}

// Direct CLI entrypoint
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3100);
  const { server } = createAppServer();
  server.listen(port, () => {
    console.log(`Mobile1C Platform server listening on http://localhost:${port}`);
    console.log(`  - Visual 1C Constructor & Telemetry: http://localhost:${port}/`);
    console.log(`  - REST API (1C HTTP-service):        http://localhost:${port}/hs/mobile_platform/v1/`);
  });
}
