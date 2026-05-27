(function () {
  const ids = [
    "stat-mcap",
    "stat-supply",
    "stat-staked",
    "stat-burned",
    "hero-toner",
    "hero-toner-fill-label",
    "creator-cartridge",
    "creator-wallet",
    "creator-fill-label",
    "creator-staked-pct",
    "creator-staked-usd",
    "creator-burned-pct",
    "creator-burned-usd",
  ];

  const compactUsd = (n) => {
    if (!Number.isFinite(n)) return "$—";
    return "$" + new Intl.NumberFormat("en-US", {
      notation: "compact",
      maximumFractionDigits: 2,
    }).format(n);
  };

  const compactNum = (n) => {
    if (!Number.isFinite(n)) return "—";
    return new Intl.NumberFormat("en-US", {
      notation: "compact",
      maximumFractionDigits: 2,
    }).format(n);
  };

  const pct = (n, digits = 2) => {
    if (!Number.isFinite(n)) return "—";
    return `${n.toFixed(digits)}%`;
  };

  const shortWallet = (wallet) => {
    const w = String(wallet || "");
    return w.length > 12 ? `${w.slice(0, 4)}...${w.slice(-5)}` : w || "—";
  };

  async function loadStats() {
    try {
      const res = await fetch("/api/stats");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "stats failed");
      const mcap = Number(data.priceUsd) * Number(data.currentSupply);
      document.getElementById("stat-mcap").textContent = compactUsd(mcap);
      document.getElementById("stat-supply").textContent = compactNum(Number(data.currentSupply));
      document.getElementById("stat-staked").textContent = Number(data.stakedPercentOfSupply).toFixed(2) + "%";
      document.getElementById("stat-burned").textContent = Number(data.burnedPercent).toFixed(4) + "%";

      const creator = data.creatorWallet || {};
      const fill = Math.max(0, Math.min(100, Number(creator.fillPercent || 0)));
      document.getElementById("hero-toner").style.setProperty("--creator-fill", `${fill}%`);
      document.getElementById("hero-toner-fill-label").textContent = pct(Number(creator.stakedPercentOfSupply), 2);
      document.getElementById("creator-cartridge").style.setProperty("--creator-fill", `${fill}%`);
      document.getElementById("creator-wallet").textContent = shortWallet(creator.wallet);
      document.getElementById("creator-wallet").title = creator.wallet || "";
      document.getElementById("creator-fill-label").textContent = pct(Number(creator.stakedPercentOfSupply), 2);
      document.getElementById("creator-staked-pct").textContent = pct(Number(creator.stakedPercentOfSupply), 2);
      document.getElementById("creator-staked-usd").textContent =
        `${compactUsd(Number(creator.stakedUsdValue))} staked`;
      document.getElementById("creator-burned-pct").textContent = pct(Number(creator.burnedPercentOfSupply), 4);
      document.getElementById("creator-burned-usd").textContent =
        `${compactUsd(Number(creator.burnedUsdValue))} burned`;
    } catch (err) {
      console.warn("[printrn] stats fetch failed", err);
    }
  }

  function boot() {
    if (!ids.every((id) => document.getElementById(id))) return;
    loadStats();
    window.setInterval(loadStats, 30000);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
