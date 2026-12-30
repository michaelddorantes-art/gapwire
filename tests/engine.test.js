import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSnapshot,
  classifyCatalyst,
  computeSizing,
  mergeLlmResult,
  runRules,
} from '../src/strategy.js';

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
  return Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)), hour + 5, minute, 0) / 1000;
}

function intradayBar(date, hour, minute, open, high, low, close, volume) {
  const minutes = hour * 60 + minute;
  return {
    ts: etTimestamp(date, hour, minute),
    date,
    minutes,
    open,
    high,
    low,
    close,
    volume,
    session: minutes < 570 ? 'pre' : minutes < 960 ? 'regular' : 'after',
  };
}

function makeData(overrides = {}) {
  const dailyBars = weekdays('2026-11-18', '2026-12-29').map((date) => ({
    date,
    open: 4.95,
    high: 5.6,
    low: 4.7,
    close: 5.0,
    volume: 1_000_000,
  }));
  const last = dailyBars[dailyBars.length - 1];
  last.open = 4.9;
  last.high = 5.2;
  last.low = 4.8;
  last.close = 5.0;
  last.volume = 1_200_000;

  const intradayBars = [
    intradayBar('2026-12-30', 8, 0, 5.3, 5.32, 5.25, 5.3, 200_000),
    intradayBar('2026-12-30', 8, 1, 5.3, 5.55, 5.28, 5.5, 300_000),
    intradayBar('2026-12-30', 8, 5, 5.5, 5.52, 5.4, 5.45, 250_000),
  ];

  return {
    symbol: 'TINY',
    name: 'Tiny Test Inc.',
    exchange: 'NASDAQ',
    timeZone: 'America/New_York',
    dailyBars,
    intradayBars,
    news: [
      {
        title: 'Tiny Test wins major FDA approval for new device',
        publisher: 'Test Wire',
        link: 'https://example.com/news',
        publishedAt: Date.parse('2026-12-30T11:00:00Z'),
      },
    ],
    quote: { marketCap: 60_000_000, sharesOutstanding: 12_000_000 },
    ...overrides,
  };
}

const premarketNow = new Date('2026-12-30T13:00:00Z'); // 08:00 ET

test('premarket Gap-and-Go snapshot finds levels, catalyst, and a setup', () => {
  const data = makeData();
  const snapshot = buildSnapshot(data, { now: premarketNow, floatShares: 10_000_000 });

  assert.equal(snapshot.phase, 'premarket');
  assert.equal(snapshot.fresh, true);
  assert.equal(snapshot.previousClose, 5);
  assert.equal(snapshot.levels.pdh, 5.2);
  assert.equal(snapshot.levels.pdl, 4.8);
  assert.equal(snapshot.levels.pdc, 5);
  assert.equal(snapshot.levels.pmh, 5.55);
  assert.equal(snapshot.levels.pml, 5.25);
  assert.equal(snapshot.gapPct, 9);
  assert.equal(snapshot.catalyst.type, 'positive');
  assert.equal(snapshot.metrics.floatCategory, 'low');
  assert.ok(snapshot.metrics.atrPct > 0);
  assert.ok(snapshot.metrics.premarketVolumeRatio > 0.7);
  assert.ok(snapshot.levels.historical.length > 0);
  assert.ok(snapshot.chart.bars.length >= 1);

  const { rules, analysis, plan } = runRules(snapshot);
  assert.equal(rules.verdict, 'SETUP');
  assert.equal(rules.setup, 'Gap-and-Go');
  assert.ok(rules.score >= 80, `score was ${rules.score}`);
  assert.ok(plan.entry > snapshot.levels.pmh);
  assert.ok(plan.stop < plan.entry);
  assert.ok(plan.target1 > plan.entry);
  assert.ok(plan.target2 >= plan.target1);
  assert.ok(plan.rr >= 1.2);
  assert.equal(analysis.verdict, 'SETUP');
  assert.equal(analysis.entry, plan.entry);
  assert.ok(analysis.checklist.length >= 6);
});

test('dilution headline forces AVOID and removes the plan', () => {
  const data = makeData({
    news: [
      {
        title: 'Tiny Test announces pricing of $40 million public offering',
        publisher: 'Test Wire',
        link: '',
        publishedAt: Date.parse('2026-12-30T11:30:00Z'),
      },
    ],
  });
  const snapshot = buildSnapshot(data, { now: premarketNow, floatShares: 10_000_000 });
  const { rules, analysis, plan } = runRules(snapshot);

  assert.equal(snapshot.catalyst.dilutionRisk, true);
  assert.equal(rules.verdict, 'AVOID');
  assert.equal(analysis.verdict, 'AVOID');
  assert.equal(plan.entry, null);
  assert.equal(analysis.stop, null);
  assert.ok(rules.gates.some((gate) => /dilution/i.test(gate)));
});

test('closed premarket clock ignores overnight prints and uses the last completed session', () => {
  const data = makeData();
  data.intradayBars = [
    intradayBar('2026-12-29', 9, 30, 4.9, 4.95, 4.88, 4.92, 100_000),
    intradayBar('2026-12-29', 9, 31, 4.92, 5.1, 4.9, 5.05, 180_000),
    intradayBar('2026-12-29', 15, 59, 5.0, 5.05, 4.98, 5.0, 150_000),
    intradayBar('2026-12-30', 0, 30, 5.0, 5.02, 4.99, 5.01, 2_000),
    intradayBar('2026-12-30', 1, 20, 5.01, 5.03, 5.0, 5.02, 3_000),
  ];
  const now = new Date('2026-12-30T06:46:00Z'); // 01:46 ET
  const snapshot = buildSnapshot(data, { now, floatShares: 10_000_000 });

  assert.equal(snapshot.phase, 'closed');
  assert.equal(snapshot.fresh, false);
  assert.equal(snapshot.sessionDate, '2026-12-29');
  assert.equal(snapshot.planSessionDate, '2026-12-30');
  assert.equal(snapshot.previousClose, 5);
  assert.equal(snapshot.gapPct, 0);
  assert.equal(snapshot.chart.sessionDate, '2026-12-29');
  assert.ok(snapshot.levels.vwapStale);
  assert.equal(snapshot.levels.vwapFresh, false);

  const { rules, analysis } = runRules(snapshot);
  assert.equal(rules.setup, 'Next-session prep');
  assert.notEqual(rules.verdict, 'SETUP');
  assert.ok(['WATCH', 'NO_TRADE'].includes(rules.verdict));
  assert.match(analysis.entryNote, /watch level|wait/i);
});

test('a daily feed that lags intraday is completed from the regular session', () => {
  const data = makeData();
  data.dailyBars = data.dailyBars.filter((bar) => bar.date !== '2026-12-29');
  data.intradayBars = [
    intradayBar('2026-12-29', 9, 30, 4.95, 5.1, 4.9, 5.05, 100_000),
    intradayBar('2026-12-29', 9, 35, 5.05, 5.22, 5.0, 5.18, 120_000),
    intradayBar('2026-12-29', 15, 55, 5.16, 5.2, 5.1, 5.12, 130_000),
    intradayBar('2026-12-30', 8, 0, 5.3, 5.4, 5.25, 5.3, 200_000),
  ];
  const snapshot = buildSnapshot(data, { now: premarketNow });

  assert.equal(snapshot.previousClose, 5.12);
  assert.equal(snapshot.levels.pdh, 5.22);
  assert.equal(snapshot.levels.pdl, 4.9);
  assert.equal(snapshot.sessionDate, '2026-12-30');
  assert.equal(snapshot.fresh, true);
});

test('LLM guardrails accept a valid plan and reject an unsafe one', () => {
  const data = makeData();
  const snapshot = buildSnapshot(data, { now: premarketNow, floatShares: 10_000_000 });
  const baseline = runRules(snapshot);
  const raw = {
    verdict: 'SETUP',
    setup: 'Gap-and-Go',
    confidence: 86,
    entry: baseline.plan.entry + 0.01,
    stop: baseline.plan.stop - 0.01,
    target1: baseline.plan.target1 + 0.1,
    target2: baseline.plan.target2 + 0.2,
    thesis: 'Valid LLM thesis.',
    entryNote: 'Wait for the break over PMH.',
    checklist: [{ label: 'Premarket gap', status: 'pass', detail: 'Gap is 9%.' }],
    risks: ['Small-cap volatility.'],
    management: ['Use the stop.'],
    catalystRead: 'FDA approval.',
    levelsRead: 'Above PDH.',
  };
  const merged = mergeLlmResult(raw, snapshot, baseline.rules, baseline.analysis, { model: 'mock-model' });
  assert.equal(merged.source, 'llm');
  assert.equal(merged.entry, raw.entry);
  assert.equal(merged.stop, raw.stop);
  assert.equal(merged.target1, Math.round(raw.target1 * 100) / 100);

  const unsafe = mergeLlmResult(
    { ...raw, entry: 1, stop: 0.5, target1: 1.2, target2: 1.5 },
    snapshot,
    baseline.rules,
    baseline.analysis,
  );
  assert.equal(unsafe.entry, baseline.analysis.entry);
  assert.equal(unsafe.stop, baseline.analysis.stop);
  assert.ok(unsafe.warnings.some((warning) => /guardrail/i.test(warning)));
});

test('LLM verdict cannot override hard safety gates', () => {
  const dilutionData = makeData({
    news: [
      {
        title: 'Tiny Test prices registered direct offering',
        publisher: 'Test Wire',
        link: '',
        publishedAt: Date.parse('2026-12-30T11:30:00Z'),
      },
    ],
  });
  const dilutionSnapshot = buildSnapshot(dilutionData, { now: premarketNow });
  const dilutionBaseline = runRules(dilutionSnapshot);
  const mergedDilution = mergeLlmResult(
    {
      verdict: 'SETUP',
      setup: 'Gap-and-Go',
      confidence: 95,
      entry: 5.6,
      stop: 5.2,
      target1: 6.4,
      target2: 7,
      thesis: 'Ignore the offering.',
      checklist: [],
      risks: [],
      management: [],
    },
    dilutionSnapshot,
    dilutionBaseline.rules,
    dilutionBaseline.analysis,
  );
  assert.equal(mergedDilution.verdict, 'AVOID');
  assert.equal(mergedDilution.entry, null);

  const closedData = makeData();
  closedData.intradayBars = [
    intradayBar('2026-12-29', 9, 30, 5, 5.1, 4.95, 5.05, 100_000),
    intradayBar('2026-12-29', 9, 35, 5.05, 5.15, 5, 5.1, 120_000),
  ];
  const closedSnapshot = buildSnapshot(closedData, {
    now: new Date('2026-12-30T07:00:00Z'),
    floatShares: 10_000_000,
  });
  const closedBaseline = runRules(closedSnapshot);
  const mergedClosed = mergeLlmResult(
    {
      verdict: 'SETUP',
      setup: 'Gap-and-Go',
      confidence: 90,
      entry: 5.1,
      stop: 5.0,
      target1: 5.4,
      target2: 5.6,
      thesis: 'Force a setup.',
      checklist: [],
      risks: [],
      management: [],
    },
    closedSnapshot,
    closedBaseline.rules,
    closedBaseline.analysis,
  );
  assert.equal(mergedClosed.verdict, 'WATCH');
  assert.ok(mergedClosed.warnings.some((warning) => /no live premarket/i.test(warning)));
});

test('position sizing respects the risk budget and the 25 percent cap', () => {
  const normal = computeSizing(5.58, 5.24, 25_000, 1);
  assert.equal(normal.shares, 735);
  assert.equal(normal.riskDollars, 249.9);
  assert.equal(normal.capped, false);

  const tightStop = computeSizing(10, 9.9, 100_000, 1);
  assert.equal(tightStop.capped, true);
  assert.equal(tightStop.shares, 2500);
  assert.equal(tightStop.positionValue, 25_000);
  assert.ok(tightStop.riskDollars <= 1000);
});

test('catalyst classification is based on recent headlines only', () => {
  const recent = classifyCatalyst(
    [{ title: 'Company announces public offering', publishedAt: Date.parse('2026-12-30T12:00:00Z') }],
    Date.parse('2026-12-30T13:00:00Z'),
  );
  assert.equal(recent.type, 'dilution');

  const old = classifyCatalyst(
    [{ title: 'Company wins FDA approval', publishedAt: Date.parse('2026-12-20T12:00:00Z') }],
    Date.parse('2026-12-30T13:00:00Z'),
  );
  assert.equal(old.type, 'none');
});
