const GT = 'https://api.geckoterminal.com/api/v2';
const CG = 'https://api.coingecko.com/api/v3';
const UA = 'VibeCheck/1.0 (Solana token originality checker)';
const cache = new Map();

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
  const apiKey = (process.env.COINGECKO_API_KEY || '').trim();
  const headers = {
    accept: 'application/json',
    'user-agent': UA,
    ...(apiKey && (url.startsWith(GT) || url.startsWith(CG))
      ? { 'x-cg-demo-api-key': apiKey }
      : {}),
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
  const d = await fetchJson(`${GT}/networks/solana/tokens/${mint}`, 45_000);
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

async function tokenPools(mint) {
  const d = await fetchJson(`${GT}/networks/solana/tokens/${mint}/pools?page=1`, 45_000);
  return (d.data || []).map(parsePool);
}

async function searchPools(query) {
  const term = String(query).replace(/^\$/, '').trim();
  const d = await fetchJson(
    `${GT}/search/pools?query=${encodeURIComponent(term)}&network=solana`,
    45_000
  );
  return (d.data || [])
    .map(parsePool)
    .filter(
      (p) =>
        p.baseMint &&
        p.createdAt &&
        normalizeSymbol(p.baseSymbol) === normalizeSymbol(term)
    );
}

async function dexJson(url) {
  const hit = cache.get(url);
  if (hit && hit.expires > Date.now()) return hit.value;
  let res;
  const apiKey = (process.env.COINGECKO_API_KEY || '').trim();
  const headers = {
    accept: 'application/json',
    'user-agent': UA,
    ...(apiKey && (url.startsWith(GT) || url.startsWith(CG))
      ? { 'x-cg-demo-api-key': apiKey }
      : {}),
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
    (a, b) => b.liquidity + b.volume24h * 0.25 - (a.liquidity + a.volume24h * 0.25)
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
    let trendingRank = null;
    try {
      const trending = await fetchJson(`${CG}/search/trending`, 120_000);
      const index = (trending.coins || []).findIndex((c) => c.item?.id === id);
      trendingRank = index >= 0 ? index + 1 : null;
    } catch {
      trendingRank = null;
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
      trendingRank,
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
    const best = [...groups.values()]
      .map((g) => {
        const c = candidateFromGroup(g, null, null);
        return { ...c, score: c.liquidity + c.volume24h * 0.25 };
      })
      .sort((a, b) => b.score - a.score)[0];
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

  const symbol = targetToken?.symbol && targetToken.symbol !== '—' ? targetToken.symbol : q;
  const [pools, search] = await Promise.all([
    tokenPools(targetMint).catch(async () => {
      usedDex = true;
      return dexTokenPairs(targetMint).catch(() => []);
    }),
    queryRows
      ? Promise.resolve(queryRows)
      : searchPools(symbol).catch(async () => {
          usedDex = true;
          return dexSearch(symbol).catch(() => []);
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

  const narrative = await narrativeFor(targetToken);
  const flow = flowFor(target);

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
    if (gap <= 3 && liqShare >= 0.2) {
      verdict = {
        code: 'early_runner_up',
        label: 'Early runner-up',
        tone: 'warn',
        reason: `This pool launched ${gap} days after the original and holds ${(liqShare * 100).toFixed(
          1
        )}% of the original's liquidity. It may be a legitimate early variant, but verify the mint and team.`,
      };
    } else {
      verdict = {
        code: 'late_copycat',
        label: 'Late copycat signal',
        tone: 'bad',
        reason: `This pool launched ${gap} days after the original and holds ${(liqShare * 100).toFixed(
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
  }, flow ${flow.known ? 'available' : 'unavailable'}.`;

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
