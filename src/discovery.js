import { SYMBOL_PATTERN } from './marketData.js';

export const SCREENER_URL = 'https://scanner.tradingview.com/america/scan';
const MARKET_TZ = 'America/New_York';
const ALLOWED_EXCHANGES = new Set(['NASDAQ', 'NYSE', 'AMEX']);

export const DISCOVERY_FILTERS = {
  minGapPct: 4,
  minPremarketVolume: 50_000,
  minPrice: 1,
  maxPrice: 30,
  minMarketCap: 50_000_000,
  maxMarketCap: 3_000_000_000,
};

export const SCREENER_COLUMNS = [
  'name',
  'description',
  'close',
  'exchange',
  'premarket_close',
  'premarket_change',
  'premarket_volume',
  'premarket_time',
  'average_volume_10d_calc',
  'market_cap_basic',
  'float_shares_outstanding',
];

const SCREENER_HEADERS = {
  'Content-Type': 'application/json',
  Accept: 'application/json',
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
  Origin: 'https://www.tradingview.com',
  Referer: 'https://www.tradingview.com/',
};

function zonedParts(epochMs, timeZone = MARKET_TZ) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      weekday: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(epochMs))
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, part.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
    weekday: parts.weekday,
  };
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function cleanNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function premarketStage(minutes) {
  if (minutes < 240) return 'closed';
  if (minutes < 570) return 'premarket';
  if (minutes < 960) return 'open';
  return 'after-hours';
}

function rankSignal(signal, minGapPct) {
  const gapScore = clamp((signal.gapPct - minGapPct) / 12, 0, 1) * 35;
  const volumeScore = clamp((signal.premarketVolumeRatio ?? 0) / 0.5, 0, 1) * 35;
  const floatScore =
    signal.floatShares === null
      ? 5
      : signal.floatShares <= 20_000_000
        ? 20
        : signal.floatShares <= 50_000_000
          ? 14
          : signal.floatShares <= 100_000_000
            ? 8
            : 3;
  const capScore =
    signal.marketCap <= 500_000_000 ? 10 : signal.marketCap <= 1_500_000_000 ? 6 : 3;
  return Math.round(gapScore + volumeScore + floatScore + capScore);
}

function parseSignal(row, columns, minGapPct) {
  const raw = Object.fromEntries(columns.map((column, index) => [column, row?.d?.[index]]));
  const ticker = String(raw.name || row?.s?.split(':').pop() || '')
    .trim()
    .toUpperCase();
  const exchange = String(raw.exchange || row?.s?.split(':')[0] || '').toUpperCase();
  if (!SYMBOL_PATTERN.test(ticker) || !ALLOWED_EXCHANGES.has(exchange)) return null;

  const gapPct = cleanNumber(raw.premarket_change);
  const premarketPrice = cleanNumber(raw.premarket_close);
  const premarketVolume = cleanNumber(raw.premarket_volume);
  const premarketTime = cleanNumber(raw.premarket_time);
  const marketCap = cleanNumber(raw.market_cap_basic);
  if (
    gapPct === null ||
    premarketPrice === null ||
    premarketVolume === null ||
    premarketTime === null ||
    marketCap === null
  ) {
    return null;
  }

  if (
    gapPct < minGapPct ||
    premarketVolume < DISCOVERY_FILTERS.minPremarketVolume ||
    premarketPrice < DISCOVERY_FILTERS.minPrice ||
    premarketPrice > DISCOVERY_FILTERS.maxPrice ||
    marketCap < DISCOVERY_FILTERS.minMarketCap ||
    marketCap > DISCOVERY_FILTERS.maxMarketCap
  ) {
    return null;
  }

  const avgVolume10d = cleanNumber(raw.average_volume_10d_calc);
  const floatShares = cleanNumber(raw.float_shares_outstanding);
  const sessionDate = zonedParts(premarketTime * 1000).date;
  const signal = {
    ticker,
    name: String(raw.description || ticker),
    exchange,
    premarketPrice,
    gapPct: Math.round(gapPct * 100) / 100,
    premarketVolume: Math.round(premarketVolume),
    premarketVolumeRatio:
      avgVolume10d && avgVolume10d > 0
        ? Math.round((premarketVolume / avgVolume10d) * 100) / 100
        : null,
    avgVolume10d: avgVolume10d && avgVolume10d > 0 ? Math.round(avgVolume10d) : null,
    floatShares: floatShares && floatShares > 0 ? Math.round(floatShares) : null,
    marketCap: Math.round(marketCap),
    sessionDate,
  };
  signal.discoveryScore = rankSignal(signal, minGapPct);
  return signal;
}

function screenerBody(minGapPct) {
  const filters = DISCOVERY_FILTERS;
  return {
    filter: [
      {
        left: 'market_cap_basic',
        operation: 'in_range',
        right: [filters.minMarketCap, filters.maxMarketCap],
      },
      { left: 'premarket_close', operation: 'in_range', right: [filters.minPrice, filters.maxPrice] },
      { left: 'premarket_change', operation: 'greater', right: minGapPct },
      { left: 'premarket_volume', operation: 'greater', right: filters.minPremarketVolume },
    ],
    options: { lang: 'en' },
    markets: ['america'],
    symbols: { query: { types: ['stock', 'dr'] }, tickers: [] },
    columns: SCREENER_COLUMNS,
    sort: { sortBy: 'premarket_change', sortOrder: 'desc' },
    range: [0, 100],
  };
}

export async function fetchPremarketScreener(options = {}) {
  const fetchImpl = options.fetchImpl || fetch;
  const now = options.now instanceof Date ? options.now : new Date();
  const requestedGap = Number(options.minGapPct);
  const minGapPct = Number.isFinite(requestedGap)
    ? clamp(requestedGap, 3, 50)
    : DISCOVERY_FILTERS.minGapPct;
  const nowZoned = zonedParts(now.getTime());
  const weekend = nowZoned.weekday === 'Sat' || nowZoned.weekday === 'Sun';
  const windowOpen = !weekend && nowZoned.minutes >= 240;

  let response;
  try {
    response = await fetchImpl(SCREENER_URL, {
      method: 'POST',
      headers: SCREENER_HEADERS,
      body: JSON.stringify(screenerBody(minGapPct)),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    throw new Error(`Screener request failed: ${error?.message || 'network error'}`);
  }
  if (!response.ok) throw new Error(`Screener request failed (${response.status})`);

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error('Screener returned invalid data.');
  }

  const rows = Array.isArray(payload?.data) ? payload.data : [];
  const parsed = rows
    .map((row) => parseSignal(row, SCREENER_COLUMNS, minGapPct))
    .filter(Boolean);
  parsed.sort(
    (a, b) =>
      b.discoveryScore - a.discoveryScore ||
      b.gapPct - a.gapPct ||
      b.premarketVolume - a.premarketVolume,
  );

  const unique = [];
  const seen = new Set();
  for (const signal of parsed) {
    if (seen.has(signal.ticker)) continue;
    seen.add(signal.ticker);
    unique.push(signal);
  }

  const sessionRows = unique.filter((signal) => signal.sessionDate === nowZoned.date);
  const pastSessions = unique.filter((signal) => signal.sessionDate <= nowZoned.date);
  const lastSessionDate = pastSessions.map((signal) => signal.sessionDate).sort().at(-1) || null;
  const live = windowOpen && sessionRows.length > 0;

  return {
    live,
    windowOpen,
    minGapPct,
    stage: weekend ? 'closed' : premarketStage(nowZoned.minutes),
    sessionDate: live ? nowZoned.date : lastSessionDate,
    lastSessionDate,
    totalScanned: Math.max(Number(payload?.totalCount) || 0, rows.length),
    rows: live ? sessionRows : [],
  };
}
