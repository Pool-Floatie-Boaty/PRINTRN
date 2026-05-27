# PRINTRN Devnet NFT Testing Runbook

**Words mean specific things here**

- **Solana devnet** — Solana’s **public test cluster** (fake SOL, devnet RPCs,
  devnet mints). This is what **`NFT_NETWORK=devnet`** selects. It is **not**
  a private chain and **not** “devnet on your laptop” as a separate network;
  your laptop only **talks to** Solana devnet over the internet.
- **WSL** — **where you run terminal commands** (your PC). Scripts run in WSL
  still hit **Solana devnet** and real **Pinata** if your `.env` says so.

**If you are on WSL and want the copy-paste procedure:** use the next section
until you are done. Ignore **Production server** until you are on the droplet.

There is no custom Solana program to deploy: Bubblegum already exists on **Solana
devnet** / mainnet. You configure **env + Merkle tree on Solana devnet + Pinata**,
then mint from the UI.

---

## WSL: mainnet prep (same script shape as devnet)

When you are ready for **Solana mainnet-beta** badge minting from your machine, use **`scripts/mainnet-wsl/`**: same step numbers as devnet (`00`–`06`), but **`02`** checks **mainnet SOL**, **`03`** refuses unless **`NFT_NETWORK=mainnet-beta`**, **`06`** calls **mainnet** Helius. **Canonical merkle tree for this repo:** `39KMRcWe9VdcJAXAbYPWLX2fNjxEozqsH6smXsWZVzim` — set `NFT_MERKLE_TREE` in **`api/.env`** to that (or `MERKLE_TREE='39KMRc…' ./04-set-merkle-tree-in-env.sh`). **Skip `03`** unless you intentionally want a **new** tree (new pubkey, new rent). Server nginx/systemd is still **`DEPLOY.md`** — this folder is **local** `.env` + sanity only.

---

## WSL: copy-paste path (Solana devnet — commands run in WSL)

Prereqs: **Ubuntu WSL**, **Node 20+**, repo cloned on the Linux side (for
example under `/home/you/.../PrintrTrn`).

### 0 — Put secrets in `api/.env` once

1. Open **`api/deploy/.env.example`** in the repo.
2. Copy anything you need into **`api/.env`** and fill real values (same keys,
   your secrets).
3. For **Solana devnet** minting, **`api/.env`** must let the API **start** and
   use **Pinata**: follow the names in the example (`NFT_NETWORK` must target
   **Solana devnet** — use **`devnet`** as the value, see example file,
   `NFT_USE_OWN_TREE`, `STORAGE_PROVIDER`, `PINATA_JWT`, `PINATA_GROUP_ID`,
   `MINT_AUTHORITY_SECRET_KEY`, etc.). Leave **`NFT_MERKLE_TREE` empty** until
   step 6 pastes the tree address from **Solana devnet**.

If `npm run dev` fails, read the error: it names the missing env var. Fix
**`api/.env`**, try again.

### 1 — Go to your repo root (edit the path)

```bash
cd /home/YOU/path/to/PrintrTrn
```

### 2 — Install and build the API

```bash
cd api
npm install
npm run build
```

### 3 — Print which wallet / network / storage the API will use

```bash
node --input-type=module -e "import { env } from './dist/env.js'; console.log('mintAuthority', env.nft.mintAuthority.publicKey.toBase58()); console.log('nftNetwork', env.nft.network); console.log('storage', env.storage.provider); console.log('pinataGroup', env.storage.pinataGroupId || 'EMPTY');"
```

You want **`nftNetwork`** to print **`devnet`** (that means **Solana devnet**,
the public cluster) and **`storage`** = **`pinata`**. If not, fix **`api/.env`**,
run **`npm run build`** again, run this same **`node`** line again.

### 4 — Run the helper scripts (one folder, top to bottom)

```bash
cd ../scripts/devnet-wsl
bash 00-wsl-prep.sh
./01-verify-env.sh
./02-check-mint-authority-devnet-sol.sh
```

If **`02`** shows **0 SOL**, airdrop **Solana devnet** SOL to that pubkey, then run **`./02`** again.

### 5 — Create the Merkle tree on **Solana devnet**, then paste the address into step 6

```bash
./03-create-merkle-tree.sh
```

When it finishes, copy the **Merkle tree** public key from the output (that address lives on **Solana devnet**).

### 6 — Write the tree into `api/.env` (replace the placeholder)

```bash
MERKLE_TREE='PASTE_THE_TREE_PUBKEY_HERE' ./04-set-merkle-tree-in-env.sh
```

### 7 — Start the API (leave it running)

Open a **new** WSL tab if you want, then:

```bash
cd /home/YOU/path/to/PrintrTrn/api
npm run dev
```

(Use **`npm start`** instead if that is what you normally use.)

### 8 — Mint from the browser

Open **`office.html`** against the API you are running (local or hosted). The
click-by-click checklist is in **Step 5 — Browser Mint Test** later in this
file.

### 9 — After one successful mint: check the DB row

Back in the first terminal (or a new one):

```bash
cd /home/YOU/path/to/PrintrTrn/scripts/devnet-wsl
./05-query-last-generation.sh
```

Copy the **`asset_id`** value from the output.

### 10 — Ask Helius for the asset JSON

```bash
export HELIUS_API_KEY='same_key_as_in_api_env'
./06-helius-get-asset.sh PASTE_ASSET_ID_HERE
```

---

### Note (collection in wallet / explorer)

Collection linking in metadata still depends on code in **`api/src/mint.ts`**
(see **Step 4 — Collection Setup** below). The steps above do not fix that by
themselves.

---

## Production server

The rest of this file’s **`ssh`**, **`/opt/printrn-api`**, and **`systemctl`**
commands apply to the **deployed** API. Your WSL machine is only the keyboard;
**Solana devnet** is still the same public cluster.

## Current Status

The production server is:

```bash
ssh root@198.71.54.203
```

The API lives here:

```bash
cd /opt/printrn-api
```

The API service is:

```bash
systemctl status printrn-api --no-pager
```

The live site is:

```text
https://printrn.online/office.html
```

The API is currently configured to mint NFTs on devnet:

```bash
curl https://printrn.online/api/health
```

Expected shape:

```json
{"ok":true,"printrnNetwork":"mainnet-beta","nftNetwork":"devnet"}
```

This means:

- PRINTRN holder/staker checks read mainnet.
- Badge cNFT minting writes to **Solana devnet**.
- Pinata uploads are real Pinata uploads; **Solana devnet** is only where the cNFT lives.

## Wallets / Keys

There are two different wallets involved:

### `MINT_AUTHORITY_SECRET_KEY`

This is the server/operator wallet. For **Solana devnet** testing you want this to be
the NTRNN wallet that has **Solana devnet** SOL.

It signs and pays for:

- Creating the Bubblegum Merkle tree.
- Minting compressed badge NFTs into that tree.
- Updating badge metadata on resync.

Check which public key the API is using:

```bash
cd /opt/printrn-api
node --input-type=module -e "import('./dist/env.js').then(({env}) => console.log(env.nft.mintAuthority.publicKey.toBase58()))"
```

Expected: the printed address should be the NTRNN wallet you intend to use.

If it is not the NTRNN wallet, stop and update `/opt/printrn-api/.env` before
testing mints.

### `NFT_COLLECTION_MINT` / `NFT_COLLECTION_MINT_SECRET_KEY`

This is the collection identity, not the server/operator wallet.

Known vanity collection mint:

```text
NTRNCj6gWodY3oqZQ98T2ipEHEFWQZ6L7e21Nood2c6
```

This collection is what the badges should be grouped under when we wire
`collection: some(collectionMint)` in `api/src/mint.ts`.

## What Is Left Before Full NFT Testing?

Not a contract deploy.

The remaining NFT infrastructure work is:

1. Create/verify the collection NFT on devnet using the NTRNC collection mint.
2. Wire `api/src/mint.ts` so cNFT metadata uses:

   ```ts
   collection: some({
     key: collectionMint,
     verified: false
   })
   ```

   Exact Umi/Bubblegum shape needs to be implemented carefully in code.

3. Create a devnet Bubblegum Merkle tree with `npm run create-tree`.
4. Set `NFT_MERKLE_TREE` in `/opt/printrn-api/.env`.
5. Restart `printrn-api`.
6. Run one browser mint from `office.html`.
7. Confirm:
   - Pinata received image + metadata in the correct group.
   - Devnet cNFT exists.
   - cNFT owner is the intended wallet.
   - Metadata attributes show correctly.
   - Collection link shows correctly once collection is wired.

## Step 1 — Confirm Server Env (production)

On the droplet (Ubuntu):

```bash
ssh root@198.71.54.203
cd /opt/printrn-api
```

Check key non-secret env values:

```bash
grep -E '^(NFT_NETWORK|NFT_USE_OWN_TREE|NFT_MERKLE_TREE|NFT_COLLECTION_MINT|STORAGE_PROVIDER|PINATA_GROUP_ID|PUBLIC_BASE_URL)=' .env
```

Expected for **Solana devnet** test:

```env
NFT_NETWORK="devnet"
NFT_USE_OWN_TREE="true"
NFT_COLLECTION_MINT="NTRNCj6gWodY3oqZQ98T2ipEHEFWQZ6L7e21Nood2c6"
STORAGE_PROVIDER="pinata"
PINATA_GROUP_ID="a3725c30-087a-4dcf-883a-e55224afdcb1"
PUBLIC_BASE_URL="https://printrn.online"
```

`NFT_MERKLE_TREE` can be blank only before Step 3. It must be set before
testing a mint.

## Step 2 — Confirm NTRNN Has Devnet SOL

Print the configured mint authority:

```bash
cd /opt/printrn-api
AUTHORITY=$(node --input-type=module -e "import('./dist/env.js').then(({env}) => console.log(env.nft.mintAuthority.publicKey.toBase58()))")
echo "$AUTHORITY"
```

Check devnet SOL balance:

```bash
node --input-type=module -e "import('@solana/web3.js').then(async ({Connection, PublicKey}) => { const c = new Connection('https://devnet.helius-rpc.com/?api-key=' + process.env.HELIUS_API_KEY, 'confirmed'); const pk = new PublicKey(process.argv[1]); console.log((await c.getBalance(pk)) / 1e9, 'SOL'); })" "$AUTHORITY"
```

If it prints `0 SOL`, fund that NTRNN wallet with devnet SOL before creating
the tree or minting.

## Step 3 — Create the Devnet Merkle Tree

Only do this when you are ready to spend devnet SOL from the NTRNN server
authority.

```bash
cd /opt/printrn-api
npm run create-tree
```

The script prints:

```text
Created PRINTRN cNFT Merkle tree
Network: devnet
Merkle tree: ...
Signature: ...

Add this to your .env:
NFT_MERKLE_TREE="..."
```

Edit `.env`:

```bash
nano /opt/printrn-api/.env
```

Set the printed value:

```env
NFT_MERKLE_TREE="the tree address printed by npm run create-tree"
```

Restart:

```bash
systemctl restart printrn-api
systemctl is-active printrn-api
curl https://printrn.online/api/health
```

## Step 4 — Collection Setup

The collection mint public key is already known:

```text
NTRNCj6gWodY3oqZQ98T2ipEHEFWQZ6L7e21Nood2c6
```

But the current code path still needs the collection wiring in
`api/src/mint.ts`. At the time this runbook was written, metadata uses:

```ts
collection: none()
```

Before final collection testing, change that to use `env.nft.collectionMint`.
Do not test “collection verified” assumptions until this code is changed and
redeployed.

Also make sure the collection NFT itself exists on devnet. If it has not been
created yet, we need a small script to create the collection NFT from
`NFT_COLLECTION_MINT_SECRET_KEY` and set its metadata. That script is not
currently present in `api/src/scripts`.

## Step 5 — Browser Mint Test

Use the live site:

```text
https://printrn.online/office.html
```

Recommended simplest test:

1. Open Phantom.
2. Switch Phantom display/network to devnet if you want to see devnet NFTs in
   the wallet UI.
3. Connect the NTRNN wallet on the site.
4. Wait for badge stats to fill.
5. Upload a PFP.
6. Confirm `PRINTING HAT...` appears.
7. Confirm the AI-hatted PFP appears inside the badge before minting.
8. Click `MINT BADGE NFT`.
9. Sign only at this mint step.
10. Save:
    - Badge asset ID.
    - Badge mint transaction.

The mint should use:

- NFT network: devnet.
- Owner wallet: connected wallet in regular mode, or pasted main wallet in
  “I don't trust you dev” mode.
- Payer/server authority: NTRNN from `MINT_AUTHORITY_SECRET_KEY`.
- Storage: Pinata.

## Step 6 — Confirm Pinata

The API writes lifecycle rows to SQLite. After minting, check the row.

**On your PC (WSL):** from **`scripts/devnet-wsl/`**, run **`./05-query-last-generation.sh`**
(it reads **`api/data/printrn.sqlite`** on disk next to your clone).

**Production server:**

```bash
ssh root@198.71.54.203
sqlite3 /opt/printrn-api/data/printrn.sqlite \
  "SELECT id, wallet, status, pinata_file_id, cid, image_url, badge_metadata_url, asset_id, mint_signature FROM generations ORDER BY created_at DESC LIMIT 1;"
```

Expected:

- `status` should be `minted`.
- `pinata_file_id` should not be empty.
- `cid` should not be empty.
- `image_url` should be an IPFS/Pinata URL.
- `badge_metadata_url` should not be empty.
- `asset_id` should not be empty.
- `mint_signature` should not be empty.

Group requirement:

```text
a3725c30-087a-4dcf-883a-e55224afdcb1
```

The storage code is supposed to abort if Pinata does not return the expected
group. If a mint succeeds, the upload should have landed in that group.

## Step 7 — Confirm Devnet cNFT

Use the `asset_id` from Step 6.

Solscan devnet:

```text
https://solscan.io/token/ASSET_ID?cluster=devnet
```

Replace `ASSET_ID` with the real asset ID from the mint result.

If Solscan is slow or does not show compressed NFTs cleanly, use Helius DAS:

```bash
curl -s "https://devnet.helius-rpc.com/?api-key=$HELIUS_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc":"2.0",
    "id":"get-asset",
    "method":"getAsset",
    "params":{
      "id":"ASSET_ID"
    }
  }'
```

Expected:

- Owner is the NTRNN wallet if regular mode used NTRNN.
- Image URL is Pinata/IPFS.
- Attributes include `Department Score`, `Clearance Level`, `Burn Status`,
  and the rest of the badge attributes.
- Collection appears only after Step 4 is implemented and deployed.

## Step 8 — Wallet Display

Compressed NFTs may not appear instantly in wallet UI. For Phantom:

1. Make sure Phantom is showing devnet assets.
2. Wait a minute.
3. Refresh assets.

Do not rely only on Phantom for the source of truth. Helius `getAsset` is the
better confirmation that the cNFT exists and is owned by the wallet.

## Are We Done After This?

For devnet end-to-end testing, the remaining items are:

- [ ] **`api/.env`**: follow **step 0** in **WSL: copy-paste path** at the top of this file (use **`api/deploy/.env.example`** as the key list).
- [ ] **`npm run build`** in **`api/`** and the **`node`** sanity line from **step 3** in **WSL: copy-paste path** above.
- [ ] Confirm `MINT_AUTHORITY_SECRET_KEY` is the wallet you want and it has **Solana devnet** SOL.
- [ ] Create Bubblegum Merkle tree on **Solana devnet** and set `NFT_MERKLE_TREE`.
- [ ] Implement collection wiring in `api/src/mint.ts`.
- [ ] If needed, add a script to create the devnet collection NFT from the
      NTRNC collection mint keypair.
- [ ] Mint one badge through `office.html` (local or production UI, matching `PUBLIC_BASE_URL`).
- [ ] Verify Pinata row in SQLite (script **`05`** locally, or Step 6 on server).
- [ ] Verify cNFT with Helius DAS / Solscan devnet.
- [ ] Verify wallet display if Phantom indexes it.

For mainnet production later, the same flow applies but with:

```env
NFT_NETWORK="mainnet-beta"
```

and real SOL. Do not flip that or run mainnet minting without explicit approval.
