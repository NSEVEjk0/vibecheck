import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cloneStats,
  computeVampPressure,
  contractControls,
  decayFromCandles,
  detectClones,
} from '../lib/analyze.mjs';

const day = 86_400;
const base = Date.UTC(2026, 0, 1) / 1000;

test('decayFromCandles measures return and drawdown from the first indexed candle', () => {
  const decay = decayFromCandles([
    { ts: base + day * 2, close: 0.5, high: 0.6 },
    { ts: base + day, close: 1.5, high: 2 },
    { ts: base, close: 1, high: 1.1 },
  ]);
  assert.ok(decay);
  assert.equal(decay.candles, 3);
  assert.equal(decay.windowDays, 2);
  assert.equal(decay.sinceFirstPct, -50);
  assert.equal(decay.drawdownPct, -75);
});

test('decayFromCandles returns null for an empty or unusable series', () => {
  assert.equal(decayFromCandles([]), null);
  assert.equal(decayFromCandles([{ ts: base, close: 0, high: 0 }]), null);
});

test('computeVampPressure scores zero with no copies and saturates at 100', () => {
  const quiet = computeVampPressure({
    copies: 0,
    clonesIn24h: 0,
    copyVolumeShare: 0,
    medianDrawdownPct: null,
  });
  assert.equal(quiet.score, 0);
  assert.equal(quiet.band, 'low');

  const loud = computeVampPressure({
    copies: 20,
    clonesIn24h: 10,
    copyVolumeShare: 0.9,
    medianDrawdownPct: -95,
  });
  assert.equal(loud.score, 100);
  assert.equal(loud.band, 'severe');
});

test('cloneStats measures velocity and the copies share of observed liquidity and volume', () => {
  const og = {
    mint: 'og',
    symbol: 'TEST',
    createdAt: new Date(base * 1000).toISOString(),
    liquidity: 1000,
    volume24h: 1000,
  };
  const stats = cloneStats(
    [
      og,
      {
        mint: 'copy1',
        symbol: 'TEST',
        createdAt: new Date((base + 60) * 1000).toISOString(),
        liquidity: 500,
        volume24h: 3000,
      },
      {
        mint: 'copy2',
        symbol: 'TEST',
        createdAt: new Date((base + 7200) * 1000).toISOString(),
        liquidity: 500,
        volume24h: 1000,
      },
    ],
    og
  );
  assert.equal(stats.known, true);
  assert.equal(stats.copies, 2);
  assert.equal(stats.timeToFirstCloneMinutes, 1);
  assert.equal(stats.clonesIn1h, 1);
  assert.equal(stats.clonesIn24h, 2);
  assert.equal(stats.copyLiquidityShare, 0.5);
  assert.equal(stats.copyVolumeShare, 0.8);
});

test('cloneStats reports unknown when there is no original', () => {
  const stats = cloneStats([], null);
  assert.equal(stats.known, false);
  assert.equal(stats.copies, 0);
});

test('detectClones groups same-symbol pools by distinct mint', () => {
  const pools = [
    { baseMint: 'a', baseSymbol: 'BONK', createdAt: '2026-12-12T10:00:00Z', liquidity: 100, volume24h: 10 },
    { baseMint: 'a', baseSymbol: 'BONK', createdAt: '2026-12-12T10:05:00Z', liquidity: 50, volume24h: 5 },
    { baseMint: 'b', baseSymbol: 'BONK', createdAt: '2026-12-12T10:07:00Z', liquidity: 25, volume24h: 2 },
    { baseMint: 'c', baseSymbol: 'WIF', createdAt: '2026-12-12T10:08:00Z', liquidity: 25, volume24h: 2 },
  ];
  const events = detectClones(pools);
  assert.equal(events.length, 1);
  assert.equal(events[0].symbol, 'BONK');
  assert.equal(events[0].mintCount, 2);
  assert.equal(events[0].poolCount, 3);
  assert.equal(events[0].windowMinutes, 7);
  assert.equal(events[0].liquidity, 175);
});

test('detectClones ignores single-mint symbols', () => {
  const events = detectClones([
    { baseMint: 'c', baseSymbol: 'WIF', createdAt: '2026-12-12T10:08:00Z', liquidity: 25 },
  ]);
  assert.deepEqual(events, []);
});

test('contractControls maps GeckoTerminal token info', () => {
  const controls = contractControls({
    mintAuthority: 'no',
    freezeAuthority: 'no',
    honeypot: 'unknown',
    top10Share: 0.403856,
    developerHoldingPct: 0,
    gtScore: 54.5,
    gtVerified: true,
  });
  assert.equal(controls.known, true);
  assert.equal(controls.mintAuthority, 'revoked');
  assert.equal(controls.freezeAuthority, 'revoked');
  assert.equal(controls.honeypot, 'unknown');
  assert.equal(controls.top10Share, 0.403856);
  assert.equal(controls.gtVerified, true);
});

test('contractControls flags active authorities and honeypots', () => {
  const controls = contractControls({
    mintAuthority: 'yes',
    freezeAuthority: 'yes',
    honeypot: 'yes',
    top10Share: 0.9,
    developerHoldingPct: 5,
  });
  assert.equal(controls.mintAuthority, 'active');
  assert.equal(controls.freezeAuthority, 'active');
  assert.equal(controls.honeypot, 'yes');
  assert.match(controls.reason, /honeypot/i);
});

test('contractControls returns unavailable without token info', () => {
  assert.equal(contractControls(null).known, false);
});
