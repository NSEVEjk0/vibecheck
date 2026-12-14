const GT_PUBLIC = 'https://api.geckoterminal.com/api/v2';
const GT_PRO = 'https://pro-api.coingecko.com/api/v3/onchain';
const CG_PUBLIC = 'https://api.coingecko.com/api/v3';
const CG_PRO = 'https://pro-api.coingecko.com/api/v3';
const CG_KEY = (process.env.COINGECKO_API_KEY || '').trim();
const CG_TIER = (process.env.COINGECKO_API_TIER || 'pro').toLowerCase();
const GT = CG_KEY && CG_TIER !== 'demo' ? GT_PRO : GT_PUBLIC;
const CG = CG_KEY && CG_TIER !== 'demo' ? CG_PRO : CG_PUBLIC;
const UA = 'VibeCheck/1.0 (Solana token originality checker)';
const cache = new Map();

function cgHeaders(url) {
  const apiKey = (process.env.COINGECKO_API_KEY || '').trim();
  if (!apiKey) return {};
  if (url.startsWith(GT_PRO) || url.startsWith(CG_PRO)) {
    return { 'x-cg-pro-api-key': apiKey };
  }
  if (url.startsWith(CG_PUBLIC)) return { 'x-cg-demo-api-key': apiKey };
  return {};
}

class AnalyzeError extends Error {
  constructor(message, code = 'ANALYZE_FAILED', status = 502) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

async function fetchJson(url, ttlMs = 60_000, attempt = 0) {
  if (process.env.VIBECHECK_FORCE_DEX === '1' && url.startsWith(GT)) {
    throw new AnalyzeError('Forced DexScreener fallback for testing', 'UPSTREAM_UNAVAILABLE', 503);
  }
  const hit = cache.get(url);
  if (hit && hit.expires > Date.now()) return hit.value;
  let res;
  const headers = {
    accept: 'application/json',
    'user-agent': UA,
    ...cgHeaders(url),
  };
  try {
    res = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(10_000),
    });
  } catch (error) {
    if (attempt === 0) {
      await new Promise((r) => setTimeout(r, 700));
      return fetchJson(url, ttlMs, 1);
    }
    throw new AnalyzeError(`Upstream timeout for ${new URL(url).host}`, 'UPSTREAM_TIMEOUT', 504);
  }
  if (res.status === 429 || res.status >= 500) {
    if (attempt === 0) {
      await new Promise((r) => setTimeout(r, 900));
      return fetchJson(url, ttlMs, 1);
    }
    throw new AnalyzeError(`Upstream rate limit or server error (${res.status})`, 'UPSTREAM_UNAVAILABLE', 503);
  }
  if (res.status === 404) {
    throw new AnalyzeError('Token or pool not found', 'NOT_FOUND', 404);
  }
  if (!res.ok) {
    throw new AnalyzeError(`Upstream returned ${res.status}`, 'UPSTREAM_ERROR', 502);
  }
  const value = await res.json();
  cache.set(url, { value, expires: Date.now() + ttlMs });
  return value;
}

const normalizeSymbol = (v) => String(v || '').trim().toLowerCase().replace(/^\$/, '');
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const daysBetween = (a, b) => {
  const ms = Math.max(0, new Date(b).getTime() - new Date(a).getTime());
  return Math.round((ms / 86_400_000) * 10) / 10;
};
const short = (n) => {
  if (!Number.isFinite(n) || n <= 0) return '—';
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${n.toFixed(2)}`;
};

function parsePool(row) {
  const a = row.attributes || {};
  const rel = row.relationships || {};
  const baseId = rel.base_token?.data?.id || '';
  const baseMint = baseId.startsWith('solana_') ? baseId.slice(7) : baseId;
  const parts = String(a.name || a.pool_name || '').split(/\s*\/\s*/);
  const baseSymbol = (parts[0] || '').trim();
  const quoteSymbol = (parts[1] || '').trim();
  return {
    id: row.id,
    address: a.address,
    name: a.name,
    poolName: a.pool_name,
    baseMint,
    baseSymbol,
    quoteSymbol,
    createdAt: a.pool_created_at,
    liquidity: num(a.reserve_in_usd),
    volume24h: num(a.volume_usd?.h24),
    priceUsd: num(a.base_token_price_usd),
    marketCap: num(a.market_cap_usd),
    fdv: num(a.fdv_usd),
    tx24h: a.transactions?.h24 || null,
    dex: rel.dex?.data?.id || null,
  };
}

async function tokenInfo(mint) {
  const d = await fetchJson(`${GT}/networks/solana/tokens/${mint}`, 120_000);
  const a = d.data?.attributes || {};
  return {
    mint,
    name: a.name || 'Unknown token',
    symbol: a.symbol || '—',
    image: a.image_url || '',
    priceUsd: num(a.price_usd),
    marketCap: num(a.market_cap_usd),
    fdv: num(a.fdv_usd),
    totalSupply: a.total_supply || null,
    volume24h: num(a.volume_usd?.h24),
    liquidity: num(a.total_reserve_in_usd),
    coingeckoId: a.coingecko_coin_id || null,
  };
}

const poolPages = () => (process.env.GECKOTERMINAL_SECOND_PAGE === '1' ? 2 : 1);

function dedupePools(rows) {
  const seen = new Set();
  return rows.filter((pool) => {
    if (!pool.id || seen.has(pool.id)) return false;
    seen.add(pool.id);
    return true;
  });
}

async function tokenPools(mint) {
  const settled = await Promise.allSettled(
    Array.from({ length: poolPages() }, (_, index) =>
      fetchJson(`${GT}/networks/solana/tokens/${mint}/pools?page=${index + 1}`, 120_000)
    )
  );
  const pages = settled.filter((result) => result.status === 'fulfilled').map((result) => result.value);
  if (!pages.length) throw settled[0]?.reason || new AnalyzeError('Pool lookup failed', 'UPSTREAM_UNAVAILABLE', 503);
  return dedupePools(pages.flatMap((page) => (page.data || []).map(parsePool)));
}

async function searchPools(query) {
  const term = String(query).replace(/^\$/, '').trim();
  const settled = await Promise.allSettled(
    Array.from({ length: poolPages() }, (_, index) =>
      fetchJson(
        `${GT}/search/pools?query=${encodeURIComponent(term)}&network=solana&page=${index + 1}`,
        120_000
      )
    )
  );
  const pages = settled.filter((result) => result.status === 'fulfilled').map((result) => result.value);
  if (!pages.length) throw settled[0]?.reason || new AnalyzeError('Pool search failed', 'UPSTREAM_UNAVAILABLE', 503);
  return dedupePools(pages.flatMap((page) => page.data || []).map(parsePool)).filter(
    (p) =>
      p.baseMint &&
      p.createdAt &&
      normalizeSymbol(p.baseSymbol) === normalizeSymbol(term)
  );
}

async function canonicalMintForSymbol(symbol) {
  const term = String(symbol).replace(/^\$/, '').trim();
  if (!term) return null;
  const search = await fetchJson(`${CG}/search?query=${encodeURIComponent(term)}`, 300_000);
  const coins = (search.coins || [])
    .filter((c) => normalizeSymbol(c.symbol) === normalizeSymbol(term))
    .sort((a, b) => (a.market_cap_rank ?? 1e9) - (b.market_cap_rank ?? 1e9));
  for (const c of coins.slice(0, 3)) {
    try {
      const coin = await fetchJson(
        `${CG}/coins/${c.id}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false`,
        300_000
      );
      const mint = coin.platforms?.solana;
      if (mint && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)) {
        return {
          mint,
          id: coin.id,
          name: coin.name,
          symbol: coin.symbol,
          image: coin.image?.large || coin.image?.small || '',
        };
      }
    } catch {}
  }
  return null;
}

async function dexJson(url) {
  const hit = cache.get(url);
  if (hit && hit.expires > Date.now()) return hit.value;
  let res;
  const headers = {
    accept: 'application/json',
    'user-agent': UA,
    ...cgHeaders(url),
  };
  try {
    res = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new AnalyzeError('DexScreener fallback timed out', 'UPSTREAM_TIMEOUT', 504);
  }
  if (!res.ok) throw new AnalyzeError(`DexScreener returned ${res.status}`, 'UPSTREAM_UNAVAILABLE', 503);
  const value = await res.json();
  cache.set(url, { value, expires: Date.now() + 30_000 });
  return value;
}

function parseDexPair(pair) {
  const base = pair.baseToken || {};
  const quote = pair.quoteToken || {};
  if (!base.address || !pair.pairAddress || !pair.pairCreatedAt) return null;
  const tx = pair.txns?.h24 || null;
  return {
    id: `solana_${pair.pairAddress}`,
    address: pair.pairAddress,
    name: `${base.symbol || '—'} / ${quote.symbol || '—'}`,
    poolName: `${base.symbol || '—'} / ${quote.symbol || '—'}`,
    baseMint: base.address,
    baseSymbol: base.symbol || '—',
    quoteSymbol: quote.symbol || '—',
    createdAt: new Date(pair.pairCreatedAt).toISOString(),
    liquidity: num(pair.liquidity?.usd),
    volume24h: num(pair.volume?.h24),
    priceUsd: num(pair.priceUsd),
    marketCap: num(pair.marketCap),
    fdv: num(pair.fdv),
    tx24h: tx ? { buys: tx.buys, sells: tx.sells, unique_traders: null } : null,
    dex: pair.dexId || null,
    fallback: true,
  };
}

async function dexTokenPairs(mint) {
  const d = await dexJson(`https://api.dexscreener.com/latest/dex/tokens/${mint}`);
  return (d.pairs || [])
    .filter((p) => p.chainId === 'solana' && p.baseToken?.address === mint)
    .map(parseDexPair)
    .filter(Boolean);
}

async function dexSearch(query) {
  const term = String(query).replace(/^\$/, '').trim();
  const d = await dexJson(`https://api.dexscreener.com/latest/dex/search?q=${encodeURIComponent(term)}`);
  return (d.pairs || [])
    .filter(
      (p) =>
        p.chainId === 'solana' &&
        normalizeSymbol(p.baseToken?.symbol) === normalizeSymbol(term)
    )
    .map(parseDexPair)
    .filter(Boolean);
}

function tokenFromDexPair(pair) {
  return {
    mint: pair.baseMint,
    name: pair.baseSymbol || 'Unknown token',
    symbol: pair.baseSymbol || '—',
    image: '',
    priceUsd: pair.priceUsd,
    marketCap: pair.marketCap,
    fdv: pair.fdv,
    volume24h: pair.volume24h,
    liquidity: pair.liquidity,
    coingeckoId: null,
  };
}

function groupPools(pools) {
  const groups = new Map();
  for (const pool of pools) {
    if (!pool.baseMint || !pool.createdAt) continue;
    if (!groups.has(pool.baseMint)) {
      groups.set(pool.baseMint, { mint: pool.baseMint, symbol: pool.baseSymbol, pools: [] });
    }
    groups.get(pool.baseMint).pools.push(pool);
  }
  return groups;
}

function candidateFromGroup(group, targetMint, targetToken) {
  const pools = [...group.pools].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  const best = [...group.pools].sort(
    (a, b) => b.volume24h + b.liquidity * 0.25 - (a.volume24h + a.liquidity * 0.25)
  )[0];
  const earliest = pools[0];
  const isTarget = group.mint === targetMint;
  const tx = best?.tx24h || null;
  return {
    mint: group.mint,
    name: isTarget && targetToken ? targetToken.name : group.symbol || 'Unknown',
    symbol: isTarget && targetToken ? targetToken.symbol : group.symbol || '—',
    image: isTarget && targetToken ? targetToken.image : '',
    isTarget,
    createdAt: earliest.createdAt,
    ageDays: daysBetween(earliest.createdAt, new Date().toISOString()),
    liquidity: best?.liquidity || 0,
    volume24h: best?.volume24h || 0,
    marketCap: best?.marketCap || 0,
    priceUsd: best?.priceUsd || 0,
    uniqueTraders: tx?.unique_traders ?? null,
    buys: tx?.buys ?? null,
    sells: tx?.sells ?? null,
    poolAddress: best?.address || null,
    poolName: best?.name || null,
    dex: best?.dex || null,
    poolCount: group.pools.length,
    credible: (best?.liquidity || 0) >= 500 || (best?.volume24h || 0) >= 500,
  };
}

async function narrativeFor(token) {
  const id = token?.coingeckoId;
  if (!id) {
    return {
      known: false,
      category: null,
      categories: [],
      change24h: null,
      trend: 'unknown',
      trendingRank: null,
      reason: 'This token has no CoinGecko coin id, so category momentum cannot be verified.',
    };
  }
  try {
    const coin = await fetchJson(
      `${CG}/coins/${id}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false`,
      300_000
    );
    const categories = (coin.categories || []).filter(Boolean);
    if (!categories.length) {
      return {
        known: false,
        category: null,
        categories: [],
        change24h: null,
        trend: 'unknown',
        trendingRank: null,
        reason: 'CoinGecko has no category for this token.',
      };
    }
    const priorities = [
      'Solana Meme',
      'Meme',
      'Dog-Themed',
      'Cat-Themed',
      'AI Agents',
      'Artificial Intelligence (AI)',
      'AI',
      'DePIN',
      'Real World Assets (RWA)',
      'RWA',
      'Gaming',
      'Solana Ecosystem',
    ];
    const primaryCategory =
      priorities.find((p) => categories.some((c) => c.toLowerCase() === p.toLowerCase())) ||
      categories.find((c) => !/ecosystem|index/i.test(c)) ||
      categories[0];
    let categoryRow = null;
    try {
      const rows = await fetchJson(`${CG}/coins/categories`, 300_000);
      categoryRow =
        rows.find((r) => r.name === primaryCategory) ||
        rows.find((r) => categories.some((c) => r.name?.toLowerCase() === c.toLowerCase())) ||
        null;
    } catch {
      categoryRow = null;
    }
    const rawChange = categoryRow?.market_cap_change_24h;
    const change = Number.isFinite(Number(rawChange)) ? Number(rawChange) : null;
    const trend =
      change === null ? 'unknown' : change > 2 ? 'heating' : change < -2 ? 'cooling' : 'flat';
    return {
      known: true,
      category: primaryCategory,
      categories,
      change24h: change,
      trend,
      trendingRank: null,
      reason:
        change === null
          ? 'Category found, but no 24h category market-cap change was available.'
          : `Category market cap ${change >= 0 ? 'up' : 'down'} ${Math.abs(change).toFixed(2)}% in 24h.`,
      source: `https://www.coingecko.com/en/coins/${id}`,
    };
  } catch {
    return {
      known: false,
      category: null,
      categories: [],
      change24h: null,
      trend: 'unknown',
      trendingRank: null,
      reason: 'CoinGecko category data was unavailable; narrative health is unknown.',
    };
  }
}

function flowFor(target) {
  if (!target || target.uniqueTraders === null) {
    return {
      known: false,
      label: 'Unknown',
      tone: 'unknown',
      buys: null,
      sells: null,
      uniqueTraders: null,
      turnover: null,
      reason: 'No 24h transaction data for the best pool.',
    };
  }
  const buys = target.buys || 0;
  const sells = target.sells || 0;
  const ratio = buys / Math.max(1, sells);
  const turnover = target.liquidity > 0 ? target.volume24h / target.liquidity : 0;
  const unique = target.uniqueTraders;
  let label = 'Mixed';
  let tone = 'mixed';
  if (unique >= 50 && ratio >= 0.5 && ratio <= 2 && turnover >= 0.05) {
    label = 'Broad-based';
    tone = 'good';
  } else if (unique < 15 || ratio > 4 || ratio < 0.25) {
    label = 'Concentrated';
    tone = 'warn';
  }
  return {
    known: true,
    label,
    tone,
    buys,
    sells,
    uniqueTraders: unique,
    turnover,
    reason: `${unique} unique traders in 24h; buy/sell ${buys}/${sells}; volume/liquidity ${turnover.toFixed(2)}x. Heuristic, not proof of organic demand.`,
  };
}

/* ------------------------------------------------------------------ *
 * Vamp Pressure: what the copies have captured, and what they cost.
 * ------------------------------------------------------------------ */

function median(values) {
  const list = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!list.length) return null;
  const mid = Math.floor(list.length / 2);
  return list.length % 2 ? list[mid] : (list[mid - 1] + list[mid]) / 2;
}

function sumBy(items, pick) {
  return items.reduce((total, item) => total + (Number(pick(item)) || 0), 0);
}

async function poolOhlcv(poolAddress, timeframe = 'day', limit = 1000) {
  const data = await fetchJson(
    `${GT}/networks/solana/pools/${poolAddress}/ohlcv/${timeframe}?aggregate=1&limit=${limit}`,
    600_000
  );
  return (data.data?.attributes?.ohlcv_list || []).map(([ts, open, high, low, close, volume]) => ({
    ts,
    open,
    high,
    low,
    close,
    volume,
  }));
}

export function decayFromCandles(candles) {
  if (!Array.isArray(candles) || !candles.length) return null;
  const ordered = [...candles].sort((a, b) => a.ts - b.ts);
  const first = ordered[0];
  const last = ordered[ordered.length - 1];
  const peak = Math.max(...ordered.map((candle) => Number(candle.high) || 0));
  if (!(Number(first.close) > 0)) return null;
  return {
    firstAt: new Date(first.ts * 1000).toISOString(),
    lastAt: new Date(last.ts * 1000).toISOString(),
    candles: ordered.length,
    windowDays: Math.max(0, Math.round(((last.ts - first.ts) / 86_400) * 10) / 10),
    sinceFirstPct: (Number(last.close) / Number(first.close) - 1) * 100,
    drawdownPct: peak > 0 ? (Number(last.close) / peak - 1) * 100 : null,
  };
}

function seriesFromCandles(candles, maxPoints = 60) {
  const ordered = [...candles].sort((a, b) => a.ts - b.ts);
  const first = Number(ordered[0]?.close);
  if (!(first > 0)) return null;
  const points = ordered.map((candle) => ({
    ts: candle.ts,
    v: (Number(candle.close) / first) * 100,
  }));
  const step = Math.max(1, Math.ceil(points.length / maxPoints));
  return points.filter((_, index) => index % step === 0 || index === points.length - 1);
}

function captureSeriesFrom(rows) {
  const og = rows.find((row) => row.role === 'og');
  const copies = rows.filter((row) => row.role === 'copy');
  if (!og || !copies.length) {
    return { series: [], firstShare: null, lastShare: null, changePoints: null };
  }
  const byDay = new Map();
  const add = (volumes, key) => {
    for (const { ts, v } of volumes) {
      const entry = byDay.get(ts) || { og: 0, copy: 0 };
      entry[key] += v;
      byDay.set(ts, entry);
    }
  };
  add(og.volumes, 'og');
  for (const copy of copies) add(copy.volumes, 'copy');
  const all = [...byDay.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([ts, entry]) => ({
      ts,
      share: entry.og + entry.copy > 0 ? entry.copy / (entry.og + entry.copy) : null,
      ogVolume: entry.og,
      copyVolume: entry.copy,
    }))
    .filter((row) => row.share !== null);
  if (!all.length) return { series: [], firstShare: null, lastShare: null, changePoints: null };
  const step = Math.max(1, Math.ceil(all.length / 60));
  const series = all.filter((_, index) => index % step === 0 || index === all.length - 1);
  const firstShare = all[0].share;
  const lastShare = all[all.length - 1].share;
  return {
    series,
    firstShare,
    lastShare,
    changePoints: (lastShare - firstShare) * 100,
  };
}

export function cloneStats(candidates, og) {
  if (!og) {
    return {
      known: false,
      copies: 0,
      observedPools: candidates.length,
      timeToFirstCloneMinutes: null,
      clonesIn1h: null,
      clonesIn24h: null,
      recentCopies24h: null,
      copyLiquidityShare: null,
      copyVolumeShare: null,
      ogLiquidityShare: null,
      ogVolumeShare: null,
    };
  }
  const observed = candidates.filter((candidate) => candidate?.mint);
  const copies = observed.filter((candidate) => candidate.mint !== og.mint);
  const totalLiquidity = sumBy(observed, (candidate) => candidate.liquidity);
  const totalVolume = sumBy(observed, (candidate) => candidate.volume24h);
  const copyLiquidity = sumBy(copies, (candidate) => candidate.liquidity);
  const copyVolume = sumBy(copies, (candidate) => candidate.volume24h);
  const ogTime = new Date(og.createdAt).getTime();
  const copyTimes = copies
    .map((candidate) => new Date(candidate.createdAt).getTime())
    .filter(Number.isFinite);
  const firstClone = copyTimes.length ? Math.min(...copyTimes) : null;
  return {
    known: true,
    copies: copies.length,
    observedPools: observed.length,
    timeToFirstCloneMinutes:
      firstClone !== null && Number.isFinite(ogTime)
        ? Math.max(0, Math.round((firstClone - ogTime) / 60_000))
        : null,
    clonesIn1h: copyTimes.filter((time) => time >= ogTime && time - ogTime <= 3_600_000).length,
    clonesIn24h: copyTimes.filter((time) => time >= ogTime && time - ogTime <= 86_400_000).length,
    recentCopies24h: copyTimes.filter((time) => Date.now() - time <= 86_400_000).length,
    copyLiquidityShare: totalLiquidity > 0 ? copyLiquidity / totalLiquidity : null,
    copyVolumeShare: totalVolume > 0 ? copyVolume / totalVolume : null,
    ogLiquidityShare: totalLiquidity > 0 ? (totalLiquidity - copyLiquidity) / totalLiquidity : null,
    ogVolumeShare: totalVolume > 0 ? (totalVolume - copyVolume) / totalVolume : null,
  };
}

export function computeVampPressure({ copies, clonesIn24h, copyVolumeShare, medianDrawdownPct }) {
  const count = Math.min(1, Math.max(0, Number(copies) || 0) / 8);
  const velocity = Math.min(1, Math.max(0, Number(clonesIn24h) || 0) / 5);
  const capture = Math.min(1, Math.max(0, Number(copyVolumeShare) || 0) / 0.5);
  const decay = Number.isFinite(Number(medianDrawdownPct))
    ? Math.min(1, Math.abs(Number(medianDrawdownPct)) / 80)
    : 0;
  const score = Math.round(count * 25 + velocity * 20 + capture * 25 + decay * 30);
  const band = score >= 70 ? 'severe' : score >= 45 ? 'high' : score >= 20 ? 'elevated' : 'low';
  return {
    score,
    band,
    components: { count, velocity, capture, decay },
  };
}

function vampSummary(stats, pressure, decay) {
  if (!stats.known) {
    return 'No credible original pool was identified, so clone pressure cannot be scored.';
  }
  if (!stats.copies) {
    return 'No same-symbol clones were observed in the indexed sample.';
  }
  const parts = [`${stats.copies} same-symbol clone${stats.copies === 1 ? '' : 's'} observed`];
  if (stats.timeToFirstCloneMinutes !== null) {
    const minutes = stats.timeToFirstCloneMinutes;
    parts.push(
      minutes < 60
        ? `first clone ${minutes} min after launch`
        : minutes < 1440
          ? `first clone ${(minutes / 60).toFixed(1)}h after launch`
          : `first clone ${(minutes / 1440).toFixed(1)}d after launch`
    );
  }
  if (stats.copyVolumeShare !== null) {
    parts.push(`copies hold ${(stats.copyVolumeShare * 100).toFixed(0)}% of observed 24h volume`);
  }
  if (decay?.medianDrawdownPct !== null && decay?.medianDrawdownPct !== undefined) {
    parts.push(`median clone ${decay.medianDrawdownPct.toFixed(0)}% from its peak`);
  }
  return `${parts.join('; ')}.`;
}

async function tokenMeta(mint) {
  const d = await fetchJson(`${GT}/networks/solana/tokens/${mint}/info`, 600_000);
  const a = d.data?.attributes || {};
  const holders = a.holders || {};
  const distribution = holders.distribution_percentage || {};
  const top10 = Number(distribution.top_10);
  return {
    mint,
    holders: Number(holders.count) || null,
    top10Share: Number.isFinite(top10) ? top10 / 100 : null,
    mintAuthority: a.mint_authority ?? null,
    freezeAuthority: a.freeze_authority ?? null,
    honeypot: a.is_honeypot ?? null,
    developer: a.developer_address || null,
    developerHoldingPct:
      a.developer_holding_percentage === null || a.developer_holding_percentage === undefined
        ? null
        : Number(a.developer_holding_percentage),
    gtScore: Number.isFinite(Number(a.gt_score)) ? Number(a.gt_score) : null,
    gtVerified: a.gt_verified === true,
    categories: Array.isArray(a.categories) ? a.categories : [],
  };
}

function authorityActive(value) {
  if (value === null || value === undefined) return null;
  const normalized = String(value).trim().toLowerCase();
  if (!normalized || normalized === 'no' || normalized === 'false' || normalized === 'none') {
    return false;
  }
  return true;
}

export function contractControls(meta) {
  if (!meta) {
    return { known: false, reason: 'GeckoTerminal token control data was unavailable.' };
  }
  const mintActive = authorityActive(meta.mintAuthority);
  const freezeActive = authorityActive(meta.freezeAuthority);
  const honeypotValue = String(meta.honeypot ?? '').toLowerCase();
  const honeypot =
    meta.honeypot === true || honeypotValue === 'true' || honeypotValue === 'yes'
      ? 'yes'
      : honeypotValue === 'unknown' || honeypotValue === ''
        ? 'unknown'
        : 'no';
  return {
    known: true,
    mintAuthority: mintActive === null ? 'unknown' : mintActive ? 'active' : 'revoked',
    freezeAuthority: freezeActive === null ? 'unknown' : freezeActive ? 'active' : 'revoked',
    honeypot,
    top10Share: meta.top10Share,
    developerHoldingPct: meta.developerHoldingPct,
    gtScore: meta.gtScore,
    gtVerified: meta.gtVerified,
    source: 'geckoterminal',
    reason: [
      mintActive === null
        ? 'Mint authority status is unavailable.'
        : mintActive
          ? 'Mint authority is active (supply can be inflated).'
          : 'Mint authority is revoked.',
      freezeActive === null
        ? 'Freeze authority status is unavailable.'
        : freezeActive
          ? 'Freeze authority is active (holder accounts can be frozen).'
          : 'Freeze authority is revoked.',
      honeypot === 'yes'
        ? 'GeckoTerminal flags this token as a honeypot.'
        : 'GeckoTerminal has no honeypot flag for this token.',
      meta.top10Share !== null
        ? `Top 10 holders hold ${(meta.top10Share * 100).toFixed(1)}% of supply.`
        : 'Holder distribution is unavailable.',
      meta.developerHoldingPct !== null
        ? `The developer holds ${meta.developerHoldingPct.toFixed(2)}%.`
        : '',
    ]
      .filter(Boolean)
      .join(' '),
    caveat:
      'GeckoTerminal token info; distribution and developer figures are indexer-reported. Not a security audit.',
  };
}

async function operatorLink(og, copies, ogMeta) {
  const unavailable = (reason) => ({
    known: false,
    signal: 'unavailable',
    sharedCount: 0,
    sampledCopies: 0,
    examples: [],
    reason,
    caveat:
      'Developer address is self-declared token metadata from GeckoTerminal and can be missing or shared by a launchpad. This is a signal, not proof of common control.',
  });
  if (!og || !copies.length) return unavailable('No original/copy pair to compare.');
  const sample = copies
    .filter((copy) => copy?.mint)
    .sort(
      (a, b) => b.volume24h + b.liquidity * 0.25 - (a.volume24h + a.liquidity * 0.25)
    )
    .slice(0, 2);
  try {
    const [ogInfo, ...copyInfo] = await Promise.all([
      ogMeta || tokenMeta(og.mint),
      ...sample.map((copy) => tokenMeta(copy.mint)),
    ]);
    const developer = ogInfo?.developer || null;
    const matches = sample
      .map((copy, index) => ({
        mint: copy.mint,
        symbol: copy.symbol,
        developer: copyInfo[index]?.developer || null,
        holding: copyInfo[index]?.developerHoldingPct ?? null,
      }))
      .filter((row) => developer && row.developer === developer);
    return {
      known: true,
      signal: matches.length ? 'same-developer' : developer ? 'none' : 'unavailable',
      sharedCount: matches.length,
      sampledCopies: sample.length,
      developer,
      examples: matches,
      reason: matches.length
        ? `${matches.length} sampled cop${
            matches.length === 1 ? 'y shares' : 'ies share'
          } the original's developer address.`
        : developer
          ? 'The sampled copies do not share the original developer address.'
          : 'The original has no developer address in GeckoTerminal token info.',
      caveat:
        'Developer address is self-declared token metadata from GeckoTerminal and can be missing or shared by a launchpad. This is a signal, not proof of common control.',
    };
  } catch (error) {
    return unavailable(
      error instanceof AnalyzeError ? error.message : 'GeckoTerminal token info lookup failed.'
    );
  }
}

async function decayForPools(og, copies) {
  const empty = {
    known: false,
    samples: 0,
    medianSinceFirstPct: null,
    medianDrawdownPct: null,
    og: null,
    hundredUsd: { copiesMedianAtPeak: null, copiesMedianSinceFirst: null, ogAtPeak: null },
    series: { og: null, copies: [], capture: [] },
    captureTrend: { firstShare: null, lastShare: null, changePoints: null },
    window: 'first indexed daily candle (up to ~6 months)',
    caveat: 'Daily pool candles; the first candle may be partial. Not financial advice.',
  };
  const sample = [];
  if (og?.poolAddress) sample.push({ ...og, role: 'og' });
  for (const candidate of copies
    .filter((copy) => copy?.poolAddress)
    .sort((a, b) => b.volume24h + b.liquidity * 0.25 - (a.volume24h + a.liquidity * 0.25))
    .slice(0, 2)) {
    sample.push({ ...candidate, role: 'copy' });
  }
  if (!sample.length) return empty;

  const settled = await Promise.allSettled(
    sample.map(async (row) => {
      const candles = await poolOhlcv(row.poolAddress);
      return {
        mint: row.mint,
        symbol: row.symbol,
        role: row.role,
        decay: decayFromCandles(candles),
        series: seriesFromCandles(candles),
        volumes: candles.map((candle) => ({ ts: candle.ts, v: Number(candle.volume) || 0 })),
      };
    })
  );
  const rows = settled
    .filter((result) => result.status === 'fulfilled' && result.value.decay)
    .map((result) => result.value);
  if (!rows.length) return empty;

  const copyRows = rows.filter((row) => row.role === 'copy');
  const copyDecays = copyRows.map((row) => row.decay);
  const ogRow = rows.find((row) => row.role === 'og');
  const capture = captureSeriesFrom(rows);

  return {
    known: copyDecays.length > 0,
    samples: copyDecays.length,
    medianSinceFirstPct: median(copyDecays.map((decay) => decay.sinceFirstPct)),
    medianDrawdownPct: median(copyDecays.map((decay) => decay.drawdownPct)),
    og: ogRow
      ? {
          sinceFirstPct: ogRow.decay.sinceFirstPct,
          drawdownPct: ogRow.decay.drawdownPct,
          windowDays: ogRow.decay.windowDays,
        }
      : null,
    hundredUsd: {
      copiesMedianAtPeak: median(
        copyRows
          .map((row) => row.decay.drawdownPct)
          .filter(Number.isFinite)
          .map((drawdown) => 100 * (1 + drawdown / 100))
      ),
      copiesMedianSinceFirst: median(
        copyRows
          .map((row) => row.decay.sinceFirstPct)
          .filter(Number.isFinite)
          .map((change) => 100 * (1 + change / 100))
      ),
      ogAtPeak:
        ogRow && Number.isFinite(ogRow.decay.drawdownPct)
          ? 100 * (1 + ogRow.decay.drawdownPct / 100)
          : null,
    },
    series: {
      og: ogRow?.series || null,
      copies: copyRows
        .filter((row) => row.series)
        .map((row) => ({ mint: row.mint, symbol: row.symbol, series: row.series })),
      capture: capture.series,
    },
    captureTrend: {
      firstShare: capture.firstShare,
      lastShare: capture.lastShare,
      changePoints: capture.changePoints,
    },
    window: 'first indexed daily candle (up to ~6 months)',
    caveat: 'Daily pool candles; the first candle may be partial. Not financial advice.',
  };
}

export async function radar({ pages = 5 } = {}) {
  const results = await Promise.all(
    Array.from({ length: pages }, (_, index) =>
      fetchJson(`${GT}/networks/solana/new_pools?page=${index + 1}`, 20_000).catch(() => null)
    )
  );
  const pools = results
    .filter(Boolean)
    .flatMap((data) => (data.data || []).map(parsePool));
  return {
    ok: true,
    asOf: new Date().toISOString(),
    scanned: pools.length,
    degraded: pools.length === 0,
    events: detectClones(pools).slice(0, 30),
    caveat:
      'Recent pools from GeckoTerminal new_pools pages 1-5. A sampled feed, not a complete census.',
  };
}

export function detectClones(pools, { minMints = 2 } = {}) {
  const bySymbol = new Map();
  for (const pool of pools) {
    const symbol = String(pool.baseSymbol || '').trim().toLowerCase();
    if (!symbol || !pool.baseMint || !pool.createdAt) continue;
    if (!bySymbol.has(symbol)) bySymbol.set(symbol, new Map());
    const mints = bySymbol.get(symbol);
    if (!mints.has(pool.baseMint)) mints.set(pool.baseMint, []);
    mints.get(pool.baseMint).push(pool);
  }
  const events = [];
  for (const mints of bySymbol.values()) {
    if (mints.size < minMints) continue;
    const rows = [...mints.values()].flat();
    const times = rows
      .map((pool) => new Date(pool.createdAt).getTime())
      .filter(Number.isFinite);
    if (!times.length) continue;
    const first = Math.min(...times);
    const last = Math.max(...times);
    events.push({
      symbol: rows[0].baseSymbol,
      mintCount: mints.size,
      poolCount: rows.length,
      firstAt: new Date(first).toISOString(),
      lastAt: new Date(last).toISOString(),
      windowMinutes: Math.max(0, Math.round((last - first) / 60_000)),
      liquidity: sumBy(rows, (pool) => pool.liquidity),
      volume24h: sumBy(rows, (pool) => pool.volume24h),
      mints: [...mints.keys()],
      pools: rows.slice(0, 6).map((pool) => ({
        mint: pool.baseMint,
        pool: pool.address,
        name: pool.name,
        createdAt: pool.createdAt,
        liquidity: pool.liquidity,
        volume24h: pool.volume24h,
        dex: pool.dex,
      })),
    });
  }
  return events.sort((a, b) => new Date(b.lastAt) - new Date(a.lastAt));
}

export async function analyze(input) {
  const q = String(input || '').trim();
  if (!q) throw new AnalyzeError('Enter a Solana mint or symbol.', 'BAD_INPUT', 400);
  const looksLikeMint = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(q);
  let targetToken = null;
  let targetMint = looksLikeMint ? q : null;
  let resolvedFromQuery = false;
  let usedDex = false;
  let queryRows = null;

  if (looksLikeMint) {
    try {
      targetToken = await tokenInfo(q);
    } catch (error) {
      const pairs = await dexTokenPairs(q).catch(() => []);
      if (!pairs.length) throw error;
      targetToken = tokenFromDexPair(pairs[0]);
      usedDex = true;
    }
  } else {
    const canonical = await canonicalMintForSymbol(q).catch(() => null);
    if (canonical) {
      targetMint = canonical.mint;
      resolvedFromQuery = true;
      const info = await tokenInfo(targetMint).catch(() => null);
      targetToken = info
        ? { ...info, coingeckoId: info.coingeckoId || canonical.id }
        : {
            mint: targetMint,
            name: canonical.name,
            symbol: String(canonical.symbol || q).toUpperCase(),
            image: canonical.image,
            priceUsd: null,
            marketCap: null,
            fdv: null,
            volume24h: null,
            liquidity: null,
            coingeckoId: canonical.id,
          };
    } else {
      let rows;
      try {
        rows = await searchPools(q);
      } catch (error) {
        rows = await dexSearch(q).catch(() => []);
        usedDex = true;
        if (!rows.length) throw error;
      }
      if (!rows.length) {
        throw new AnalyzeError(
          `No Solana pools found for "${q}". Try a mint address or a different symbol.`,
          'NO_POOLS',
          404
        );
      }
      queryRows = rows;
      const groups = groupPools(rows);
      const ranked = [...groups.values()].map((g) => candidateFromGroup(g, null, null));
      const best = ranked
        .filter((c) => c.credible)
        .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))[0]
        || [...ranked].sort(
          (a, b) => (b.volume24h + b.liquidity * 0.25) - (a.volume24h + a.liquidity * 0.25)
        )[0];
      targetMint = best.mint;
      resolvedFromQuery = true;
      targetToken = await tokenInfo(targetMint).catch(() => null);
      if (!targetToken) {
        targetToken = {
          mint: targetMint,
          name: best.name || 'Unknown token',
          symbol: best.symbol || '—',
          image: '',
          priceUsd: best.priceUsd,
          marketCap: best.marketCap,
          fdv: 0,
          volume24h: best.volume24h,
          liquidity: best.liquidity,
          coingeckoId: null,
        };
      }
    }
  }

  const symbol = targetToken?.symbol && targetToken.symbol !== '—' ? targetToken.symbol : q;
  let searchAvailable = true;
  const [pools, search] = await Promise.all([
    tokenPools(targetMint).catch(async () => {
      usedDex = true;
      return dexTokenPairs(targetMint).catch(() => []);
    }),
    queryRows
      ? Promise.resolve(queryRows)
      : searchPools(symbol).catch(async () => {
          usedDex = true;
          try {
            return await dexSearch(symbol);
          } catch {
            searchAvailable = false;
            return [];
          }
        }),
  ]);

  // Keep pools whose base symbol matches the target symbol; include the target's
  // own pools even when the search index has not caught up yet.
  const symbolKey = normalizeSymbol(symbol);
  const matching = [...pools, ...search].filter(
    (p) =>
      p.baseMint === targetMint ||
      normalizeSymbol(p.baseSymbol) === symbolKey
  );
  const groups = groupPools(matching);
  if (!groups.has(targetMint) && pools.length) {
    groups.set(targetMint, { mint: targetMint, symbol, pools });
  }

  const candidates = [...groups.values()]
    .map((g) => candidateFromGroup(g, targetMint, targetToken))
    .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

  const target = candidates.find((c) => c.isTarget) || null;
  const credible = candidates.filter((c) => c.credible && c.poolCount > 0);
  const og = credible[0] || null;

  const meta = await tokenMeta(targetMint).catch(() => null);

  const narrative = await narrativeFor(targetToken);
  if (!narrative.known && meta?.categories?.length) {
    narrative.category = meta.categories[0];
    narrative.categories = meta.categories;
    narrative.reason = `GeckoTerminal categories: ${meta.categories.join(
      ', '
    )}. CoinGecko momentum is unavailable without a coin id.`;
  }
  const flow = flowFor(target);
  const canonical = targetToken?.coingeckoId
    ? { known: true, id: targetToken.coingeckoId }
    : { known: false, id: null };

  const stats = cloneStats(candidates, og);
  const copyCandidates = candidates.filter((candidate) => candidate.mint !== og?.mint);
  const [decay, operator, controls] = await Promise.all([
    decayForPools(og, copyCandidates),
    operatorLink(og, copyCandidates, og?.mint === targetMint ? meta : null),
    Promise.resolve(contractControls(meta)),
  ]);
  const pressure = computeVampPressure({
    copies: stats.copies,
    clonesIn24h: stats.clonesIn24h,
    copyVolumeShare: stats.copyVolumeShare,
    medianDrawdownPct: decay.medianDrawdownPct,
  });
  const vamp = {
    ...stats,
    scanAvailable: searchAvailable,
    score: stats.known && searchAvailable ? pressure.score : null,
    band: stats.known && searchAvailable ? pressure.band : 'unknown',
    components: pressure.components,
    summary: !searchAvailable
      ? 'The clone scan was rate-limited, so Vamp Pressure is unavailable for this check.'
      : vampSummary(stats, pressure, decay),
    decay,
    caveats: [
      'Counts cover observed same-symbol pools from the search sample, so they are a lower bound.',
      'Decay uses daily pool candles from the first indexed candle (up to ~6 months).',
      'Signals, not accusations or financial advice.',
    ],
  };

  let verdict;
  if (!target || !target.poolAddress) {
    verdict = {
      code: 'unverified',
      label: 'Unverified',
      tone: 'unknown',
      reason: 'No reliable pool data was found for this token. Do not treat a badge or a ticker as verification.',
    };
  } else if (!target.credible) {
    verdict = {
      code: 'low_liquidity',
      label: 'Low-liquidity variant',
      tone: 'warn',
      reason: `This token's best pool holds ${short(target.liquidity)} and traded ${short(
        target.volume24h
      )} in 24h. That is below the credibility floor, so its originality cannot be ranked safely.`,
    };
  } else if (!og) {
    verdict = {
      code: 'unverified',
      label: 'Unverified',
      tone: 'unknown',
      reason: 'No credible same-symbol pool was available to compare.',
    };
  } else if (target.mint === og.mint) {
    verdict = {
      code: 'original',
      label: 'Original',
      tone: 'good',
      reason: `This is the earliest credible pool for the symbol. It launched ${target.ageDays} days ago and holds ${short(
        target.liquidity
      )} of liquidity.`,
    };
  } else {
    const gap = Math.max(
      0,
      daysBetween(new Date(og.createdAt).toISOString(), new Date(target.createdAt).toISOString())
    );
    const liqShare = target.liquidity / Math.max(1, og.liquidity);
    const gapText =
      gap < 1 ? "in the original's launch window" : `${gap} days after the original`;
    if (gap <= 3 && liqShare >= 0.2) {
      verdict = {
        code: 'early_runner_up',
        label: 'Early runner-up',
        tone: 'warn',
        reason: `This pool launched ${gapText} and holds ${(liqShare * 100).toFixed(
          1
        )}% of the original's liquidity. It may be a legitimate early variant, but verify the mint and team.`,
      };
    } else {
      verdict = {
        code: 'late_copycat',
        label: 'Late copycat signal',
        tone: 'bad',
        reason: `This pool launched ${gapText} and holds ${(liqShare * 100).toFixed(
          1
        )}% of its liquidity. The ticker may be the same; the market is not.`,
      };
    }
  }

  let confidenceScore = 0;
  if (target) confidenceScore += 1;
  if (target?.poolAddress) confidenceScore += 1;
  if (candidates.length >= 3) confidenceScore += 1;
  if (credible.length >= 2) confidenceScore += 1;
  if (narrative.known) confidenceScore += 1;
  if (flow.known) confidenceScore += 1;
  const confidence =
    confidenceScore >= 5 && narrative.known
      ? 'high'
      : confidenceScore >= 3
        ? 'medium'
        : 'low';
  const confidenceReason = `${candidates.length} same-symbol pool group${
    candidates.length === 1 ? '' : 's'
  }, ${credible.length} credible, narrative ${
    narrative.known ? 'available' : 'unavailable'
  }, flow ${flow.known ? 'available' : 'unavailable'}${
    canonical.known ? '; CoinGecko lists this mint as the canonical coin' : ''
  }.`;

  const otherCandidates = candidates
    .filter((c) => !c.isTarget)
    .slice(0, 10)
    .map((c) => ({
      ...c,
      relation:
        c.mint === og?.mint
          ? 'earliest'
          : new Date(c.createdAt) < new Date(target.createdAt)
            ? 'earlier'
            : 'later',
    }));

  return {
    ok: true,
    query: q,
    resolvedFromQuery,
    asOf: new Date().toISOString(),
    token: targetToken
      ? {
          mint: targetToken.mint,
          name: targetToken.name,
          symbol: targetToken.symbol,
          image: targetToken.image,
          priceUsd: targetToken.priceUsd,
          marketCap: targetToken.marketCap,
          fdv: targetToken.fdv,
          volume24h: targetToken.volume24h,
          liquidity: targetToken.liquidity,
          coingeckoId: targetToken.coingeckoId,
        }
      : null,
    target,
    verdict: { ...verdict, confidence, confidenceReason },
    candidates: otherCandidates,
    og: og
      ? {
          mint: og.mint,
          name: og.name,
          symbol: og.symbol,
          poolAddress: og.poolAddress,
          poolName: og.poolName,
          dex: og.dex,
          createdAt: og.createdAt,
          ageDays: og.ageDays,
          priceUsd: og.priceUsd,
          marketCap: og.marketCap,
          liquidity: og.liquidity,
          volume24h: og.volume24h,
          uniqueTraders: og.uniqueTraders,
        }
      : null,
    narrative,
    flow,
    vamp,
    operator,
    controls,
    canonical,
    dataSource: usedDex ? 'dexscreener-fallback' : 'geckoterminal+coingecko',
    sources: [
      usedDex
        ? {
            label: 'DexScreener (fallback)',
            url: `https://dexscreener.com/solana/${targetMint}`,
          }
        : {
            label: 'GeckoTerminal token',
            url: `https://www.geckoterminal.com/solana/tokens/${targetMint}`,
          },
      target?.poolAddress
        ? {
            label: usedDex ? 'DexScreener pool' : 'Best pool',
            url: usedDex
              ? `https://dexscreener.com/solana/${target.poolAddress}`
              : `https://www.geckoterminal.com/solana/pools/${target.poolAddress}`,
          }
        : null,
      targetToken?.coingeckoId
        ? {
            label: 'CoinGecko coin',
            url: `https://www.coingecko.com/en/coins/${targetToken.coingeckoId}`,
          }
        : null,
      { label: 'CoinGecko categories', url: 'https://www.coingecko.com/en/categories' },
    ].filter(Boolean),
    disclaimer: usedDex
      ? 'Pool data fell back to DexScreener because GeckoTerminal was rate-limited. Narrative data may be unavailable. Signals, not accusations; not a security audit or financial advice.'
      : 'Signals, not accusations. VibeCheck compares public pool and market data; it is not a security audit or financial advice. Always verify the mint on a second source.',
  };
}

export { AnalyzeError };
