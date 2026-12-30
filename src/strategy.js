export const VERDICTS = ['SETUP', 'WATCH', 'NO_TRADE', 'AVOID'];
export const SETUP_TYPES = [
  'Gap-and-Go',
  'Micro Pullback',
  'Flat-Top Breakout',
  'High-of-Day Breakout',
  'Next-session prep',
  'No setup',
];

const DILUTION_RE =
  /\boffering\b|registered direct|private placement|priced .*offering|pricing of|warrant|shelf registration|at-the-market|\bdilut|stock sale|securities purchase/i;
const POSITIVE_RE =
  /\bfda\b|approv|breakthrough|orphan drug|fast track|\bcontracts?\b|\bawards?\b|partnerships?|collaborat|acquisitions?|mergers?|earnings|revenue|guidance|rais(e|es|ed) .*outlook|\bbeat|buyback|clinical|\btrials?\b|results|\blicense|agreements?\b|\borders?\b|distribution|launch|commercial|\bwins?\b|\bwon\b|\bsecures?\b|\baccepts?\b|expansion/i;
const NEGATIVE_RE =
  /\bmiss(es|ed)?\b|\bdrops?\b|\bdropped\b|\bplunge|\bfalls?\b|\bfell\b|sold off|\bavoid\b|warning|lawsuit|probe|investigation|downgrade|\bcuts?\b|slump|crash|\bbear(s|ish)?\b|short seller|going concern|delisting|bankrupt|hits? (52-week|record) low/i;

export function round(value, digits = 2) {
  if (!Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function roundPrice(value) {
  if (!Number.isFinite(value)) return null;
  return round(value, value >= 1 ? 2 : 4);
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function average(values) {
  if (!values.length) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function sum(values) {
  return values.reduce((total, value) => total + value, 0);
}

function pctChange(value, reference) {
  if (!Number.isFinite(value) || !Number.isFinite(reference) || reference === 0) return null;
  return ((value - reference) / reference) * 100;
}

function zonedNow(date, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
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
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

function weekday(dateString) {
  return new Date(`${dateString}T00:00:00Z`).getUTCDay();
}

function nextTradingDay(dateString) {
  const date = new Date(`${dateString}T00:00:00Z`);
  do {
    date.setUTCDate(date.getUTCDate() + 1);
  } while (date.getUTCDay() === 0 || date.getUTCDay() === 6);
  return date.toISOString().slice(0, 10);
}

function detectPhase(now, latestSessionDate) {
  const dow = weekday(now.date);
  const isWeekend = dow === 0 || dow === 6;

  if (now.date === latestSessionDate) {
    if (now.minutes < 240) return 'closed';
    if (now.minutes < 570) return 'premarket';
    if (now.minutes < 960) return 'open';
    return 'after-hours';
  }

  if (now.date > latestSessionDate) {
    if (isWeekend || now.minutes < 240) return 'closed';
    if (now.minutes < 570) return 'premarket';
    if (now.minutes < 960) return 'open';
    return 'after-hours';
  }

  return 'closed';
}

export function classifyHeadline(title) {
  const text = String(title || '');
  if (DILUTION_RE.test(text)) return 'dilution';
  if (NEGATIVE_RE.test(text)) return 'other';
  if (POSITIVE_RE.test(text)) return 'positive';
  return 'other';
}

export function classifyCatalyst(news, nowMs) {
  const items = (news || []).map((item) => {
    const ageHours =
      item.publishedAt && Number.isFinite(item.publishedAt)
        ? Math.max(0, (nowMs - item.publishedAt) / 3_600_000)
        : null;
    const fresh = ageHours !== null && ageHours <= 96;
    const tag = classifyHeadline(item.title);
    return {
      ...item,
      ageHours: ageHours === null ? null : round(ageHours, 1),
      fresh,
      tag,
    };
  });

  const fresh = items.filter((item) => item.fresh);
  const dilution = fresh.find((item) => item.tag === 'dilution');
  const positive = fresh.find((item) => item.tag === 'positive');
  const latest = fresh[0] || null;

  if (dilution) {
    return {
      type: 'dilution',
      dilutionRisk: true,
      summary: `Recent dilution headline: "${dilution.title}"`,
      headline: dilution.title,
      items,
    };
  }
  if (positive) {
    return {
      type: 'positive',
      dilutionRisk: false,
      summary: `Recent positive catalyst headline: "${positive.title}"`,
      headline: positive.title,
      items,
    };
  }
  if (latest) {
    return {
      type: 'headline',
      dilutionRisk: false,
      summary: `Recent news, but no clear positive catalyst: "${latest.title}"`,
      headline: latest.title,
      items,
    };
  }
  return {
    type: 'none',
    dilutionRisk: false,
    summary: 'No recent catalyst found in the fetched headlines.',
    headline: null,
    items,
  };
}

export function computeHistoricalLevels({ olderBars, previousDay, price, atr }) {
  const bars = (olderBars || []).slice(-30);
  const candidates = [];

  for (let i = 2; i < bars.length - 2; i += 1) {
    const bar = bars[i];
    const before = [bars[i - 2], bars[i - 1]];
    const after = [bars[i + 1], bars[i + 2]];
    if ([...before, ...after].every((other) => bar.high >= other.high)) {
      candidates.push({ price: bar.high, source: 'Swing high', date: bar.date, weight: 1 });
    }
    if ([...before, ...after].every((other) => bar.low <= other.low)) {
      candidates.push({ price: bar.low, source: 'Swing low', date: bar.date, weight: 1 });
    }
  }

  const lastFive = bars.slice(-5);
  if (lastFive.length >= 2) {
    const highBar = lastFive.reduce((best, bar) => (bar.high > best.high ? bar : best), lastFive[0]);
    const lowBar = lastFive.reduce((best, bar) => (bar.low < best.low ? bar : best), lastFive[0]);
    candidates.push({ price: highBar.high, source: '5-day high', date: highBar.date, weight: 1.2 });
    candidates.push({ price: lowBar.low, source: '5-day low', date: lowBar.date, weight: 1.2 });
  }

  // Cluster nearby prices so one area becomes one level, not five noisy lines.
  const tolerance = Math.max(price * 0.0075, (atr || price * 0.02) * 0.35);
  const sorted = [...candidates].sort((a, b) => a.price - b.price);
  const clusters = [];

  for (const candidate of sorted) {
    const cluster = clusters.find(
      (item) => Math.abs(candidate.price - item.price) <= tolerance,
    );
    if (cluster) {
      const totalWeight = cluster.weight + candidate.weight;
      cluster.price = (cluster.price * cluster.weight + candidate.price * candidate.weight) / totalWeight;
      cluster.weight = totalWeight;
      cluster.sources.add(candidate.source);
      cluster.touches += 1;
      if (candidate.date > cluster.date) cluster.date = candidate.date;
    } else {
      clusters.push({
        price: candidate.price,
        weight: candidate.weight,
        sources: new Set([candidate.source]),
        touches: 1,
        date: candidate.date,
      });
    }
  }

  const levels = clusters
    .map((cluster) => {
      const distancePct = pctChange(cluster.price, price);
      const hasResistanceSource = cluster.sources.has('Swing high') || cluster.sources.has('5-day high');
      let status = 'pivot';
      if (cluster.price > price * 1.002) status = 'resistance';
      else if (cluster.price < price * 0.998) status = hasResistanceSource ? 'flipped support' : 'support';

      return {
        price: roundPrice(cluster.price),
        sources: [...cluster.sources],
        touches: cluster.touches,
        status,
        distancePct: round(distancePct, 2),
        date: cluster.date,
      };
    })
    .filter((level) => Math.abs(level.distancePct) <= 30 || level.status === 'resistance')
    .sort((a, b) => Math.abs(a.distancePct) - Math.abs(b.distancePct))
    .slice(0, 6)
    .sort((a, b) => b.price - a.price);

  const recent = [...olderBars, previousDay].slice(-11);
  const events = [];
  const seen = new Set();

  for (let i = 1; i < recent.length; i += 1) {
    const reference = recent[i - 1];
    const bar = recent[i];
    let event = null;
    if (bar.close > reference.high * 1.001) {
      event = {
        date: bar.date,
        type: 'breakout',
        level: roundPrice(reference.high),
        close: roundPrice(bar.close),
        note: `Closed above the prior high at ${roundPrice(reference.high)}`,
      };
    } else if (bar.high > reference.high * 1.001 && bar.close < reference.high) {
      event = {
        date: bar.date,
        type: 'rejection',
        level: roundPrice(reference.high),
        close: roundPrice(bar.close),
        note: `Wicked above ${roundPrice(reference.high)} but closed back below it`,
      };
    }
    if (event) {
      const key = `${event.type}:${event.level}`;
      if (!seen.has(key)) {
        seen.add(key);
        events.push(event);
      }
    }
  }

  return { levels, events: events.slice(-4).reverse() };
}

function volumeTrend(bars) {
  if (bars.length < 6) return null;
  const recent = bars.slice(-5);
  const prior = bars.slice(-15, -5);
  const recentAvg = average(recent.map((bar) => bar.volume));
  const priorAvg = average(prior.map((bar) => bar.volume));
  if (!priorAvg) return null;
  return recentAvg / priorAvg;
}

function aggregateFiveMinute(bars) {
  const output = [];
  for (const bar of bars) {
    const bucket = Math.floor(bar.ts / 300) * 300;
    const last = output[output.length - 1];
    if (!last || last.ts !== bucket) {
      output.push({
        ts: bucket,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        volume: bar.volume,
        session: bar.session,
      });
    } else {
      last.high = Math.max(last.high, bar.high);
      last.low = Math.min(last.low, bar.low);
      last.close = bar.close;
      last.volume += bar.volume;
    }
  }
  return output.map((bar) => ({
    ts: bar.ts,
    open: round(bar.open, 4),
    high: round(bar.high, 4),
    low: round(bar.low, 4),
    close: round(bar.close, 4),
    volume: Math.round(bar.volume),
    session: bar.session,
  }));
}

function priceMeta(value, reference) {
  if (!Number.isFinite(value)) return null;
  return { price: roundPrice(value), distancePct: round(pctChange(value, reference), 2) };
}

function withIntradaySessions(dailyBars, intradayBars) {
  // The daily endpoint can lag the intraday feed by one session. Add a daily
  // candle for any newer date that has a real regular-session set of bars.
  const daily = [...dailyBars].sort((a, b) => a.date.localeCompare(b.date));
  const lastDailyDate = daily[daily.length - 1]?.date || '';
  const newerDates = [
    ...new Set(
      intradayBars
        .filter((bar) => bar.date > lastDailyDate && bar.session === 'regular')
        .map((bar) => bar.date),
    ),
  ].sort();

  const additions = [];
  for (const date of newerDates) {
    const regular = intradayBars.filter((bar) => bar.date === date && bar.session === 'regular');
    if (regular.length < 3) continue;
    additions.push({
      date,
      open: regular[0].open,
      high: Math.max(...regular.map((bar) => bar.high)),
      low: Math.min(...regular.map((bar) => bar.low)),
      close: regular[regular.length - 1].close,
      volume: sum(regular.map((bar) => bar.volume)),
    });
  }
  return [...daily, ...additions].sort((a, b) => a.date.localeCompare(b.date));
}

export function buildSnapshot(data, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date();
  const nowMs = now.getTime();
  const intraday = [...data.intradayBars].sort((a, b) => a.ts - b.ts);
  const daily = withIntradaySessions(data.dailyBars, intraday);
  const latestDaily = daily[daily.length - 1];
  const latestIntradayDate = intraday[intraday.length - 1]?.date || latestDaily.date;
  let latestSessionDate = latestIntradayDate;
  const nowZoned = zonedNow(now, data.timeZone || 'America/New_York');
  const phase = detectPhase(nowZoned, latestIntradayDate);
  // Before 4:00 AM ET, overnight prints can create a new intraday date. Use the
  // last completed session for the chart and levels until premarket starts.
  if (phase === 'closed' && latestIntradayDate > latestDaily.date) {
    latestSessionDate = latestDaily.date;
  }

  let previousDay;
  let planSessionDate;

  if (phase === 'closed') {
    previousDay = latestDaily;
    planSessionDate = nextTradingDay(previousDay.date);
  } else {
    planSessionDate =
      nowZoned.date > latestSessionDate ? nowZoned.date : latestSessionDate;
    const earlier = daily.filter((bar) => bar.date < planSessionDate);
    previousDay = earlier[earlier.length - 1] || latestDaily;
  }

  const olderBars = daily.filter((bar) => bar.date < previousDay.date);
  const allPrior = daily.filter((bar) => bar.date <= previousDay.date);
  const chartSessionDate = latestSessionDate;
  const sessionBars = intraday.filter((bar) => bar.date === chartSessionDate);
  const fresh = chartSessionDate === planSessionDate && phase !== 'closed';

  const preBars = sessionBars.filter((bar) => bar.session === 'pre');
  const regularBars = sessionBars.filter((bar) => bar.session === 'regular');

  const lastBar = sessionBars[sessionBars.length - 1] || intraday[intraday.length - 1];
  const price = fresh && lastBar
    ? lastBar.close
    : roundPrice(previousDay.close);

  const pmHigh = preBars.length ? Math.max(...preBars.map((bar) => bar.high)) : null;
  const pmLow = preBars.length ? Math.min(...preBars.map((bar) => bar.low)) : null;
  const pmVolume = sum(preBars.map((bar) => bar.volume));

  const regVolume = sum(regularBars.map((bar) => bar.volume));
  const regVwapBase = sum(
    regularBars.map((bar) => ((bar.high + bar.low + bar.close) / 3) * bar.volume),
  );
  const rawVwap = regVolume > 0 ? regVwapBase / regVolume : null;
  const vwap = fresh && regularBars.length >= 3 ? rawVwap : null;
  const staleVwap = !vwap && !fresh && regularBars.length >= 3 ? rawVwap : null;
  const regularHigh = regularBars.length ? Math.max(...regularBars.map((bar) => bar.high)) : null;
  const regularLow = regularBars.length ? Math.min(...regularBars.map((bar) => bar.low)) : null;

  const avgDailyVolume20 = average(allPrior.slice(-20).map((bar) => bar.volume)) || 0;
  const lastRegularBar = regularBars[regularBars.length - 1];
  const elapsedFraction = lastRegularBar
    ? clamp((lastRegularBar.minutes - 570 + 1) / 390, 0.05, 1)
    : 0.05;
  const rvol =
    fresh && regularBars.length
      ? regVolume / (avgDailyVolume20 * elapsedFraction)
      : null;
  const premarketVolumeRatio =
    fresh && avgDailyVolume20 > 0 ? pmVolume / avgDailyVolume20 : null;

  const atrWindow = allPrior.slice(-15);
  const trueRanges = [];
  for (let i = 1; i < atrWindow.length; i += 1) {
    const bar = atrWindow[i];
    const priorClose = atrWindow[i - 1].close;
    trueRanges.push(
      Math.max(
        bar.high - bar.low,
        Math.abs(bar.high - priorClose),
        Math.abs(bar.low - priorClose),
      ),
    );
  }
  const atr14 = average(trueRanges.slice(-14)) || previousDay.high - previousDay.low;

  const gapPct = fresh ? pctChange(price, previousDay.close) : 0;
  const catalyst = classifyCatalyst(data.news, nowMs);
  const historical = computeHistoricalLevels({
    olderBars,
    previousDay,
    price,
    atr: atr14,
  });

  const floatShares =
    Number.isFinite(Number(options.floatShares)) && Number(options.floatShares) > 0
      ? Number(options.floatShares)
      : null;
  const floatCategory =
    floatShares === null
      ? 'unknown'
      : floatShares <= 20_000_000
        ? 'low'
        : floatShares <= 100_000_000
          ? 'mid'
          : 'high';
  const floatSource = floatShares === null ? 'none' : options.floatSource === 'feed' ? 'feed' : 'manual';

  const premarketRangePct =
    pmHigh !== null && pmLow !== null ? ((pmHigh - pmLow) / previousDay.close) * 100 : null;
  const confirmBars = phase === 'premarket' ? preBars : regularBars.length >= 6 ? regularBars : preBars;
  const volTrend = fresh ? volumeTrend(confirmBars) : null;

  const vwapForChange = vwap ?? staleVwap;

  return {
    symbol: data.symbol,
    name: data.name,
    exchange: data.exchange,
    currency: data.currency || 'USD',
    instrumentType: data.instrumentType || '',
    phase,
    fresh,
    sessionDate: chartSessionDate,
    planSessionDate,
    generatedAt: now.toISOString(),
    price: roundPrice(price),
    previousClose: roundPrice(previousDay.close),
    gapPct: round(gapPct, 2),
    levels: {
      pdh: roundPrice(previousDay.high),
      pdl: roundPrice(previousDay.low),
      pdc: roundPrice(previousDay.close),
      pmh: pmHigh === null ? null : roundPrice(pmHigh),
      pml: pmLow === null ? null : roundPrice(pmLow),
      vwap: vwapForChange === null ? null : roundPrice(vwapForChange),
      vwapFresh: vwap !== null,
      vwapStale: staleVwap !== null,
      historical: historical.levels,
      events: historical.events,
    },
    premarket: {
      fresh,
      high: pmHigh === null ? null : roundPrice(pmHigh),
      low: pmLow === null ? null : roundPrice(pmLow),
      volume: Math.round(pmVolume),
      rangePct: premarketRangePct === null ? null : round(premarketRangePct, 2),
    },
    regular: {
      fresh,
      high: regularHigh === null ? null : roundPrice(regularHigh),
      low: regularLow === null ? null : roundPrice(regularLow),
    },
    metrics: {
      avgDailyVolume20: Math.round(avgDailyVolume20),
      premarketVolumeRatio:
        premarketVolumeRatio === null ? null : round(premarketVolumeRatio, 2),
      rvol: rvol === null ? null : round(rvol, 2),
      volumeTrend: volTrend === null ? null : round(volTrend, 2),
      atr14: round(atr14, 4),
      atrPct: previousDay.close > 0 ? round((atr14 / previousDay.close) * 100, 2) : null,
      floatShares,
      floatCategory,
      floatSource,
      marketCap: Number.isFinite(data.quote?.marketCap) ? Math.round(data.quote.marketCap) : null,
    },
    catalyst,
    news: catalyst.items,
    chart: {
      bars: aggregateFiveMinute(sessionBars),
      previousClose: roundPrice(previousDay.close),
      sessionDate: chartSessionDate,
    },
  };
}

function addScore(items, label, points, max, note) {
  const value = Math.max(0, Math.min(max, points));
  items.push({ label, points: value, max, note });
  return value;
}

export function evaluateSetup(snapshot) {
  const { metrics, phase, levels, catalyst } = snapshot;
  const fresh = snapshot.fresh;
  const items = [];
  let score = 0;

  if (!fresh) {
    score += addScore(items, 'Gap', 0, 25, 'No live premarket gap yet');
  } else if (snapshot.gapPct >= 10) {
    score += addScore(items, 'Gap', 25, 25, `${snapshot.gapPct}% gap`);
  } else if (snapshot.gapPct >= 6) {
    score += addScore(items, 'Gap', 20, 25, `${snapshot.gapPct}% gap`);
  } else if (snapshot.gapPct >= 4) {
    score += addScore(items, 'Gap', 14, 25, `${snapshot.gapPct}% gap`);
  } else if (snapshot.gapPct >= 2) {
    score += addScore(items, 'Gap', 8, 25, `${snapshot.gapPct}% gap`);
  } else if (snapshot.gapPct > 0) {
    score += addScore(items, 'Gap', 3, 25, `${snapshot.gapPct}% gap`);
  } else {
    score += addScore(items, 'Gap', 0, 25, 'No positive gap');
  }

  const rvol = metrics.rvol;
  const pmRatio = metrics.premarketVolumeRatio;
  if (fresh && rvol !== null) {
    const points = rvol >= 5 ? 20 : rvol >= 3 ? 17 : rvol >= 2 ? 13 : rvol >= 1.5 ? 9 : rvol >= 1 ? 5 : rvol > 0 ? 2 : 0;
    score += addScore(items, 'Relative volume', points, 20, `RVOL ${rvol}x`);
  } else if (fresh && pmRatio !== null) {
    const points = pmRatio >= 0.5 ? 20 : pmRatio >= 0.25 ? 16 : pmRatio >= 0.1 ? 12 : pmRatio >= 0.03 ? 7 : pmRatio > 0 ? 3 : 0;
    score += addScore(
      items,
      'Relative volume',
      points,
      20,
      `Pre-market volume is ${(pmRatio * 100).toFixed(1)}% of the 20-day average daily volume`,
    );
  } else {
    score += addScore(items, 'Relative volume', 0, 20, 'No live volume data yet');
  }

  if (catalyst.type === 'positive') {
    score += addScore(items, 'Catalyst', 20, 20, 'Recent positive headline');
  } else if (catalyst.type === 'headline') {
    score += addScore(items, 'Catalyst', 10, 20, 'Recent headline, catalyst unclear');
  } else if (catalyst.type === 'dilution') {
    score += addScore(items, 'Catalyst', 0, 20, 'Recent dilution headline');
  } else {
    score += addScore(items, 'Catalyst', 0, 20, 'No recent headline found');
  }

  if (metrics.floatCategory === 'low') {
    score += addScore(items, 'Float', 15, 15, 'Low float (20M shares or less)');
  } else if (metrics.floatCategory === 'mid') {
    score += addScore(items, 'Float', 10, 15, 'Float between 20M and 100M shares');
  } else if (metrics.floatCategory === 'high') {
    score += addScore(items, 'Float', 3, 15, 'Float above 100M shares');
  } else {
    score += addScore(items, 'Float', 0, 15, 'Float not entered');
  }

  let technical = 0;
  if (snapshot.price > levels.pdc) technical += 5;
  if (levels.vwapFresh && snapshot.price > levels.vwap) technical += 5;
  if (snapshot.price > levels.pdh) technical += 5;
  if (fresh && snapshot.premarket.high !== null && snapshot.price >= snapshot.premarket.high * 0.985) technical += 5;
  technical = Math.max(0, technical - (snapshot.price > 30 ? 5 : 0));
  score += addScore(
    items,
    'Level structure',
    technical,
    20,
    technical >= 15
      ? 'Above PDC, PDH and near PMH'
      : technical >= 5
        ? 'Some level support, not a full breakout yet'
        : 'Below key levels or levels not live yet',
  );

  if (snapshot.price < 1) score -= 15;
  score = Math.round(clamp(score, 0, 100));

  let setup = 'No setup';
  if (!fresh) {
    setup = 'Next-session prep';
  } else if (
    snapshot.regular.high !== null &&
    regularHighNear(snapshot) &&
    levels.vwapFresh &&
    snapshot.price > (levels.vwap ?? snapshot.price)
  ) {
    setup = 'High-of-Day Breakout';
  } else if (
    snapshot.premarket.high !== null &&
    snapshot.price > snapshot.premarket.high * 1.02
  ) {
    setup = 'Micro Pullback';
  } else if (
    snapshot.premarket.high !== null &&
    snapshot.price >= snapshot.premarket.high * 0.99 &&
    (snapshot.premarket.rangePct ?? 99) <= 8
  ) {
    setup = 'Flat-Top Breakout';
  } else if (snapshot.gapPct >= 4) {
    setup = 'Gap-and-Go';
  }

  const gates = [];
  let verdict;
  if (snapshot.price < 1) gates.push('Price is below $1.');
  if (catalyst.dilutionRisk) gates.push('Recent dilution headline adds offering risk.');

  if (catalyst.dilutionRisk || snapshot.price < 1) {
    verdict = 'AVOID';
  } else if (!fresh) {
    verdict = score >= 25 ? 'WATCH' : 'NO_TRADE';
  } else if (snapshot.gapPct < 2) {
    verdict = snapshot.gapPct > 0 && score >= 45 ? 'WATCH' : 'NO_TRADE';
  } else if (score >= 65 && snapshot.gapPct >= 4) {
    verdict = 'SETUP';
  } else if (score >= 40) {
    verdict = 'WATCH';
  } else {
    verdict = 'NO_TRADE';
  }

  const extended =
    fresh &&
    ((levels.vwapFresh && snapshot.price > (levels.vwap ?? snapshot.price) * 1.08) ||
      (snapshot.premarket.high !== null && snapshot.price > snapshot.premarket.high * 1.05));

  const missing = [];
  if (!fresh) missing.push('live premarket data');
  if (fresh && snapshot.gapPct < 4) missing.push('a gap of at least 4%');
  if (metrics.floatCategory === 'unknown') missing.push('float confirmation');
  if (catalyst.type !== 'positive') missing.push('a clear positive catalyst');
  if (metrics.rvol === null && (metrics.premarketVolumeRatio ?? 0) < 0.1) missing.push('higher relative volume');
  if (levels.vwapFresh && snapshot.price <= (levels.vwap ?? snapshot.price)) missing.push('price above VWAP');

  return {
    score,
    breakdown: items,
    verdict,
    setup,
    gates,
    extended,
    missing,
    confidence: score,
  };
}

function regularHighNear(snapshot) {
  const high = snapshot.regular.high;
  if (high === null) return false;
  return snapshot.price >= high * 0.995 && snapshot.gapPct >= 4;
}

export function computeSizing(entry, stop, accountSize = 25_000, riskPct = 1) {
  const account = Number(accountSize);
  const risk = Number(riskPct);
  if (
    ![entry, stop, account, risk].every(Number.isFinite) ||
    entry <= stop ||
    account <= 0 ||
    risk <= 0
  ) {
    return null;
  }

  const riskPerShare = entry - stop;
  const riskBudget = account * (risk / 100);
  let shares = Math.floor(riskBudget / riskPerShare);
  const maxPosition = account * 0.25;
  const capped = shares * entry > maxPosition;
  if (capped) shares = Math.floor(maxPosition / entry);
  shares = Math.max(0, shares);

  return {
    accountSize: round(account, 2),
    riskPct: round(risk, 2),
    shares,
    positionValue: round(shares * entry, 2),
    riskDollars: round(shares * riskPerShare, 2),
    riskPerShare: round(riskPerShare, 4),
    capped,
    note: capped
      ? 'Share count is capped at 25% of the account. The full risk budget is not used.'
      : shares === 0
        ? 'The risk budget is too small for one share at this stop.'
        : 'Share count uses the full risk budget and stays under the 25% position cap.',
  };
}

export function buildTradePlan(snapshot, rules) {
  const setup = rules.setup;
  const fresh = snapshot.fresh;
  const usePmh = fresh && snapshot.premarket.high !== null;
  const atr = snapshot.metrics.atr14 || snapshot.price * 0.04;
  let entry;
  let entryNote;

  if (rules.verdict === 'AVOID') {
    return {
      entry: null,
      stop: null,
      target1: null,
      target2: null,
      riskPerShare: null,
      rr: null,
      entryNote: 'No trade. The setup fails a hard rule.',
      basis: 'rules',
    };
  }

  if (setup === 'Micro Pullback' && usePmh) {
    entry = Math.max(snapshot.premarket.high, snapshot.levels.vwap ?? snapshot.premarket.high) * 1.003 + 0.01;
    entryNote = 'Wait for a pullback toward PMH or VWAP. Do not chase the extended move.';
  } else if (setup === 'High-of-Day Breakout' && fresh && snapshot.regular.high !== null) {
    entry = Math.max(snapshot.regular.high, snapshot.price) * 1.002 + 0.01;
    entryNote = 'Trigger is a break above the high of the session with rising volume.';
  } else if (usePmh) {
    entry = snapshot.premarket.high * 1.003 + 0.01;
    entryNote = 'Trigger is a break above the premarket high with confirming volume.';
  } else {
    entry = snapshot.levels.pdh * 1.003 + 0.01;
    entryNote = 'Watch level only. No live premarket trigger exists yet; wait for the premarket range.';
  }

  entry = roundPrice(entry);
  let riskPerShare = clamp(
    Math.max(0.3 * atr, 0.035 * entry),
    0.02 * entry,
    0.07 * entry,
  );
  let stop = entry - riskPerShare;

  const pmLow = fresh ? snapshot.premarket.low : null;
  if (usePmh && pmLow !== null && pmLow < entry * 0.992 && pmLow > entry * 0.93) {
    stop = pmLow - Math.max(0.01, pmLow * 0.002);
  } else if (
    setup === 'Micro Pullback' &&
    snapshot.levels.vwapFresh &&
    snapshot.levels.vwap !== null &&
    snapshot.levels.vwap < entry * 0.995 &&
    snapshot.levels.vwap > entry * 0.93
  ) {
    stop = snapshot.levels.vwap - Math.max(0.01, snapshot.levels.vwap * 0.002);
  }

  stop = roundPrice(clamp(stop, entry * 0.92, entry * 0.985));
  riskPerShare = entry - stop;

  const resistances = [];
  if (snapshot.levels.pdh !== null && snapshot.levels.pdh > entry * 1.005) {
    resistances.push(snapshot.levels.pdh);
  }
  for (const level of snapshot.levels.historical) {
    if (level.status === 'resistance' && level.price > entry * 1.005) {
      resistances.push(level.price);
    }
  }
  const uniqueResistances = [...new Set(resistances)]
    .sort((a, b) => a - b)
    .filter((value, index, list) => index === 0 || value > list[index - 1] * 1.005);

  let target1 = uniqueResistances.find((value) => value >= entry + riskPerShare * 1.2);
  if (!target1) target1 = entry + 2 * riskPerShare;
  target1 = roundPrice(target1);

  let target2 = uniqueResistances.find((value) => value > target1 * 1.01);
  if (!target2) target2 = Math.max(target1 + riskPerShare, entry + 3 * riskPerShare);
  target2 = roundPrice(target2);
  if (target2 <= target1) target2 = roundPrice(target1 + riskPerShare);

  return {
    entry,
    stop,
    target1,
    target2,
    riskPerShare: round(riskPerShare, 4),
    rr: round((target1 - entry) / riskPerShare, 2),
    entryNote,
    basis: 'rules',
  };
}

function checklistItem(label, status, detail) {
  return { label, status, detail };
}

function buildChecklist(snapshot, rules, plan) {
  const { metrics, catalyst, levels } = snapshot;
  const fresh = snapshot.fresh;
  const items = [];

  if (!fresh) {
    items.push(checklistItem('Premarket gap', 'warn', 'No live premarket gap yet. The plan uses the last completed session.'));
  } else if (snapshot.gapPct >= 4) {
    items.push(checklistItem('Premarket gap', 'pass', `Gapping ${snapshot.gapPct}% versus the previous close.`));
  } else if (snapshot.gapPct >= 2) {
    items.push(checklistItem('Premarket gap', 'warn', `Gap is only ${snapshot.gapPct}%. The target zone is 4% or more.`));
  } else {
    items.push(checklistItem('Premarket gap', 'fail', `Gap is ${snapshot.gapPct}%. There is no momentum gap.`));
  }

  const volMetric = metrics.rvol ?? (metrics.premarketVolumeRatio !== null ? metrics.premarketVolumeRatio * 100 : null);
  if (!fresh || volMetric === null) {
    items.push(checklistItem('Relative volume', 'warn', 'No live relative volume yet.'));
  } else if (metrics.rvol !== null) {
    const status = metrics.rvol >= 2 ? 'pass' : metrics.rvol >= 1 ? 'warn' : 'fail';
    items.push(checklistItem('Relative volume', status, `Session RVOL is ${metrics.rvol}x the 20-day average.`));
  } else {
    const status = metrics.premarketVolumeRatio >= 0.1 ? 'pass' : metrics.premarketVolumeRatio >= 0.03 ? 'warn' : 'fail';
    items.push(
      checklistItem(
        'Relative volume',
        status,
        `Premarket volume is ${(metrics.premarketVolumeRatio * 100).toFixed(1)}% of the 20-day average daily volume.`,
      ),
    );
  }

  const floatNote = metrics.floatSource === 'feed' ? 'feed data' : 'manual input';
  if (metrics.floatCategory === 'low') {
    items.push(checklistItem('Low float', 'pass', `Float is 20M shares or less (${floatNote}).`));
  } else if (metrics.floatCategory === 'mid') {
    items.push(checklistItem('Low float', 'warn', `Float is 20M–100M shares (${floatNote}). Less explosive than a low float.`));
  } else if (metrics.floatCategory === 'high') {
    items.push(checklistItem('Low float', 'fail', `Float is above 100M shares (${floatNote}).`));
  } else {
    items.push(checklistItem('Low float', 'warn', 'Float is not verified. Enter it manually to improve the check.'));
  }

  if (catalyst.type === 'positive') {
    items.push(checklistItem('Catalyst', 'pass', catalyst.summary));
  } else if (catalyst.type === 'dilution') {
    items.push(checklistItem('Catalyst', 'fail', catalyst.summary));
  } else if (catalyst.type === 'headline') {
    items.push(checklistItem('Catalyst', 'warn', catalyst.summary));
  } else {
    items.push(checklistItem('Catalyst', 'warn', catalyst.summary));
  }

  const levelBits = [];
  if (snapshot.price > levels.pdc) levelBits.push('above PDC');
  else levelBits.push('below PDC');
  if (levels.pdh !== null) {
    levelBits.push(snapshot.price > levels.pdh ? 'above PDH' : 'below PDH');
  }
  if (fresh && snapshot.premarket.high !== null) {
    levelBits.push(snapshot.price >= snapshot.premarket.high * 0.985 ? 'at PMH' : 'below PMH');
  }
  items.push(
    checklistItem(
      'Previous-day levels',
      fresh && snapshot.price > levels.pdc && snapshot.price >= (snapshot.premarket.high ?? Infinity) * 0.985 ? 'pass' : 'warn',
      `Price is ${levelBits.join(', ')}.`,
    ),
  );

  if (fresh && snapshot.phase === 'open' && metrics.aboveVwap) {
    items.push(
      checklistItem(
        'Confirmation',
        metrics.volumeTrend !== null && metrics.volumeTrend >= 1 ? 'pass' : 'warn',
        metrics.volumeTrend !== null && metrics.volumeTrend >= 1
          ? `Price is above VWAP and recent 5-minute volume is ${metrics.volumeTrend}x its prior pace.`
          : 'Price is above VWAP. Volume trend is not yet rising.',
      ),
    );
  } else {
    items.push(
      checklistItem(
        'Confirmation',
        'warn',
        'Wait for the open. Confirm with rising volume, VWAP support, Level 2, and time-and-sales.',
      ),
    );
  }

  if (rules.extended) {
    items.push(checklistItem('No chasing', 'warn', 'Price is extended above PMH or VWAP. Wait for a pullback or skip the trade.'));
  } else if (plan.entry !== null && plan.stop !== null && plan.rr >= 1.5) {
    items.push(checklistItem('No chasing / reward-risk', 'pass', `Planned reward-risk is ${plan.rr}:1 from the trigger.`));
  } else if (plan.entry !== null) {
    items.push(checklistItem('No chasing / reward-risk', 'warn', 'Reward-risk is below 1.5:1 or the trigger is only a watch level.'));
  } else {
    items.push(checklistItem('No chasing / reward-risk', 'fail', 'No valid plan because the setup fails a hard rule.'));
  }

  return items;
}

function buildRisks(snapshot, rules) {
  const risks = [];
  if (snapshot.catalyst.dilutionRisk) risks.push('A recent offering or dilution headline can cap rallies and cause fast reversals.');
  if (!snapshot.fresh) risks.push('No live premarket gap or volume yet. The plan uses the last completed session.');
  if (snapshot.metrics.floatCategory === 'unknown') risks.push('Float is not verified. Low float can add fast, violent moves in both directions.');
  if (rules.extended) risks.push('The move is already extended. Entering late raises the risk of buying a spike.');
  if (snapshot.levels.historical.some((level) => level.status === 'resistance' && level.distancePct < 3)) {
    risks.push('Historical resistance is close overhead and may create selling pressure.');
  }
  if (snapshot.phase === 'open' || snapshot.phase === 'after-hours') {
    risks.push('Late-session liquidity can be thin. Spreads may widen.');
  }
  risks.push('Small-cap stocks can halt, gap, or reverse quickly. Quotes may be delayed.');
  return risks.slice(0, 6);
}

function buildManagement(snapshot, rules, plan) {
  const management = [];
  if (plan.stop !== null) management.push(`Use the predetermined stop at ${plan.stop}. Exit if price closes below it.`);
  else management.push('Do not enter until a valid setup and a defined stop exist.');
  management.push('Do not chase an extended move. Wait for the trigger or skip the trade.');
  if (plan.target1 !== null) management.push(`Take a first profit into strength at ${plan.target1}. Do not wait for a round trip.`);
  if (snapshot.levels.vwapFresh && snapshot.levels.vwap !== null) {
    management.push(`Exit or reduce if price loses VWAP at ${snapshot.levels.vwap} with rising selling volume.`);
  } else {
    management.push('After the open, exit or reduce if price loses VWAP with rising selling volume.');
  }
  management.push('Exit when the setup fails. Do not average down.');
  return management;
}

function buildLevelsRead(snapshot) {
  const { levels } = snapshot;
  const parts = [
    `PDH ${levels.pdh}`,
    `PDL ${levels.pdl}`,
    `PDC ${levels.pdc}`,
  ];
  if (levels.pmh !== null) parts.push(`${snapshot.premarket.fresh ? 'PMH' : 'Prior PMH'} ${levels.pmh}`);
  if (levels.vwap !== null) parts.push(`${levels.vwapFresh ? 'VWAP' : 'Prior VWAP'} ${levels.vwap}`);
  const overhead = levels.historical.filter((level) => level.status === 'resistance').slice(-2);
  const flipped = levels.historical.filter((level) => level.status === 'flipped support').slice(0, 2);
  if (overhead.length) parts.push(`overhead history at ${overhead.map((level) => level.price).join(', ')}`);
  if (flipped.length) parts.push(`flipped support at ${flipped.map((level) => level.price).join(', ')}`);
  return `${parts.join(', ')}.`;
}

function buildThesis(snapshot, rules, plan) {
  const ticker = snapshot.symbol;
  if (rules.verdict === 'AVOID') {
    const why = rules.gates.length ? rules.gates.join(' ') : 'The setup fails a hard rule.';
    return `${ticker} is an avoid for this strategy. ${why} Use the marked levels for study only.`;
  }
  if (!snapshot.fresh) {
    return `No live premarket gap yet for ${ticker}. Key levels are set from the last completed session: PDH ${snapshot.levels.pdh}, PDL ${snapshot.levels.pdl}, and close ${snapshot.levels.pdc}. Wait for premarket data and a break over PMH with rising volume before planning an entry.`;
  }
  const catalystLine =
    snapshot.catalyst.type === 'positive'
      ? 'There is a recent positive headline.'
      : snapshot.catalyst.type === 'headline'
        ? 'News is present, but the catalyst is not clearly positive.'
        : 'No clear catalyst is in the fetched headlines.';
  if (rules.verdict === 'SETUP') {
    return `${ticker} is gapping ${snapshot.gapPct}% with ${snapshot.catalyst.dilutionRisk ? 'offering risk' : 'active' } volume and a ${rules.setup} pattern. ${catalystLine} The plan triggers above ${plan.entry}, risks to ${plan.stop}, and targets ${plan.target1} first.`;
  }
  if (rules.verdict === 'WATCH') {
    const missing = rules.missing.length ? rules.missing.join(', ') : 'full confirmation';
    return `${ticker} is gapping ${snapshot.gapPct}% and is on watch, but it still needs ${missing}. ${catalystLine} Use ${plan.entry} as the trigger reference and do not enter without confirmation.`;
  }
  return `${ticker} does not meet the momentum criteria right now. ${catalystLine} Gap is ${snapshot.gapPct}% with a setup score of ${rules.score}/100. Stand aside until the gap, volume, and level structure improve.`;
}

export function buildRulesAnalysis(snapshot, rules, plan) {
  return {
    verdict: rules.verdict,
    setup: rules.setup,
    confidence: rules.score,
    entry: plan.entry,
    stop: plan.stop,
    target1: plan.target1,
    target2: plan.target2,
    rr: plan.rr,
    thesis: buildThesis(snapshot, rules, plan),
    checklist: buildChecklist(snapshot, rules, plan),
    risks: buildRisks(snapshot, rules),
    management: buildManagement(snapshot, rules, plan),
    catalystRead: snapshot.catalyst.summary,
    levelsRead: buildLevelsRead(snapshot),
    entryNote: plan.entryNote,
    source: 'rules',
    model: null,
  };
}

export function runRules(snapshot) {
  const rules = evaluateSetup(snapshot);
  const plan = buildTradePlan(snapshot, rules);
  const analysis = buildRulesAnalysis(snapshot, rules, plan);
  return { rules, plan, analysis };
}

export function compactSnapshot(snapshot) {
  return {
    symbol: snapshot.symbol,
    name: snapshot.name,
    phase: snapshot.phase,
    freshData: snapshot.fresh,
    sessionDate: snapshot.sessionDate,
    planSessionDate: snapshot.planSessionDate,
    price: snapshot.price,
    previousClose: snapshot.previousClose,
    gapPct: snapshot.gapPct,
    levels: snapshot.levels,
    premarket: snapshot.premarket,
    regular: snapshot.regular,
    metrics: snapshot.metrics,
    catalyst: {
      type: snapshot.catalyst.type,
      dilutionRisk: snapshot.catalyst.dilutionRisk,
      summary: snapshot.catalyst.summary,
    },
    news: snapshot.news.slice(0, 5).map((item) => ({
      title: item.title,
      publisher: item.publisher,
      ageHours: item.ageHours,
      tag: item.tag,
    })),
  };
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

export function mergeLlmResult(raw, snapshot, rules, baseline, options = {}) {
  const warnings = [];
  const allowedVerdicts = new Set(VERDICTS);
  let verdict = allowedVerdicts.has(raw?.verdict) ? raw.verdict : baseline.verdict;
  const setup = SETUP_TYPES.includes(raw?.setup) ? raw.setup : baseline.setup;
  let confidence = isFiniteNumber(raw?.confidence)
    ? Math.round(clamp(raw.confidence, 0, 100))
    : baseline.confidence;

  if (snapshot.catalyst.dilutionRisk && verdict !== 'AVOID') {
    verdict = 'AVOID';
    warnings.push('Verdict set to AVOID because of a recent dilution headline.');
  } else if (snapshot.price < 1 && verdict !== 'AVOID') {
    verdict = 'AVOID';
    warnings.push('Verdict set to AVOID because price is below $1.');
  }

  if (verdict === 'SETUP') {
    if (!snapshot.fresh) {
      verdict = 'WATCH';
      warnings.push('Verdict lowered to WATCH because there is no live premarket data.');
    } else if (snapshot.gapPct < 3) {
      verdict = 'WATCH';
      warnings.push('Verdict lowered to WATCH because the gap is below 3%.');
    } else if (rules.score < 55) {
      verdict = 'WATCH';
      warnings.push('Verdict lowered to WATCH because the setup score is below 55.');
    }
  }

  let entry = baseline.entry;
  let stop = baseline.stop;
  let target1 = baseline.target1;
  let target2 = baseline.target2;
  const llmNumbers = [raw?.entry, raw?.stop, raw?.target1, raw?.target2];
  if (verdict === 'AVOID') {
    entry = stop = target1 = target2 = null;
  } else if (llmNumbers.every(isFiniteNumber)) {
    const [rawEntry, rawStop, rawT1, rawT2] = llmNumbers;
    const price = snapshot.price;
    const entryInRange = rawEntry >= price * 0.88 && rawEntry <= price * 1.15;
    const stopInRange = rawStop < rawEntry && rawStop >= rawEntry * 0.91;
    const targetsInOrder = rawT1 > rawEntry && rawT2 >= rawT1;
    const rr = (rawT1 - rawEntry) / (rawEntry - rawStop);
    if (entryInRange && stopInRange && targetsInOrder && rr >= 1.2) {
      entry = roundPrice(rawEntry);
      stop = roundPrice(rawStop);
      target1 = roundPrice(rawT1);
      target2 = roundPrice(rawT2);
    } else {
      warnings.push('The LLM price plan failed the risk guardrails. The rules-based plan is used instead.');
    }
  } else if (llmNumbers.some((value) => value !== null && value !== undefined)) {
    warnings.push('The LLM price plan was incomplete. The rules-based plan is used instead.');
  }

  const text = (value, fallback, maxLength = 1000) =>
    typeof value === 'string' && value.trim() ? value.trim().slice(0, maxLength) : fallback;

  const checklist =
    Array.isArray(raw?.checklist) && raw.checklist.length
      ? raw.checklist
          .filter((item) => item && typeof item.label === 'string')
          .slice(0, 8)
          .map((item) => ({
            label: item.label.slice(0, 60),
            status: ['pass', 'warn', 'fail'].includes(item.status) ? item.status : 'warn',
            detail: text(item.detail, '', 240),
          }))
      : baseline.checklist;

  const stringList = (value, fallback, limit) =>
    Array.isArray(value) && value.some((item) => typeof item === 'string' && item.trim())
      ? value
          .filter((item) => typeof item === 'string' && item.trim())
          .slice(0, limit)
          .map((item) => item.trim().slice(0, 280))
      : fallback;

  const riskPerShare = entry !== null && stop !== null ? entry - stop : null;
  const rr = entry !== null && target1 !== null ? (target1 - entry) / riskPerShare : null;

  let thesis = text(raw?.thesis, baseline.thesis, 900);
  if (warnings.length) {
    thesis = `${thesis} Guardrail note: ${warnings.join(' ')}`.slice(0, 1200);
  }

  return {
    verdict,
    setup,
    confidence: verdict === 'SETUP' ? confidence : Math.min(confidence, 80),
    entry,
    stop,
    target1,
    target2,
    rr: rr === null ? null : round(rr, 2),
    thesis,
    checklist,
    risks: stringList(raw?.risks, baseline.risks, 6),
    management: stringList(raw?.management, baseline.management, 6),
    catalystRead: text(raw?.catalystRead, baseline.catalystRead, 420),
    levelsRead: text(raw?.levelsRead, baseline.levelsRead, 420),
    entryNote: text(raw?.entryNote, baseline.entryNote, 240),
    source: 'llm',
    model: options.model || null,
    warnings,
  };
}
