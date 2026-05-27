# PRINTRN vault pen test — May 13, 2026

Read-only audit of (a) the live on-chain accounts that custody staked $PRINTRN
and (b) the off-chain code in this repo that touches stake / clearance / auth.
**No transactions were broadcast. No state was changed.**

All findings here are reproducible by re-running the probes:

- `npx tsx api/src/scripts/pen-test-vault-probe.ts`
- `npx tsx api/src/scripts/pen-test-upgrade-authority-probe.ts`
- `npx tsx api/src/scripts/pen-test-mint-authority-probe.ts`

---

## 1. On-chain authority map (verified mainnet, read-only)

### 1.1 Accounts under audit

| Role | Pubkey |
| --- | --- |
| $PRINTRN mint | `J5shYr3Gnxu4VzsVmEV6f5v9pMYGg42U5kURAtxNbrrr` |
| Vault token account | `EvV7MWQbK4kdLJ7SgZAnbevueNuuQAGJp3nYX2NfN2e6` |
| Vault PDA (token-account owner) | `ExgU8benf2DDpJikJh9KGtAkDHb7y1o4qMuvB8u8TPFo` |
| Staking program (owns the PDA) | `T8HsGYv7sMk3kTnyaRqZrbRPuntYzdh12evXBkprint` |
| Staking program ProgramData | `Dz3ufhs83f3JKsAa5F6DrHudkfQupCAX1bck28EjZ6NA` |
| Staking program upgrade authority | `MmNayEPNgbWD6GQTR2j75LuR1UUSbLLLouKZk6F4syg` |
| cNFT badge MINT_AUTHORITY (this repo) | `NTRNNpHtX4cNbBNDhJgQLkZiGebSGmQKyqKrnmHiD2d` |

Vault currently holds **557,413,040.146 PRINTRN** (~57% of the 977,315,101
circulating supply).

### 1.2 Yes / no answers for the questions holders care about

| Question | Answer |
| --- | --- |
| Can $PRINTRN supply be inflated? | **No.** `mintAuthority` is `null` on the Token-2022 mint. |
| Can holder accounts (or the vault) be frozen? | **No.** `freezeAuthority` is `null`. |
| Are there back-door Token-2022 extensions (PermanentDelegate / TransferHook / ConfidentialTransfer / TransferFeeConfig / DefaultAccountState)? | **No.** Only `metadataPointer` (authority null) and `tokenMetadata` (updateAuthority null) are present. The token metadata itself is also immutable. |
| Can token metadata (name / symbol / URI) be repointed? | **No.** Both `metadataPointer.authority` and `tokenMetadata.updateAuthority` are `null`. |
| Can the vault token account be reassigned to a different owner? | **No.** It carries the `immutableOwner` extension and its owner is the staking PDA. |
| Does the vault token account have a `delegate` or `closeAuthority`? | **No.** Both `null`. |
| Can the staking program logic be changed? | **YES.** The program is deployed via `BPFLoaderUpgradeable`. Upgrade authority is a single key (see next row). |
| Is the staking program's upgrade authority a multisig (Squads / Realms / etc.)? | **NO — it is a plain System-program-owned wallet.** A single seed phrase (`MmNayEPNgbWD6GQTR2j75LuR1UUSbLLLouKZk6F4syg`) controls every upgrade. |
| Does this repo's cNFT MINT_AUTHORITY have any power over $PRINTRN, the vault, or the staking program? | **No.** Pubkey `NTRNNpHtX4cNbBNDhJgQLkZiGebSGmQKyqKrnmHiD2d` is none of the mint / freeze / vault owner / vault delegate / vault closeAuthority / staking upgrade authority. Worst-case key compromise = mint fake "PRINTRN Badge" cNFTs into the same Bubblegum tree. **Cannot move PRINTRN.** |

### 1.3 The one honest risk: program upgradeability

The staking program **`T8HsGYv7sMk3kTnyaRqZrbRPuntYzdh12evXBkprint`** is upgradeable
by a single non-multisig key (`MmNayE...`).  It owns 64,971 PDAs across the
program (every staker position) and currently custodies 557M PRINTRN. Whoever
holds that seed phrase could:

1. Deploy a new version of the program tomorrow that, on the very next user
   instruction, transfers the vault's full token balance to a wallet they
   control.
2. Or, deploy a version that simply lets them call a newly-added admin
   instruction with no user signature required.

This is **not** a code bug we can fix in this repo — the program is owned by
`app.printr.money`. It is the single biggest piece of data holders need before
they decide to stake. Two clean paths to remove this risk:

- Transfer upgrade authority to a Squads multisig (or Realms governance).
- Renounce upgrade authority entirely (`solana program set-upgrade-authority --final`).

Either action is verifiable on-chain; the script
`pen-test-upgrade-authority-probe.ts` will print the new state.

The **mint** itself (which the dev *also* controls historically) has already
had every authority renounced — that is the gold standard. If the staking
program follows suit, the trust assumption shrinks to "the program code
deployed today is what it claims to be" (which holders can verify by reading
the deployed bytecode against open source, if the program is open-sourced).

---

## 2. Off-chain code findings (this repo)

**None of these can move PRINTRN.** The repo is a read-only indexer + a UI
gate. Severity below is bounded accordingly: max severity is "credential
replay / clearance forgery / DoS / dev-token compromise". No custody risk.

Findings are listed worst-first.

### F1 — `ADMIN_TOKEN` left as the literal default value (HIGH if API is publicly reachable)

[api/.env](api/.env):62 currently contains `ADMIN_TOKEN="dev-admin-rotate-me-before-prod"`.
[api/src/index.ts](api/src/index.ts):1441-1445 (`isAdmin`) accepts this as the
admin pass for `/api/admin/orphans`, `/api/admin/staking-indexer/status`,
`/api/admin/staking-indexer/run`, `/api/admin/unpin`. If `printrn.online` (or
whatever host runs this Express app) is exposing `/api/*` to the public
internet, anyone who reads this report (or guesses the obvious default) can:

- Hit `/api/admin/staking-indexer/run` repeatedly to burn through your Helius
  RPC credit (DoS your wallet/page balance reads).
- `/api/admin/unpin` arbitrary pre-mint generations from Pinata (corrupts
  in-flight mints; the `refusing to unpin a minted NFT image` guard at
  [api/src/index.ts](api/src/index.ts):1272 protects committed badges).
- Read pending generation rows + indexer cursors (info leak).

Cannot move tokens. Cannot mint badges (those are gated by signed wallet auth,
not the admin token).

**Fix:** rotate to a real secret (`openssl rand -hex 32`), restart the API.

### F2 — Signed-auth payload is a 5-minute bearer token (MEDIUM, credential replay)

[api/src/auth.ts](api/src/auth.ts):67-70 intentionally does **not** invalidate
the nonce after a successful verify:

> "Do not delete the nonce on success: the client reuses the same signed
> payload for gate-check, mint, resync, etc. until expiresAt."

Combined with no IP / no per-action binding in the message, the
`{wallet, nonce, expiresAt, signature}` quad acts as a 5-minute bearer token.
Anyone who sees that payload (server log, browser-extension keylogger, MITM on
a non-HTTPS hop, leaked devtools snapshot) can:

- Join `/api/vault/ws` as that wallet and read clearance-tiered chat for the
  remainder of the 5-minute window ([api/src/vaultChat.ts](api/src/vaultChat.ts):155-165).
- POST `/api/mint/finalize` and `/api/mint/confirm` for any pending mint that
  wallet started (limited harm — the cNFT still goes to `pending.ownerWallet`,
  set at preview time at [api/src/index.ts](api/src/index.ts):559).
- Trigger `/api/badge/resync` on that wallet's own badge ([api/src/index.ts](api/src/index.ts):1027-1041
  via `parseAuthFromFormFile`).
- POST `/api/gate-check` and `/api/printrn` impersonating the wallet (reuses
  Gemini quota at the wallet's expense).

**Cannot** move PRINTRN, mint to a different wallet, or upgrade the staking
program.

**Fix sketch:**

- Include `Domain: printrn.online` and an `Action: <vault-chat-join|mint-finalize|resync|...>` line in `buildSignedMessage` ([api/src/auth.ts](api/src/auth.ts):29-41), reject if origin/action don't match the route.
- For one-shot operations (`/api/mint/finalize`, `/api/mint/confirm`), delete the nonce after success.
- Shorten TTL to ~60s for action-specific nonces; keep the 5-min reusable nonce only for the live vault-chat session.

### F3 — Vault chat clearance is set once at join and never refreshed (MEDIUM, privilege retention)

[api/src/vaultChat.ts](api/src/vaultChat.ts):166 calls `clearanceForWallet`
inside the `join` handler and stores the result in `meta.clearance`. The
WebSocket then uses that fixed value for the lifetime of the connection
([api/src/vaultChat.ts](api/src/vaultChat.ts):245). Practical impact:

- A user who joins at Clearance 5, then sells / unstakes their entire
  position, keeps reading L5 messages until they disconnect.
- Not exploitable for token theft, but if higher tiers are ever used to
  distribute alpha / codes / private links (which is the entire stated
  purpose of the page per [printrn-site/vault.html](printrn-site/vault.html):204-209),
  ex-holders retain access.

**Fix:** re-check clearance every N seconds per connection, or recompute on
every chat send and refuse to broadcast at a tier above the recomputed value.

### F4 — Indexer mis-credit on bundled txs lets a sandwich wallet inflate clearance (LOW, leaderboard / clearance forgery)

[api/src/stakingIndexer.ts](api/src/stakingIndexer.ts):366-435 (`applyTx`)
distributes a vault delta proportionally across **every** wallet that moved
PRINTRN in the opposite direction in the same Solana transaction. If an
attacker can get their own opposite-direction transfer included in the same
tx as a real staker (requires a signature from both wallets, so realistically
needs a shared aggregator or a malicious contract the staker is using), the
attacker is credited with stake they didn't deposit. Effects:

- Climbs `/api/staking/leaderboard` ([api/src/index.ts](api/src/index.ts):273-297).
- Boosts their badge clearance level (which controls vault chat tier and
  could later control gated content).

Cannot withdraw the stake credit (it's purely an off-chain DB number).
Real-world realisation requires fairly contrived tx-bundling, but it is
exploitable if the right primitive shows up.

**Fix sketch:** require the wallet's tx history to also show a transfer to the
vault token account in the same tx instructions, not just opposite-direction
balance movement.

### F5 — Float-derived raw deltas can drift from on-chain truth (LOW, accounting precision)

[api/src/stakingIndexer.ts](api/src/stakingIndexer.ts):384, 393, 423-431 parse
balances as JS `Number` (`Number(b.uiTokenAmount.uiAmountString ?? 0)`) and
then re-multiply by `10**decimals` to produce a `bigint` raw delta. Solana
parsed token balances always include the integer `amount` string; using that
directly avoids the float round-trip. For 9-decimal $PRINTRN the practical
ceiling before precision matters is around 9M PRINTRN per single tx — above
that the raw delta can be off by a few base units.

Cosmetic for clearance/leaderboard purposes today; tightening it now removes
a future foot-gun if the program ever supports larger single-tx stakes.

### F6 — `/api/vault/access` and `/api/gate-status` are unauthenticated query-string lookups (LOW by design, but easy to footgun)

[api/src/index.ts](api/src/index.ts):324-356 and 366-412 take `?wallet=` and
return the wallet's clearance / holdings / badge status. The page comment in
[printrn-site/vault.html](printrn-site/vault.html):288 already calls this out:
"Server routes that serve real secrets should verify the wallet (signed auth)
separately; this page only gates the UI using `/api/vault/access`."

The risk is the next person editing this code: if anyone wires a "download
clearance-5 PDF" route and assumes `/api/vault/access` already authed the
caller, they'll have a public secret leak.

**Fix:** add a one-line route that wraps `/api/vault/access` with `parseAuth`
so future tier-gated content has a signed-auth path ready to use.

### F7 — No domain check on the WebSocket upgrade (LOW)

[api/src/vaultChat.ts](api/src/vaultChat.ts):102-127 accepts upgrades from any
origin. Combined with F2 (no domain in signed message), a malicious site that
gets a user to sign the auth message can join the vault chat from a
cross-origin context. Trivial to patch:
`if (req.headers.origin !== "https://printrn.online") socket.destroy();`.

### F8 — Admin token compared with `===` (very low — timing leak)

[api/src/index.ts](api/src/index.ts):1444 uses `header === env.adminToken`. A
30+ char random token is not realistically brute-forceable over the network
even with a timing oracle, but `crypto.timingSafeEqual` is the right primitive
and worth the swap when fixing F1.

### F9 — Indexer backfill underflow leaves long-time stakers showing zero stake briefly (very low — UX)

[api/src/db.ts](api/src/db.ts):663-673 clamps `staked_ui` with `MAX(0, …)`. If
a wallet's earliest stake is older than `STAKING_INDEXER_LOOKBACK_DAYS=17` (the
configured backfill window in [api/.env](api/.env):32) AND the user unstakes
during the indexer window, the indexer sees only the unstake, clamps to 0, and
the badge shows "no stake" until the per-wallet RPC fallback at
[api/src/solana.ts](api/src/solana.ts):234-260 kicks in. The fallback is
guarded at [api/src/solana.ts](api/src/solana.ts):204-207, so the user gets the
right answer on the next office visit — just at a per-wallet RPC cost.

---

## 3. What to tell holders (paste this into Telegram / Discord)

> Quick pen-test on the staking setup before anyone else gets nervous.
>
> **The mint is locked down.** $PRINTRN
> (`J5shYr3Gnxu4VzsVmEV6f5v9pMYGg42U5kURAtxNbrrr`) has `mintAuthority`,
> `freezeAuthority`, metadata-pointer authority, and metadata update
> authority all set to **null**. No one can mint new supply, freeze your
> wallet, or change the token's name/URI. There is no PermanentDelegate,
> TransferHook, or any other Token-2022 back-door extension.
>
> **The vault account is locked down.** The vault token account
> (`EvV7MWQbK4kdLJ7SgZAnbevueNuuQAGJp3nYX2NfN2e6`) is owned by the staking
> PDA, has no delegate, no closeAuthority, and the `immutableOwner`
> extension means it can never be reassigned.
>
> **The one trust assumption you are making.** The staking program
> (`T8HsGYv7sMk3kTnyaRqZrbRPuntYzdh12evXBkprint`) is upgradeable by a single
> non-multisig key (`MmNayEPNgbWD6GQTR2j75LuR1UUSbLLLouKZk6F4syg`). Whoever
> holds that seed phrase could ship a new version of the program that drains
> the 557M PRINTRN currently in the vault. This is not exploitable by
> randoms — it is a "trust the dev's opsec" assumption. The cleanest fix
> is for the dev to either (a) move upgrade authority to a Squads multisig,
> or (b) renounce upgrade authority entirely the way the mint already has.
> Either change is publicly verifiable on-chain.
>
> Nothing in the printrn.online site code (the vault page, the chat, the
> indexer) can move tokens — those are read-only / display-only surfaces.

---

## Appendix A — How to re-run

```powershell
# from PrintrTrn/
cd api
npx tsx src/scripts/pen-test-vault-probe.ts
npx tsx src/scripts/pen-test-upgrade-authority-probe.ts
npx tsx src/scripts/pen-test-mint-authority-probe.ts
```

All three scripts only call `getAccountInfo`, `getParsedAccountInfo`, and
`getProgramAccounts` against the Helius mainnet RPC. Zero transactions are
constructed or broadcast.

## Appendix B — Acknowledged trust roots after this audit

1. The dev's custody of `MmNayEPNgbWD6GQTR2j75LuR1UUSbLLLouKZk6F4syg` (staking
   program upgrade authority).
2. The dev's custody of `NTRNNpHtX4cNbBNDhJgQLkZiGebSGmQKyqKrnmHiD2d` (cNFT
   badge MINT_AUTHORITY in [api/.env](api/.env)) — losing this lets an
   attacker pollute the badge tree but cannot move tokens.
3. The dev's custody of all other secrets in [api/.env](api/.env) (Helius,
   Gemini, Pinata, ADMIN_TOKEN). None of these can move tokens; ADMIN_TOKEN
   should be rotated immediately (F1).
