const $ = (selector, root = document) => root.querySelector(selector);

const state = {
  results: [],
  errors: [],
  selectedSymbol: null,
  status: null,
  floatBySymbol: {},
  feedFloatBySymbol: {},
  runningAgent: false,
  scanStartedAt: 0,
  mode: 'list',
  discovery: null,
  emptyMessage: null,
  paperTrades: [],
};

const els = {
  tickers: $('#tickers'),
  account: $('#account'),
  risk: $('#risk'),
  scanForm: $('#scanForm'),
  scanBtn: $('#scanBtn'),
  scanStatus: $('#scanStatus'),
  alert: $('#alert'),
  candidateRows: $('#candidateRows'),
  candidatesNote: $('#candidatesNote'),
  chartTitle: $('#chartTitle'),
  companyLine: $('#companyLine'),
  chartDate: $('#chartDate'),
  chartPhase: $('#chartPhase'),
  chartNote: $('#chartNote'),
  chartLegend: $('#chartLegend'),
  chartWrap: $('#chartWrap'),
  statChips: $('#statChips'),
  levelsGrid: $('#levelsGrid'),
  historyCount: $('#historyCount'),
  historicalList: $('#historicalList'),
  eventsList: $('#eventsList'),
  newsNote: $('#newsNote'),
  newsList: $('#newsList'),
  agentSource: $('#agentSource'),
  agentBody: $('#agentBody'),
  runAgentBtn: $('#runAgentBtn'),
  llmStatus: $('#llmStatus'),
  llmStatusText: $('#llmStatusText'),
  marketPhase: $('#marketPhase'),
  guideDialog: $('#guideDialog'),
  toast: $('#toast'),
  footerSource: $('#footerSource'),
  modeButtons: [...document.querySelectorAll('.mode-btn')],
  modeNote: $('#modeNote'),
  listOnly: [...document.querySelectorAll('.list-mode-only')],
  discoverOnly: [...document.querySelectorAll('.discover-mode-only')],
  paperForm: $('#paperForm'),
  paperSymbol: $('#paperSymbol'),
  paperSide: $('#paperSide'),
  paperShares: $('#paperShares'),
  paperEntry: $('#paperEntry'),
  paperError: $('#paperError'),
  paperOpenCount: $('#paperOpenCount'),
  paperClosedCount: $('#paperClosedCount'),
  paperRealized: $('#paperRealized'),
  paperOpenList: $('#paperOpenList'),
  paperClosedList: $('#paperClosedList'),
};

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeUrl(value) {
  try {
    const url = new URL(String(value));
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : '';
  } catch {
    return '';
  }
}

function isNum(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function fmtPrice(value) {
  if (!isNum(value)) return '—';
  const digits = Math.abs(value) >= 1 ? 2 : 4;
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}

function fmtPct(value, digits = 2) {
  if (!isNum(value)) return '—';
  return `${value > 0 ? '+' : ''}${value.toFixed(digits)}%`;
}

function fmtCompact(value) {
  if (!isNum(value)) return '—';
  const abs = Math.abs(value);
  if (abs >= 1e12) return `${(value / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `${(value / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(value / 1e6).toFixed(1)}M`;
  if (abs >= 1e3) return `${(value / 1e3).toFixed(1)}K`;
  return String(Math.round(value));
}

function fmtMarketCap(value) {
  if (!isNum(value)) return '—';
  if (value >= 1e9) return `$${(value / 1e9).toFixed(2)}B`;
  if (value >= 1e6) return `$${(value / 1e6).toFixed(0)}M`;
  return `$${fmtCompact(value)}`;
}

function dateLabel(dateString) {
  if (!dateString) return '—';
  const date = new Date(`${dateString}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return dateString;
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date);
}

function shortDate(dateString) {
  if (!dateString) return '—';
  const date = new Date(`${dateString}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return dateString;
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }).format(date);
}

function ageLabel(hours) {
  if (!isNum(hours)) return 'time unknown';
  if (hours < 1) return 'under 1h ago';
  if (hours < 24) return `${Math.round(hours)}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

function phaseInfo(snapshot) {
  switch (snapshot.phase) {
    case 'premarket':
      return {
        label: snapshot.premarket.high !== null ? 'Pre-market · live' : 'Pre-market · waiting for bars',
        className: 'is-premarket',
      };
    case 'open':
      return { label: 'Market open · live', className: 'is-open' };
    case 'after-hours':
      return { label: 'After hours · review', className: 'is-after-hours' };
    default:
      return { label: 'Closed · next-session prep', className: 'is-closed' };
  }
}

function verdictLabel(verdict) {
  return { SETUP: 'SETUP', WATCH: 'WATCH', NO_TRADE: 'NO TRADE', AVOID: 'AVOID' }[verdict] || 'NO TRADE';
}

function statusLabel(status) {
  return { resistance: 'Resistance', 'flipped support': 'Flipped support', support: 'Support', pivot: 'Pivot' }[status] || status;
}

function statusClass(status) {
  return { resistance: 'resistance', 'flipped support': 'flipped', support: 'support', pivot: 'pivot' }[status] || 'neutral';
}

function catalystTag(type) {
  if (type === 'positive') return { label: 'Catalyst', className: 'positive' };
  if (type === 'dilution') return { label: 'Dilution risk', className: 'dilution' };
  if (type === 'headline') return { label: 'Headline', className: 'headline' };
  return { label: 'No catalyst', className: 'none' };
}

function getAccount() {
  const value = Number(els.account.value);
  return Number.isFinite(value) && value > 0 ? value : 25000;
}

function getRisk() {
  const value = Number(els.risk.value);
  return Number.isFinite(value) && value > 0 ? Math.min(value, 10) : 1;
}

function selectedResult() {
  return state.results.find((item) => item.symbol === state.selectedSymbol) || null;
}

function showAlert(message, type = 'error') {
  els.alert.textContent = message;
  els.alert.className = `alert${type === 'warn' ? ' warn' : ''}`;
  els.alert.classList.remove('hidden');
}

function clearAlert() {
  els.alert.classList.add('hidden');
  els.alert.textContent = '';
}

let toastTimer = null;
function showToast(message) {
  els.toast.textContent = message;
  els.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove('show'), 3200);
}

function getMarketClock() {
  const now = new Date();
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, part.value]),
  );
  const minutes = Number(parts.hour) * 60 + Number(parts.minute);
  const weekend = parts.weekday === 'Sat' || parts.weekday === 'Sun';
  let phase = 'Closed';
  if (!weekend) {
    if (minutes >= 240 && minutes < 570) phase = 'Pre-market';
    else if (minutes >= 570 && minutes < 960) phase = 'Market open';
    else if (minutes >= 960) phase = 'After hours';
  }
  return {
    minutes,
    weekend,
    phase,
    text: `${phase} · ${parts.weekday} ${parts.hour}:${parts.minute} ET`,
  };
}

function updateMarketClock() {
  els.marketPhase.textContent = getMarketClock().text;
}

function scanActionLabel() {
  return state.mode === 'discover' ? 'Discover gappers' : 'Scan market';
}

function setMode(mode) {
  state.mode = mode === 'discover' ? 'discover' : 'list';
  const discover = state.mode === 'discover';
  for (const button of els.modeButtons) {
    button.setAttribute('aria-pressed', String(button.dataset.mode === state.mode));
  }
  els.listOnly.forEach((element) => element.classList.toggle('hidden', discover));
  els.discoverOnly.forEach((element) => element.classList.toggle('hidden', !discover));
  els.modeNote.textContent = discover
    ? 'Screener finds gappers. Agent checks the top 6.'
    : 'Choose tickers. The agent checks up to 8.';
  if (!els.scanBtn.classList.contains('is-loading')) {
    els.scanBtn.querySelector('.btn-label').textContent = scanActionLabel();
  }
}

function applyStatus(status) {
  state.status = status;
  els.llmStatus.classList.remove('is-live', 'is-rules');
  if (status.llmConfigured) {
    els.llmStatus.classList.add('is-live');
    els.llmStatusText.textContent = 'LLM linked';
    els.llmStatus.title = `LLM writer connected${status.llmModel ? ` (${status.llmModel})` : ''}. Code still computes and guards every number.`;
  } else {
    els.llmStatus.classList.add('is-rules');
    els.llmStatusText.textContent = 'Rules-only mode';
    els.llmStatus.title = 'No LLM key is set. The rules engine works now. Open “How it works” to enable the LLM writer.';
  }
  if (status.dataSource) els.footerSource.textContent = `Market data: ${status.dataSource} · Not financial advice`;
}

async function loadStatus() {
  try {
    const response = await fetch('/api/status');
    if (!response.ok) throw new Error('Status request failed');
    applyStatus(await response.json());
  } catch {
    els.llmStatus.classList.add('is-rules');
    els.llmStatusText.textContent = 'Status unknown';
  }
}

function renderSkeletonCandidates() {
  els.candidatesNote.textContent = state.mode === 'discover' ? 'Discovering…' : 'Scanning…';
  els.candidateRows.innerHTML = `
    <div class="candidate-skeleton"></div>
    <div class="candidate-skeleton"></div>
    <div class="candidate-skeleton"></div>
  `;
}

function volumeSignal(result) {
  const m = result.snapshot.metrics;
  if (result.snapshot.fresh && isNum(m.rvol)) {
    return { main: `${m.rvol.toFixed(2)}x RVOL`, sub: 'session pace' };
  }
  if (result.snapshot.fresh && isNum(m.premarketVolumeRatio)) {
    return { main: `${(m.premarketVolumeRatio * 100).toFixed(1)}%`, sub: 'of avg daily vol' };
  }
  return { main: '—', sub: 'no live volume' };
}

function renderCandidates() {
  if (!state.results.length) {
    els.candidateRows.innerHTML = `<div class="candidate-empty">${esc(state.emptyMessage || 'No candidates loaded. Check the ticker symbols and try again.')}</div>`;
    els.candidatesNote.textContent = state.mode === 'discover' ? 'Discovery' : 'Ranked by setup score';
    return;
  }

  const freshCount = state.results.filter((item) => item.snapshot.fresh).length;
  if (state.mode === 'discover' && state.discovery?.live) {
    const stage = state.discovery.stage === 'premarket' ? 'Live discovery' : state.discovery.stage === 'open' ? 'Session discovery' : 'Today’s discovery';
    els.candidatesNote.textContent = `${stage} · ${state.discovery.qualified} matched · top ${state.results.length} analyzed`;
  } else {
    els.candidatesNote.textContent =
      freshCount > 0
        ? `${state.results.length} names · ${freshCount} with live premarket or session data`
        : `${state.results.length} names · no live premarket gap yet · ranked by readiness`;
  }

  const rows = state.results
    .map((result, index) => {
      const { snapshot: s, rules: r, analysis: a } = result;
      const selected = result.symbol === state.selectedSymbol;
      const signal = volumeSignal(result);
      const catalyst = catalystTag(s.catalyst.type);
      const floatMap = { low: ['Low', 'pass'], mid: ['Mid', 'warn'], high: ['High', 'fail'], unknown: ['Add float', 'none'] };
      const [floatLabel, floatClass] = floatMap[s.metrics.floatCategory] || floatMap.unknown;
      const gapClass = !s.fresh ? 'muted' : s.gapPct > 0 ? 'positive' : s.gapPct < 0 ? 'negative' : 'muted';
      const gapText = s.fresh ? fmtPct(s.gapPct) : '—';
      return `
        <button type="button" class="candidate-row candidate-item${selected ? ' is-selected' : ''}" data-symbol="${esc(result.symbol)}" aria-pressed="${selected}" title="Open ${esc(result.symbol)} level map and agent read">
          <span class="c-rank">${String(index + 1).padStart(2, '0')}</span>
          <span class="c-ticker">
            <strong>${esc(s.symbol)}</strong>
            <small>${esc(s.name)}</small>
          </span>
          <span class="c-price">${fmtPrice(s.price)}</span>
          <span class="c-gap ${gapClass}">${gapText}</span>
          <span class="c-signal">
            <span>${esc(signal.main)}</span>
            <small>${esc(signal.sub)}</small>
          </span>
          <span><span class="tag tag-${floatClass}">${floatLabel}</span></span>
          <span><span class="tag tag-${catalyst.className}">${catalyst.label}</span></span>
          <span class="c-score">
            <strong>${r.score}</strong>
            <span class="score-bar" aria-hidden="true"><i style="width:${Math.max(2, r.score)}%"></i></span>
          </span>
          <span><span class="tag tag-${String(r.verdict).toLowerCase()}">${verdictLabel(r.verdict)}</span></span>
        </button>
      `;
    })
    .join('');

  els.candidateRows.innerHTML = rows;
}

function formatChartTime(ts) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(ts * 1000));
}

function buildChart(result) {
  const snapshot = result.snapshot;
  const analysis = result.analysis;
  const bars = snapshot.chart.bars || [];
  if (bars.length < 2) {
    return `<div class="chart-empty">No 5-minute bars are available for this session yet.</div>`;
  }

  const W = 920;
  const H = 390;
  const left = 10;
  const right = 96;
  const top = 20;
  const bottom = 28;
  const plotW = W - left - right;
  const plotH = H - top - bottom;
  const plotRight = left + plotW;
  const plotBottom = top + plotH;

  const lows = bars.map((bar) => bar.low);
  const highs = bars.map((bar) => bar.high);
  const rawMin = Math.min(...lows);
  const rawMax = Math.max(...highs);
  const rawSpan = Math.max(rawMax - rawMin, rawMax * 0.02, 0.02);
  const guardMin = rawMin - rawSpan * 1.1;
  const guardMax = rawMax + rawSpan * 1.1;

  const lineCandidates = [];
  const addLine = (price, code, color, dash = '', width = 1.2, priority = 0) => {
    if (!isNum(price) || price <= 0) return;
    if (price < guardMin || price > guardMax) return;
    lineCandidates.push({ price, code, color, dash, width, priority });
  };

  if (analysis.verdict !== 'AVOID') {
    addLine(analysis.entry, 'ENTRY', '#f2f7f3', '5 4', 1.3, 30);
    addLine(analysis.stop, 'STOP', '#ff6e6e', '5 4', 1.2, 29);
    addLine(analysis.target1, 'T1', '#78e3a1', '2 3', 1.2, 28);
  }
  addLine(snapshot.levels.pmh, 'PMH', '#c7ff4a', '', 1.5, 20);
  addLine(snapshot.levels.pdh, 'PDH', '#62d7ff', '', 1.4, 19);
  addLine(snapshot.levels.vwap, snapshot.levels.vwapFresh ? 'VWAP' : 'VWAP*', '#ffbb54', '6 4', 1.25, 18);
  addLine(snapshot.levels.pdc, 'PDC', '#9aaca2', '2 4', 1.1, 15);
  addLine(snapshot.levels.pdl, 'PDL', '#62d7ff', '6 4', 1.2, 16);

  let resistanceIndex = 0;
  let supportIndex = 0;
  for (const level of snapshot.levels.historical) {
    const isResistance = level.status === 'resistance';
    const suffix = isResistance ? (resistanceIndex += 1) : (supportIndex += 1);
    addLine(
      level.price,
      `${isResistance ? 'RES' : 'SUP'} ${suffix}`,
      isResistance ? '#ff88b0' : '#b4a1ff',
      '2 3',
      1.05,
      10,
    );
  }

  lineCandidates.sort((a, b) => b.priority - a.priority);
  const lines = [];
  for (const candidate of lineCandidates) {
    const duplicate = lines.some(
      (line) => Math.abs(line.price - candidate.price) < Math.max(candidate.price * 0.002, 0.008),
    );
    if (!duplicate) lines.push(candidate);
  }

  let min = rawMin;
  let max = rawMax;
  for (const line of lines) {
    min = Math.min(min, line.price);
    max = Math.max(max, line.price);
  }
  const pad = Math.max((max - min) * 0.055, rawMax * 0.005, 0.01);
  min -= pad;
  max += pad;
  const span = max - min || 1;

  const x = (index) => left + (index / (bars.length - 1)) * plotW;
  const y = (price) => top + ((max - price) / span) * plotH;
  const candleWidth = Math.max(1.3, Math.min(7.5, (plotW / bars.length) * 0.62));
  const maxVolume = Math.max(...bars.map((bar) => bar.volume), 1);

  const parts = [];
  parts.push(
    `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(snapshot.symbol)} 5-minute chart for ${esc(dateLabel(snapshot.chart.sessionDate))} with key price levels" preserveAspectRatio="xMidYMid meet">`,
  );
  parts.push(`<rect x="0" y="0" width="${W}" height="${H}" fill="#0a0f0d"/>`);
  parts.push(
    `<rect x="${left}" y="${top}" width="${plotW}" height="${plotH}" fill="#0c1210" stroke="#1b2823" stroke-width="1"/>`,
  );

  const preIndices = bars.map((bar, i) => (bar.session === 'pre' ? i : -1)).filter((i) => i >= 0);
  const regularIndices = bars.map((bar, i) => (bar.session === 'regular' ? i : -1)).filter((i) => i >= 0);
  const afterIndices = bars.map((bar, i) => (bar.session === 'after' ? i : -1)).filter((i) => i >= 0);

  if (preIndices.length && regularIndices.length) {
    const preEnd = x(regularIndices[0]);
    parts.push(
      `<rect x="${left}" y="${top}" width="${Math.max(0, preEnd - left)}" height="${plotH}" fill="rgba(98,215,255,0.035)"/>`,
    );
    parts.push(`<text x="${left + 7}" y="${top + 13}" class="chart-session-label">PRE</text>`);
  }
  if (afterIndices.length) {
    const afterStart = x(afterIndices[0]);
    if (plotRight - afterStart > 24) {
      parts.push(
        `<rect x="${afterStart}" y="${top}" width="${plotRight - afterStart}" height="${plotH}" fill="rgba(255,187,84,0.025)"/>`,
      );
      if (plotRight - afterStart > 46) {
        parts.push(
          `<text x="${plotRight - 6}" y="${top + 13}" text-anchor="end" class="chart-session-label">AFTER</text>`,
        );
      }
    }
  }

  for (let i = 0; i <= 4; i += 1) {
    const gridY = top + (plotH * i) / 4;
    const price = max - (span * i) / 4;
    parts.push(`<line x1="${left}" y1="${gridY}" x2="${plotRight}" y2="${gridY}" class="chart-grid-line"/>`);
    parts.push(
      `<text x="${left + 6}" y="${gridY + (i === 0 ? 12 : -4)}" class="chart-axis-label">${fmtPrice(price)}</text>`,
    );
  }

  bars.forEach((bar, i) => {
    const volumeHeight = Math.max(0.5, (bar.volume / maxVolume) * plotH * 0.16);
    const up = bar.close >= bar.open;
    parts.push(
      `<rect x="${(x(i) - candleWidth / 2).toFixed(2)}" y="${(plotBottom - volumeHeight).toFixed(2)}" width="${candleWidth.toFixed(2)}" height="${volumeHeight.toFixed(2)}" fill="${up ? '#78e3a1' : '#ff6e6e'}" opacity="0.15"/>`,
    );
  });

  bars.forEach((bar, i) => {
    const cx = x(i);
    const openY = y(bar.open);
    const closeY = y(bar.close);
    const highY = y(bar.high);
    const lowY = y(bar.low);
    const up = bar.close >= bar.open;
    const color = up ? '#78e3a1' : '#ff6e6e';
    const opacity = bar.session === 'pre' ? 0.72 : 1;
    const bodyTop = Math.min(openY, closeY);
    const bodyHeight = Math.max(1, Math.abs(closeY - openY));
    parts.push(
      `<g opacity="${opacity}"><line x1="${cx.toFixed(2)}" y1="${highY.toFixed(2)}" x2="${cx.toFixed(2)}" y2="${lowY.toFixed(2)}" stroke="${color}" stroke-width="1"/><rect x="${(cx - candleWidth / 2).toFixed(2)}" y="${bodyTop.toFixed(2)}" width="${candleWidth.toFixed(2)}" height="${bodyHeight.toFixed(2)}" fill="${color}" rx="0.5"/></g>`,
    );
  });

  const lineYs = lines
    .map((line) => ({ ...line, lineY: y(line.price) }))
    .sort((a, b) => a.lineY - b.lineY);

  for (const line of lineYs) {
    parts.push(
      `<line x1="${left}" y1="${line.lineY.toFixed(2)}" x2="${plotRight}" y2="${line.lineY.toFixed(2)}" stroke="${line.color}" stroke-width="${line.width}" stroke-dasharray="${line.dash || 'none'}" opacity="0.9"/>`,
    );
  }

  let lastLabelY = top - 100;
  for (const line of lineYs) {
    const labelY = Math.max(line.lineY, lastLabelY + 13);
    lastLabelY = labelY;
    const clampedY = Math.min(labelY, plotBottom - 2);
    const labelText = `${line.code} ${fmtPrice(line.price)}`;
    const labelWidth = labelText.length * 5.9 + 9;
    const labelX = plotRight + 4;
    if (Math.abs(clampedY - line.lineY) > 1.5) {
      parts.push(
        `<line x1="${plotRight}" y1="${line.lineY.toFixed(2)}" x2="${labelX}" y2="${clampedY.toFixed(2)}" stroke="${line.color}" stroke-width="0.8" opacity="0.55"/>`,
      );
    }
    parts.push(
      `<rect x="${labelX}" y="${(clampedY - 9).toFixed(2)}" width="${labelWidth.toFixed(1)}" height="13" rx="3" fill="#0a0f0d" opacity="0.92"/>`,
    );
    parts.push(
      `<text x="${labelX + 4}" y="${(clampedY + 1).toFixed(2)}" class="chart-level-label" fill="${line.color}">${line.code} ${fmtPrice(line.price)}</text>`,
    );
  }

  const xLabels = [];
  xLabels.push({ index: 0, text: formatChartTime(bars[0].ts), anchor: 'start' });
  if (regularIndices.length) {
    xLabels.push({ index: regularIndices[0], text: '09:30', anchor: 'middle' });
  }
  xLabels.push({ index: bars.length - 1, text: formatChartTime(bars[bars.length - 1].ts), anchor: 'end' });
  for (const label of xLabels) {
    const lx = x(label.index);
    const clampedX = Math.min(plotRight - 2, Math.max(left + 2, lx));
    parts.push(
      `<text x="${clampedX.toFixed(2)}" y="${H - 8}" text-anchor="${label.anchor}" class="chart-axis-label">${label.text}</text>`,
    );
  }

  parts.push('</svg>');
  return parts.join('');
}

function chartLegendHtml(result) {
  const s = result.snapshot;
  const a = result.analysis;
  const items = [
    { label: 'PDH / PDL', color: '#62d7ff', dash: '' },
    { label: 'PDC', color: '#9aaca2', dash: 'is-dotted' },
  ];
  if (isNum(s.levels.pmh)) items.push({ label: 'PMH', color: '#c7ff4a', dash: '' });
  if (isNum(s.levels.vwap)) {
    items.push({ label: s.levels.vwapFresh ? 'VWAP' : 'VWAP (prior*)', color: '#ffbb54', dash: 'is-dashed' });
  }
  if (s.levels.historical.length) {
    items.push({ label: 'Historical R / S', color: '#ff88b0', dash: 'is-dotted' });
  }
  if (a.verdict !== 'AVOID' && isNum(a.entry)) {
    items.push({ label: 'Entry', color: '#f2f7f3', dash: 'is-dashed' });
    items.push({ label: 'Stop', color: '#ff6e6e', dash: 'is-dashed' });
    items.push({ label: 'Target 1', color: '#78e3a1', dash: 'is-dotted' });
  }
  return items
    .map(
      (item) =>
        `<span class="legend-item"><i class="legend-swatch ${item.dash}" style="color:${item.color}"></i>${esc(item.label)}</span>`,
    )
    .join('');
}

function renderChartSection(result) {
  const s = result.snapshot;
  const info = phaseInfo(s);

  els.chartTitle.textContent = s.symbol;
  els.companyLine.textContent = [s.name, s.exchange, s.instrumentType].filter(Boolean).join(' · ');
  els.chartDate.textContent = s.fresh
    ? `Session ${dateLabel(s.sessionDate)}`
    : `Last session ${dateLabel(s.sessionDate)} · prep for ${dateLabel(s.planSessionDate)}`;
  els.chartPhase.textContent = info.label;
  els.chartPhase.className = `phase-tag ${info.className}`;

  let note = '';
  if (!s.fresh) {
    note =
      s.phase === 'premarket'
        ? 'Premarket bars have not formed yet. Levels use the last completed session. The entry is a watch level until live premarket data appears.'
        : `No live premarket gap yet. The chart shows the last completed session. Levels are set for the next session (${dateLabel(s.planSessionDate)}).`;
  } else if (s.phase === 'after-hours') {
    note = 'The market is closed. This read reflects today’s session. Refresh during the next premarket for a live gap and a new PMH.';
  } else if (s.phase === 'premarket' && s.premarket.high === null) {
    note = 'Pre-market bars have not formed yet. VWAP will appear after the open.';
  }
  if (note) {
    els.chartNote.textContent = note;
    els.chartNote.classList.remove('hidden');
  } else {
    els.chartNote.classList.add('hidden');
    els.chartNote.textContent = '';
  }

  els.chartLegend.innerHTML = chartLegendHtml(result);
  els.chartWrap.innerHTML = buildChart(result);

  const m = s.metrics;
  const chips = [
    ['Market cap', fmtMarketCap(m.marketCap)],
    ['20-day avg vol', fmtCompact(m.avgDailyVolume20)],
    ['Float', m.floatShares ? `${fmtCompact(m.floatShares)} (${m.floatSource === 'feed' ? 'feed' : 'manual'})` : 'not set'],
    ['ATR (14)', `${isNum(m.atrPct) ? m.atrPct.toFixed(1) + '%' : '—'} of close`],
  ];
  els.statChips.innerHTML = chips
    .map(([label, value]) => `<span class="stat-chip"><span>${label}</span>${esc(value)}</span>`)
    .join('');

  const l = s.levels;
  const pmSub = s.premarket.fresh
    ? l.pmh !== null
      ? 'Potential breakout level'
      : 'No premarket bars yet'
    : 'Prior session · not a live trigger';
  const vwapSub = l.vwapFresh
    ? 'Intraday reference'
    : l.vwapStale
      ? 'Prior session · new VWAP at open'
      : 'Forms after the open';
  const cards = [
    { label: 'PDH', small: 'prev-day high', value: l.pdh, sub: 'Potential resistance', tone: 'cyan' },
    { label: 'PDL', small: 'prev-day low', value: l.pdl, sub: 'Potential support', tone: 'cyan' },
    { label: 'PDC', small: 'prev-day close', value: l.pdc, sub: 'Reference for price', tone: 'gray' },
    { label: 'PMH', small: 'premarket high', value: l.pmh, sub: pmSub, tone: 'lime' },
    { label: 'VWAP', small: l.vwapFresh ? 'live' : 'prior*', value: l.vwap, sub: vwapSub, tone: 'amber' },
    { label: 'ATR', small: '14-day range', value: m.atr14, sub: 'Volatility guide for stops', tone: 'pink' },
  ];
  els.levelsGrid.innerHTML = cards
    .map(
      (card) => `
        <div class="level-card tone-${card.tone}">
          <div class="level-label">${card.label}<small>${esc(card.small)}</small></div>
          <div class="level-value">${fmtPrice(card.value)}</div>
          <div class="level-sub">${esc(card.sub)}</div>
        </div>
      `,
    )
    .join('');

  const historical = l.historical || [];
  els.historyCount.textContent = `${historical.length} ${historical.length === 1 ? 'level' : 'levels'}`;
  if (!historical.length) {
    els.historicalList.innerHTML = `<div class="empty-note">No distinct swing levels were found in the last 30 sessions.</div>`;
  } else {
    els.historicalList.innerHTML = historical
      .map((level) => {
        const touches = level.touches > 1 ? ` · ${level.touches} touches` : '';
        return `
          <div class="history-item">
            <span class="history-price">${fmtPrice(level.price)}</span>
            <span><span class="tag tag-${statusClass(level.status)}">${statusLabel(level.status)}</span></span>
            <span class="history-sources">${esc(level.sources.join(' · '))}${touches} · ${shortDate(level.date)}</span>
            <span class="c-distance">${fmtPct(level.distancePct, 1)} away</span>
          </div>
        `;
      })
      .join('');
  }

  const events = l.events || [];
  if (!events.length) {
    els.eventsList.innerHTML = `<span class="empty-note" style="margin-top:0">No clear breakout or rejection in the last 10 sessions.</span>`;
  } else {
    els.eventsList.innerHTML = events
      .map(
        (event) => `
          <span class="event-chip ${event.type === 'breakout' ? 'breakout' : 'rejection'}">
            ${event.type === 'breakout' ? 'Breakout' : 'Rejection'} @ ${fmtPrice(event.level)} · ${shortDate(event.date)}
          </span>
        `,
      )
      .join('');
  }
}

function renderNewsSection(result) {
  const s = result.snapshot;
  const catalyst = catalystTag(s.catalyst.type);
  els.newsNote.innerHTML = `<span class="tag tag-${catalyst.className}">${catalyst.label}</span>`;
  const news = s.news || [];
  if (!news.length) {
    els.newsList.innerHTML = `<div class="empty-note">No recent headlines were found for this ticker. A real catalyst still needs to be confirmed.</div>`;
    return;
  }
  els.newsList.innerHTML = news
    .map((item) => {
      const href = safeUrl(item.link);
      const tagClass = item.tag === 'dilution' ? 'dilution' : item.tag === 'positive' ? 'positive' : 'neutral';
      const tagText = item.tag === 'dilution' ? 'Dilution risk' : item.tag === 'positive' ? 'Positive' : 'Headline';
      const time = item.publishedAt ? (isNum(item.ageHours) ? ageLabel(item.ageHours) : shortDate(new Date(item.publishedAt).toISOString().slice(0, 10))) : 'time unknown';
      const inner = `
        <div class="news-top">
          <span class="news-title">${esc(item.title)}</span>
          ${item.fresh ? `<span class="tag tag-${tagClass}">${tagText}</span>` : ''}
        </div>
        <div class="news-meta">
          <span>${esc(item.publisher)}</span>
          <span>${esc(time)}</span>
        </div>
      `;
      return href
        ? `<a class="news-item" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${inner}</a>`
        : `<div class="news-item">${inner}</div>`;
    })
    .join('');
}

function calcSizing(entry, stop, account, riskPct) {
  if (![entry, stop, account, riskPct].every(isNum) || entry <= stop || account <= 0 || riskPct <= 0) return null;
  const riskPerShare = entry - stop;
  const riskBudget = account * (riskPct / 100);
  let shares = Math.floor(riskBudget / riskPerShare);
  const maxPosition = account * 0.25;
  const capped = shares * entry > maxPosition;
  if (capped) shares = Math.floor(maxPosition / entry);
  shares = Math.max(0, shares);
  return {
    shares,
    positionValue: shares * entry,
    riskDollars: shares * riskPerShare,
    riskPerShare,
    capped,
  };
}

function updateSizing() {
  const box = $('#sizingBox');
  const result = selectedResult();
  if (!box || !result) return;
  const a = result.analysis;
  if (!isNum(a.entry) || !isNum(a.stop) || a.entry <= a.stop) {
    box.innerHTML = `
      <div class="sizing-top"><span class="sizing-main">No position size</span><span class="sizing-label">Risk budget</span></div>
      <p class="sizing-note">No valid entry and stop pair exists for this verdict. Do not size a trade without a defined stop.</p>
    `;
    return;
  }
  const sizing = calcSizing(a.entry, a.stop, getAccount(), getRisk());
  if (!sizing) {
    box.innerHTML = `<div class="sizing-top"><span class="sizing-main">Check your inputs</span><span class="sizing-label">Risk budget</span></div><p class="sizing-note">Enter an account size of at least $100 and a risk value above zero.</p>`;
    return;
  }
  const note = sizing.capped
    ? 'Share count is capped at 25% of the account. The full risk budget is not used.'
    : sizing.shares === 0
      ? 'The risk budget is too small for one share at this stop.'
      : `A stop-out costs about ${fmtMarketCap(sizing.riskDollars)} (${getRisk()}% of the ${fmtMarketCap(getAccount())} account) before fees and slippage.`;
  box.innerHTML = `
    <div class="sizing-top">
      <span class="sizing-main">${sizing.shares.toLocaleString('en-US')} shares</span>
      <span class="sizing-label">Position size</span>
    </div>
    <div class="sizing-sub">${fmtMarketCap(sizing.positionValue)} position · ${fmtMarketCap(sizing.riskDollars)} at risk · ${fmtPrice(sizing.riskPerShare)} per share</div>
    <p class="sizing-note">${esc(note)}</p>
  `;
}

function renderAgent(result) {
  const a = result.analysis;
  const meta = result.meta || {};
  const isLlm = a.source === 'llm';
  els.agentSource.className = `agent-source${isLlm ? ' is-llm' : ''}`;
  els.agentSource.innerHTML = isLlm
    ? `<span class="source-dot"></span><span class="source-label">LLM writer${a.model ? ` · ${esc(a.model)}` : ''}</span><span>· numbers guarded by code</span>`
    : `<span class="source-dot"></span><span class="source-label">Rules engine</span><span>· ${meta.llmConfigured ? 'LLM skipped for screening' : 'LLM key not set'}</span>`;

  const warnings = [];
  if (meta.llmError) warnings.push(`LLM call failed: ${meta.llmError}`);
  if (Array.isArray(a.warnings)) warnings.push(...a.warnings);

  const planCell = (label, value, sub, className = '') => `
    <div class="plan-cell ${className}">
      <span>${label}</span>
      <strong>${fmtPrice(value)}</strong>
      <small>${esc(sub)}</small>
    </div>
  `;

  const hasPlan = a.verdict !== 'AVOID' && isNum(a.entry);
  const rr = isNum(a.rr) ? `${a.rr.toFixed(2)}:1` : '—';
  const entrySub = hasPlan ? 'Breakout trigger' : 'No trade';
  const stopSub = hasPlan ? 'Hard invalidation' : 'No trade';
  const t1Sub = hasPlan ? 'First scale-out' : 'No trade';
  const t2Sub = hasPlan ? 'Runner target / trail' : 'No trade';

  const checklist = (a.checklist || [])
    .map((item) => {
      const icon = item.status === 'pass' ? '✓' : item.status === 'warn' ? '!' : '×';
      return `
        <div class="check-item ${esc(item.status)}">
          <span class="check-icon" aria-hidden="true">${icon}</span>
          <div class="check-copy">
            <strong>${esc(item.label)}</strong>
            <p>${esc(item.detail)}</p>
          </div>
        </div>
      `;
    })
    .join('');

  const risks = (a.risks || []).map((risk) => `<li>${esc(risk)}</li>`).join('');
  const management = (a.management || []).map((rule) => `<li>${esc(rule)}</li>`).join('');
  const floatValue = state.floatBySymbol[result.symbol] ?? '';
  const metrics = result.snapshot.metrics;
  const floatHelp =
    floatValue !== ''
      ? 'Your manual value replaces any feed float when you run the agent.'
      : metrics.floatSource === 'feed'
        ? `Using ${fmtCompact(metrics.floatShares)} shares from the discovery feed. Enter a value to override it.`
        : 'Float is not in the feed for this ticker. Add it in millions and run the agent again.';

  els.agentBody.innerHTML = `
    <div class="verdict-row">
      <span class="verdict-badge verdict-${esc(String(a.verdict).toLowerCase())}">${verdictLabel(a.verdict)}</span>
      <div class="setup-wrap">
        <span class="setup-label">Pattern</span>
        <strong title="${esc(a.setup)}">${esc(a.setup)}</strong>
      </div>
      <div class="score-box">
        <span class="score-num">${Math.round(a.confidence)}<small>/100</small></span>
        <span class="score-label">Setup score</span>
      </div>
    </div>

    <p class="agent-thesis">${esc(a.thesis)}</p>

    <div class="readlines">
      <p class="readline"><strong>Level map read</strong>${esc(a.levelsRead)}</p>
      <p class="readline"><strong>Catalyst read</strong>${esc(a.catalystRead)}</p>
    </div>

    <div class="agent-section">
      <div class="agent-section-head">
        <h3>Trade plan</h3>
        <span class="rr-chip">R/R ${rr}</span>
      </div>
      <div class="plan-grid">
        ${planCell('Entry trigger', hasPlan ? a.entry : null, entrySub, 'entry')}
        ${planCell('Stop loss', hasPlan ? a.stop : null, stopSub, 'stop')}
        ${planCell('Target 1', hasPlan ? a.target1 : null, t1Sub, 'target')}
        ${planCell('Target 2', hasPlan ? a.target2 : null, t2Sub, 'target')}
      </div>
      ${a.entryNote ? `<p class="entry-note">${esc(a.entryNote)}</p>` : ''}
    </div>

    <div class="sizing-box" id="sizingBox"></div>

    <div class="agent-controls">
      <div class="field float-field">
        <label for="floatInput">Float (millions) <span class="label-hint">optional</span></label>
        <input id="floatInput" type="number" min="0.1" step="0.1" placeholder="e.g. 18" value="${esc(floatValue)}" inputmode="decimal" />
      </div>
    </div>
    <p class="float-help">${esc(floatHelp)}</p>

    <div class="agent-section">
      <div class="agent-section-head"><h3>Checklist</h3></div>
      <div class="checklist">${checklist}</div>
    </div>

    <div class="agent-section">
      <div class="agent-lists">
        <div>
          <h4 class="list-title">Risk flags</h4>
          <ul class="plain-list risks">${risks}</ul>
        </div>
        <div>
          <h4 class="list-title">Management rules</h4>
          <ul class="plain-list management">${management}</ul>
        </div>
      </div>
    </div>
    ${warnings.length ? `<div class="agent-warning">${esc(warnings.join(' '))}</div>` : ''}
  `;

  updateSizing();
}

function renderPlaceholder(chartMessage = 'Run a scan to map the levels.') {
  els.chartTitle.textContent = 'Select a candidate';
  els.companyLine.textContent = '';
  els.chartDate.textContent = '';
  els.chartPhase.textContent = '—';
  els.chartPhase.className = 'phase-tag';
  els.chartNote.classList.add('hidden');
  els.chartLegend.innerHTML = '';
  els.chartWrap.innerHTML = `<div class="chart-empty">${esc(chartMessage)}</div>`;
  els.statChips.innerHTML = '';
  els.levelsGrid.innerHTML = '';
  els.historyCount.textContent = '0 levels';
  els.historicalList.innerHTML = '';
  els.eventsList.innerHTML = '';
  els.newsNote.innerHTML = '';
  els.newsList.innerHTML = `<div class="empty-note">Headlines appear after a scan.</div>`;
  els.agentSource.className = 'agent-source';
  els.agentSource.textContent = 'Waiting for a candidate.';
  els.agentBody.innerHTML = `
    <div class="agent-empty">
      <div class="agent-empty-mark" aria-hidden="true">↗</div>
      <p>Pick a candidate. The agent will read the levels, catalyst, and risk rules.</p>
    </div>
  `;
  els.runAgentBtn.disabled = true;
}

function renderDetail() {
  const result = selectedResult();
  if (!result) {
    renderPlaceholder(state.emptyMessage || (state.mode === 'discover' ? 'Run discovery to map a live gapper.' : 'Run a scan to map the levels.'));
    return;
  }
  els.runAgentBtn.disabled = state.runningAgent;
  renderChartSection(result);
  renderNewsSection(result);
  renderAgent(result);
}

function setRunButtonLoading(loading) {
  els.runAgentBtn.classList.toggle('is-loading', loading);
  els.runAgentBtn.disabled = loading || !selectedResult();
  const label = els.runAgentBtn.querySelector('.btn-label');
  if (label) label.textContent = loading ? 'Reading levels…' : 'Run agent';
}

function beginScan(loadingLabel, statusText) {
  state.scanStartedAt = performance.now();
  els.scanBtn.classList.add('is-loading');
  els.scanBtn.disabled = true;
  els.modeButtons.forEach((button) => {
    button.disabled = true;
  });
  els.scanBtn.querySelector('.btn-label').textContent = loadingLabel;
  els.scanStatus.textContent = statusText;
  renderSkeletonCandidates();
}

function endScan() {
  els.scanBtn.classList.remove('is-loading');
  els.scanBtn.disabled = false;
  els.modeButtons.forEach((button) => {
    button.disabled = false;
  });
  els.scanBtn.querySelector('.btn-label').textContent = scanActionLabel();
}

function rememberFeedFloats(results) {
  for (const result of results) {
    const metrics = result.snapshot?.metrics;
    if (metrics?.floatSource === 'feed' && isNum(metrics.floatShares)) {
      state.feedFloatBySymbol[result.symbol] = metrics.floatShares;
    }
  }
}

async function runScanList(event) {
  if (event) event.preventDefault();
  clearAlert();
  const raw = els.tickers.value.trim();
  if (!raw) {
    showAlert('Enter at least one ticker, such as SOUN.');
    els.tickers.focus();
    return;
  }
  const symbols = [...new Set(raw.split(/[,\s]+/).filter(Boolean).map((symbol) => symbol.toUpperCase()))];
  if (symbols.length > 8) {
    showAlert(`Only the first 8 tickers are scanned. Remove some tickers to scan the rest.`, 'warn');
  }

  beginScan('Scanning…', 'Fetching quotes, 1-minute bars, daily history, and headlines…');

  const params = new URLSearchParams({
    symbols: symbols.join(','),
    accountSize: String(getAccount()),
    riskPct: String(getRisk()),
  });

  try {
    const response = await fetch(`/api/scan?${params.toString()}`);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'The scan failed. Try again.');

    state.results = data.results || [];
    state.errors = data.errors || [];
    state.discovery = null;
    state.emptyMessage = null;
    state.feedFloatBySymbol = {};
    rememberFeedFloats(state.results);
    const stillThere = state.results.some((item) => item.symbol === state.selectedSymbol);
    state.selectedSymbol = stillThere ? state.selectedSymbol : state.results[0]?.symbol || null;

    const elapsed = ((performance.now() - state.scanStartedAt) / 1000).toFixed(1);
    els.scanStatus.textContent = `${state.results.length} names scanned in ${elapsed}s · ${data.llmConfigured ? 'LLM writer ready' : 'rules screening'}${state.errors.length ? ` · ${state.errors.length} failed` : ''}`;
    if (state.errors.length) {
      showAlert(
        `Some tickers could not be loaded: ${state.errors.map((item) => `${item.symbol} (${item.error})`).join('; ')}`,
        'warn',
      );
    }
    renderCandidates();
    renderDetail();
  } catch (error) {
    els.scanStatus.textContent = 'Scan failed. Read the message above and try again.';
    showAlert(error.message || 'The scan failed. Try again.');
    if (!state.results.length) {
      state.emptyMessage = 'No candidates loaded. Check the ticker symbols and try again.';
      renderCandidates();
      renderPlaceholder(state.emptyMessage);
    } else {
      renderCandidates();
      renderDetail();
    }
  } finally {
    endScan();
  }
}

async function runDiscovery() {
  clearAlert();
  beginScan('Finding gappers…', 'Screening small caps for live premarket gappers…');
  const params = new URLSearchParams({
    limit: '6',
    accountSize: String(getAccount()),
    riskPct: String(getRisk()),
  });

  try {
    const response = await fetch(`/api/discover?${params.toString()}`);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Discovery failed. Try again.');

    const discovery = data.discovery || {};
    const results = data.results || [];
    state.discovery = discovery;
    state.results = results;
    state.errors = data.errors || [];
    state.emptyMessage = null;
    state.selectedSymbol = null;
    state.feedFloatBySymbol = {};

    if (!results.length) {
      state.emptyMessage = discovery.windowOpen
        ? 'No live gappers match the filters yet. Try again in a few minutes.'
        : `No live premarket session yet. Discovery starts at 4:00 AM ET on trading days.${discovery.lastSessionDate ? ` Last premarket data: ${dateLabel(discovery.lastSessionDate)}.` : ''}`;
      els.scanStatus.textContent = discovery.windowOpen
        ? 'No live gappers matched the filters.'
        : 'No live premarket session yet.';
      renderCandidates();
      renderDetail();
      return;
    }

    rememberFeedFloats(results);
    state.selectedSymbol = results[0].symbol;
    const elapsed = ((performance.now() - state.scanStartedAt) / 1000).toFixed(1);
    const stage = discovery.stage === 'premarket' ? 'Live premarket' : discovery.stage === 'open' ? 'Session gappers' : 'Today’s review';
    els.scanStatus.textContent = `${stage} · ${discovery.qualified} gappers matched · top ${results.length} analyzed in ${elapsed}s`;
    if (state.errors.length) {
      showAlert(
        `Some discovered tickers could not be loaded: ${state.errors.map((item) => `${item.symbol} (${item.error})`).join('; ')}`,
        'warn',
      );
    }
    renderCandidates();
    renderDetail();
  } catch (error) {
    state.results = [];
    state.selectedSymbol = null;
    state.discovery = null;
    state.feedFloatBySymbol = {};
    state.emptyMessage = 'Discovery failed. Read the message above and try again.';
    els.scanStatus.textContent = 'Discovery failed. Read the message above and try again.';
    showAlert(error.message || 'Discovery failed. Try again.');
    renderCandidates();
    renderDetail();
  } finally {
    endScan();
  }
}

function runActiveScan(event) {
  if (event) event.preventDefault();
  if (els.scanBtn.disabled) return;
  if (state.mode === 'discover') return runDiscovery();
  return runScanList();
}

async function runAgent() {
  const current = selectedResult();
  if (!current || state.runningAgent) return;
  const symbol = current.symbol;
  state.runningAgent = true;
  setRunButtonLoading(true);
  els.agentSource.className = 'agent-source';
  els.agentSource.innerHTML = `<span class="source-dot"></span><span class="source-label">Agent is reading the level map</span><span>· this can take a few seconds</span>`;
  clearAlert();

  const floatM = state.floatBySymbol[symbol];
  try {
    const response = await fetch('/api/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        symbol,
        accountSize: getAccount(),
        riskPct: getRisk(),
        floatM: floatM === '' || floatM === undefined ? null : Number(floatM),
        feedFloatShares: state.feedFloatBySymbol[symbol] ?? null,
        useLlm: true,
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'The agent run failed. Try again.');

    const updated = { ...data, symbol };
    rememberFeedFloats([updated]);
    state.results = state.results
      .map((item) => (item.symbol === symbol ? updated : item))
      .sort(
        (a, b) =>
          b.rules.score - a.rules.score ||
          (b.snapshot.gapPct ?? 0) - (a.snapshot.gapPct ?? 0) ||
          a.symbol.localeCompare(b.symbol),
      );
    renderCandidates();
    renderDetail();

    if (updated.meta?.llmError) {
      showAlert(`The LLM call failed, so the rules engine completed the read. ${updated.meta.llmError}`, 'warn');
    } else if (updated.meta?.llmUsed) {
      showToast('LLM analysis complete. Every number passed the guardrails.');
    } else {
      showToast('Rules analysis refreshed. Add an LLM key to enable the writer.');
    }
  } catch (error) {
    showAlert(error.message || 'The agent run failed. Try again.');
    renderAgent(current);
  } finally {
    state.runningAgent = false;
    setRunButtonLoading(false);
  }
}

const PAPER_KEY = 'gapwire.paperTrades.v1';
const PAPER_SYMBOL_RE = /^[A-Z][A-Z0-9.-]{0,9}$/;

function makePaperId() {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `pt-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function normalizePaperTrade(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const symbol = String(raw.symbol || '').trim().toUpperCase();
  const side = raw.side === 'short' ? 'short' : 'long';
  const shares = Number(raw.shares);
  const entryPrice = Number(raw.entryPrice);
  if (
    !PAPER_SYMBOL_RE.test(symbol) ||
    !Number.isFinite(shares) ||
    shares <= 0 ||
    !Number.isFinite(entryPrice) ||
    entryPrice <= 0
  ) {
    return null;
  }
  const rawExit = raw.exitPrice === null || raw.exitPrice === undefined || raw.exitPrice === '' ? null : Number(raw.exitPrice);
  const exitPrice = Number.isFinite(rawExit) && rawExit > 0 ? rawExit : null;
  const openedAt = typeof raw.openedAt === 'string' && !Number.isNaN(Date.parse(raw.openedAt)) ? raw.openedAt : new Date().toISOString();
  const closedAt =
    exitPrice === null
      ? null
      : typeof raw.closedAt === 'string' && !Number.isNaN(Date.parse(raw.closedAt))
        ? raw.closedAt
        : new Date().toISOString();
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : makePaperId(),
    symbol,
    side,
    shares,
    entryPrice,
    exitPrice,
    openedAt,
    closedAt,
  };
}

function loadPaperTrades() {
  try {
    const parsed = JSON.parse(localStorage.getItem(PAPER_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.map(normalizePaperTrade).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function persistPaperTrades() {
  try {
    localStorage.setItem(PAPER_KEY, JSON.stringify(state.paperTrades));
    return true;
  } catch {
    showPaperError('Could not save the paper log in this browser.');
    return false;
  }
}

function paperPnl(trade) {
  const direction = trade.side === 'short' ? -1 : 1;
  return (trade.exitPrice - trade.entryPrice) * trade.shares * direction;
}

function fmtMoney(value) {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(value) || 0);
}

function fmtSignedMoney(value) {
  const formatted = fmtMoney(Math.abs(value));
  if (value > 0) return `+${formatted}`;
  if (value < 0) return `-${formatted}`;
  return formatted;
}

function fmtShares(value) {
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 }).format(value);
}

function paperDate(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const text = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(date);
  return `${text} ET`;
}

function showPaperError(message) {
  els.paperError.textContent = message;
  els.paperError.classList.remove('hidden');
}

function clearPaperError() {
  els.paperError.textContent = '';
  els.paperError.classList.add('hidden');
}

function renderPaperTrades() {
  const open = state.paperTrades
    .filter((trade) => trade.exitPrice === null)
    .sort((a, b) => Date.parse(b.openedAt) - Date.parse(a.openedAt));
  const closed = state.paperTrades
    .filter((trade) => trade.exitPrice !== null)
    .sort((a, b) => Date.parse(b.closedAt) - Date.parse(a.closedAt));
  const realized = closed.reduce((sum, trade) => sum + paperPnl(trade), 0);

  els.paperOpenCount.textContent = String(open.length);
  els.paperClosedCount.textContent = String(closed.length);
  els.paperRealized.textContent = fmtSignedMoney(realized);
  els.paperRealized.className = realized > 0 ? 'is-positive' : realized < 0 ? 'is-negative' : '';

  if (!open.length) {
    els.paperOpenList.innerHTML = `<div class="empty-note">No open paper trades yet.</div>`;
  } else {
    els.paperOpenList.innerHTML = `
      <table class="paper-table">
        <thead>
          <tr>
            <th>Ticker</th>
            <th>Side</th>
            <th>Shares</th>
            <th>Entry price</th>
            <th>Cost</th>
            <th>Opened</th>
            <th>Exit price</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          ${open
            .map(
              (trade) => `
                <tr data-trade-id="${esc(trade.id)}">
                  <td><span class="paper-ticker">${esc(trade.symbol)}</span></td>
                  <td><span class="paper-side${trade.side === 'short' ? ' short' : ''}">${trade.side === 'short' ? 'Short' : 'Long'}</span></td>
                  <td class="paper-num">${fmtShares(trade.shares)}</td>
                  <td class="paper-num">$${fmtPrice(trade.entryPrice)}</td>
                  <td class="paper-num">${fmtMoney(trade.entryPrice * trade.shares)}</td>
                  <td class="paper-num">${paperDate(trade.openedAt)}</td>
                  <td><input class="paper-exit-input" type="number" min="0.0001" step="any" inputmode="decimal" placeholder="Exit price" aria-label="Exit price for ${esc(trade.symbol)}" data-paper-exit="${esc(trade.id)}" /></td>
                  <td>
                    <div class="paper-actions">
                      <button type="button" class="paper-btn" data-paper-close="${esc(trade.id)}">Close</button>
                      <button type="button" class="paper-remove" data-paper-delete="${esc(trade.id)}" aria-label="Remove ${esc(trade.symbol)} paper trade">Remove</button>
                    </div>
                  </td>
                </tr>
              `,
            )
            .join('')}
        </tbody>
      </table>
    `;
  }

  if (!closed.length) {
    els.paperClosedList.innerHTML = `<div class="empty-note">No closed paper trades yet.</div>`;
  } else {
    els.paperClosedList.innerHTML = `
      <table class="paper-table">
        <thead>
          <tr>
            <th>Ticker</th>
            <th>Side</th>
            <th>Shares</th>
            <th>Entry price</th>
            <th>Exit price</th>
            <th>P/L</th>
            <th>Closed</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          ${closed
            .map((trade) => {
              const pnl = paperPnl(trade);
              const cost = trade.entryPrice * trade.shares;
              const returnPct = cost > 0 ? (pnl / cost) * 100 : 0;
              const pnlClass = pnl > 0 ? 'is-positive' : pnl < 0 ? 'is-negative' : '';
              return `
                <tr data-trade-id="${esc(trade.id)}">
                  <td><span class="paper-ticker">${esc(trade.symbol)}</span></td>
                  <td><span class="paper-side${trade.side === 'short' ? ' short' : ''}">${trade.side === 'short' ? 'Short' : 'Long'}</span></td>
                  <td class="paper-num">${fmtShares(trade.shares)}</td>
                  <td class="paper-num">$${fmtPrice(trade.entryPrice)}</td>
                  <td class="paper-num">$${fmtPrice(trade.exitPrice)}</td>
                  <td>
                    <span class="paper-pnl ${pnlClass}">${fmtSignedMoney(pnl)}</span>
                    <span class="paper-return">${fmtPct(returnPct)}</span>
                  </td>
                  <td class="paper-num">${paperDate(trade.closedAt)}</td>
                  <td><button type="button" class="paper-remove" data-paper-delete="${esc(trade.id)}" aria-label="Remove ${esc(trade.symbol)} paper trade">Remove</button></td>
                </tr>
              `;
            })
            .join('')}
        </tbody>
      </table>
    `;
  }
}

function handlePaperAdd(event) {
  event.preventDefault();
  clearPaperError();
  const symbol = els.paperSymbol.value.trim().toUpperCase();
  const side = els.paperSide.value === 'short' ? 'short' : 'long';
  const shares = Number(els.paperShares.value);
  const entryPrice = Number(els.paperEntry.value);

  if (!PAPER_SYMBOL_RE.test(symbol)) {
    showPaperError('Enter a valid ticker, such as SOUN.');
    els.paperSymbol.focus();
    return;
  }
  if (!Number.isFinite(shares) || shares <= 0) {
    showPaperError('Enter a share count above zero.');
    els.paperShares.focus();
    return;
  }
  if (!Number.isFinite(entryPrice) || entryPrice <= 0) {
    showPaperError('Enter an entry price above zero.');
    els.paperEntry.focus();
    return;
  }

  const trade = normalizePaperTrade({
    id: makePaperId(),
    symbol,
    side,
    shares,
    entryPrice,
    exitPrice: null,
    openedAt: new Date().toISOString(),
    closedAt: null,
  });
  if (!trade) {
    showPaperError('Could not read that trade. Check the fields and try again.');
    return;
  }
  state.paperTrades.push(trade);
  persistPaperTrades();
  renderPaperTrades();
  els.paperSymbol.value = '';
  els.paperShares.value = '';
  els.paperEntry.value = '';
  els.paperSide.value = 'long';
  els.paperSymbol.focus();
}

function handlePaperListClick(event) {
  const closeButton = event.target.closest('[data-paper-close]');
  if (closeButton) {
    const trade = state.paperTrades.find((item) => item.id === closeButton.dataset.paperClose);
    if (!trade) return;
    const row = closeButton.closest('tr');
    const input = row?.querySelector('[data-paper-exit]');
    const exitPrice = Number(input?.value);
    if (!Number.isFinite(exitPrice) || exitPrice <= 0) {
      showPaperError(`Enter an exit price above zero for ${trade.symbol}.`);
      input?.focus();
      return;
    }
    clearPaperError();
    trade.exitPrice = exitPrice;
    trade.closedAt = new Date().toISOString();
    const saved = persistPaperTrades();
    renderPaperTrades();
    if (saved) showToast(`Closed ${trade.symbol} paper trade. Simulated P/L: ${fmtSignedMoney(paperPnl(trade))}.`);
    return;
  }

  const deleteButton = event.target.closest('[data-paper-delete]');
  if (!deleteButton) return;
  const index = state.paperTrades.findIndex((item) => item.id === deleteButton.dataset.paperDelete);
  if (index < 0) return;
  const trade = state.paperTrades[index];
  if (!window.confirm(`Remove the paper trade for ${trade.symbol}?`)) return;
  state.paperTrades.splice(index, 1);
  clearPaperError();
  persistPaperTrades();
  renderPaperTrades();
}

function openGuide() {
  if (typeof els.guideDialog.showModal === 'function') els.guideDialog.showModal();
  else els.guideDialog.setAttribute('open', '');
}

function closeGuide() {
  if (typeof els.guideDialog.close === 'function') els.guideDialog.close();
  else els.guideDialog.removeAttribute('open');
}

function bindEvents() {
  els.scanForm.addEventListener('submit', runActiveScan);
  els.account.addEventListener('input', updateSizing);
  els.risk.addEventListener('input', updateSizing);
  els.paperForm.addEventListener('submit', handlePaperAdd);
  els.paperOpenList.addEventListener('click', handlePaperListClick);
  els.paperClosedList.addEventListener('click', handlePaperListClick);

  els.modeButtons.forEach((button) => {
    button.addEventListener('click', () => {
      const mode = button.dataset.mode;
      if (mode === state.mode) return;
      setMode(mode);
      runActiveScan();
    });
  });

  els.candidateRows.addEventListener('click', (event) => {
    const button = event.target.closest('.candidate-item');
    if (!button) return;
    const symbol = button.dataset.symbol;
    if (!symbol || symbol === state.selectedSymbol) return;
    state.selectedSymbol = symbol;
    renderCandidates();
    renderDetail();
  });

  els.agentBody.addEventListener('input', (event) => {
    if (event.target.id !== 'floatInput' || !state.selectedSymbol) return;
    state.floatBySymbol[state.selectedSymbol] = event.target.value;
  });

  els.runAgentBtn.addEventListener('click', runAgent);
  $('#openGuide').addEventListener('click', openGuide);
  els.llmStatus.addEventListener('click', openGuide);
  $('#closeGuide').addEventListener('click', closeGuide);
  els.guideDialog.addEventListener('click', (event) => {
    if (event.target === els.guideDialog) closeGuide();
  });

  document.querySelectorAll('[data-try]').forEach((button) => {
    button.addEventListener('click', () => {
      els.tickers.value = button.dataset.try || '';
      if (state.mode !== 'list') setMode('list');
      runActiveScan();
    });
  });
}

async function init() {
  bindEvents();
  state.paperTrades = loadPaperTrades();
  renderPaperTrades();
  updateMarketClock();
  setInterval(updateMarketClock, 30_000);
  const clock = getMarketClock();
  setMode(clock.weekend || clock.minutes < 240 ? 'list' : 'discover');
  await loadStatus();
  await runActiveScan();
}

init();
