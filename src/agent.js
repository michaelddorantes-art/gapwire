import { DATA_SOURCE, getSymbolData, normalizeSymbol, SYMBOL_PATTERN } from './marketData.js';
import { DISCOVERY_FILTERS, fetchPremarketScreener } from './discovery.js';
import {
  buildSnapshot,
  compactSnapshot,
  computeSizing,
  mergeLlmResult,
  runRules,
} from './strategy.js';

export const MAX_SYMBOLS = 8;
export const DISCLAIMER =
  'Educational analysis only. Not financial advice. No orders are placed. Small-cap stocks are volatile, and market data may be delayed.';

export function getLlmConfig(env) {
  const source =
    env && typeof env === 'object'
      ? env
      : typeof process !== 'undefined' && process.env
        ? process.env
        : {};
  const apiKey = String(source.BASETEN_API_KEY || '').trim();
  const model = String(source.BASETEN_MODEL_ID || '').trim();
  const rawUrl = String(source.BASETEN_API_URL || 'https://inference.baseten.co/v1/chat/completions').trim();
  let url = rawUrl.replace(/\/+$/, '');
  if (!/\/chat\/completions$/.test(url)) url = `${url}/chat/completions`;
  return { apiKey, model, url, configured: Boolean(apiKey && model) };
}

export function getStatus(env) {
  const llm = getLlmConfig(env);
  return {
    llmConfigured: llm.configured,
    llmModel: llm.configured ? llm.model : null,
    dataSource: DATA_SOURCE,
    disclaimer: DISCLAIMER,
  };
}

const SYSTEM_PROMPT = `You are Gapwire, a disciplined small-cap momentum trading analyst. You apply one strategy: Small-Cap Momentum Gap-and-Go with Historical Resistance Levels, in the style taught by Ross Cameron.

You analyze evidence and produce a plan. You never execute orders, never manage money, and never promise returns. This is educational analysis, not financial advice.

STRATEGY CHECKLIST
1. Premarket scan: small-cap price band, high relative volume, meaningful premarket gap (4% or more is useful), low float, and a real catalyst.
2. Previous-day levels: previous-day high (PDH), low (PDL), close (PDC), premarket high (PMH), historical swing levels, and prior breakout or rejection points. A broken resistance level can become support.
3. Setups: Gap-and-Go, Micro Pullback, Flat-Top Breakout, High-of-Day Breakout.
4. Confirmation: rising volume, price action holding the breakout, VWAP positioning, Level 2 and time-and-sales. You do not have Level 2 or time-and-sales data unless it appears in the evidence. If it is missing, say it must be checked live.
5. Trade management: a predetermined stop, no chasing extended moves, taking profits into strength, and exiting when the setup fails.

HARD RULES
- Use only the supplied evidence. Do not invent prices, news, float, volume, or market-cap data.
- A recent offering or dilution headline means AVOID.
- If price is below $1, AVOID.
- If freshData is false, there is no live premarket gap. Use verdict WATCH, NO_TRADE, or AVOID. Never use SETUP. Treat the entry as a watch level only.
- Never use SETUP when the gap is below 3%.
- Never chase. If price is already more than 5% above PMH or 8% above VWAP, use WATCH or a Micro Pullback plan with a lower pullback entry.
- Respect overhead historical resistance. Targets should sit before or at a real resistance level when one exists.
- The baseline price plan was computed by deterministic code. Keep its numbers unless the evidence clearly requires a change. Any changed plan must satisfy: stop < entry < target1 <= target2, stop is 1% to 9% below entry, entry is within 12% of the last price, and reward-to-risk is at least 1.2.
- Missing float is not a pass. Mark it as a warning and say float must be confirmed.

OUTPUT
Return one valid JSON object only. No markdown or commentary. Use exactly this shape:
{
  "verdict": "SETUP" | "WATCH" | "NO_TRADE" | "AVOID",
  "setup": "Gap-and-Go" | "Micro Pullback" | "Flat-Top Breakout" | "High-of-Day Breakout" | "Next-session prep" | "No setup",
  "confidence": number from 0 to 100,
  "entry": number or null,
  "stop": number or null,
  "target1": number or null,
  "target2": number or null,
  "thesis": "2 to 4 short sentences",
  "entryNote": "one sentence about the trigger or why to wait",
  "checklist": [{"label": "short label", "status": "pass" | "warn" | "fail", "detail": "one sentence"}],
  "risks": ["short risk statements"],
  "management": ["short management rules"],
  "catalystRead": "one or two sentences on the news",
  "levelsRead": "one or two sentences on the level map"
}
Give 6 to 8 checklist items. Cover the gap, relative volume, float, catalyst, prior-day levels, confirmation, no-chasing rule, and reward-risk. Write in plain English.`;

function buildUserPrompt(snapshot, baseline, sizing) {
  const evidence = {
    generatedAt: snapshot.generatedAt,
    phase: snapshot.phase,
    freshData: snapshot.fresh,
    context:
      snapshot.fresh
        ? 'Live premarket or session data is available.'
        : 'No live premarket data yet. Levels come from the last completed session.',
    snapshot: compactSnapshot(snapshot),
    baseline: {
      score: baseline.rules.score,
      scoreBreakdown: baseline.rules.breakdown,
      verdict: baseline.rules.verdict,
      setup: baseline.rules.setup,
      gates: baseline.rules.gates,
      missing: baseline.rules.missing,
      extended: baseline.rules.extended,
      plan: baseline.plan,
      sizing,
    },
  };
  return `Analyze this candidate and return the JSON object described in your instructions.\n\n${JSON.stringify(evidence, null, 2)}`;
}

function extractContent(payload) {
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((part) => (typeof part === 'string' ? part : part?.text || '')).join('');
  }
  throw new Error('The model returned no text content.');
}

function parseJsonObject(text) {
  const cleaned = String(text || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) return JSON.parse(cleaned.slice(start, end + 1));
    throw new Error('The model response did not contain valid JSON.');
  }
}

async function requestCompletion(config, body) {
  const response = await fetch(config.url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(40_000),
  });

  if (!response.ok) {
    const detail = (await response.text().catch(() => '')).slice(0, 240);
    const error = new Error(`LLM request failed (${response.status})${detail ? `: ${detail}` : ''}`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

async function callLlm(config, snapshot, baseline, sizing) {
  const messages = [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: buildUserPrompt(snapshot, baseline, sizing) },
  ];
  const baseBody = {
    model: config.model,
    messages,
    temperature: 0.15,
    max_tokens: 1600,
  };

  let payload;
  try {
    payload = await requestCompletion(config, {
      ...baseBody,
      response_format: { type: 'json_object' },
    });
  } catch (error) {
    // Some OpenAI-compatible models do not support response_format. Retry once without it.
    if (error.status === 400 || error.status === 422) {
      payload = await requestCompletion(config, baseBody);
    } else {
      throw error;
    }
  }

  return parseJsonObject(extractContent(payload));
}

function publicResult(snapshot, baseline, analysis, sizing, meta) {
  return {
    snapshot,
    rules: baseline.rules,
    analysis,
    sizing,
    meta,
  };
}

async function analyzeData(data, options = {}) {
  const snapshot = buildSnapshot(data, {
    now: options.now,
    floatShares: options.floatShares,
    floatSource: options.floatSource,
  });
  const baseline = runRules(snapshot);
  const accountSize = Number.isFinite(Number(options.accountSize))
    ? Number(options.accountSize)
    : 25_000;
  const riskPct = Number.isFinite(Number(options.riskPct)) ? Number(options.riskPct) : 1;
  const baselineSizing = computeSizing(
    baseline.analysis.entry,
    baseline.analysis.stop,
    accountSize,
    riskPct,
  );
  const config = getLlmConfig(options.env);
  const meta = {
    dataSource: DATA_SOURCE,
    dataFetchedAt: data.fetchedAt,
    llmConfigured: config.configured,
    llmUsed: false,
    llmError: null,
    disclaimer: DISCLAIMER,
  };

  let analysis = baseline.analysis;
  if (options.useLlm && config.configured) {
    try {
      const raw = await callLlm(config, snapshot, baseline, baselineSizing);
      analysis = mergeLlmResult(raw, snapshot, baseline.rules, baseline.analysis, {
        model: config.model,
      });
      meta.llmUsed = true;
    } catch (error) {
      meta.llmError = String(error?.message || 'LLM request failed').slice(0, 300);
      analysis = {
        ...baseline.analysis,
        thesis: `${baseline.analysis.thesis} The LLM was unavailable, so this is the rules-based analysis.`,
      };
    }
  }

  const sizing = computeSizing(analysis.entry, analysis.stop, accountSize, riskPct);
  return publicResult(snapshot, baseline, analysis, sizing, meta);
}

export function parseFloatShares(value) {
  if (value === null || value === undefined || value === '') return null;
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  return numeric;
}

export async function analyzeSymbol(rawSymbol, options = {}) {
  const symbol = normalizeSymbol(rawSymbol);
  if (!SYMBOL_PATTERN.test(symbol)) {
    throw new Error('Enter a valid US ticker, such as SOUN or RGTI.');
  }
  const data = await getSymbolData(symbol, {
    fetchImpl: options.fetchImpl,
    now: options.now,
    useCache: options.useCache,
  });
  const result = await analyzeData(data, {
    ...options,
    floatSource: options.floatShares ? options.floatSource || 'manual' : 'none',
    useLlm: options.useLlm !== false,
  });
  return { ...result, symbol };
}

export async function scanSymbols(rawSymbols, options = {}) {
  const symbols = [];
  for (const value of rawSymbols || []) {
    const symbol = normalizeSymbol(value);
    if (SYMBOL_PATTERN.test(symbol) && !symbols.includes(symbol)) symbols.push(symbol);
    if (symbols.length >= MAX_SYMBOLS) break;
  }
  if (!symbols.length) {
    throw new Error('Enter at least one valid US ticker.');
  }

  const settled = await Promise.all(
    symbols.map(async (symbol) => {
      try {
        const data = await getSymbolData(symbol, {
          fetchImpl: options.fetchImpl,
          now: options.now,
          useCache: options.useCache,
        });
        const feedFloat = options.floatOverrides?.[symbol] || null;
        const result = await analyzeData(data, {
          ...options,
          floatShares: feedFloat,
          floatSource: feedFloat ? 'feed' : 'none',
          useLlm: false,
        });
        return { symbol, ok: true, ...result };
      } catch (error) {
        return {
          symbol,
          ok: false,
          error: String(error?.message || 'Could not load market data.').slice(0, 200),
        };
      }
    }),
  );

  const results = settled
    .filter((item) => item.ok)
    .sort(
      (a, b) =>
        b.rules.score - a.rules.score ||
        (b.snapshot.gapPct ?? 0) - (a.snapshot.gapPct ?? 0) ||
        a.symbol.localeCompare(b.symbol),
    );
  const errors = settled.filter((item) => !item.ok);
  if (!results.length) {
    throw new Error(errors[0]?.error || 'Could not load market data for those tickers.');
  }

  return {
    generatedAt: (options.now instanceof Date ? options.now : new Date()).toISOString(),
    llmConfigured: getLlmConfig(options.env).configured,
    dataSource: DATA_SOURCE,
    disclaimer: DISCLAIMER,
    results,
    errors,
  };
}

export async function discoverGappers(options = {}) {
  const fetchImpl = options.fetchImpl || fetch;
  const now = options.now instanceof Date ? options.now : new Date();
  const limit = Math.min(MAX_SYMBOLS, Math.max(1, Math.trunc(Number(options.limit)) || 6));
  const screen = await fetchPremarketScreener({
    fetchImpl,
    now,
    minGapPct: options.minGapPct,
  });

  const discovery = {
    live: screen.live,
    windowOpen: screen.windowOpen,
    stage: screen.stage,
    sessionDate: screen.sessionDate,
    lastSessionDate: screen.lastSessionDate,
    qualified: screen.rows.length,
    totalScanned: screen.totalScanned,
    selected: 0,
    limit,
    minGapPct: screen.minGapPct,
    filters: DISCOVERY_FILTERS,
    message: null,
  };

  if (!screen.live) {
    discovery.message = screen.windowOpen
      ? 'No live premarket gappers match the filters yet.'
      : 'No live premarket session yet. Discovery starts at 4:00 AM ET on trading days.';
    return {
      generatedAt: now.toISOString(),
      llmConfigured: getLlmConfig(options.env).configured,
      dataSource: DATA_SOURCE,
      disclaimer: DISCLAIMER,
      discovery,
      results: [],
      errors: [],
    };
  }

  const selected = screen.rows.slice(0, limit);
  const floatOverrides = Object.fromEntries(
    selected.filter((signal) => signal.floatShares).map((signal) => [signal.ticker, signal.floatShares]),
  );
  const scan = await scanSymbols(
    selected.map((signal) => signal.ticker),
    {
      fetchImpl,
      now,
      accountSize: options.accountSize,
      riskPct: options.riskPct,
      floatOverrides,
      useCache: options.useCache,
      env: options.env,
    },
  );
  const signals = new Map(selected.map((signal) => [signal.ticker, signal]));
  const results = scan.results.map((result) => ({
    ...result,
    discovery: signals.get(result.symbol) || null,
  }));
  discovery.selected = results.length;

  return {
    generatedAt: now.toISOString(),
    llmConfigured: getLlmConfig(options.env).configured,
    dataSource: DATA_SOURCE,
    disclaimer: DISCLAIMER,
    discovery,
    results,
    errors: scan.errors,
  };
}
