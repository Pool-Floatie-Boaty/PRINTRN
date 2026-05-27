(function () {
  const BUY_URL = "https://app.printr.money/trade/J5shYr3Gnxu4VzsVmEV6f5v9pMYGg42U5kURAtxNbrrr";
  const LOGO_URL = "./PRINTRN _ The Print Intern_files/print.jpg";

  const page = (window.location.pathname.split("/").pop() || "index.html").toLowerCase();
  const active = page === "office.html"
    ? "badge"
    : page === "game.html"
      ? "office"
      : page.replace(".html", "");

  const links = [
    { key: "home", href: "index.html", label: "Home" },
    { key: "badge", href: "office.html", label: "Badge" },
    { key: "office", href: "game.html", label: "Office" },
    { key: "leaderboard", href: "leaderboard.html", label: "Leaderboard" },
    { key: "pack", href: "pack.html", label: "Pack" },
    { key: "vault", href: "vault.html", label: "Vault", extraClass: "hidden printrn-vault-nav" },
    { key: "admin-dashboard", href: "admin-dashboard.html", label: "Admin", extraClass: "hidden printrn-admin-dash-nav" },
    { key: "buy", href: BUY_URL, label: "Buy $PRINTRN", external: true },
  ];

  function injectStyles() {
    if (document.getElementById("printrn-site-nav-style")) return;
    const style = document.createElement("style");
    style.id = "printrn-site-nav-style";
    style.textContent = `
      .hidden { display: none !important; }
      .printrn-site-nav {
        position: fixed;
        top: 0;
        left: 0;
        right: 0;
        z-index: 70;
        width: 100%;
        padding: 14px;
        pointer-events: none;
      }
      .printrn-site-nav-shell {
        width: min(1152px, 100%);
        margin: 0 auto;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 18px;
        border-radius: 24px;
        padding: 14px 22px;
        background: rgba(255, 255, 255, 0.035);
        border: 1px solid rgba(255, 255, 255, 0.075);
        backdrop-filter: blur(18px);
        pointer-events: auto;
      }
      .printrn-site-brand {
        display: inline-flex;
        align-items: center;
        gap: 12px;
        min-width: 0;
        color: #fff;
        text-decoration: none;
      }
      .printrn-site-brand img {
        width: 48px;
        height: 48px;
        flex: 0 0 auto;
        border-radius: 999px;
        border: 2px solid #4f46e5;
        box-shadow: 0 0 15px rgba(79, 70, 229, 0.5);
      }
      .printrn-site-brand span {
        font-family: Archivo, Impact, system-ui, sans-serif;
        font-size: 24px;
        font-weight: 900;
        line-height: 1;
        letter-spacing: 0;
        text-transform: uppercase;
      }
      .printrn-site-brand-pr { color: #4f46e5; }
      .printrn-site-brand-rest { color: #f59e0b; }
      .printrn-site-links {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 24px;
        min-width: 0;
      }
      .printrn-site-nav .nav-link {
        position: relative;
        color: #fff;
        font-family: Archivo, system-ui, sans-serif;
        font-size: 12px;
        font-weight: 900;
        letter-spacing: 0.08em;
        text-transform: uppercase;
        text-decoration: none;
        white-space: nowrap;
        transition: color 160ms ease;
      }
      .printrn-site-nav .nav-link:hover,
      .printrn-site-nav .nav-link.active {
        color: #fff;
      }
      .printrn-site-nav .nav-link::after {
        content: "";
        position: absolute;
        left: 0;
        right: auto;
        bottom: -6px;
        width: 0;
        height: 2px;
        border-radius: 999px;
        background: linear-gradient(90deg, #4f46e5, #f59e0b);
        transition: width 160ms ease;
      }
      .printrn-site-nav .nav-link:hover::after,
      .printrn-site-nav .nav-link.active::after {
        width: 100%;
      }
      .printrn-site-actions {
        display: flex;
        align-items: center;
        gap: 12px;
      }
      .printrn-wallet-btn {
        border: 0;
        border-radius: 999px;
        padding: 10px 22px;
        background: linear-gradient(135deg, #4f46e5 0%, #f59e0b 100%);
        color: #fff;
        font-family: Archivo, Impact, system-ui, sans-serif;
        font-size: 14px;
        font-weight: 900;
        letter-spacing: 0.06em;
        text-transform: uppercase;
        box-shadow: 0 18px 40px rgba(0, 0, 0, 0.26);
        cursor: pointer;
        white-space: nowrap;
      }
      .printrn-menu-btn {
        display: none;
        width: 44px;
        height: 44px;
        border: 1px solid rgba(255, 255, 255, 0.1);
        border-radius: 12px;
        background: rgba(255, 255, 255, 0.09);
        color: #fff;
        cursor: pointer;
        place-items: center;
      }
      .printrn-menu-btn svg {
        width: 24px;
        height: 24px;
      }
      .printrn-mobile-menu {
        position: fixed;
        inset: 0;
        z-index: 100;
        display: none;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 28px;
        background: rgba(0, 0, 0, 0.95);
        backdrop-filter: blur(22px);
      }
      .printrn-mobile-menu.is-open { display: flex; }
      .printrn-mobile-close {
        position: absolute;
        top: 28px;
        right: 28px;
        width: 52px;
        height: 52px;
        border: 0;
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.1);
        color: #fff;
        cursor: pointer;
      }
      .printrn-mobile-close svg {
        width: 30px;
        height: 30px;
        margin: auto;
      }
      .printrn-mobile-menu .mobile-nav-link {
        color: #fff;
        font-family: Archivo, Impact, system-ui, sans-serif;
        font-size: clamp(28px, 8vw, 42px);
        font-weight: 900;
        letter-spacing: 0.06em;
        line-height: 1;
        text-transform: uppercase;
        text-decoration: none;
      }
      .printrn-mobile-wallet {
        margin-top: 8px;
        padding: 14px 28px;
      }
      @media (max-width: 1023px) {
        .printrn-site-links { display: none; }
        .printrn-menu-btn { display: grid; }
      }
      @media (max-width: 639px) {
        .printrn-site-nav { padding: 10px; }
        .printrn-site-nav-shell {
          border-radius: 18px;
          padding: 10px 12px;
        }
        .printrn-site-brand img {
          width: 40px;
          height: 40px;
        }
        .printrn-site-brand span { font-size: 18px; }
        .printrn-site-actions > .printrn-wallet-btn { display: none; }
      }
    `;
    document.head.appendChild(style);
  }

  function attrsFor(link, mobile = false) {
    const classes = [mobile ? "mobile-nav-link" : "nav-link"];
    if (active === link.key) classes.push("active");
    if (link.extraClass) classes.push(link.extraClass);
    const external = link.external ? ' target="_blank" rel="noopener"' : "";
    return `href="${link.href}" class="${classes.join(" ")}"${external}`;
  }

  function renderLinks(mobile = false) {
    return links.map((link) => `<a ${attrsFor(link, mobile)}>${link.label}</a>`).join("");
  }

  function render() {
    if (document.getElementById("printrn-site-nav")) return;
    injectStyles();

    const html = `
      <nav id="printrn-site-nav" class="printrn-site-nav">
        <div class="printrn-site-nav-shell">
          <a href="index.html" class="printrn-site-brand">
            <img src="${LOGO_URL}" alt="PRINTRN Logo">
            <span><span class="printrn-site-brand-pr">PR</span><span class="printrn-site-brand-rest">INTRN</span></span>
          </a>
          <div class="printrn-site-links">${renderLinks(false)}</div>
          <div class="printrn-site-actions">
            <button id="nav-connect-wallet" data-connected="false" class="printrn-wallet-btn" type="button">CONNECT WALLET</button>
            <button id="mobile-menu-btn" class="printrn-menu-btn" type="button" aria-label="Open menu">
              <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 6h16M4 12h16m-7 6h7"></path>
              </svg>
            </button>
          </div>
        </div>
      </nav>
      <div id="mobile-menu" class="printrn-mobile-menu">
        <button id="mobile-menu-close" class="printrn-mobile-close" type="button" aria-label="Close menu">
          <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path>
          </svg>
        </button>
        ${renderLinks(true)}
        <button id="mobile-connect-wallet" data-connected="false" class="printrn-wallet-btn printrn-mobile-wallet" type="button">CONNECT WALLET</button>
      </div>
    `;

    const host = document.currentScript;
    if (host) host.insertAdjacentHTML("beforebegin", html);
    else document.body.insertAdjacentHTML("afterbegin", html);
  }

  function wireMobileMenu() {
    const btn = document.getElementById("mobile-menu-btn");
    const menu = document.getElementById("mobile-menu");
    const close = document.getElementById("mobile-menu-close");
    if (!btn || !menu) return;

    const open = () => {
      menu.classList.add("is-open");
      menu.classList.remove("hidden");
      document.body.style.overflow = "hidden";
    };
    const shut = () => {
      menu.classList.remove("is-open");
      menu.classList.add("hidden");
      document.body.style.overflow = "";
    };

    btn.addEventListener("click", open);
    close?.addEventListener("click", shut);
    menu.querySelectorAll("a.mobile-nav-link").forEach((a) => {
      a.addEventListener("click", shut);
    });
  }

  async function wireWalletAndGatedLinks() {
    try {
      await import("./wallet.js");
      const attach = window.printrn?.wallet?.attach;
      if (attach) {
        attach(document.getElementById("nav-connect-wallet"));
        attach(document.getElementById("mobile-connect-wallet"));
      }
    } catch (e) {
      console.warn("[printrn-site-nav] wallet init failed", e);
    }

    import("./vault-nav.js").catch((e) => console.warn("[printrn-site-nav] vault nav failed", e));
    import("./admin-dash-nav.js").catch((e) => console.warn("[printrn-site-nav] admin nav failed", e));
  }

  render();
  wireMobileMenu();
  void wireWalletAndGatedLinks();
})();
