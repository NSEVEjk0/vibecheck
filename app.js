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
