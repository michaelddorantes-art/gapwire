const UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

const CACHE_TTL_MS = 25_000;
const cache = new Map();
const MARKET_TZ = 'America/New_York';

export const SYMBOL_PATTERN = /^[A-Z][A-Z0-9.-]{0,9}$/;
export const DATA_SOURCE = 'TradingView screener, CNBC public data, and Google News RSS';

export function normalizeSymbol(value) {
  return String(value || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
}

async function fetchText(url, timeoutMs = 15_000, fetchImpl = fetch) {
  const response = await fetchImpl(url, {
    headers: {
      'User-Agent': UA,
      Accept: 'application/json,text/plain,application/xml,*/*',
      'Accept-Language': 'en-US,en;q=0.9',
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    throw new Error(`Market data request failed (${response.status})`);
  }
  return response.text();
}

async function fetchJson(url, timeoutMs, fetchImpl = fetch) {
  const text = await fetchText(url, timeoutMs, fetchImpl);
  if (text.trim().startsWith('<')) {
    throw new Error('Market data returned an unexpected page');
  }
  return JSON.parse(text);
}

function zonedParts(epochSeconds, timeZone) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const parts = Object.fromEntries(
    formatter
      .formatToParts(new Date(epochSeconds * 1000))
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, part.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

function parseCnbcChart(payload, { intraday = false } = {}) {
  const barsRaw = payload?.barData?.priceBars;
  if (!Array.isArray(barsRaw) || !barsRaw.length) {
    throw new Error('No chart data returned');
  }

  const bars = [];
  for (const raw of barsRaw) {
    const tsMs = Number(raw.tradeTimeinMills);
    const open = Number(raw.open);
    const high = Number(raw.high);
    const low = Number(raw.low);
    const close = Number(raw.close);
    if (![tsMs, open, high, low, close].every(Number.isFinite) || high < low) continue;

    const { date, minutes } = zonedParts(tsMs / 1000, MARKET_TZ);
    const bar = {
      ts: Math.floor(tsMs / 1000),
      date,
      open,
      high,
      low,
      close,
      volume: Math.max(0, Number(raw.volume) || 0),
    };
    if (intraday) {
      bar.minutes = minutes;
      bar.session = minutes < 570 ? 'pre' : minutes < 960 ? 'regular' : 'after';
    }
    bars.push(bar);
  }

  const deduped = new Map();
  for (const bar of bars) deduped.set(intraday ? bar.ts : bar.date, bar);
  return [...deduped.values()].sort((a, b) =>
    intraday ? a.ts - b.ts : a.date.localeCompare(b.date),
  );
}

function parseCompactNumber(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const text = String(value || '').trim().replace(/,/g, '');
  const match = text.match(/^(-?\d+(?:\.\d+)?)\s*([KMBT])?$/i);
  if (!match) return null;
  const base = Number(match[1]);
  const multipliers = { K: 1e3, M: 1e6, B: 1e9, T: 1e12 };
  return base * (match[2] ? multipliers[match[2].toUpperCase()] : 1);
}

function parsePlainNumber(value) {
  const numeric = Number(String(value ?? '').replace(/[$,%\s,]/g, ''));
  return Number.isFinite(numeric) ? numeric : null;
}

function parseCnbcQuote(payload) {
  const quote = payload?.FormattedQuoteResult?.FormattedQuote?.[0];
  if (!quote) return null;
  const extended = quote.ExtendedMktQuote
    ? {
        type: quote.ExtendedMktQuote.type || null,
        last: parsePlainNumber(quote.ExtendedMktQuote.last),
        volume: parsePlainNumber(quote.ExtendedMktQuote.volume),
        lastTime: quote.ExtendedMktQuote.last_time || null,
      }
    : null;
  return {
    name: quote.altName || quote.name || null,
    exchange: quote.exchange || null,
    instrumentType: quote.subType || null,
    marketCap: parseCompactNumber(quote.mktcapView),
    sharesOutstanding: parseCompactNumber(quote.sharesout),
    tenDayAvgVolume: parseCompactNumber(quote.tendayavgvol),
    previousClose: parsePlainNumber(quote.previous_day_closing),
    lastPrice: parsePlainNumber(quote.last),
    volume: parsePlainNumber(quote.volume),
    yearHigh: parsePlainNumber(quote.yrhiprice),
    yearLow: parsePlainNumber(quote.yrloprice),
    extended,
  };
}

function decodeXml(value) {
  return String(value || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCharCode(parseInt(code, 16)))
    .trim();
}

const NOISE_HEADLINE_RE =
  /stock price, news, quote|interactive stock chart|options chain|option chain|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\s+\d{4}\s+\d+(?:\.\d+)?\s+(?:call|put)\b|\b(?:call|put)\s+option\b/i;

function parseNewsRss(xml) {
  const items = [...String(xml || '').matchAll(/<item>([\s\S]*?)<\/item>/gi)].slice(0, 24);
  const news = [];
  for (const match of items) {
    const block = match[1];
    const pick = (tag) => {
      const found = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
      return found ? decodeXml(found[1]) : '';
    };
    const rawTitle = pick('title');
    const link = pick('link');
    const pubDate = pick('pubDate');
    if (!rawTitle || NOISE_HEADLINE_RE.test(rawTitle)) continue;
    const split = rawTitle.lastIndexOf(' - ');
    const title = split > 0 ? rawTitle.slice(0, split) : rawTitle;
    const publisher = split > 0 ? rawTitle.slice(split + 3) : 'Google News';
    const published = Date.parse(pubDate);
    news.push({
      title,
      publisher,
      link,
      publishedAt: Number.isFinite(published) ? published : null,
      relatedTickers: [],
    });
  }
  return news.sort((a, b) => (b.publishedAt || 0) - (a.publishedAt || 0)).slice(0, 6);
}

export async function getSymbolData(rawSymbol, options = {}) {
  const symbol = normalizeSymbol(rawSymbol);
  if (!SYMBOL_PATTERN.test(symbol)) {
    throw new Error('Enter a valid US ticker, such as SOUN or RGTI.');
  }

  const fetchImpl = options.fetchImpl || fetch;
  const useCache = options.useCache !== false;
  const nowMs = options.now instanceof Date ? options.now.getTime() : Date.now();
  const cached = cache.get(symbol);
  if (useCache && cached && nowMs - cached.time < CACHE_TTL_MS) {
    return cached.data;
  }

  const encoded = encodeURIComponent(symbol);
  const chartBase = 'https://ts-api.cnbc.com/harmony/app/charts';
  const quoteUrl =
    'https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol' +
    `?symbols=${encoded}&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json&events=1`;
  const newsUrl =
    `https://news.google.com/rss/search?q=${encoded}%20stock%20when:7d&hl=en-US&gl=US&ceid=US:en`;

  const [dailyPayload, intradayPayload, quotePayload, newsXml] = await Promise.all([
    fetchJson(`${chartBase}/1M.json?symbol=${encoded}`, undefined, fetchImpl),
    fetchJson(`${chartBase}/1D.json?symbol=${encoded}`, undefined, fetchImpl),
    fetchJson(quoteUrl, undefined, fetchImpl).catch(() => null),
    fetchText(newsUrl, 10_000, fetchImpl).catch(() => ''),
  ]);

  const dailyBars = parseCnbcChart(dailyPayload);
  const intradayBars = parseCnbcChart(intradayPayload, { intraday: true });
  if (dailyBars.length < 3) throw new Error(`Not enough daily history for ${symbol}.`);
  if (intradayBars.length < 1) throw new Error(`No intraday bars for ${symbol}.`);

  const quote = parseCnbcQuote(quotePayload);
  const companyName = quote?.name || dailyPayload?.barData?.companyName || symbol;
  const data = {
    symbol,
    name: companyName,
    exchange: quote?.exchange || '',
    currency: 'USD',
    instrumentType: quote?.instrumentType || '',
    timeZone: MARKET_TZ,
    dailyBars,
    intradayBars,
    news: parseNewsRss(newsXml),
    quote: quote || {},
    fetchedAt: new Date(nowMs).toISOString(),
  };

  if (useCache) cache.set(symbol, { time: nowMs, data });
  return data;
}
