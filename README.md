# VibeCheck

**Don't buy the 12th copycat.**

VibeCheck is a Solana token originality and narrative checker. Paste a mint, or a symbol, and it:

- Pulls every same-symbol pool from GeckoTerminal.
- Ranks the earliest credible pool as the original and flags later variants as copycat signals.
- Reads CoinGecko category momentum to show whether the narrative is heating, flat, or cooling.
- Scores flow quality from 24h buys/sells, unique traders, and volume/liquidity.
- Computes **Vamp Pressure**: how fast the clones arrived, how much of the observed liquidity and volume they captured, and how far the median clone has fallen since launch.
- Checks **operator overlap**: whether the original and its copies share top holders (optional Solana RPC).
- Shows a **live clone radar** of same-ticker pools appearing in the recent GeckoTerminal stream.
- Shows confidence and evidence, and says “Unverified” when the data is too thin.

**Live:** https://vibecheck-app-seven.vercel.app

## Vamp Pressure

Most copycat checkers stop at a label. VibeCheck also prices the damage. The score (0–100) combines:

| Signal | Weight | What it measures |
| --- | --- | --- |
| Clone count | 25 | How many same-symbol pools were observed (saturates at 8). |
| Clone velocity | 20 | How many clones appeared in the first 24h (saturates at 5). |
| Market capture | 25 | The copies' share of observed 24h volume (saturates at 50%). |
| Clone decay | 30 | The median copy's drawdown from its peak, from daily GeckoTerminal candles (saturates at −80%). |

Bands: **low** (<20), **elevated** (20–44), **high** (45–69), **severe** (70+). Counts cover the observed search sample, so they are a lower bound. Decay uses the first indexed daily candle (up to roughly six months). Both limits are labelled in the UI.

The decay panel also answers the blunt question: **$100 bought at the median clone's peak is worth $X today.** It is explicitly a peak-entry scenario, not a recommendation.

## Operator overlap

With a Solana RPC endpoint, VibeCheck compares the top 10 holders of the original and the top three copies. Shared wallets are reported as a signal, with a caveat: top holders only, and market makers or exchange wallets can appear across tokens. Set `SOLANA_RPC_URL` to enable it; without it the panel says the check is unavailable instead of guessing.

## Live clone radar

`/radar` polls GeckoTerminal's recent Solana pool stream, groups pools by ticker, and surfaces symbols claimed by more than one mint. It is a sampled feed, not a census — the page says so.

## How CoinGecko API is used

CoinGecko data is the core of the verdict, not a badge:

- **GeckoTerminal** (`api.geckoterminal.com`) supplies Solana token metadata and every pool for the mint, including creation time, reserves, 24h volume, and buy/sell flow.
- **GeckoTerminal OHLCV** supplies daily candles for the original and the sampled copies. Those candles power the decay curve, the $100 copy simulator, and the copies' share-of-volume trend.
- **GeckoTerminal new_pools** powers the live clone radar at `/radar`.
- **CoinGecko** (`api.coingecko.com`) supplies category momentum, trending status, and the canonical coin id for the token. The canonical id is used as an originality signal: a listed mint is labelled as CoinGecko-canonical.
- The app compares the requested token against all same-symbol pools, then uses the category and flow evidence to label the original, a copycat signal, or unverified.
- Public endpoints work without a key. A key raises the rate limits and lets the app scan a second page of pools; set `COINGECKO_API_KEY` if you have one.
- If GeckoTerminal is rate-limited, the app falls back to DexScreener pool data and labels that in the evidence panel. Decay and radar degrade to "unavailable" rather than guessing.

## How Solana is used

- The input is a **Solana mint** or a symbol resolved to Solana pools.
- Originality is derived from the on-chain pool history: earliest credible pool, liquidity, volume, and trader flow.
- Copycat signals are based on Solana pool age and market quality, not on names alone.
- With `SOLANA_RPC_URL`, the app reads on-chain top holders (for operator overlap) and mint/freeze authority (for contract controls). These are signals with caveats, not a security audit.
- No wallet is required to check a token; the app is read-only.

## Stack

- Static frontend (`index.html`, `styles.css`, `app.js`)
- Vercel serverless function (`api/analyze.js`)
- Shared analysis module (`lib/analyze.mjs`)
- Local dev server (`server.mjs`)

## Run locally

```sh
cp .env.example .env
node server.mjs
# http://localhost:4173
```

`COINGECKO_API_KEY` and `SOLANA_RPC_URL` are optional. The app uses the public GeckoTerminal/CoinGecko endpoints and falls back to DexScreener when they are rate-limited. The local server loads `.env` automatically when present.

## Deploy

```sh
vercel --prod
```

## Data and limits

Public pool and category data is rate-limited. VibeCheck caches responses, shows cached results instead of a blank page, and labels DexScreener fallback data. Decay and radar degrade to “unavailable” instead of guessing.

Copycat labels are signals from pool age, liquidity, volume, and flow — not accusations, a security audit, or financial advice. Operator overlap uses top-10 holders only; market makers and exchange wallets can appear across tokens. Contract controls report mint/freeze authority and raw top-10 concentration; they are not a full audit.

## Screenshots

![Home](screenshots/final-home.png)
![Copycat result](screenshots/final-copycat.png)
![Original result](screenshots/final-bonk.png)

## Attribution

**Data by CoinGecko API.** Pool data is served through GeckoTerminal; category and narrative data through the CoinGecko API. DexScreener is used only as a labelled fallback.
