const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const state = {
  lastInput: '',
  current: null,
  loading: false,
  requestId: 0,
};
const CACHE_PREFIX = 'vibecheck:v1:';
const RECENT_KEY = 'vibecheck:recent:v1';
const isMint = (value) => typeof value === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value);

async function copyText(value, label = 'Copied') {
  if (!value) return;
  try {
    await navigator.clipboard.writeText(value);
    toast(`${label} copied`);
  } catch {
    toast(value);
  }
}

function readRecent() {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((item) => item && isMint(item.mint)) : [];
  } catch {
    return [];
  }
}
function writeRecent(list) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch {
    /* storage unavailable */
  }
}
function addRecent(token) {
  if (!token || !isMint(token.mint)) return;
  const list = readRecent().filter((item) => item.mint !== token.mint);
  list.unshift({ mint: token.mint, name: token.name || 'Token', symbol: token.symbol || '—' });
  writeRecent(list.slice(0, 6));
  renderRecent();
}
function renderRecent() {
  const wrap = $('#recentChecks');
  const list = $('#recentList');
  if (!wrap || !list) return;
  const recent = readRecent();
  wrap.hidden = recent.length === 0;
  list.textContent = '';
  for (const item of recent) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'recent-chip';
    chip.textContent = `${item.symbol && item.symbol !== '—' ? item.symbol : item.name}`;
    chip.title = item.name;
    chip.addEventListener('click', () => {
      $('#tokenInput').value = item.mint;
      check(item.mint);
    });
    list.appendChild(chip);
  }
}

function readCache(input) {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + input.toLowerCase());
    if (!raw) return null;
    const value = JSON.parse(raw);
    return value?.ok ? value : null;
  } catch {
    return null;
  }
}
function writeCache(input, value) {
  try {
    localStorage.setItem(CACHE_PREFIX + input.toLowerCase(), JSON.stringify(value));
  } catch {
    /* storage may be unavailable; live data still works */
  }
}

const fmtUsd = (n) => {
  const v = Number(n);
  if (!Number.isFinite(v) || v <= 0) return '—';
  if (v >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `$${(v / 1e3).toFixed(1)}K`;
  return `$${v.toFixed(2)}`;
};
const fmtPrice = (n) => {
  const v = Number(n);
  if (!Number.isFinite(v) || v <= 0) return '—';
  if (v >= 1) return `$${v.toFixed(2)}`;
  if (v >= 0.01) return `$${v.toFixed(4)}`;
  if (v >= 0.000001) return `$${v.toFixed(8)}`;
  return `$${v.toExponential(2)}`;
};
const fmtDate = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};
const fmtDateTime = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};
const pct = (n) => {
  const v = Number(n);
  if (!Number.isFinite(v)) return '—';
  return `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`;
};
const shortMint = (m) => (m ? `${m.slice(0, 4)}…${m.slice(-4)}` : '—');

function setState(name) {
  $('#stateEmpty').hidden = name !== 'empty';
  $('#stateLoading').hidden = name !== 'loading';
  $('#stateError').hidden = name !== 'error';
  $('#result').hidden = name !== 'result';
  $('#checkBtn').disabled = name === 'loading';
  $('#checkBtn').textContent = name === 'loading' ? 'Checking…' : 'Check token';
}

function showError(title, message) {
  $('#errorTitle').textContent = title;
  $('#errorMessage').textContent = message;
  setState('error');
}

function toast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.classList.add('is-visible');
  clearTimeout(el._timer);
  el._timer = setTimeout(() => el.classList.remove('is-visible'), 2200);
}

function renderLogo(token) {
  const previous = document.getElementById('tokenLogo');
  const logo = document.createElement('div');
  logo.id = 'tokenLogo';
  logo.className = 'token-logo';
  const fallback = (token?.symbol || token?.name || '?').slice(0, 1).toUpperCase();
  if (typeof token?.image === 'string' && /^https:\/\//i.test(token.image)) {
    const img = document.createElement('img');
    img.src = token.image;
    img.alt = '';
    img.addEventListener('error', () => {
      logo.textContent = fallback;
    });
    logo.appendChild(img);
  } else {
    logo.textContent = fallback;
  }
  if (previous) previous.replaceWith(logo);
}

function verdictClass(tone) {
  return ['good', 'warn', 'bad', 'unknown'].includes(tone) ? `tone-${tone}` : 'tone-unknown';
}

function renderResult(r, options = {}) {
  state.current = r;
  const token = r.token || {};
  const verdict = r.verdict || {};
  const card = $('#verdictCard');
  card.classList.remove('tone-good', 'tone-warn', 'tone-bad', 'tone-unknown');
  card.classList.add(verdictClass(verdict.tone));

  renderLogo(token);
  $('#tokenName').textContent = token.name || 'Unknown token';
  $('#tokenSymbol').textContent = token.symbol || '—';
  $('#tokenMint').textContent = token.mint || '—';
  $('#tokenPrice').textContent = fmtPrice(token.priceUsd);
  $('#tokenMcap').textContent = fmtUsd(token.marketCap);
  $('#confidence').textContent = (verdict.confidence || 'low').toUpperCase();
  $('#confidenceReason').textContent = verdict.confidenceReason || '—';
  $('#verdictLabel').textContent = verdict.label || 'Unverified';
  $('#verdictReason').textContent = verdict.reason || '—';

  const og = r.og;
  $('#ogInfo').textContent = og
    ? `${og.name} · pool since ${fmtDate(og.createdAt)} · ${fmtUsd(og.liquidity)} liquidity`
    : 'No credible original pool was identified.';

  const copyMint = $('#copyMintBtn');
  if (isMint(token.mint)) {
    copyMint.dataset.copyMint = token.mint;
    copyMint.hidden = false;
  } else {
    copyMint.hidden = true;
    delete copyMint.dataset.copyMint;
  }

  const poolLink = $('#poolLink');
  const targetPool = r.target?.poolAddress;
  if (typeof targetPool === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(targetPool)) {
    poolLink.href = r.dataSource === 'dexscreener-fallback'
      ? `https://dexscreener.com/solana/${targetPool}`
      : `https://www.geckoterminal.com/solana/pools/${targetPool}`;
    poolLink.hidden = false;
  } else {
    poolLink.hidden = true;
  }

  const ogLink = $('#ogLink');
  if (og && typeof og.poolAddress === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(og.poolAddress)) {
    ogLink.href = r.dataSource === 'dexscreener-fallback'
      ? `https://dexscreener.com/solana/${og.poolAddress}`
      : `https://www.geckoterminal.com/solana/pools/${og.poolAddress}`;
    ogLink.hidden = false;
  } else {
    ogLink.hidden = true;
  }

  const swap = $('#swapLink');
  const swapMint = og?.mint || token.mint;
  if (typeof swapMint === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(swapMint)) {
    swap.href = `https://jup.ag/swap/SOL-${swapMint}`;
    swap.textContent = og && og.mint !== token.mint ? 'Swap the original on Jupiter' : 'Swap on Jupiter';
    swap.style.display = '';
  } else {
    swap.style.display = 'none';
  }

  renderTimeline(r);
  renderCompare(r);
  renderNarrative(r.narrative || {});
  renderFlow(r.flow || {});
  renderVamp(r.vamp);
  renderOperator(r.operator);
  renderControls(r.controls);
  renderEvidence(r, options);

  setState('result');
  const url = new URL(window.location.href);
  if (token.mint) {
    url.searchParams.set('mint', token.mint);
    url.searchParams.delete('query');
  } else if (r.query) {
    url.searchParams.set('query', r.query);
  }
  history.replaceState({}, '', url);
  addRecent(token);
  $('#result').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function renderTimeline(r) {
  const rows = [];
  if (r.target) rows.push({ ...r.target, relation: 'target', isTarget: true });
  for (const c of r.candidates || []) rows.push(c);
  rows.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  const timeline = $('#timeline');
  timeline.textContent = '';
  $('#candidateCount').textContent = `${rows.length} pool group${rows.length === 1 ? '' : 's'}`;

  if (!rows.length) {
    const p = document.createElement('p');
    p.className = 'panel-reason';
    p.textContent = 'No same-symbol pools were found. Treat this ticker as unverified.';
    timeline.appendChild(p);
    return;
  }

  const text = (tag, value, className) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.textContent = value;
    return node;
  };

  rows.forEach((row) => {
    const isOg = r.og && row.mint === r.og.mint;
    const isTarget = row.isTarget;
    const label = isTarget
      ? 'You checked this'
      : isOg
        ? 'Original'
        : row.relation === 'earlier'
          ? 'Earlier'
          : row.relation === 'later'
            ? 'Later pool'
            : 'Variant';
    const labelClass = isTarget ? 'target' : isOg ? 'og' : row.relation === 'earlier' ? 'earlier' : 'later';
    const div = document.createElement('div');
    div.className = `timeline-row${isOg ? ' is-og' : ''}${isTarget ? ' is-target' : ''}`;
    const dot = document.createElement('span');
    dot.className = 'timeline-dot';
    div.appendChild(dot);

    const token = document.createElement('div');
    token.className = 'timeline-token';
    token.appendChild(text('strong', row.name || row.symbol || 'Unknown'));
    const tokenLine = document.createElement('div');
    tokenLine.className = 'timeline-token-line';
    tokenLine.appendChild(text('span', `${row.symbol || '—'} · ${shortMint(row.mint)}`));
    if (isMint(row.mint)) {
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.className = 'copy-btn mint-copy';
      copy.dataset.copyMint = row.mint;
      copy.setAttribute('aria-label', `Copy mint for ${row.name || row.symbol || 'token'}`);
      copy.textContent = 'Copy';
      tokenLine.appendChild(copy);
    }
    token.appendChild(tokenLine);
    div.appendChild(token);

    const launched = document.createElement('div');
    launched.className = 'timeline-stat';
    launched.appendChild(text('span', 'Launched'));
    launched.appendChild(text('strong', fmtDate(row.createdAt)));
    div.appendChild(launched);

    const liquidity = document.createElement('div');
    liquidity.className = 'timeline-stat';
    liquidity.appendChild(text('span', 'Liquidity'));
    liquidity.appendChild(text('strong', fmtUsd(row.liquidity)));
    div.appendChild(liquidity);

    const volume = document.createElement('div');
    volume.className = 'timeline-stat';
    volume.appendChild(text('span', '24h volume'));
    volume.appendChild(text('strong', fmtUsd(row.volume24h)));
    div.appendChild(volume);

    const labelWrap = document.createElement('div');
    labelWrap.className = 'timeline-label';
    const isValidPool = typeof row.poolAddress === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(row.poolAddress);
    if (isValidPool) {
      const a = document.createElement('a');
      a.className = `label-pill ${labelClass}`;
      a.href = `https://www.geckoterminal.com/solana/pools/${row.poolAddress}`;
      a.target = '_blank';
      a.rel = 'noopener';
      a.textContent = label;
      labelWrap.appendChild(a);
    } else {
      const span = document.createElement('span');
      span.className = 'label-pill';
      span.textContent = label;
      labelWrap.appendChild(span);
    }
    div.appendChild(labelWrap);
    timeline.appendChild(div);
  });
}

function renderCompare(r) {
  const strip = $('#compareStrip');
  const body = $('#compareBody');
  const og = r.og;
  const target = r.target;
  if (!og || !target || og.mint === target.mint) {
    strip.hidden = true;
    return;
  }
  const ogAge = og.ageDays ?? 0;
  const targetAge = target.ageDays ?? 0;
  const ageGap = Math.max(0, ogAge - targetAge);
  const liqShare = og.liquidity > 0 ? (target.liquidity / og.liquidity) * 100 : 0;
  const volShare = og.volume24h > 0 ? (target.volume24h / og.volume24h) * 100 : 0;
  const traderShare =
    og.uniqueTraders && target.uniqueTraders
      ? (target.uniqueTraders / og.uniqueTraders) * 100
      : null;

  $('#compareSummary').textContent =
    ageGap > 0
      ? `This pool is ${ageGap.toFixed(1)} days later and holds ${liqShare.toFixed(1)}% of the original's liquidity.`
      : `This pool is in the original's launch window and holds ${liqShare.toFixed(1)}% of its liquidity.`;

  body.textContent = '';
  const header = document.createElement('div');
  header.className = 'compare-row header';
  ['Metric', 'Original', 'This token', 'Difference'].forEach((label) => {
    const span = document.createElement('span');
    span.textContent = label;
    header.appendChild(span);
  });
  body.appendChild(header);

  const rows = [
    ['Launched', fmtDate(og.createdAt), fmtDate(target.createdAt), `${ageGap > 0 ? '+' : ''}${ageGap.toFixed(1)}d`],
    ['Liquidity', fmtUsd(og.liquidity), fmtUsd(target.liquidity), `${liqShare.toFixed(1)}%`, liqShare >= 50 ? 'good' : 'bad'],
    ['24h volume', fmtUsd(og.volume24h), fmtUsd(target.volume24h), `${volShare.toFixed(1)}%`, volShare >= 50 ? 'good' : 'bad'],
    ['Unique traders', og.uniqueTraders ?? '—', target.uniqueTraders ?? '—', traderShare === null ? '—' : `${traderShare.toFixed(1)}%`, traderShare !== null && traderShare >= 50 ? 'good' : traderShare === null ? '' : 'bad'],
  ];
  for (const [metric, original, current, delta, deltaClass = ''] of rows) {
    const row = document.createElement('div');
    row.className = 'compare-row';
    const m = document.createElement('span');
    m.className = 'metric';
    m.textContent = metric;
    const o = document.createElement('span');
    o.className = 'val';
    o.textContent = String(original);
    const c = document.createElement('span');
    c.className = 'val';
    c.textContent = String(current);
    const d = document.createElement('span');
    d.className = `delta ${deltaClass}`.trim();
    d.textContent = String(delta);
    for (const node of [m, o, c, d]) row.appendChild(node);
    body.appendChild(row);
  }
  strip.hidden = false;
}

function renderNarrative(n) {
  const category = n.category || 'Unknown';
  const trend = n.trend || 'unknown';
  $('#narrativeCategory').textContent = category;
  const pill = $('#narrativeTrend');
  pill.textContent = n.known ? trend.charAt(0).toUpperCase() + trend.slice(1) : 'Unknown';
  pill.className = `trend-pill ${n.known ? trend : 'unknown'}`;
  const changeEl = $('#narrativeChange');
  changeEl.textContent = '';
  changeEl.appendChild(
    document.createTextNode(
      n.change24h === null || n.change24h === undefined ? '— ' : `${pct(n.change24h)} `
    )
  );
  const changeSmall = document.createElement('small');
  changeSmall.textContent = '24h category move';
  changeEl.appendChild(changeSmall);
  $('#narrativeReason').textContent = n.reason || 'No category data available.';
  const meter = $('#narrativeMeter');
  const width = n.change24h === null || n.change24h === undefined
    ? 50
    : Math.max(4, Math.min(96, 50 + Number(n.change24h) * 3));
  meter.style.width = `${width}%`;
}

function renderFlow(f) {
  $('#flowLabel').textContent = f.label || 'Unknown';
  const pill = $('#flowPill');
  pill.textContent = f.known ? 'Heuristic' : 'No data';
  pill.className = `flow-pill ${f.tone || ''}`;
  $('#flowTraders').textContent = f.uniqueTraders === null || f.uniqueTraders === undefined ? '—' : f.uniqueTraders;
  $('#flowRatio').textContent = f.buys === null || f.sells === null ? '—' : `${f.buys} / ${f.sells}`;
  $('#flowTurnover').textContent = f.turnover === null || f.turnover === undefined ? '—' : `${f.turnover.toFixed(2)}x`;
  const buys = Number(f.buys) || 0;
  const sells = Number(f.sells) || 0;
  const total = buys + sells;
  $('#buyBar').style.width = total ? `${(buys / total) * 100}%` : '50%';
  $('#sellBar').style.width = total ? `${(sells / total) * 100}%` : '50%';
  $('#flowReason').textContent = f.reason || 'No flow data available.';
}

const VAMP_BAND = {
  low: 'Low pressure',
  elevated: 'Elevated',
  high: 'High pressure',
  severe: 'Severe',
  unknown: 'Unknown',
};

function fmtMinutes(minutes) {
  if (minutes === null || minutes === undefined) return '—';
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 1440) return `${(minutes / 60).toFixed(1)}h`;
  return `${(minutes / 1440).toFixed(1)}d`;
}

function renderVamp(v) {
  const panel = $('#vampPanel');
  if (!v) {
    panel.hidden = true;
    return;
  }
  panel.hidden = false;
  const bandKey = v.band || 'unknown';
  $('#vampBand').textContent = VAMP_BAND[v.band] || 'Unknown';
  $('#vampBand').className = `vamp-band ${bandKey}`;
  const scoreEl = $('#vampScore');
  scoreEl.textContent = v.score === null || v.score === undefined ? '—' : v.score;
  scoreEl.className = bandKey;
  $('#vampSummary').textContent = v.summary || '—';
  const meter = $('#vampMeter');
  meter.style.width = `${Math.max(2, Math.min(100, Number(v.score) || 0))}%`;
  meter.className = v.band && v.band !== 'unknown' ? `vamp-${v.band}` : '';
  if (v.scanAvailable === false) {
    for (const id of ['#vampTime', '#vampVelocity', '#vampCapture', '#vampDecay', '#vampHundred']) {
      $(id).textContent = '—';
    }
    $('#vampBreakdown').textContent = '';
    $('#vampChart').textContent = '';
    $('#vampChart').hidden = true;
    $('#vampCaveat').textContent =
      'The pool search was rate-limited. Set COINGECKO_API_KEY for reliable scans.';
    return;
  }
  $('#vampTime').textContent = v.known ? fmtMinutes(v.timeToFirstCloneMinutes) : '—';
  $('#vampVelocity').textContent =
    v.known && v.clonesIn24h !== null && v.clonesIn24h !== undefined ? String(v.clonesIn24h) : '—';
  $('#vampCapture').textContent =
    v.copyVolumeShare === null || v.copyVolumeShare === undefined
      ? '—'
      : `${(v.copyVolumeShare * 100).toFixed(0)}%`;
  const decay = v.decay || {};
  $('#vampDecay').textContent =
    decay.medianDrawdownPct === null || decay.medianDrawdownPct === undefined
      ? '—'
      : `${decay.medianDrawdownPct.toFixed(0)}%`;
  $('#vampHundred').textContent =
    decay.hundredUsd?.copiesMedianAtPeak === null ||
    decay.hundredUsd?.copiesMedianAtPeak === undefined
      ? '—'
      : fmtUsd(decay.hundredUsd.copiesMedianAtPeak);
  renderVampBreakdown(v);
  renderVampChart(decay);
  const notes = [];
  if (decay.known) {
    notes.push(
      `Decay sampled ${decay.samples} copy pool${decay.samples === 1 ? '' : 's'} from the ${decay.window}.`
    );
    const trend = decay.captureTrend;
    if (
      trend &&
      trend.firstShare !== null &&
      trend.lastShare !== null &&
      Number.isFinite(trend.changePoints)
    ) {
      notes.push(
        `Copies' share of volume moved ${(trend.firstShare * 100).toFixed(0)}% → ${(
          trend.lastShare * 100
        ).toFixed(0)}% over the same window.`
      );
    }
  } else {
    notes.push('Clone decay was unavailable for the sampled copies.');
  }
  if (v.caveats?.length) notes.push(v.caveats[0]);
  $('#vampCaveat').textContent = notes.join(' ');
}

const VAMP_COMPONENTS = [
  ['Clone count', 'count', 25],
  ['Clone velocity', 'velocity', 20],
  ['Market capture', 'capture', 25],
  ['Clone decay', 'decay', 30],
];

function renderVampBreakdown(v) {
  const wrap = $('#vampBreakdown');
  wrap.textContent = '';
  if (!v.components) return;
  for (const [label, key, weight] of VAMP_COMPONENTS) {
    const value = Math.max(0, Math.min(1, Number(v.components[key]) || 0));
    const row = document.createElement('div');
    row.className = 'vamp-breakdown-row';
    const name = document.createElement('span');
    name.textContent = `${label} · ${weight}`;
    const bar = document.createElement('div');
    bar.className = 'vamp-breakdown-bar';
    const fill = document.createElement('span');
    fill.style.width = `${value * 100}%`;
    bar.appendChild(fill);
    const pctText = document.createElement('strong');
    pctText.textContent = `${Math.round(value * 100)}%`;
    row.append(name, bar, pctText);
    wrap.appendChild(row);
  }
}

function renderVampChart(decay) {
  const container = $('#vampChart');
  container.textContent = '';
  const copies = (decay?.series?.copies || []).filter((copy) => copy.series?.length);
  const og = decay?.series?.og;
  const hasCurve = (og?.length || 0) > 1 || copies.some((copy) => copy.series.length > 1);
  if (!hasCurve) {
    container.hidden = true;
    return;
  }
  container.hidden = false;
  const prepared = [];
  if (og?.length) prepared.push({ tone: 'og', label: 'Original', points: og });
  for (const copy of copies) {
    prepared.push({
      tone: 'copy',
      label: copy.symbol || copy.mint.slice(0, 4),
      points: copy.series,
    });
  }
  const mapped = prepared.map((series) => {
    const start = series.points[0].ts;
    return {
      ...series,
      pts: series.points.map((point) => ({
        x: (point.ts - start) / 86_400,
        y: Number(point.v) || 0,
      })),
    };
  });
  const maxDays = Math.max(1, ...mapped.flatMap((series) => series.pts.map((point) => point.x)));
  const maxY = Math.max(120, ...mapped.flatMap((series) => series.pts.map((point) => point.y)));
  const W = 600;
  const H = 200;
  const pad = 26;
  const sx = (x) => pad + (x / maxDays) * (W - pad * 2);
  const sy = (y) => H - pad - (y / maxY) * (H - pad * 2);

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('class', 'vamp-svg');
  svg.setAttribute('role', 'img');
  svg.setAttribute(
    'aria-label',
    'Indexed pool price since each pool’s first indexed candle; 100 is the first candle.'
  );

  const baseline = document.createElementNS('http://www.w3.org/2000/svg', 'line');
  baseline.setAttribute('x1', pad);
  baseline.setAttribute('x2', W - pad);
  baseline.setAttribute('y1', sy(100));
  baseline.setAttribute('y2', sy(100));
  baseline.setAttribute('class', 'vamp-baseline');
  svg.appendChild(baseline);

  for (const series of mapped) {
    const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
    poly.setAttribute(
      'points',
      series.pts.map((point) => `${sx(point.x).toFixed(1)},${sy(point.y).toFixed(1)}`).join(' ')
    );
    poly.setAttribute('class', `vamp-line ${series.tone}`);
    svg.appendChild(poly);
  }

  const label = document.createElementNS('http://www.w3.org/2000/svg', 'text');
  label.setAttribute('x', pad);
  label.setAttribute('y', 14);
  label.setAttribute('class', 'vamp-axis');
  label.textContent = `indexed to 100 · ${maxDays.toFixed(0)} day${maxDays >= 2 ? 's' : ''}`;
  svg.appendChild(label);

  container.appendChild(svg);
}

const OPERATOR_LABEL = {
  'same-developer': 'Same developer address',
  none: 'No developer link observed',
  unavailable: 'Unavailable',
};

function renderOperator(o) {
  const panel = $('#operatorPanel');
  if (!o || (!o.known && o.signal === 'unavailable')) {
    panel.hidden = true;
    return;
  }
  panel.hidden = false;
  $('#operatorLabel').textContent = OPERATOR_LABEL[o.signal] || 'Unknown';
  const pill = $('#operatorPill');
  pill.textContent = o.known
    ? o.signal === 'same-developer'
      ? `${o.sharedCount} match${o.sharedCount === 1 ? '' : 'es'}`
      : 'GT info'
    : 'No data';
  pill.className = `flow-pill ${o.signal === 'same-developer' ? 'warn' : o.signal === 'none' ? 'good' : ''}`.trim();
  const examples = (o.examples || [])
    .map((row) => {
      const developer = row.developer || '';
      return `${row.symbol || row.mint.slice(0, 4)}:${developer.slice(0, 4)}…${developer.slice(-4)}`;
    })
    .slice(0, 3);
  $('#operatorReason').textContent = [
    o.reason,
    examples.length ? `Matches: ${examples.join(', ')}.` : '',
    o.caveat,
  ]
    .filter(Boolean)
    .join(' ');
}

function authorityLabel(value) {
  if (value === 'active') return 'Active';
  if (value === 'revoked') return 'Revoked';
  return 'Unknown';
}

function renderControls(c) {
  const panel = $('#controlsPanel');
  if (!c || !c.known) {
    panel.hidden = true;
    return;
  }
  panel.hidden = false;
  const active =
    c.mintAuthority === 'active' || c.freezeAuthority === 'active' || c.honeypot === 'yes';
  $('#controlsLabel').textContent = active ? 'Controls still active' : 'Controls revoked';
  const pill = $('#controlsPill');
  pill.textContent = c.gtVerified ? 'GT verified' : 'GT info';
  pill.className = `flow-pill ${active ? 'warn' : 'good'}`.trim();
  $('#mintAuthority').textContent = authorityLabel(c.mintAuthority);
  $('#freezeAuthority').textContent = authorityLabel(c.freezeAuthority);
  $('#holderConcentration').textContent =
    c.top10Share === null || c.top10Share === undefined
      ? '—'
      : `${(c.top10Share * 100).toFixed(1)}%`;
  $('#developerHolding').textContent =
    c.developerHoldingPct === null || c.developerHoldingPct === undefined
      ? '—'
      : `${c.developerHoldingPct.toFixed(2)}%`;
  $('#honeypot').textContent =
    c.honeypot === 'yes' ? 'Flagged' : c.honeypot === 'no' ? 'No' : 'Unknown';
  $('#controlsReason').textContent = [c.reason, c.caveat].filter(Boolean).join(' ');
}

function wrapCanvasText(ctx, text, x, y, maxWidth, lineHeight) {
  const words = String(text || '').split(/\s+/);
  let line = '';
  let cursor = y;
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > maxWidth && line) {
      ctx.fillText(line, x, cursor);
      line = word;
      cursor += lineHeight;
    } else {
      line = next;
    }
  }
  if (line) ctx.fillText(line, x, cursor);
}

function buildShareCard(r) {
  const canvas = document.createElement('canvas');
  canvas.width = 1200;
  canvas.height = 630;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#080b07';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#c9f76a';
  ctx.fillRect(0, 0, canvas.width, 10);

  const token = r.token || {};
  const vamp = r.vamp || {};
  ctx.fillStyle = '#99a38d';
  ctx.font = '500 24px "IBM Plex Mono", monospace';
  ctx.fillText('VIBECHECK · COPYCAT ECONOMICS', 64, 82);

  ctx.fillStyle = '#f1f4e8';
  ctx.font = '700 86px "Space Grotesk", Inter, sans-serif';
  ctx.fillText(token.symbol || 'TOKEN', 64, 196);

  const bandColor =
    vamp.band === 'severe' ? '#ff6b5e' : vamp.band === 'high' ? '#ff9b52' : vamp.band === 'elevated' ? '#ffc857' : '#c9f76a';
  ctx.fillStyle = bandColor;
  ctx.font = '700 156px "Space Grotesk", Inter, sans-serif';
  ctx.fillText(vamp.score === null || vamp.score === undefined ? '—' : String(vamp.score), 64, 360);
  ctx.fillStyle = '#6f7a66';
  ctx.font = '500 26px "IBM Plex Mono", monospace';
  ctx.fillText('/100 VAMP PRESSURE', 64, 400);
  ctx.fillStyle = bandColor;
  ctx.font = '600 30px "IBM Plex Mono", monospace';
  ctx.fillText(String(vamp.band || 'unknown').toUpperCase(), 64, 448);

  const stats = [
    ['CLONES', vamp.copies === null || vamp.copies === undefined ? '—' : String(vamp.copies)],
    [
      "COPIES' VOLUME",
      vamp.copyVolumeShare === null || vamp.copyVolumeShare === undefined
        ? '—'
        : `${Math.round(vamp.copyVolumeShare * 100)}%`,
    ],
    [
      '$100 AT PEAK',
      vamp.decay?.hundredUsd?.copiesMedianAtPeak === null ||
      vamp.decay?.hundredUsd?.copiesMedianAtPeak === undefined
        ? '—'
        : fmtUsd(vamp.decay.hundredUsd.copiesMedianAtPeak),
    ],
  ];
  stats.forEach(([label, value], index) => {
    const y = 220 + index * 96;
    ctx.fillStyle = '#6f7a66';
    ctx.font = '500 20px "IBM Plex Mono", monospace';
    ctx.fillText(label, 760, y);
    ctx.fillStyle = '#f1f4e8';
    ctx.font = '600 44px "Space Grotesk", Inter, sans-serif';
    ctx.fillText(value, 760, y + 48);
  });

  ctx.fillStyle = '#f1f4e8';
  ctx.font = '500 24px Inter, sans-serif';
  wrapCanvasText(ctx, vamp.summary || '', 64, 484, 640, 30);

  ctx.fillStyle = '#99a38d';
  ctx.font = '500 22px "IBM Plex Mono", monospace';
  ctx.fillText('vibecheck-app-seven.vercel.app', 64, 596);
  return canvas;
}

function renderEvidence(r, options = {}) {
  const sources = $('#sources');
  sources.innerHTML = '';
  for (const source of r.sources || []) {
    if (!source || typeof source.url !== 'string' || !/^https:\/\//i.test(source.url)) continue;
    const a = document.createElement('a');
    a.href = source.url;
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = source.label || 'Source';
    sources.appendChild(a);
  }
  if (!sources.children.length) sources.textContent = 'No sources returned.';
  const sourcePrefix = options.cached
    ? 'Cached'
    : r.dataSource === 'dexscreener-fallback'
      ? 'Fallback'
      : 'Checked';
  $('#asOf').textContent = `${sourcePrefix} ${fmtDateTime(r.asOf)}`;
  $('#disclaimer').textContent = r.disclaimer || '';
}

async function check(input, options = {}) {
  const q = String(input || '').trim();
  if (q.length > 100) {
    showError('Input is too long', 'Paste a Solana mint address or a short symbol (100 characters max).');
    return;
  }
  if (!q) {
    $('#tokenInput').focus();
    showError('Enter a token first', 'Paste a Solana mint address or type a symbol like BONK.');
    return;
  }
  state.lastInput = q;
  const requestId = ++state.requestId;
  setState('loading');
  const looksLikeMint = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(q);
  const param = looksLikeMint ? `mint=${encodeURIComponent(q)}` : `query=${encodeURIComponent(q)}`;
  try {
    const res = await fetch(`/api/analyze?${param}`);
    const body = await res.json().catch(() => null);
    if (requestId !== state.requestId) return;
    if (!res.ok || !body?.ok) {
      const cached = readCache(q);
      if (cached) {
        renderResult(cached, { cached: true });
        toast('Live data source is busy — showing the last cached check');
        return;
      }
      const message = body?.error?.message || `The checker returned ${res.status}.`;
      const title =
        res.status === 429 || body?.error?.code === 'UPSTREAM_UNAVAILABLE'
          ? 'Data source is busy'
          : res.status === 404
            ? 'No pool found'
            : 'Unable to check that token';
      showError(title, message);
      return;
    }
    writeCache(q, body);
    renderResult(body);
  } catch (error) {
    if (requestId !== state.requestId) return;
    showError('Network error', 'Could not reach the checker. Try again in a moment.');
  }
}

function checkFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const mint = params.get('mint');
  const query = params.get('query');
  if (mint || query) {
    const input = mint || query;
    $('#tokenInput').value = input;
    check(input, { fromUrl: true });
  } else {
    $('#tokenInput').value = '';
    setState('empty');
  }
}

$('#checkForm').addEventListener('submit', (event) => {
  event.preventDefault();
  check($('#tokenInput').value);
});

$('#retryBtn').addEventListener('click', () => {
  if (state.lastInput) check(state.lastInput);
});

$$('.sample').forEach((button) => {
  button.addEventListener('click', () => {
    const sample = button.dataset.sample;
    const query = button.dataset.query;
    const value = sample || query;
    $('#tokenInput').value = value;
    check(value);
  });
});

$('#shareBtn').addEventListener('click', async () => {
  const mint = state.current?.token?.mint;
  if (!mint) return;
  const url = `${window.location.origin}${window.location.pathname}?mint=${mint}`;
  try {
    await navigator.clipboard.writeText(url);
    toast('Check link copied');
  } catch {
    toast(url);
  }
});

$('#shareCardBtn').addEventListener('click', () => {
  if (!state.current) return;
  const canvas = buildShareCard(state.current);
  canvas.toBlob((blob) => {
    if (!blob) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `vibecheck-${(state.current.token?.symbol || 'token').replace(/[^a-z0-9]/gi, '') || 'token'}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }, 'image/png');
  toast('Card downloaded');
});

document.addEventListener('click', (event) => {
  const target = event.target instanceof Element ? event.target.closest('[data-copy-mint]') : null;
  if (!target) return;
  const mint = target.dataset.copyMint;
  if (!isMint(mint)) return;
  target.classList.add('is-copied');
  setTimeout(() => target.classList.remove('is-copied'), 1600);
  copyText(mint, 'Mint');
});

renderRecent();
window.addEventListener('popstate', checkFromUrl);
checkFromUrl();
