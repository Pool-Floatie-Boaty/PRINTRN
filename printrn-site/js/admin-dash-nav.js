/**
 * Shows "Admin" in the nav when the connected wallet is on ADMIN_DASHBOARD_WALLETS.
 * Server is source of truth via GET /api/admin-dash/wallet-eligible.
 * Link always goes to admin-dashboard.html — sign-in happens there (cookie session).
 */
import "./wallet.js";

function anchors() {
  return Array.from(document.querySelectorAll("a.printrn-admin-dash-nav"));
}

function setAdminDashNavState({ mode }) {
  for (const el of anchors()) {
    switch (mode) {
      case "visible":
        el.classList.remove("hidden");
        el.setAttribute("href", "admin-dashboard.html");
        el.removeAttribute("aria-disabled");
        el.removeAttribute("title");
        break;
      case "hidden":
      default:
        el.classList.add("hidden");
        break;
    }
  }
}

function adminDashEligibleUrl(wallet) {
  const path = `/api/admin-dash/wallet-eligible?wallet=${encodeURIComponent(wallet)}`;
  const base =
    (typeof window !== "undefined" &&
      String(window.__PRINTRN_API_ORIGIN__ || "").trim().replace(/\/$/, "")) ||
    "";
  return base ? `${base}${path}` : path;
}

function getWallet() {
  const adapter = window.printrn?.wallet?.current?.();
  return String(adapter?.address || adapter?.publicKey || "").trim();
}

async function runSyncAdminDashNav() {
  const addr = getWallet();
  if (!addr) {
    setAdminDashNavState({ mode: "hidden" });
    return;
  }
  try {
    const res = await fetch(adminDashEligibleUrl(addr), { cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.configured || !data.eligible) {
      setAdminDashNavState({ mode: "hidden" });
      return;
    }
    setAdminDashNavState({ mode: "visible" });
  } catch (e) {
    console.warn("[printrn-admin-dash-nav]", e);
    setAdminDashNavState({ mode: "hidden" });
  }
}

let resyncTimers = [];

function clearResyncTimers() {
  for (const id of resyncTimers) clearTimeout(id);
  resyncTimers = [];
}

export function scheduleAdminDashNavSync() {
  clearResyncTimers();
  void runSyncAdminDashNav();
  for (const ms of [400, 1200, 2800]) {
    resyncTimers.push(window.setTimeout(() => void runSyncAdminDashNav(), ms));
  }
}

let navListenerAttached = false;

export function initAdminDashNav() {
  if (!navListenerAttached) {
    navListenerAttached = true;
    window.printrn?.wallet?.onChange?.(() => {
      scheduleAdminDashNavSync();
    });
  }
  scheduleAdminDashNavSync();
}

function boot() {
  window.printrn = window.printrn || {};
  window.printrn.syncAdminDashNav = scheduleAdminDashNavSync;
  initAdminDashNav();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot);
} else {
  boot();
}
