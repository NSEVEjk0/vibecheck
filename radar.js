const $ = (sel, root = document) => root.querySelector(sel);

const fmtUsd = (n) => {
  const v = Number(n);
  if (!Number.isFinite(v) || v <= 0) return '—';
  if (v >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `$${(v / 1e3).toFixed(1)}K`;
  return `$${v.toFixed(2)}`;
};

const fmtWindow = (minutes) => {
  const m = Number(minutes);
  if (!Number.isFinite(m) || m <= 0) return '<1m';
  if (m < 60) return `${Math.round(m)}m`;
  if (m < 1440) return `${(m / 60).toFixed(1)}h`;
  return `${(m / 1440).toFixed(1)}d`;
};

function text(tag, value, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.textContent = value;
  return node;
}

function renderEvents(data) {
  const feed = $('#radarFeed');
  feed.textContent = '';
  const events = Array.isArray(data.events) ? data.events : [];
  if (!events.length) {
    feed.appendChild(
      text(
        'div',
        'No same-symbol clusters in the current sample. New pools appear every few seconds — this refreshes automatically.',
        'radar-empty'
      )
    );
    return;
  }
  for (const event of events) {
    const row = document.createElement('div');
    row.className = 'radar-event';

    const ident = document.createElement('div');
    ident.appendChild(text('div', event.symbol || '—', 'radar-symbol'));
    const mints = document.createElement('div');
    mints.className = 'radar-mints';
    mints.textContent = `${event.mintCount} mints · ${event.poolCount} pools`;
    ident.appendChild(mints);
    if (Array.isArray(event.mints) && event.mints.length) {
      const check = document.createElement('a');
      check.className = 'radar-check';
      check.href = `/?mint=${event.mints[0]}`;
      check.textContent = 'Check this ticker →';
      ident.appendChild(check);
    }
    row.appendChild(ident);

    const mintStat = document.createElement('div');
    mintStat.className = 'radar-stat';
    mintStat.appendChild(text('span', 'Mints'));
    mintStat.appendChild(text('strong', String(event.mintCount)));
    row.appendChild(mintStat);

    const liquidity = document.createElement('div');
    liquidity.className = 'radar-stat';
    liquidity.appendChild(text('span', 'Liquidity'));
    liquidity.appendChild(text('strong', fmtUsd(event.liquidity)));
    row.appendChild(liquidity);

    const volume = document.createElement('div');
    volume.className = 'radar-stat';
    volume.appendChild(text('span', '24h volume'));
    volume.appendChild(text('strong', fmtUsd(event.volume24h)));
    row.appendChild(volume);

    const window = text('span', `flooded in ${fmtWindow(event.windowMinutes)}`, 'radar-window');
    row.appendChild(window);

    if (Array.isArray(event.mints) && event.mints.length) {
      const links = document.createElement('div');
      links.className = 'radar-mints';
      links.style.gridColumn = '1 / -1';
      for (const mint of event.mints.slice(0, 4)) {
        const a = document.createElement('a');
        a.href = `https://www.geckoterminal.com/solana/tokens/${mint}`;
        a.target = '_blank';
        a.rel = 'noopener';
        a.textContent = `${mint.slice(0, 4)}…${mint.slice(-4)}`;
        a.style.marginRight = '10px';
        links.appendChild(a);
      }
      row.appendChild(links);
    }

    feed.appendChild(row);
  }
}

let loading = false;
async function loadRadar() {
  if (loading) return;
  loading = true;
  const status = $('#radarStatus');
  try {
    const res = await fetch('/api/radar', { headers: { accept: 'application/json' } });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) throw new Error(data?.error?.message || `Radar returned ${res.status}.`);
    if (data.degraded) {
      status.textContent = 'The pool feed is rate-limited — retrying shortly.';
      $('#radarFeed').textContent = '';
      $('#radarFeed').appendChild(
        text('div', 'The live pool feed is rate-limited right now. This page retries every 30 seconds.', 'radar-empty')
      );
      $('#radarFoot').textContent = data.caveat || '';
      return;
    }
    renderEvents(data);
    const tickers = Array.isArray(data.events) ? data.events.length : 0;
    const mints = (data.events || []).reduce((total, event) => total + (event.mintCount || 0), 0);
    status.textContent = `Scanned ${data.scanned} pools · ${tickers} cloned ticker${
      tickers === 1 ? '' : 's'
    } · ${mints} mints · updated ${new Date(data.asOf).toLocaleTimeString()}`;
    $('#radarFoot').textContent = data.caveat || '';
  } catch {
    status.textContent = 'The pool stream is busy — retrying shortly.';
    if (!$('#radarFeed').children.length) {
      $('#radarFeed').appendChild(
        text('div', 'Could not reach the live pool feed. Retrying in 30 seconds.', 'radar-empty')
      );
    }
  } finally {
    loading = false;
  }
}

$('#radarRefresh').addEventListener('click', loadRadar);
loadRadar();
setInterval(loadRadar, 30_000);
