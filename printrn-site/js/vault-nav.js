/**
 * Shows "Vault" in the nav only when the checked wallet has a PRINTRN badge.
 * Badge + clearance level 0: visible but not navigable (teaser).
 * Clearance >= 1: normal link to vault.html.
 * No wallet / no badge / fetch error: Vault hidden (no inbound links for no-badge users).
 *
 * Office: optional `window.__printrnVaultWalletResolver` (e.g. burner pasted wallet).
 * If it returns a non-empty string, that address is checked; otherwise the connected wallet is used.
 */
import "./wallet.js";

const MIN_CLEARANCE = 1;

let stylesInjected = false;
let clickTrapInstalled = false;
let resyncTimers = [];

function injectStyles() {
  if (stylesInjected) return;
  stylesInjected = true;
  const s = document.createElement("style");
  s.textContent = `
    a.printrn-vault-nav.printrn-vault-nav--locked {
      pointer-events: none;
      opacity: 0.42;
      cursor: not-allowed;
    }
    a.printrn-vault-nav.printrn-vault-nav--locked::after {
      display: none;
    }
  `;
  document.head.appendChild(s);
}

function anchors() {
  return Array.from(document.querySelectorAll("a.printrn-vault-nav"));
}

function installClickTrap() {
  if (clickTrapInstalled) return;
  clickTrapInstalled = true;
  document.addEventListener(
    "click",
    (e) => {
      const a = e.target.closest?.("a.printrn-vault-nav--locked");
      if (a) e.preventDefault();
    },
    true,
  );
}

function setVaultNavState({ mode }) {
  for (const el of anchors()) {
    el.classList.remove("printrn-vault-nav--locked");
    switch (mode) {
      case "hidden":
        el.classList.add("hidden");
        el.setAttribute("href", "vault.html");
        el.removeAttribute("aria-disabled");
        el.removeAttribute("title");
        break;
      case "locked":
        el.classList.remove("hidden");
        el.classList.add("printrn-vault-nav--locked");
        el.setAttribute("href", "#");
        el.setAttribute("aria-disabled", "true");
        el.setAttribute("title", "Vault opens at Clearance Level 1");
        break;
      case "open":
        el.classList.remove("hidden");
        el.setAttribute("href", "vault.html");
        el.removeAttribute("aria-disabled");
        el.removeAttribute("title");
        break;
      default:
        el.classList.add("hidden");
    }
  }
}

/** Wallet used for /api/vault/access. Office resolver may return '' before state sync — then use the live adapter. */
function getWalletForVaultCheck() {
  const adapter = window.printrn?.wallet?.current?.();
  const fromAdapter = String(adapter?.address || adapter?.publicKey || "").trim();

  if (typeof window.__printrnVaultWalletResolver === "function") {
    try {
      const fromResolver = String(window.__printrnVaultWalletResolver() || "").trim();
      if (fromResolver) return fromResolver;
    } catch {
      /* fall through */
    }
  }
  return fromAdapter;
}

function vaultAccessUrl(wallet) {
  const path = `/api/vault/access?wallet=${encodeURIComponent(wallet)}`;
  const base =
    (typeof window !== "undefined" &&
      String(window.__PRINTRN_API_ORIGIN__ || "").trim().replace(/\/$/, "")) ||
    "";
  return base ? `${base}${path}` : path;
}

async function fetchVaultAccessOnce(wallet) {
  const res = await fetch(vaultAccessUrl(wallet), { cache: "no-store" });
  const data = await res.json().catch(() => ({}));
  return { res, data };
}

async function fetchVaultAccess(wallet) {
  let { res, data } = await fetchVaultAccessOnce(wallet);
  if (res.status === 503) {
    await new Promise((r) => setTimeout(r, 900));
    ({ res, data } = await fetchVaultAccessOnce(wallet));
  }
  return { res, data };
}

async function runSyncVaultNav() {
  injectStyles();
  installClickTrap();

  const addr = getWalletForVaultCheck();

  if (!addr) {
    setVaultNavState({ mode: "hidden" });
    return;
  }

  try {
    const { res, data } = await fetchVaultAccess(addr);
    if (!res.ok) {
      console.warn("[printrn-vault-nav] /api/vault/access failed", res.status, data);
      setVaultNavState({ mode: "hidden" });
      return;
    }

    const hasBadge = Boolean(data.hasBadge);
    const t = data.traits || {};
    const fired = Boolean(t.fired);
    const cl = Number(t.clearanceLevel);
    const clearance = Number.isFinite(cl) ? cl : 0;
    const canEnter = hasBadge && !fired && clearance >= MIN_CLEARANCE;

    if (!hasBadge) {
      setVaultNavState({ mode: "hidden" });
      return;
    }

    if (canEnter) setVaultNavState({ mode: "open" });
    else setVaultNavState({ mode: "locked" });
  } catch (e) {
    console.warn("[printrn-vault-nav] fetch error", e);
    setVaultNavState({ mode: "hidden" });
  }
}

function clearResyncTimers() {
  for (const id of resyncTimers) clearTimeout(id);
  resyncTimers = [];
}

/** Re-run after wallet extension / silent reconnect may lag behind first paint. */
export function scheduleVaultNavSync() {
  clearResyncTimers();
  void runSyncVaultNav();
  for (const ms of [450, 1400, 3200]) {
    resyncTimers.push(
      window.setTimeout(() => {
        void runSyncVaultNav();
      }, ms),
    );
  }
}

let navListenerAttached = false;

export function initVaultNav() {
  if (!navListenerAttached) {
    navListenerAttached = true;
    window.printrn?.wallet?.onChange?.(() => {
      scheduleVaultNavSync();
    });
  }
  scheduleVaultNavSync();
}

function bootVaultNav() {
  window.printrn = window.printrn || {};
  window.printrn.syncVaultNav = scheduleVaultNavSync;
  initVaultNav();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bootVaultNav);
} else {
  bootVaultNav();
}
