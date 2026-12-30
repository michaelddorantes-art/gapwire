const ALLOWED_EXCHANGES = new Set(['NASDAQ', 'NYSE', 'AMEX']);
const VERDICTS = new Set(['SETUP', 'WATCH', 'NO_TRADE', 'AVOID']);

export function etNow(date = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      weekday: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(date)
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, part.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    weekday: parts.weekday,
    time: `${parts.hour}:${parts.minute}`,
  };
}

function finiteNumber(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

export function validateDiscoveryPayload(payload, et) {
  const failures = [];
  const discovery = payload?.discovery || {};
  const results = Array.isArray(payload?.results) ? payload.results : [];
  const filters = discovery.filters || {};
  const minGap = finiteNumber(discovery.minGapPct) ?? 4;
  const minVolume = finiteNumber(filters.minPremarketVolume) ?? 50_000;
  const minPrice = finiteNumber(filters.minPrice) ?? 1;
  const maxPrice = finiteNumber(filters.maxPrice) ?? 30;
  const minCap = finiteNumber(filters.minMarketCap) ?? 50_000_000;
  const maxCap = finiteNumber(filters.maxMarketCap) ?? 3_000_000_000;

  if (!discovery.windowOpen) failures.push(`Discovery window is closed at ${et.time} ET (${et.weekday}).`);
  if (!discovery.live) failures.push(discovery.message || 'Discovery is not live.');
  if (discovery.sessionDate !== et.date) {
    failures.push(`Session date is ${discovery.sessionDate || 'missing'}, expected ${et.date}.`);
  }
  if (discovery.live && !results.length) failures.push('Discovery is live but returned no candidates.');
  if (results.length > 6) failures.push(`Expected at most 6 results, got ${results.length}.`);

  const seen = new Set();
  const candidates = [];
  for (const result of results) {
    const symbol = String(result?.symbol || '');
    const label = symbol || '(unknown)';
    if (!symbol) failures.push('A result is missing its symbol.');
    if (seen.has(symbol)) failures.push(`${label}: appears more than once.`);
    seen.add(symbol);

    const signal = result?.discovery;
    const snapshot = result?.snapshot;
    const rules = result?.rules;
    const analysis = result?.analysis;
    if (!signal) {
      failures.push(`${label}: missing discovery signal.`);
      continue;
    }
    if (signal.ticker !== symbol) failures.push(`${label}: discovery ticker is ${signal.ticker || 'missing'}.`);
    if (!ALLOWED_EXCHANGES.has(signal.exchange)) {
      failures.push(`${label}: exchange ${signal.exchange || 'missing'} is not allowed.`);
    }

    const gapPct = finiteNumber(signal.gapPct);
    const premarketPrice = finiteNumber(signal.premarketPrice);
    const premarketVolume = finiteNumber(signal.premarketVolume);
    const marketCap = finiteNumber(signal.marketCap);
    if (gapPct === null || gapPct < minGap) failures.push(`${label}: gap ${signal.gapPct ?? 'missing'}% is below ${minGap}%.`);
    if (premarketPrice === null || premarketPrice < minPrice || premarketPrice > maxPrice) {
      failures.push(`${label}: premarket price ${signal.premarketPrice ?? 'missing'} is outside $${minPrice}-$${maxPrice}.`);
    }
    if (premarketVolume === null || premarketVolume < minVolume) {
      failures.push(`${label}: premarket volume ${signal.premarketVolume ?? 'missing'} is below ${minVolume}.`);
    }
    if (marketCap === null || marketCap < minCap || marketCap > maxCap) {
      failures.push(`${label}: market cap ${signal.marketCap ?? 'missing'} is outside the allowed range.`);
    }
    if (signal.sessionDate !== et.date) {
      failures.push(`${label}: premarket date ${signal.sessionDate || 'missing'} is not today in ET.`);
    }
    if (!snapshot || snapshot.fresh !== true) failures.push(`${label}: snapshot is not fresh.`);
    if (!analysis || !VERDICTS.has(analysis.verdict)) {
      failures.push(`${label}: verdict ${analysis?.verdict || 'missing'} is not valid.`);
    }
    if (finiteNumber(rules?.score) === null) failures.push(`${label}: rules score is missing.`);
    if (signal.floatShares) {
      const metrics = snapshot?.metrics;
      if (metrics?.floatSource !== 'feed') failures.push(`${label}: discovery float was not used.`);
      else if (finiteNumber(metrics.floatShares) !== finiteNumber(signal.floatShares)) {
        failures.push(`${label}: discovery float does not match the snapshot.`);
      }
    }

    candidates.push({
      symbol,
      gapPct: signal.gapPct,
      premarketPrice: signal.premarketPrice,
      premarketVolume: signal.premarketVolume,
      marketCap: signal.marketCap,
      floatSource: snapshot?.metrics?.floatSource || 'none',
      verdict: analysis?.verdict || null,
      score: rules?.score ?? null,
    });
  }

  return { failures, candidates, discovery };
}

export function buildLiveCheckReport({
  payload,
  requestFailures = [],
  et = etNow(),
  url = '',
  checkedAt = new Date().toISOString(),
}) {
  const validation = payload
    ? validateDiscoveryPayload(payload, et)
    : { failures: [], candidates: [], discovery: null };
  const failures = [...requestFailures, ...validation.failures];
  return {
    checkedAt,
    status: failures.length ? 'FAIL' : 'PASS',
    url,
    et,
    discovery: validation.discovery,
    candidates: validation.candidates,
    failures,
  };
}

export function formatLiveCheckReport(report) {
  const lines = [
    `Gapwire live discovery check: ${report.status}`,
    `Checked: ${report.checkedAt} (${report.et.weekday} ${report.et.time} ET)`,
    `URL: ${report.url}`,
  ];
  if (report.discovery) {
    const d = report.discovery;
    lines.push(
      `Discovery: live=${d.live}, windowOpen=${d.windowOpen}, stage=${d.stage}, sessionDate=${d.sessionDate}, qualified=${d.qualified}, selected=${d.selected}`,
    );
  }
  if (report.candidates.length) {
    lines.push('Candidates:');
    for (const c of report.candidates) {
      lines.push(
        `- ${c.symbol}: gap ${c.gapPct}%, $${c.premarketPrice}, vol ${c.premarketVolume}, cap ${c.marketCap}, float ${c.floatSource}, verdict ${c.verdict}, score ${c.score}`,
      );
    }
  }
  if (report.failures.length) {
    lines.push('Failures:');
    for (const failure of report.failures) lines.push(`- ${failure}`);
  }
  return lines.join('\n');
}
