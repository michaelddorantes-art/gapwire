import {
  analyzeSymbol,
  discoverGappers,
  getStatus,
  parseFloatShares,
  scanSymbols,
} from '../src/agent.js';
import { buildLiveCheckReport, etNow } from '../src/liveCheck.js';

const MAX_BODY_LENGTH = 100_000;

function json(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function positiveNumber(value, fallback, max = Infinity) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return fallback;
  return Math.min(numeric, max);
}

async function readBody(request) {
  const raw = await request.text();
  if (raw.length > MAX_BODY_LENGTH) throw new Error('Request body is too large.');
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error('Invalid JSON body.');
  }
}

function errorStatus(message) {
  if (/valid US ticker|at least one|not enough|no intraday|No chart/i.test(message)) return 400;
  if (/Could not load|request failed|unexpected|timed out|timeout|aborted|fetch failed/i.test(message)) {
    return 502;
  }
  return 500;
}

async function handleApi(request, url, env) {
  if (url.pathname === '/api/status' && request.method === 'GET') {
    return json(200, getStatus(env));
  }

  if (url.pathname === '/api/scan' && request.method === 'GET') {
    const raw = url.searchParams.get('symbols') || '';
    const symbols = raw
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
    const accountSize = positiveNumber(url.searchParams.get('accountSize'), 25_000);
    const riskPct = positiveNumber(url.searchParams.get('riskPct'), 1, 10);
    const result = await scanSymbols(symbols, { accountSize, riskPct, env });
    return json(200, result);
  }

  if (url.pathname === '/api/live-check' && request.method === 'GET') {
    const et = etNow();
    let payload = null;
    const requestFailures = [];
    try {
      payload = await discoverGappers({ limit: 6, env });
    } catch (error) {
      requestFailures.push(`Request failed: ${error?.message || error}`);
    }
    const report = buildLiveCheckReport({
      payload,
      requestFailures,
      et,
      url: `${url.origin}/api/discover?limit=6`,
    });
    return json(report.status === 'FAIL' ? 503 : 200, report);
  }

  if (url.pathname === '/api/discover' && request.method === 'GET') {
    const accountSize = positiveNumber(url.searchParams.get('accountSize'), 25_000);
    const riskPct = positiveNumber(url.searchParams.get('riskPct'), 1, 10);
    const limit = positiveNumber(url.searchParams.get('limit'), 6);
    const minGapPct = Number(url.searchParams.get('minGapPct')) || undefined;
    const result = await discoverGappers({ limit, minGapPct, accountSize, riskPct, env });
    return json(200, result);
  }

  if (url.pathname === '/api/analyze' && request.method === 'POST') {
    const body = await readBody(request);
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
      env,
    });
    return json(200, result);
  }

  if (url.pathname.startsWith('/api/')) {
    return json(404, { error: 'API route not found.' });
  }

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return json(405, { error: 'Method not allowed.' });
  }

  return env.ASSETS.fetch(request);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      return await handleApi(request, url, env);
    } catch (error) {
      const message = String(error?.message || 'Request failed.');
      return json(errorStatus(message), { error: message });
    }
  },
};
