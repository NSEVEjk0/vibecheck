# VibeCheck

**Don't buy the 12th copycat.**

VibeCheck is a Solana token originality and narrative checker. Paste a mint, or a symbol, and it:

- Pulls every same-symbol pool from GeckoTerminal.
- Ranks the earliest credible pool as the original and flags later variants as copycat signals.
- Reads CoinGecko category momentum to show whether the narrative is heating, flat, or cooling.
- Scores flow quality from 24h buys/sells, unique traders, and volume/liquidity.
- Shows confidence and evidence, and says “Unverified” when the data is too thin.

**Live:** https://vibecheck-app-seven.vercel.app

## How CoinGecko API is used

CoinGecko data is the core of the verdict, not a badge:

- **GeckoTerminal** (`api.geckoterminal.com`) supplies Solana token metadata and every pool for the mint, including creation time, reserves, 24h volume, and buy/sell flow.
- **CoinGecko** (`api.coingecko.com`) supplies category momentum and trending status for the token's coin id.
- The app compares the requested token against all same-symbol pools, then uses the category and flow evidence to label the original, a copycat signal, or unverified.
- Public endpoints work without a key. A key is optional for higher rate limits; set `COINGECKO_API_KEY` if you have one.
- If GeckoTerminal is rate-limited, the app falls back to DexScreener pool data and labels that in the evidence panel.

## How Solana is used

- The input is a **Solana mint** or a symbol resolved to Solana pools.
- Originality is derived from the on-chain pool history: earliest credible pool, liquidity, volume, and trader flow.
- Copycat signals are based on Solana pool age and market quality, not on names alone.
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

`COINGECKO_API_KEY` is optional. The app uses the public GeckoTerminal/CoinGecko endpoints and falls back to DexScreener when they are rate-limited.

## Deploy

```sh
vercel --prod
```

## Data and limits

Public pool and category data is rate-limited. VibeCheck caches responses, shows cached results instead of a blank page, and labels DexScreener fallback data. Copycat labels are signals from pool age, liquidity, volume, and flow — not accusations, a security audit, or financial advice.

## Screenshots

![Home](screenshots/final-home.png)
![Copycat result](screenshots/final-copycat.png)
![Original result](screenshots/final-bonk.png)

## Attribution

**Data by CoinGecko API.** Pool data is served through GeckoTerminal; category and narrative data through the CoinGecko API. DexScreener is used only as a labelled fallback.
