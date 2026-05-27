# PRINTRN Deployment

End-to-end deploy of:

- Static site (`printrn-site/`) served by Nginx from `/var/www/printrn.online`
- API service (`api/`) running under systemd on `127.0.0.1` at `PORT` from `.env` (default `3001`; host `198.71.54.203` uses `3011` because another service already binds `3001`), proxied by Nginx at `/api/*`
- Mint NFT images written by the API into `/var/www/printrn.online/mints/`, served by Nginx at `/mints/*`

Target: Ubuntu/Debian server using one Unix user per website. For PRINTRN,
normal deploys use the SSH alias/user `printrn`, not `root`.

The production ownership contract is:

- `/var/www/printrn.online` owned by `printrn:printrn`
- `/opt/printrn-api` owned by `printrn:printrn`
- Nginx reads public files as `www-data`
- The API systemd service runs as `User=printrn`

Do not deploy routine PRINTRN updates as `root`.

---

## 0. One-time server prerequisites

```bash
ssh miono

# Node 20 LTS via NodeSource (recommended over Ubuntu's stock node)
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo bash -
sudo apt-get install -y nodejs nginx

# Dedicated website/API user.
sudo useradd --create-home --home-dir /home/printrn --shell /bin/bash printrn || true

# Site and API roots.
sudo mkdir -p /var/www/printrn.online/mints
sudo mkdir -p /opt/printrn-api
sudo chown -R printrn:printrn /var/www/printrn.online /opt/printrn-api
sudo chmod -R a+rX /var/www/printrn.online
```

Static site root (`/var/www/printrn.online`) MUST NOT be root-owned for normal
deploys. The whole web root, including `mints/`, must be writable by the
`printrn` user.
Directories under the web root must allow the `www-data` user to traverse them (after `scp`, run `chmod -R a+rX /var/www/printrn.online`); mode `700` on `images/` or `js/` yields missing logos and hat fetches.

If ownership ever drifts, repair it with the sudo-capable admin user:

```bash
ssh miono "sudo chown -R printrn:printrn /var/www/printrn.online /opt/printrn-api && sudo chmod -R a+rX /var/www/printrn.online"
```

---

## 1. Push the code from your workstation

Use the deploy helper from Windows PowerShell at
`C:\Users\epj33\Desktop\PrintrTrn`:

```powershell
.\scripts\deploy-prod.ps1
```

That script:

- builds the API locally
- uploads `api/dist` as `printrn` to `/opt/printrn-api`
- uploads `printrn-site/*` as `printrn` to `/var/www/printrn.online`
- restarts the API by terminating the existing `printrn` node process so systemd restarts it
- checks the production health endpoint

Manual equivalent:

```powershell
npm --prefix api run build

# Ship the static site
scp -r .\printrn-site\* printrn:/var/www/printrn.online/
# Nginx runs as www-data: uploaded dirs must be traversable (700 = broken images / 404).
ssh printrn "chmod -R a+rX /var/www/printrn.online"

# Ship the built API
scp -r .\api\dist printrn:/opt/printrn-api/

# Restart through systemd's Restart=always policy
ssh printrn "pid=$(pgrep -f '/opt/printrn-api/dist/index.js' | head -n1); if [ -n \"$pid\" ]; then kill -TERM \"$pid\"; fi; sleep 4; systemctl is-active printrn-api"
```

The manual command leaves existing files in place. That is intentional for
`/mints/*` and other uploaded public assets.

### Option B — `git`

Only use this if the source checkout intentionally lives on the server.
Ownership must still remain `printrn:printrn`.

```bash
# on server
sudo apt-get install -y git
cd /opt
sudo -u printrn git clone <your remote> printrn-source
```

Then build:

```bash
cd /opt/printrn-source/api
npm ci
npm run build

cp -r dist /opt/printrn-api/
```

---

## 2. Install the API on the server

Production already runs from `/opt/printrn-api` as the `printrn` user. Routine
deploys should only replace `api/dist` through `.\scripts\deploy-prod.ps1`.

If the API root ever has to be recreated, do it once with the sudo-capable
admin user, then hand ownership back to `printrn`:

```bash
ssh miono "sudo mkdir -p /opt/printrn-api/data && sudo chown -R printrn:printrn /opt/printrn-api"
```

### Write `/opt/printrn-api/.env`

```bash
ssh printrn
nano /opt/printrn-api/.env
```

Paste, then fill in your real keys (see `deploy/.env.example` for the full
template):

```env
# Dedicated VPS: 3001 is fine. Shared host 198.71.54.203: use 3011 (3001 is taken).
PORT=3001

GEMINI_API_KEY="..."
GEMINI_IMAGE_MODEL="gemini-2.5-flash-image"
MAX_IMAGE_BYTES="10485760"
HAT_REFERENCE_URL="https://printrn.online/images/printrn-hat-reference.png"

# Nginx serves the static site directly, so leave this blank in prod.
STATIC_SITE_DIR=""
# Production: write mint images directly into nginx's web root.
MINTS_DIR="/var/www/printrn.online/mints"

# $PRINTRN (mainnet) - this is what the gate + burn target.
PRINTRN_NETWORK="mainnet-beta"
PRINTRN_MINT="J5shYr3Gnxu4VzsVmEV6f5v9pMYGg42U5kURAtxNbrrr"
PRINTRN_STAKING_VAULT_OWNER="ExgU8benf2DDpJikJh9KGtAkDHb7y1o4qMuvB8u8TPFo"
PRINTRN_STAKING_VAULT_TOKEN_ACCOUNT="EvV7MWQbK4kdLJ7SgZAnbevueNuuQAGJp3nYX2NfN2e6"
PRINTRN_INITIAL_SUPPLY="1000000000"

# cNFT minting (devnet during testing, flip to mainnet-beta later)
NFT_NETWORK="devnet"

HELIUS_API_KEY="..."

# Server wallet secret as a Solana JSON array.
MINT_AUTHORITY_SECRET_KEY="..."

# Optional vanity collection mint address/keypair.
# This is separate from MINT_AUTHORITY_SECRET_KEY; it represents the collection.
NFT_COLLECTION_MINT="NTRNCj6gWodY3oqZQ98T2ipEHEFWQZ6L7e21Nood2c6"
NFT_COLLECTION_MINT_SECRET_KEY=""
NFT_COLLECTION_MINT_KEYPAIR_PATH=""

GATE_USD_THRESHOLD="10"
# v1: mint + resync do not burn $PRINTRN (Solana gas only). No BURN_USD_* env.

PUBLIC_BASE_URL="https://printrn.online"

# Storage for minted NFT images.
# pinata  = IPFS pinning via Pinata. Start here.
# arweave = permanent Arweave via Irys. Migrate to this later.
# local   = MINTS_DIR on this server (dev only).
STORAGE_PROVIDER="pinata"
PINATA_JWT="..."
# Optional dedicated gateway, e.g. https://printrn.mypinata.cloud
PINATA_GATEWAY="https://gateway.pinata.cloud"
# Required - every NFT image lands inside this Pinata group.
PINATA_GROUP_ID="a3725c30-087a-4dcf-883a-e55224afdcb1"
PINATA_NETWORK="public"

# When you migrate to Arweave:
# STORAGE_PROVIDER="arweave"
# IRYS_NETWORK="mainnet"
```

Lock it down:

```bash
chmod 600 /opt/printrn-api/.env
```

### Verify mainnet accounts (before / after `.env` changes)

Badges use **Metaplex Bubblegum** (standard on-chain programs) plus **your** Merkle tree, **$PRINTRN** mint + staking vault ATAs, and `MINT_AUTHORITY` matching the tree’s creator/delegate.

On a machine that has the same keys as production (your local `api/.env` or a copy):

```powershell
cd .\api
npm ci
npm run verify-mainnet
```

**WSL / Linux vs Windows `node_modules`:** If you ran `npm install` on Windows and then use WSL against the same folder, native packages (e.g. esbuild, used by `tsx`) may be the wrong architecture. Either run `npm ci` **inside WSL** in `api/` (recommended), or rely on `npm run verify-mainnet`, which compiles with `tsc` and runs `node dist/scripts/verify-mainnet-config.js` (no tsx). For a fast edit–run loop on one OS only: `npm run verify-mainnet:dev`.

The script is read-only: it checks `PRINTRN_MINT` (legacy Token or **Token-2022**), `PRINTRN_STAKING_VAULT_*`, `NFT_MERKLE_TREE` + Bubblegum **TreeConfig** vs `MINT_AUTHORITY`, and optional `NFT_COLLECTION_MINT`. Exit code `0` means the values you are about to ship match chain state.

After updating `/opt/printrn-api/.env` on the server, run the same command there (or re-copy from a verified workstation), then restart the API unit.

### Burn log directory

```bash
mkdir -p /opt/printrn-api/data
```

### systemd

Systemd setup is a one-time admin action. The unit must run as `User=printrn`.

```bash
ssh miono
sudo cp /opt/printrn-api/deploy/printrn-api.service /etc/systemd/system/printrn-api.service
sudo systemctl daemon-reload
sudo systemctl enable --now printrn-api
sudo systemctl status printrn-api --no-pager
sudo journalctl -u printrn-api -n 50 --no-pager
```

Health check from the server:

```bash
# Use the same port as PORT in /opt/printrn-api/.env (here 3011 matches production).
curl http://127.0.0.1:3011/api/health
curl http://127.0.0.1:3011/api/stats
```

---

## 3. Nginx

Nginx setup is also a one-time admin action. The deploy path remains owned by
`printrn`; Nginx only needs read/traverse access.

Open the existing site config (or create a new one) and replace its `server`
blocks with `api/deploy/nginx-printrn.conf`:

```bash
ssh miono
sudo cp /opt/printrn-api/deploy/nginx-printrn.conf /etc/nginx/sites-available/printrn.online
sudo ln -sf /etc/nginx/sites-available/printrn.online /etc/nginx/sites-enabled/printrn.online
sudo nginx -t
sudo systemctl reload nginx
```

If you don't yet have HTTPS for `printrn.online`:

```bash
sudo apt-get install -y certbot python3-certbot-nginx
sudo certbot --nginx -d printrn.online -d www.printrn.online
```

Health check from your laptop:

```bash
curl https://printrn.online/
curl https://printrn.online/api/health
curl https://printrn.online/api/stats
```

---

## 4. Verify the AI flow + mint flow

In a browser at `https://printrn.online/office.html`:

1. Stats strip should populate with live price / supply / % staked / % burned.
2. Connect Phantom or Solflare. Sign the verification message.
3. Wallet bar should show your wallet + staked balance and turn green if you
   hold/stake at least `$10` of $PRINTRN.
4. Upload an image. Click `PRINTRN IT`. The hat should be composited onto the
   image.
5. Click `PRINTRN THE NFT`. Phantom/Solflare opens a transaction that burns
   `$5 / current_price` $PRINTRN. After confirmation, a compressed NFT is
   minted on devnet to your wallet. Solscan links appear in the result panel.

Helius requires the mint image URL to be reachable from the public internet.
Because `MINTS_DIR=/var/www/printrn.online/mints` and Nginx serves
`/mints/*`, the image lives at `https://printrn.online/mints/<uuid>.png`
which Helius can fetch.

---

## 5. Future updates (after first deploy)

Use the same deploy helper every time:

```powershell
.\scripts\deploy-prod.ps1
```

Do not use `root@198.71.54.203` for normal API or static-site updates.

---

## Files

- `api/.env.example` - env template
- `api/deploy/printrn-api.service` - systemd unit
- `api/deploy/nginx-printrn.conf` - full nginx server block
- `api/src/` - source (typescript)
- `api/dist/` - build output (what systemd actually runs)
- `printrn-site/` - static site assets

## Required external accounts/keys

| Name | Where it's used | Where to put it |
| --- | --- | --- |
| Google Gemini API key | `/api/printrn` image edit | `GEMINI_API_KEY` in `.env` |
| Helius API key | RPC + cNFT mint | `HELIUS_API_KEY` in `.env` |
| Solana keypair (NFT authority/server wallet) | Runs cNFT mints/updates and signs tree authority ops | `MINT_AUTHORITY_SECRET_KEY` JSON array in `.env` |
| Vanity collection mint | Collection address for PRINTRN badges | `NFT_COLLECTION_MINT`; only use `NFT_COLLECTION_MINT_SECRET_KEY` / `NFT_COLLECTION_MINT_KEYPAIR_PATH` if collection creation/verification needs to sign |

## What is NOT yet wired

- Mainnet cNFT minting. Currently `NFT_NETWORK=devnet`. Switch to `mainnet-beta`
  when ready - the same Helius API key works for both.
- Custom devnet test token for the gate/burn. Currently the gate reads real
  mainnet $PRINTRN holdings and the burn burns real $PRINTRN. To test fully
  off-mainnet, deploy a test SPL on devnet and point `PRINTRN_NETWORK`,
  `PRINTRN_MINT`, and `PRINTRN_STAKING_VAULT_*` at it.

---

## Devnet test token (when you're ready)

You don't need to mint it yet - the API is already wired to retarget. When
you have a devnet SPL ready:

1. Mint authority wallet needs devnet SOL (`solana airdrop 2 <pubkey> --url devnet`).
2. Create the SPL on devnet (`spl-token create-token --url devnet`, then
   `spl-token create-account` + `spl-token mint`).
3. Flip these in `/opt/printrn-api/.env` (or your local `.env` for WSL):

   ```env
   PRINTRN_NETWORK="devnet"
   PRINTRN_MINT="<your-devnet-mint>"
   # If you don't have a real staking vault on devnet, point both at any wallet
   # you control - staked balance will read 0, gate will fall through to wallet.
   PRINTRN_STAKING_VAULT_OWNER="<test-vault-owner>"
   PRINTRN_STAKING_VAULT_TOKEN_ACCOUNT="<test-vault-token-account>"
   PRINTRN_INITIAL_SUPPLY="<mint-amount-you-issued>"
   ```

4. Restart the API. Gate, burn, and stats now target the test token.
5. To test end-to-end on devnet from WSL, also set:

   ```env
   STORAGE_PROVIDER="arweave"
   IRYS_NETWORK="devnet"
   NFT_NETWORK="devnet"
   ```

   Mint authority needs devnet SOL for Irys-devnet to accept uploads, and the
   minted cNFT lands on devnet. Helius will fetch the image from
   `https://gateway.irys.xyz/<tx>` which is publicly reachable from WSL.

---

## Testing from WSL (Windows Subsystem for Linux)

The API is pure Node and runs identically on WSL. Inside Ubuntu/WSL:

```bash
cd /mnt/c/Users/epj33/Desktop/PrintrTrn/api
# install once
npm ci
npm run build
node dist/index.js
```

The server listens on `127.0.0.1:3001`. WSL2 forwards that to Windows
`localhost:3001`, so Phantom in your Windows browser can hit the API and the
static site directly when `STATIC_SITE_DIR=../printrn-site` is set in `.env`.

Open `http://127.0.0.1:3001/office.html` in Chrome/Brave on Windows. Phantom
will pop normally. For the mint step to succeed end-to-end you need
`STORAGE_PROVIDER=arweave` + `IRYS_NETWORK=devnet` + devnet SOL on the mint
authority - otherwise Helius can't fetch your local image.
