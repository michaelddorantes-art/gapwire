import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeSymbol, discoverGappers } from '../src/agent.js';
import { fetchPremarketScreener, SCREENER_COLUMNS, SCREENER_URL } from '../src/discovery.js';

function weekdays(start, end) {
  const dates = [];
  const cursor = new Date(`${start}T00:00:00Z`);
  const last = new Date(`${end}T00:00:00Z`);
  while (cursor <= last) {
    const day = cursor.getUTCDay();
    if (day !== 0 && day !== 6) dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

function etTimestamp(date, hour, minute) {
  // Test dates are in December (EST, UTC-5).
  return (
    Date.UTC(
      Number(date.slice(0, 4)),
      Number(date.slice(5, 7)) - 1,
      Number(date.slice(8, 10)),
      hour + 5,
      minute,
      0,
    ) / 1000
  );
}

function cnbcBar(date, hour, minute, open, high, low, close, volume) {
  return {
    open: String(open),
    high: String(high),
    low: String(low),
    close: String(close),
    volume,
    tradeTime: `${date.replaceAll('-', '')}${String(hour).padStart(2, '0')}${String(minute).padStart(2, '0')}00`,
    tradeTimeinMills: etTimestamp(date, hour, minute) * 1000,
  };
}

function screenerRow({
  ticker,
  name,
  exchange = 'NASDAQ',
  gapPct,
  premarketPrice,
  premarketVolume,
  premarketTime,
  avgVolume10d,
  floatShares,
  marketCap,
}) {
  const values = {
    name: ticker,
    description: name,
    close: premarketPrice,
    exchange,
    premarket_close: premarketPrice,
    premarket_change: gapPct,
    premarket_volume: premarketVolume,
    premarket_time: premarketTime,
    average_volume_10d_calc: avgVolume10d,
    market_cap_basic: marketCap,
    float_shares_outstanding: floatShares,
  };
  return {
    s: `${exchange}:${ticker}`,
    d: SCREENER_COLUMNS.map((column) => values[column]),
  };
}

function jsonResponse(payload, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return payload;
    },
    async text() {
      return JSON.stringify(payload);
    },
  };
}

function textResponse(text, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() {
      return text;
    },
    async json() {
      return JSON.parse(text);
    },
  };
}

function createTinyFeed() {
  const daily = weekdays('2026-11-18', '2026-12-29').map((date) =>
    cnbcBar(date, 0, 0, 4.95, 5.6, 4.7, 5.0, 1_000_000),
  );
  const lastDaily = daily[daily.length - 1];
  Object.assign(lastDaily, {
    open: '4.9',
    high: '5.2',
    low: '4.8',
    close: '5.0',
    volume: 1_200_000,
  });

  const intraday = [
    cnbcBar('2026-12-30', 8, 0, 5.3, 5.32, 5.25, 5.3, 200_000),
    cnbcBar('2026-12-30', 8, 1, 5.3, 5.55, 5.28, 5.5, 300_000),
    cnbcBar('2026-12-30', 8, 5, 5.5, 5.52, 5.4, 5.45, 250_000),
  ];

  const calls = [];
  let tinyFetches = 0;

  async function fetchImpl(url, options = {}) {
    const href = String(url);
    const method = options.method || 'GET';
    calls.push({ url: href, method, body: options.body });
    const parsed = new URL(href);

    if (href === SCREENER_URL) {
      return jsonResponse({
        totalCount: 2,
        data: [
          screenerRow({
            ticker: 'TINY',
            name: 'Tiny Test Inc.',
            gapPct: 9,
            premarketPrice: 5.45,
            premarketVolume: 750_000,
            premarketTime: etTimestamp('2026-12-30', 4, 0),
            avgVolume10d: 1_000_000,
            floatShares: 10_000_000,
            marketCap: 60_000_000,
          }),
          screenerRow({
            ticker: 'BIG',
            name: 'Bigger Test Corp.',
            gapPct: 6,
            premarketPrice: 12,
            premarketVolume: 100_000,
            premarketTime: etTimestamp('2026-12-30', 4, 0),
            avgVolume10d: 5_000_000,
            floatShares: 80_000_000,
            marketCap: 2_000_000_000,
          }),
        ],
      });
    }

    if (parsed.hostname === 'ts-api.cnbc.com' && parsed.pathname.endsWith('/1M.json')) {
      const symbol = parsed.searchParams.get('symbol');
      if (symbol !== 'TINY') throw new Error(`Unexpected CNBC daily request for ${symbol}`);
      tinyFetches += 1;
      return jsonResponse({ barData: { companyName: 'Tiny Test Inc.', symbol, priceBars: daily } });
    }

    if (parsed.hostname === 'ts-api.cnbc.com' && parsed.pathname.endsWith('/1D.json')) {
      const symbol = parsed.searchParams.get('symbol');
      if (symbol !== 'TINY') throw new Error(`Unexpected CNBC intraday request for ${symbol}`);
      tinyFetches += 1;
      return jsonResponse({ barData: { companyName: 'Tiny Test Inc.', symbol, priceBars: intraday } });
    }

    if (parsed.hostname === 'quote.cnbc.com') {
      return jsonResponse({
        FormattedQuoteResult: {
          FormattedQuote: [
            {
              altName: 'Tiny Test Inc.',
              exchange: 'NASDAQ',
              subType: 'Common Stock',
              mktcapView: '60M',
              sharesout: '12M',
              previous_day_closing: '5.0',
              last: '5.45',
              volume: '750000',
              ExtendedMktQuote: {
                type: 'PRE_MKT',
                last: '5.45',
                volume: '750000',
                last_time: '2026-12-30T08:05:00-0500',
              },
            },
          ],
        },
      });
    }

    if (parsed.hostname === 'news.google.com') {
      return textResponse(`<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0"><channel>
          <item>
            <title>Tiny Test wins FDA approval for new device - Test Wire</title>
            <link>https://example.com/tiny-fda</link>
            <pubDate>Tue, 30 Dec 2026 11:00:00 GMT</pubDate>
          </item>
        </channel></rss>`);
    }

    throw new Error(`Unexpected feed request: ${href}`);
  }

  return { fetchImpl, calls, getTinyFetches: () => tinyFetches };
}

test('live premarket discovery finds a gapper and completes the Gap-and-Go flow with a mocked feed', async () => {
  const now = new Date('2026-12-30T13:00:00Z'); // 08:00 ET, live premarket
  const feed = createTinyFeed();

  const discoveryResult = await discoverGappers({
    fetchImpl: feed.fetchImpl,
    now,
    limit: 1,
    accountSize: 25_000,
    riskPct: 1,
    useCache: false,
  });

  assert.equal(discoveryResult.discovery.live, true);
  assert.equal(discoveryResult.discovery.windowOpen, true);
  assert.equal(discoveryResult.discovery.stage, 'premarket');
  assert.equal(discoveryResult.discovery.sessionDate, '2026-12-30');
  assert.equal(discoveryResult.discovery.qualified, 2);
  assert.equal(discoveryResult.discovery.selected, 1);
  assert.equal(discoveryResult.errors.length, 0);

  // Only the top-ranked gapper is analyzed.
  assert.equal(discoveryResult.results.length, 1);
  const tiny = discoveryResult.results[0];
  assert.equal(tiny.symbol, 'TINY');
  assert.equal(tiny.discovery.ticker, 'TINY');
  assert.equal(tiny.discovery.gapPct, 9);
  assert.equal(tiny.discovery.floatShares, 10_000_000);

  // The mocked screener was asked for premarket gappers.
  const screenerCall = feed.calls.find((call) => call.url === SCREENER_URL);
  assert.equal(screenerCall.method, 'POST');
  const body = JSON.parse(screenerCall.body);
  assert.ok(body.filter.some((filter) => filter.left === 'premarket_change'));
  assert.ok(body.filter.some((filter) => filter.left === 'premarket_volume'));
  assert.ok(body.filter.some((filter) => filter.left === 'float_shares_outstanding') === false);
  assert.ok(!feed.calls.some((call) => call.url.includes('symbol=BIG')));

  // The full live premarket Gap-and-Go snapshot and plan are produced.
  assert.equal(tiny.snapshot.phase, 'premarket');
  assert.equal(tiny.snapshot.fresh, true);
  assert.equal(tiny.snapshot.previousClose, 5);
  assert.equal(tiny.snapshot.gapPct, 9);
  assert.equal(tiny.snapshot.levels.pdh, 5.2);
  assert.equal(tiny.snapshot.levels.pmh, 5.55);
  assert.equal(tiny.snapshot.metrics.floatSource, 'feed');
  assert.equal(tiny.snapshot.metrics.floatCategory, 'low');
  assert.equal(tiny.snapshot.catalyst.type, 'positive');
  assert.ok(tiny.snapshot.metrics.premarketVolumeRatio > 0.7);

  assert.equal(tiny.rules.setup, 'Gap-and-Go');
  assert.equal(tiny.rules.verdict, 'SETUP');
  assert.ok(tiny.rules.score >= 80, `score was ${tiny.rules.score}`);
  assert.equal(tiny.analysis.source, 'rules');
  assert.equal(tiny.analysis.verdict, 'SETUP');
  assert.ok(tiny.analysis.entry > tiny.snapshot.levels.pmh);
  assert.ok(tiny.analysis.stop < tiny.analysis.entry);
  assert.ok(tiny.analysis.target1 > tiny.analysis.entry);
  assert.ok(tiny.analysis.rr >= 1.2);
  assert.ok(tiny.sizing.shares > 0);
  assert.ok(tiny.analysis.checklist.some((item) => /feed data/.test(item.detail)));

  // "Run agent" re-reads the same mocked feed with the discovery float and keeps the setup.
  const analyzed = await analyzeSymbol('TINY', {
    fetchImpl: feed.fetchImpl,
    now,
    floatShares: tiny.discovery.floatShares,
    floatSource: 'feed',
    useLlm: false,
    useCache: false,
  });
  assert.equal(analyzed.snapshot.phase, 'premarket');
  assert.equal(analyzed.snapshot.fresh, true);
  assert.equal(analyzed.snapshot.metrics.floatSource, 'feed');
  assert.equal(analyzed.analysis.verdict, 'SETUP');
  assert.equal(analyzed.analysis.setup, 'Gap-and-Go');
  assert.ok(feed.getTinyFetches() >= 4);
});

test('discovery does not present stale premarket data as live', async () => {
  const now = new Date('2026-12-30T07:00:00Z'); // 02:00 ET, before premarket
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    if (String(url) !== SCREENER_URL) throw new Error(`Unexpected feed request: ${url}`);
    return jsonResponse({
      totalCount: 1,
      data: [
        screenerRow({
          ticker: 'TINY',
          name: 'Tiny Test Inc.',
          gapPct: 9,
          premarketPrice: 5.45,
          premarketVolume: 750_000,
          premarketTime: etTimestamp('2026-12-29', 4, 0),
          avgVolume10d: 1_000_000,
          floatShares: 10_000_000,
          marketCap: 60_000_000,
        }),
      ],
    });
  };

  const result = await discoverGappers({ fetchImpl, now, limit: 3, useCache: false });
  assert.equal(result.discovery.windowOpen, false);
  assert.equal(result.discovery.live, false);
  assert.equal(result.discovery.sessionDate, '2026-12-29');
  assert.equal(result.results.length, 0);
  assert.match(result.discovery.message, /No live premarket session yet/i);
  assert.equal(calls.length, 1);
});

function discoveryRow(ticker, overrides = {}) {
  return screenerRow({
    ticker,
    name: `${ticker} Test Inc.`,
    gapPct: 9,
    premarketPrice: 5.45,
    premarketVolume: 750_000,
    premarketTime: etTimestamp('2026-12-30', 4, 0),
    avgVolume10d: 1_000_000,
    floatShares: 10_000_000,
    marketCap: 60_000_000,
    ...overrides,
  });
}

test('discovery uses the premarket price cap and a custom gap threshold', async () => {
  const now = new Date('2026-12-30T13:00:00Z'); // 08:00 ET, live premarket
  const pricey = discoveryRow('PRICEY', { premarketPrice: 31 });
  // The screener result can disagree with the requested price range.
  pricey.d[SCREENER_COLUMNS.indexOf('close')] = 25;
  const rows = [
    discoveryRow('GOOD'),
    pricey,
    discoveryRow('LOWGAP', { gapPct: 5 }),
    discoveryRow('STALE', { premarketTime: etTimestamp('2026-12-29', 4, 0) }),
    discoveryRow('FUTURE', { premarketTime: etTimestamp('2026-12-31', 4, 0) }),
  ];
  const fetchImpl = async (url, options = {}) => {
    assert.equal(String(url), SCREENER_URL);
    const body = JSON.parse(options.body);
    assert.ok(body.filter.some((filter) => filter.left === 'premarket_close' && filter.right[0] === 1 && filter.right[1] === 30));
    return jsonResponse({ totalCount: rows.length, data: rows });
  };

  const strict = await fetchPremarketScreener({ fetchImpl, now, minGapPct: 6 });
  assert.equal(strict.windowOpen, true);
  assert.equal(strict.live, true);
  assert.equal(strict.minGapPct, 6);
  assert.deepEqual(strict.rows.map((row) => row.ticker), ['GOOD']);
  assert.equal(strict.sessionDate, '2026-12-30');
  assert.equal(strict.lastSessionDate, '2026-12-30');

  const normal = await fetchPremarketScreener({ fetchImpl, now });
  assert.equal(normal.minGapPct, 4);
  assert.deepEqual(normal.rows.map((row) => row.ticker), ['GOOD', 'LOWGAP']);
});

test('discovery stays not live when only stale or future rows match during the premarket window', async () => {
  const now = new Date('2026-12-30T13:00:00Z'); // 08:00 ET, live premarket
  let calls = 0;
  const fetchImpl = async (url) => {
    assert.equal(String(url), SCREENER_URL);
    calls += 1;
    return jsonResponse({
      totalCount: 2,
      data: [
        discoveryRow('STALE', { premarketTime: etTimestamp('2026-12-29', 4, 0) }),
        discoveryRow('FUTURE', { premarketTime: etTimestamp('2026-12-31', 4, 0) }),
      ],
    });
  };

  const result = await discoverGappers({ fetchImpl, now, limit: 3, useCache: false });
  assert.equal(result.discovery.windowOpen, true);
  assert.equal(result.discovery.live, false);
  assert.equal(result.discovery.sessionDate, '2026-12-29');
  assert.equal(result.results.length, 0);
  assert.match(result.discovery.message, /No live premarket gappers/i);
  assert.equal(calls, 1);
});

test('discovery is closed on weekends even with matching rows from Friday', async () => {
  const now = new Date('2026-12-26T15:00:00Z'); // Saturday 10:00 ET
  const fetchImpl = async () =>
    jsonResponse({
      totalCount: 1,
      data: [discoveryRow('FRI', { premarketTime: etTimestamp('2026-12-25', 4, 0) })],
    });

  const result = await discoverGappers({ fetchImpl, now, limit: 3, useCache: false });
  assert.equal(result.discovery.windowOpen, false);
  assert.equal(result.discovery.live, false);
  assert.equal(result.discovery.stage, 'closed');
  assert.equal(result.discovery.lastSessionDate, '2026-12-25');
  assert.equal(result.results.length, 0);
});
