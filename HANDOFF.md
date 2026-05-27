# PRINTRN Handoff

This document is for the next operator who needs to get `printrn.online` back up, understand what is live today, and know where the sharp edges are.

## What this project is

PRINTRN is a small site + API deployment with four main surfaces:

1. Static website in `printrn-site/`
2. Node/Express API in `api/`
3. Solana gate/mint flow for PRINTRN badges
4. X bot logic for ecosystem buy alerts and 6h movers posts

The API and site are deployed separately but live together on the same production host.

## Current production shape

- Public site: `https://printrn.online`
- API health: `https://printrn.online/api/health`
- Static root on server: `/var/www/printrn.online`
- API root on server: `/opt/printrn-api`
- API service: `printrn-api.service`
- API runtime port in current production: `4001`
- Public API is reverse-proxied by nginx

## Repo status

This folder was not originally a git repo. It was being edited locally and deployed directly to the server with `scp` and `ssh`.

That means:

- there is no existing branch history to rely on
- there is no canonical upstream remote yet
- production state was historically managed by direct file copy, not by GitHub deploy automation

## Important local files

- `DEPLOY.md`: end-to-end deploy instructions
- `api/README.md`: API layout and endpoints
- `api/src/index.ts`: API bootstrap and routes
- `api/src/xEcoBot.ts`: X buybot + movers bot
- `api/config/printrn-eco-tokens.json`: tracked ecosystem token config
- `api/deploy/printrn-api.service`: systemd unit
- `api/deploy/nginx-printrn.conf`: nginx config reference
- `scripts/deploy-prod.ps1`: current production deploy helper

## Production services and subscriptions required

The next operator should assume all of these matter:

- VPS / server hosting
- domain + DNS for `printrn.online`
- nginx on the server
- Node 20 runtime on the server
- Helius account and API key
- Gemini API key
- X developer credentials for the bot account
- Pinata or alternate storage provider for NFT image/media storage
- Solana wallet secret for mint authority

If any one of these lapses, some part of the product will stop working.

## Secrets and where they live

Secrets are not in git. They are expected in:

- local dev: `api/.env` and `api/.env.local`
- production: `/opt/printrn-api/.env`

The server `.env` is the critical copy if local access is lost.

At minimum, preserve:

- `ADMIN_TOKEN`
- `HELIUS_API_KEY`
- `GEMINI_API_KEY`
- X bot posting credentials
- `MINT_AUTHORITY_SECRET_KEY`
- storage credentials such as `PINATA_JWT`

## Deploy flow today

The current deploy path is manual but simple:

1. Build the API locally with `npm --prefix api run build`
2. Run `.\scripts\deploy-prod.ps1`
3. That script copies:
   - `api/dist` to `/opt/printrn-api`
   - `api/config` to `/opt/printrn-api`
   - `printrn-site/*` to `/var/www/printrn.online`
4. The script then restarts the API through systemd restart behavior
5. It checks `https://printrn.online/api/health`

No CI deploy exists right now.

## X bot status and recent fixes

The X bot has two distinct behaviors:

- buybot from Helius enhanced transaction webhooks
- 6h movers recap built from DexScreener market data

Tracked ecosystem tokens currently include:

- `PRINTRN`
- `OOO`
- `FATCHOI`
- `KET`

Recent production issue:

- the webhook endpoint existed, but the live Helius webhook subscription was not staying aligned with the tracked token list
- as a result, `FATCHOI` buy events were missed because the delivery side was not correctly subscribed

Fix already shipped:

- `api/src/xEcoBot.ts` now attempts to reconcile the Helius webhook on startup
- production Helius webhook was manually re-synced and confirmed to include all tracked token mints

Important nuance:

- the code now self-heals the webhook subscription on boot
- but missed events from before the fix are gone unless you reconstruct them manually

## Telegram-bot expectation vs current implementation

The intended operating model is webhook-first.

That means:

- no constant chain scanner should be necessary for normal operation
- Helius should deliver tracked token activity to `/api/webhooks/x-eco-bot/helius`
- the bot should post buy alerts immediately when qualifying swaps are received

The prior miss was a subscription lifecycle bug, not proof that webhooks are the wrong design.

## Human-readable movers format

The movers post was changed away from pseudo-column formatting because X uses proportional fonts. Trying to align columns in plain tweet text is unreliable.

Current format is stacked for readability:

```text
PRINTRN eco movers - 6h
1. PRINTRN +43.1%
   MCAP $13.3K | VOL $751
2. OOO +3.8%
   MCAP $3.17M | VOL $5.7K
...
X: @printrintrn @ooogoesbrrr @fatchoi_printr @Ketcto2
```

`KET` has an explicit `xHandle` override in token config.

## If the website is down

Check these first:

1. `https://printrn.online/api/health`
2. `systemctl status printrn-api`
3. nginx site config and certificate state
4. whether `/opt/printrn-api/.env` still exists and contains valid keys
5. whether the server still has outbound access to Helius, Gemini, X, and storage providers

## If the X buybot is not posting

Check in this order:

1. `X_ECO_BOT_ENABLED=true`
2. `X_ECO_BOT_DRY_RUN=false`
3. X posting credentials still valid
4. `api/config/printrn-eco-tokens.json` includes the intended mint
5. the Helius webhook exists and contains the correct `accountAddresses`
6. the server can receive `POST /api/webhooks/x-eco-bot/helius`

## If subscriptions lapse

Recovery order:

1. recover server access and `/opt/printrn-api/.env`
2. restore DNS and nginx
3. restore Helius API key
4. restore X developer credentials
5. restore Gemini key
6. redeploy from this source tree
7. verify webhook subscription is active and populated

If the server is gone but you still have this source tree and the env values, you can rebuild the deployment on a new Ubuntu host using `DEPLOY.md`.

## Recommended packaging next

Short term:

- put this project in a private git repo
- preserve a secure copy of the production `.env` outside the server
- preserve a secure copy of any Solana key material
- keep `DEPLOY.md` and this handoff file current

Medium term:

- move deploys from raw `scp` to a real remote-backed workflow
- add a visible startup failure or admin alert when webhook reconciliation fails
- document all third-party accounts in one operator-owned credential inventory

## Last known operator facts

- production deploy helper works from this workspace: `.\scripts\deploy-prod.ps1`
- current production service name is `printrn-api`
- current production API port is `4001`
- current X bot token config includes 4 mints
- current Helius webhook ID for the X eco bot is `988411b7-65b2-48db-96d7-46ce1af87dea`

