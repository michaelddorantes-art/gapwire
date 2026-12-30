import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  analyzeSymbol,
  discoverGappers,
  getStatus,
  parseFloatShares,
  scanSymbols,
} from './src/agent.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT) || 3000;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
};

function positiveNumber(value, fallback, max = Infinity) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return fallback;
  return Math.min(numeric, max);
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readBody(req) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 100_000) throw new Error('Request body is too large.');
  }
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error('Invalid JSON body.');
  }
}

async function serveStatic(pathname, res) {
  const safePath = pathname === '/' ? '/index.html' : pathname;
  const filePath = path.resolve(PUBLIC_DIR, `.${safePath}`);
  if (!filePath.startsWith(PUBLIC_DIR + path.sep)) {
    sendJson(res, 403, { error: 'Forbidden' });
    return;
  }

  try {
    const info = await stat(filePath);
    if (!info.isFile()) throw new Error('Not a file');
    const content = await readFile(filePath);
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Content-Length': content.length,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'SAMEORIGIN',
    });
    res.end(content);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  }
}

const server = http.createServer(async (req, res) => {
  const requestUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  try {
    if (requestUrl.pathname === '/api/status' && req.method === 'GET') {
      sendJson(res, 200, getStatus());
      return;
    }

    if (requestUrl.pathname === '/api/scan' && req.method === 'GET') {
      const raw = requestUrl.searchParams.get('symbols') || '';
      const symbols = raw.split(',').map((item) => item.trim()).filter(Boolean);
      const accountSize = positiveNumber(requestUrl.searchParams.get('accountSize'), 25_000);
      const riskPct = positiveNumber(requestUrl.searchParams.get('riskPct'), 1, 10);
      const result = await scanSymbols(symbols, { accountSize, riskPct });
      sendJson(res, 200, result);
      return;
    }

    if (requestUrl.pathname === '/api/discover' && req.method === 'GET') {
      const accountSize = positiveNumber(requestUrl.searchParams.get('accountSize'), 25_000);
      const riskPct = positiveNumber(requestUrl.searchParams.get('riskPct'), 1, 10);
      const limit = positiveNumber(requestUrl.searchParams.get('limit'), 6);
      const minGapPct = Number(requestUrl.searchParams.get('minGapPct')) || undefined;
      const result = await discoverGappers({ limit, minGapPct, accountSize, riskPct });
      sendJson(res, 200, result);
      return;
    }

    if (requestUrl.pathname === '/api/analyze' && req.method === 'POST') {
      const body = await readBody(req);
      const accountSize = positiveNumber(body.accountSize, 25_000);
      const riskPct = positiveNumber(body.riskPct, 1, 10);
      const manualFloatM = parseFloatShares(body.floatM);
      const feedFloatShares = manualFloatM === null ? parseFloatShares(body.feedFloatShares) : null;
      const floatShares = manualFloatM === null ? feedFloatShares : manualFloatM * 1_000_000;
      const floatSource = manualFloatM !== null ? 'manual' : feedFloatShares ? 'feed' : 'none';
      const result = await analyzeSymbol(body.symbol, {
        floatShares,
        floatSource,
        accountSize,
        riskPct,
        useLlm: body.useLlm !== false,
      });
      sendJson(res, 200, result);
      return;
    }

    if (requestUrl.pathname.startsWith('/api/')) {
      sendJson(res, 404, { error: 'API route not found.' });
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendJson(res, 405, { error: 'Method not allowed.' });
      return;
    }

    await serveStatic(requestUrl.pathname, res);
  } catch (error) {
    const message = String(error?.message || 'Request failed.');
    const status = /valid US ticker|at least one|not enough|no intraday|No chart/i.test(message)
      ? 400
      : /Could not load|request failed|unexpected|timed out|fetch failed/i.test(message)
        ? 502
        : 500;
    console.error(`[${new Date().toISOString()}] ${req.method} ${requestUrl.pathname}: ${message}`);
    sendJson(res, status, { error: message });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Gapwire agent is running at http://localhost:${PORT}`);
});
