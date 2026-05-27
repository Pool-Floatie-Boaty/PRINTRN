// Shared Solana wallet plumbing for the PRINTRN site.
//
// Discovers every installed wallet via the Wallet Standard registry
// (https://github.com/wallet-standard/wallet-standard) — that's the spec all
// modern Solana wallets implement (Phantom, Solflare, Backpack, Coinbase
// Wallet, Glow, Brave, OKX, Trust, etc.). Also wraps legacy `window.phantom`
// / `window.solflare` injectors so they show up alongside the standard ones.
//
// Exposes a tiny adapter on `window.printrn.wallet` shaped to mimic the
// legacy Phantom provider API the existing office.html code already uses:
//   - publicKey         : string
//   - address           : string (same as publicKey)
//   - signMessage(bytes): { signature: Uint8Array }
//   - signTransaction(tx) [tx is web3.js Transaction]: Transaction
//
// Connected wallet is persisted to localStorage so site pages
// (index/office/leaderboard/vault/etc.) show the connected address in the nav.

import { getWallets } from "https://esm.sh/@wallet-standard/app@1.1.0";

const LS_WALLET_KEY = "printrn:lastWallet";
const STD_CONNECT = "standard:connect";
const STD_DISCONNECT = "standard:disconnect";
const STD_EVENTS = "standard:events";
const SOL_SIGN_MSG = "solana:signMessage";
const SOL_SIGN_TX = "solana:signTransaction";
const SOL_SIGN_SEND = "solana:signAndSendTransaction";

const state = {
  registry: null,
  adapters: new Map(), // name -> WalletAdapter
  current: null,
  listeners: new Set(),
  nonStandard: [],
};

let modalEl = null;

window.printrn = window.printrn || {};
window.printrn.wallet = {
  list: () => Array.from(state.adapters.values()),
  current: () => state.current,
  openPicker: openPicker,
  disconnect,
  // True if a previous visit persisted a wallet name. Lets pages show a
  // quiet "restoring session" hint instead of a pushy "connect" call to
  // action while silent reconnect is in flight on page load.
  hasStoredSession: () => !!readStored()?.name,
  onChange: (fn) => {
    state.listeners.add(fn);
    return () => state.listeners.delete(fn);
  },
};

class WalletAdapter {
  constructor(source) {
    this.source = source; // 'standard' | 'legacy'
    this.wallet = null; // wallet-standard wallet
    this.legacy = null; // legacy window provider
    this.name = "";
    this.icon = "";
    this.account = null;
    this.address = "";
    this.publicKey = "";
  }

  static fromStandard(wallet) {
    const a = new WalletAdapter("standard");
    a.wallet = wallet;
    a.name = wallet.name;
    a.icon = wallet.icon;
    return a;
  }

  static fromLegacy(name, icon, legacy) {
    const a = new WalletAdapter("legacy");
    a.legacy = legacy;
    a.name = name;
    a.icon = icon;
    return a;
  }

  get supports() {
    if (this.source === "standard") {
      return {
        connect: !!this.wallet.features[STD_CONNECT],
        signMessage: !!this.wallet.features[SOL_SIGN_MSG],
        signTransaction: !!this.wallet.features[SOL_SIGN_TX],
        signAndSendTransaction: !!this.wallet.features[SOL_SIGN_SEND],
      };
    }
    const p = this.legacy;
    return {
      connect: typeof p?.connect === "function",
      signMessage: typeof p?.signMessage === "function",
      signTransaction: typeof p?.signTransaction === "function",
      signAndSendTransaction: typeof p?.signAndSendTransaction === "function",
    };
  }

  async connect({ silent = false } = {}) {
    if (this.source === "standard") {
      const f = this.wallet.features[STD_CONNECT];
      if (!f) throw new Error(`${this.name} does not implement standard:connect`);
      const result = await f.connect({ silent });
      const account = result.accounts[0];
      if (!account) throw new Error(`${this.name} returned no account`);
      this.account = account;
      this.address = account.address;
      this.publicKey = account.address;
      return this.publicKey;
    }
    const p = this.legacy;
    if (typeof p?.connect !== "function") {
      throw new Error(`${this.name} has no connect()`);
    }
    const resp = await p.connect(silent ? { onlyIfTrusted: true } : undefined);
    const pk = resp?.publicKey?.toString?.() ?? p.publicKey?.toString?.() ?? "";
    if (!pk) throw new Error(`${this.name} returned no publicKey`);
    this.address = pk;
    this.publicKey = pk;
    return pk;
  }

  async disconnect() {
    if (this.source === "standard") {
      const f = this.wallet.features[STD_DISCONNECT];
      if (f?.disconnect) await f.disconnect().catch(() => {});
    } else if (typeof this.legacy?.disconnect === "function") {
      await this.legacy.disconnect().catch(() => {});
    }
    this.account = null;
    this.address = "";
    this.publicKey = "";
  }

  async signMessage(bytes) {
    if (this.source === "standard") {
      const f = this.wallet.features[SOL_SIGN_MSG];
      if (!f) throw new Error(`${this.name} cannot sign messages`);
      const [r] = await f.signMessage({
        account: this.account,
        message: bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes),
      });
      return { signature: r.signature };
    }
    const p = this.legacy;
    if (typeof p?.signMessage !== "function") {
      throw new Error(`${this.name} cannot sign messages`);
    }
    const res = await p.signMessage(bytes, "utf8");
    const signature = res?.signature ?? res;
    return { signature };
  }

  // Accepts a Solana web3.js Transaction (legacy or v0) and returns a
  // signed Transaction object.
  async signTransaction(tx, opts = {}) {
    const SolanaWeb3 = window.solanaWeb3;
    if (this.source === "standard") {
      const f = this.wallet.features[SOL_SIGN_TX];
      if (!f) throw new Error(`${this.name} cannot sign transactions`);
      const serialized = tx.serialize({
        requireAllSignatures: false,
        verifySignatures: false,
      });
      const chain =
        (opts && opts.chain) ||
        (this.account?.chains || []).find((c) =>
          c.startsWith("solana:"),
        ) ||
        "solana:mainnet";
      const [r] = await f.signTransaction({
        account: this.account,
        transaction: serialized,
        chain,
      });
      const signedBytes = new Uint8Array(r.signedTransaction);
      try {
        return SolanaWeb3.VersionedTransaction.deserialize(signedBytes);
      } catch {
        return SolanaWeb3.Transaction.from(signedBytes);
      }
    }
    if (typeof this.legacy?.signTransaction !== "function") {
      throw new Error(`${this.name} cannot sign transactions`);
    }
    return this.legacy.signTransaction(tx);
  }
}

function discoverLegacyProviders() {
  const found = [];
  const phantom =
    window.phantom?.solana?.isPhantom ? window.phantom.solana :
    window.solana?.isPhantom ? window.solana :
    null;
  if (phantom && !hasStandard("Phantom")) {
    found.push(WalletAdapter.fromLegacy(
      "Phantom",
      "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0MCIgaGVpZ2h0PSI0MCIvPg==",
      phantom,
    ));
  }
  if (window.solflare?.isSolflare && !hasStandard("Solflare")) {
    found.push(WalletAdapter.fromLegacy(
      "Solflare",
      "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0MCIgaGVpZ2h0PSI0MCIvPg==",
      window.solflare,
    ));
  }
  return found;
}

function hasStandard(name) {
  for (const a of state.adapters.values()) {
    if (a.source === "standard" && a.name.toLowerCase() === name.toLowerCase()) {
      return true;
    }
  }
  return false;
}

function reindex() {
  state.adapters.clear();

  if (state.registry) {
    for (const w of state.registry.get()) {
      const chains = w.chains || [];
      const solChain = chains.some((c) => String(c).startsWith("solana:"));
      if (!solChain) continue;
      state.adapters.set(`std:${w.name}`, WalletAdapter.fromStandard(w));
    }
  }
  for (const a of discoverLegacyProviders()) {
    state.adapters.set(`legacy:${a.name}`, a);
  }
  for (const fn of state.listeners) {
    try { fn({ kind: "list", adapters: Array.from(state.adapters.values()) }); }
    catch {}
  }
}

function init() {
  state.registry = getWallets();
  reindex();
  state.registry.on("register", reindex);
  state.registry.on("unregister", reindex);

  // legacy injectors arrive a tick after page load; re-scan once more
  setTimeout(reindex, 250);
  setTimeout(reindex, 1500);

  // try silent reconnect for the last-used wallet
  silentReconnect().catch(() => {});
}

async function silentReconnect() {
  const stored = readStored();
  if (!stored?.name) return;
  // wait up to ~2s for the right adapter to show up
  for (let i = 0; i < 20; i++) {
    const a = findAdapter(stored.name);
    if (a) {
      try {
        await a.connect({ silent: true });
        setCurrent(a, /* persist */ false);
        return;
      } catch {
        return;
      }
    }
    await sleep(100);
  }
}

function findAdapter(name) {
  const lower = name.toLowerCase();
  for (const a of state.adapters.values()) {
    if (a.name.toLowerCase() === lower) return a;
  }
  return null;
}

function readStored() {
  try {
    return JSON.parse(localStorage.getItem(LS_WALLET_KEY) || "null");
  } catch {
    return null;
  }
}

function writeStored(value) {
  try {
    if (value) localStorage.setItem(LS_WALLET_KEY, JSON.stringify(value));
    else localStorage.removeItem(LS_WALLET_KEY);
  } catch {}
}

function setCurrent(adapter, persist = true) {
  state.current = adapter;
  if (persist) {
    writeStored({ name: adapter.name, address: adapter.address });
  }
  for (const fn of state.listeners) {
    try { fn({ kind: "connect", adapter }); } catch {}
  }
}

async function disconnect() {
  const cur = state.current;
  state.current = null;
  writeStored(null);
  if (cur) await cur.disconnect().catch(() => {});
  for (const fn of state.listeners) {
    try { fn({ kind: "disconnect" }); } catch {}
  }
}

function ensureModal() {
  if (modalEl) return modalEl;
  const wrap = document.createElement("div");
  wrap.id = "printrn-wallet-modal";
  wrap.style.cssText = "position:fixed;inset:0;z-index:1000;display:none;align-items:center;justify-content:center;background:rgba(0,0,0,0.75);backdrop-filter:blur(8px)";
  wrap.innerHTML = `
    <div style="background:#111;border:1px solid rgba(255,255,255,0.1);border-radius:24px;padding:28px;max-width:420px;width:90%;color:white;font-family:inherit">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:18px">
        <h3 style="margin:0;font-size:20px;letter-spacing:0.05em;text-transform:uppercase;font-weight:900">Connect a wallet</h3>
        <button id="printrn-wallet-close" style="background:rgba(255,255,255,0.08);border:none;color:white;width:32px;height:32px;border-radius:16px;cursor:pointer;font-size:18px">×</button>
      </div>
      <div id="printrn-wallet-list" style="display:flex;flex-direction:column;gap:8px;max-height:60vh;overflow:auto"></div>
      <div style="font-size:11px;opacity:0.5;margin-top:18px;line-height:1.5">
        Don't have a Solana wallet? Try
        <a target="_blank" href="https://phantom.app/" style="color:#a78bfa;text-decoration:underline">Phantom</a>,
        <a target="_blank" href="https://solflare.com/" style="color:#a78bfa;text-decoration:underline">Solflare</a>, or
        <a target="_blank" href="https://backpack.app/" style="color:#a78bfa;text-decoration:underline">Backpack</a>.
      </div>
    </div>
  `;
  wrap.addEventListener("click", (e) => {
    if (e.target === wrap) closePicker();
  });
  document.body.appendChild(wrap);
  wrap.querySelector("#printrn-wallet-close").addEventListener("click", closePicker);
  modalEl = wrap;
  return wrap;
}

function renderModalList() {
  const list = modalEl.querySelector("#printrn-wallet-list");
  list.innerHTML = "";
  const adapters = Array.from(state.adapters.values()).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  if (adapters.length === 0) {
    list.innerHTML = `
      <div style="text-align:center;padding:28px 12px;font-size:13px;opacity:0.6;line-height:1.6">
        No Solana wallets detected.<br>
        Install one of the wallets below to continue.
      </div>`;
    return;
  }
  for (const a of adapters) {
    const row = document.createElement("button");
    row.style.cssText = "display:flex;align-items:center;gap:14px;padding:12px 14px;border-radius:14px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.08);color:white;text-align:left;cursor:pointer;font-family:inherit;transition:background 0.12s,border-color 0.12s";
    row.onmouseenter = () => {
      row.style.background = "rgba(79,70,229,0.18)";
      row.style.borderColor = "rgba(79,70,229,0.6)";
    };
    row.onmouseleave = () => {
      row.style.background = "rgba(255,255,255,0.04)";
      row.style.borderColor = "rgba(255,255,255,0.08)";
    };
    row.innerHTML = `
      <img src="${a.icon || ""}" alt="" style="width:32px;height:32px;border-radius:8px;background:rgba(255,255,255,0.06)" onerror="this.style.visibility='hidden'">
      <div style="flex:1">
        <div style="font-weight:700;font-size:14px;text-transform:uppercase;letter-spacing:0.04em">${escapeHtml(a.name)}</div>
        <div style="font-size:10px;opacity:0.45;text-transform:uppercase;letter-spacing:0.1em">${a.source}</div>
      </div>
      <div style="font-size:11px;opacity:0.4">→</div>
    `;
    row.addEventListener("click", async () => {
      try {
        row.style.opacity = "0.5";
        await a.connect();
        setCurrent(a);
        closePicker();
      } catch (err) {
        row.style.opacity = "1";
        const msg = (err && err.message) || "connect failed";
        row.querySelector("div > div:first-child").textContent = msg.slice(0, 64);
      }
    });
    list.appendChild(row);
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[c]));
}

export function openPicker() {
  ensureModal();
  reindex();
  renderModalList();
  modalEl.style.display = "flex";
}

function closePicker() {
  if (modalEl) modalEl.style.display = "none";
}

function sleep(ms) {
  return new Promise((res) => setTimeout(res, ms));
}

// ---------- Public bootstrap helper for the connect button -------------

window.printrn.wallet.attach = function attach(button) {
  if (!button) return;
  if (button.dataset.walletAttached === "true") return;
  button.dataset.walletAttached = "true";
  const refresh = () => {
    const cur = state.current;
    if (cur && cur.address) {
      const short = `${cur.address.slice(0, 4)}…${cur.address.slice(-4)}`;
      button.textContent = short;
      button.dataset.connected = "true";
    } else {
      button.textContent = "CONNECT WALLET";
      button.dataset.connected = "false";
    }
  };
  button.addEventListener("click", () => {
    if (state.current) {
      // Already connected — offer to disconnect or switch wallets
      if (confirm(`Disconnect ${state.current.name}?`)) {
        disconnect();
      }
    } else {
      openPicker();
    }
  });
  state.listeners.add(refresh);
  refresh();
};

init();
