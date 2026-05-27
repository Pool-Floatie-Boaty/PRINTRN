# printrn-api

Node/Express service that fronts the Gemini image edit, the wallet auth gate,
and the cNFT mint + burn flow for the PRINTRN Office.

For deployment instructions see [`../DEPLOY.md`](../DEPLOY.md).

## Local dev

```bash
npm install
npm run dev        # tsx watch
# OR
npm run build && npm start
```

`http://127.0.0.1:3001/api/health` should return:
`{"ok":true,"printrnNetwork":"...","nftNetwork":"..."}`

`.env` is gitignored. See `deploy/.env.example` for the template.

## Layout

| Path | What it does |
| --- | --- |
| `src/index.ts` | HTTP routes + bootstrap |
| `src/env.ts` | env loading + validation + keypair parsing |
| `src/gemini.ts` | Gemini image edit (hat composite) |
| `src/solana.ts` | RPC, holdings (wallet + staked), burn tx builder + submitter |
| `src/auth.ts` | wallet signed-nonce challenge/verify |
| `src/price.ts` | DexScreener live $PRINTRN price (cached) |
| `src/stats.ts` | aggregate site stats (supply, % staked, % burned) |
| `src/burns.ts` | append-only JSON log of generator burns |
| `src/mint.ts` | Helius compressed NFT mint |
| `src/xEcoBot.ts` | PRINTRN ecosystem buybot + gainer recap poster |
| `deploy/printrn-api.service` | systemd unit |
| `deploy/nginx-printrn.conf` | nginx server block |
| `deploy/.env.example` | env template |

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/health` | liveness |
| GET | `/api/stats` | price, supply, % staked, % burned, gate threshold |
| POST | `/api/auth/nonce` | issue a wallet signing challenge |
| POST | `/api/gate-check` | verify signature, return holdings + eligibility |
| POST | `/api/webhooks/x-eco-bot/helius` | Helius enhanced tx webhook for ecosystem buybot |
| POST | `/api/printrn` | gated; multipart image+hat+auth, returns AI result |
| POST | `/api/mint/prepare` | gated; builds an SPL `burnChecked` transaction |
| POST | `/api/mint/finalize` | submits signed burn, mints cNFT via Helius |

## PRINTRN ecosystem X bot

Copy `config/printrn-eco-tokens.example.json` to
`config/printrn-eco-tokens.json` and fill every ecosystem token mint. Add
pool accounts when available so webhook buy detection can reject plain token
transfers more strictly.

Minimum runtime switches:

```bash
X_ECO_BOT_ENABLED=true
X_ECO_BOT_DRY_RUN=true
X_ECO_BOT_WEBHOOK_SECRET="random-shared-secret"
X_ECO_BOT_MIN_BUY_USD=500
```

Point Helius enhanced transaction webhooks at:

```text
POST /api/webhooks/x-eco-bot/helius
Header: x-eco-bot-secret: <X_ECO_BOT_WEBHOOK_SECRET>
```

Run the gainer recap manually with admin auth:

```text
POST /api/admin/x-eco-bot/gainers/run
Header: x-admin-token: <ADMIN_TOKEN>
```

No-browser posting uses the X developer portal's OAuth 1.0a user-context
credentials:

```bash
X_ECO_BOT_CONSUMER_KEY="..."
X_ECO_BOT_CONSUMER_SECRET="..."
X_ECO_BOT_X_ACCESS_TOKEN="..."
X_ECO_BOT_X_ACCESS_TOKEN_SECRET="..."
```

If you prefer OAuth 2.0 token storage instead, authorize the X account that
should post:

```text
POST /api/admin/x-eco-bot/auth/start
Header: x-admin-token: <ADMIN_TOKEN>
```

Open the returned URL while signed into the bot X account. The callback stores a
refreshable `tweet.write` OAuth token in SQLite.

After the new API is deployed to `PUBLIC_BASE_URL`, create or update the Helius
webhook:

```bash
npm --prefix api run setup-x-eco-bot-webhook
```

To post for real, set `X_ECO_BOT_DRY_RUN=false` and provide either the OAuth
1.0a token pair above or complete the OAuth 2.0 flow. Keep
`X_ECO_BOT_INCLUDE_URLS=false` unless you want URL posts billed at the higher
X API rate.
