/**
 * Vault chat is authenticated over WebSocket. Messages are persisted on the API
 * server and pruned by the server-side TTL setting.
 */

const BASE58 =
  "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

function bs58Encode(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let zeros = 0;
  while (zeros < u8.length && u8[zeros] === 0) zeros++;
  const digits = [];
  for (let i = zeros; i < u8.length; i++) {
    let carry = u8[i];
    for (let j = 0; j < digits.length; j++) {
      carry += digits[j] << 8;
      digits[j] = carry % 58;
      carry = (carry / 58) | 0;
    }
    while (carry) {
      digits.push(carry % 58);
      carry = (carry / 58) | 0;
    }
  }
  let out = "";
  for (let i = 0; i < zeros; i++) out += "1";
  for (let i = digits.length - 1; i >= 0; i--) out += BASE58[digits[i]];
  return out;
}

function wsUrl() {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  return `${proto}://${location.host}/api/vault/ws`;
}

function esc(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmtTime(ts) {
  return new Date(ts || Date.now()).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function fmtTtl(seconds) {
  const n = Number(seconds) || 0;
  if (n >= 86400 && n % 86400 === 0) return `${n / 86400}d`;
  if (n >= 3600 && n % 3600 === 0) return `${n / 3600}h`;
  if (n >= 60 && n % 60 === 0) return `${n / 60}m`;
  return `${n}s`;
}

/**
 * @param {HTMLElement} host
 * @param {{ wallet?: string, getClearance: () => number }} opts
 */
export function mountVaultChat(host, opts = {}) {
  if (!host) return () => {};

  host.innerHTML = `
    <div class="vault-chat glass rounded-3xl p-4 md:p-5 border border-white/10 mb-8 shadow-2xl shadow-black/25">
      <div class="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4 mb-4">
        <div>
          <h3 class="font-meme text-sm text-[#F59E0B] tracking-wide mb-1">CLEARANCE LOUNGE</h3>
          <p class="text-[11px] text-white/50 uppercase tracking-widest leading-relaxed max-w-2xl">
            Persistent server chat. Messages send at your real clearance and display only wallet prefixes.
          </p>
          <p id="vault-chat-policy" class="mt-2 text-[11px] text-white/45 font-mono">Join to load chat settings.</p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <p id="vault-chat-status" class="text-[10px] font-mono text-white/40">Chat idle</p>
          <button type="button" id="vault-chat-admin-open" class="hidden bg-[#F59E0B] text-black px-3 py-1.5 rounded-xl font-meme text-[10px] hover:bg-white transition-colors">
            Chat Admin
          </button>
          <button type="button" id="vault-chat-join" class="bg-white/10 text-white px-3 py-1.5 rounded-xl font-meme text-[10px] hover:bg-[#4F46E5] transition-colors">
            Verify chat
          </button>
        </div>
      </div>

      <div id="vault-chat-admin-modal" class="hidden fixed inset-0 z-[120] items-center justify-center bg-black/75 backdrop-blur-md p-4">
        <div class="w-full max-w-lg rounded-3xl border border-[#F59E0B]/35 bg-[#0F172A] p-5 shadow-2xl shadow-black/50">
          <div class="flex items-start justify-between gap-4 mb-4">
            <div>
              <h4 class="font-meme text-[#F59E0B] text-sm tracking-wide">CHAT ADMIN</h4>
              <p class="mt-1 text-[11px] text-white/45 font-mono">Allowlisted wallet controls for vault chat visibility and retention.</p>
            </div>
            <button type="button" id="vault-chat-admin-close" class="bg-white/10 text-white px-3 py-1.5 rounded-xl font-meme text-[10px] hover:bg-white hover:text-black transition-colors">
              Close
            </button>
          </div>
          <div class="grid gap-4">
            <label class="text-[10px] text-white/65 uppercase tracking-widest flex items-center gap-2 cursor-pointer">
              <input type="checkbox" id="vault-chat-reveal-all" class="accent-[#F59E0B]" />
              Lift the veil: show everyone as clearance 5
            </label>
            <label class="text-[10px] text-white/65 uppercase tracking-widest flex flex-col gap-1">
              Message timer, seconds
              <input type="number" id="vault-chat-ttl" min="1" max="2592000" step="1"
                class="rounded-lg bg-black/45 border border-white/10 px-2 py-2 text-white font-mono text-sm outline-none focus:border-[#F59E0B]/70" />
            </label>
            <div class="flex flex-wrap gap-2 pt-1">
              <button type="button" id="vault-chat-save-settings" class="bg-[#F59E0B] text-black px-3 py-2 rounded-xl font-meme text-[10px] hover:bg-white transition-colors">
                Save Chat Mode
              </button>
              <button type="button" id="vault-chat-clear" class="bg-[#EF4444] text-white px-3 py-2 rounded-xl font-meme text-[10px] hover:bg-white hover:text-black transition-colors">
                Clear Chat
              </button>
            </div>
          </div>
          <p class="mt-4 text-[10px] text-white/45 font-mono">Only allowlisted admin wallets can change these vault chat settings.</p>
        </div>
      </div>

      <div id="vault-chat-log" class="rounded-2xl bg-black/45 border border-white/10 p-3 h-[24rem] overflow-y-auto text-sm space-y-2 font-mono scroll-smooth"></div>

      <div class="mt-3 flex flex-col sm:flex-row gap-2">
        <input type="text" id="vault-chat-input" maxlength="480" placeholder="Message..."
          class="flex-1 rounded-xl bg-black/40 border border-white/10 px-3 py-2.5 text-white text-sm outline-none focus:border-[#4F46E5]/60 disabled:opacity-40" autocomplete="off" disabled />
        <button type="button" id="vault-chat-send" class="shrink-0 bg-[#4F46E5] text-white px-5 py-2.5 rounded-xl font-meme text-xs hover:bg-white hover:text-black transition-colors disabled:opacity-40">
          Send
        </button>
      </div>
    </div>`;

  if (!document.getElementById("vault-chat-admin-style")) {
    const style = document.createElement("style");
    style.id = "vault-chat-admin-style";
    style.textContent = `
      @keyframes printrnAdminHue {
        0% { filter: hue-rotate(0deg); }
        100% { filter: hue-rotate(360deg); }
      }
      .vault-chat-admin-msg {
        border-color: rgba(245, 158, 11, 0.45) !important;
        background:
          linear-gradient(135deg, rgba(245, 158, 11, 0.16), rgba(79, 70, 229, 0.13), rgba(16, 185, 129, 0.11)),
          rgba(255,255,255,0.04) !important;
        box-shadow: 0 0 24px rgba(245, 158, 11, 0.12);
      }
      .vault-chat-admin-name {
        display: inline-block;
        background: linear-gradient(90deg, #F59E0B, #EF4444, #8B5CF6, #06B6D4, #22C55E, #F59E0B);
        background-size: 300% 100%;
        -webkit-background-clip: text;
        background-clip: text;
        color: transparent;
        animation: printrnAdminHue 2.8s linear infinite;
        text-shadow: 0 0 18px rgba(245, 158, 11, 0.35);
      }
    `;
    document.head.appendChild(style);
  }

  const logEl = host.querySelector("#vault-chat-log");
  const statusEl = host.querySelector("#vault-chat-status");
  const policyEl = host.querySelector("#vault-chat-policy");
  const joinBtn = host.querySelector("#vault-chat-join");
  const inputEl = host.querySelector("#vault-chat-input");
  const sendBtn = host.querySelector("#vault-chat-send");
  const adminOpenBtn = host.querySelector("#vault-chat-admin-open");
  const adminModal = host.querySelector("#vault-chat-admin-modal");
  const adminCloseBtn = host.querySelector("#vault-chat-admin-close");
  const revealAllEl = host.querySelector("#vault-chat-reveal-all");
  const ttlEl = host.querySelector("#vault-chat-ttl");
  const saveSettingsBtn = host.querySelector("#vault-chat-save-settings");
  const clearChatBtn = host.querySelector("#vault-chat-clear");
  const CHAT_SESSION_LS = "printrn:vaultChatSession";

  let ws = null;
  let disposed = false;
  let myClearance = 1;
  let isAdmin = false;
  let currentSettings = null;
  let joinedOnce = false;
  let reconnectTimer = 0;
  let reconnectAttempts = 0;
  let triedSessionJoin = false;
  let triedPublicJoin = false;

  function setStatus(t) {
    if (statusEl) statusEl.textContent = t;
  }

  function setChatEnabled(enabled) {
    if (inputEl) inputEl.disabled = !enabled;
    if (sendBtn) sendBtn.disabled = !enabled;
  }

  function setAdminModal(open) {
    if (!adminModal) return;
    adminModal.classList.toggle("hidden", !open);
    adminModal.classList.toggle("flex", open);
  }

  function nearBottom() {
    if (!logEl) return true;
    return logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight < 80;
  }

  function scrollBottom() {
    if (logEl) logEl.scrollTop = logEl.scrollHeight;
  }

  function updateSettingsUi(settings) {
    currentSettings = settings || currentSettings;
    if (!currentSettings) return;
    const ttlSeconds = Number(currentSettings.ttlSeconds ?? ((currentSettings.ttlMinutes || 1440) * 60));
    if (revealAllEl) revealAllEl.checked = Boolean(currentSettings.revealAll);
    if (ttlEl) ttlEl.value = String(ttlSeconds);
    if (policyEl) {
      const visibility = currentSettings.revealAll
        ? "Veil lifted: everyone sees retained chat as if clearance 5."
        : "Users see messages at or below their clearance.";
      policyEl.textContent = `${visibility} Timer: ${fmtTtl(ttlSeconds)}.`;
    }
  }

  function appendSystem(text) {
    if (!logEl) return;
    const row = document.createElement("div");
    row.className = "rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-white/40 text-xs";
    row.textContent = text;
    logEl.appendChild(row);
    scrollBottom();
  }

  function appendMessage(m) {
    if (!logEl) return;
    const shouldStick = nearBottom();
    const row = document.createElement("div");
    const admin = Boolean(m.admin);
    row.className = admin
      ? "vault-chat-admin-msg rounded-2xl border bg-white/[0.04] px-3 py-2.5"
      : "rounded-2xl border border-white/10 bg-white/[0.04] px-3 py-2.5";
    const nameClass = admin
      ? "vault-chat-admin-name text-xs font-black"
      : "text-white/65 text-xs font-bold";
    row.innerHTML = `
      <div class="flex flex-wrap items-center gap-2 mb-1">
        <span class="text-white/35 text-[10px]">${esc(fmtTime(m.ts))}</span>
        <span class="rounded-full bg-[#4F46E5]/20 border border-[#4F46E5]/30 px-2 py-0.5 text-[#93C5FD] text-[10px] font-bold">L${Number(m.tier) || "?"}</span>
        <span class="${nameClass}">${esc(m.from || "?")}</span>
      </div>
      <div class="text-white/90 leading-relaxed whitespace-pre-wrap break-words">${esc(m.text || "")}</div>`;
    logEl.appendChild(row);
    if (shouldStick) scrollBottom();
  }

  function renderHistory(rows) {
    if (!logEl) return;
    logEl.innerHTML = "";
    if (!Array.isArray(rows) || !rows.length) {
      appendSystem("No retained messages yet.");
      return;
    }
    for (const m of rows) appendMessage(m);
    scrollBottom();
  }

  function readStoredSession(wallet) {
    try {
      const raw = localStorage.getItem(CHAT_SESSION_LS);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed?.wallet !== wallet) return null;
      if (!parsed?.token || Number(parsed.expiresAt) < Date.now() + 60_000) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  function storeSession(wallet, session) {
    if (!session?.token || !session?.expiresAt) return;
    try {
      localStorage.setItem(CHAT_SESSION_LS, JSON.stringify({
        wallet,
        token: session.token,
        expiresAt: session.expiresAt,
      }));
    } catch {
      /* ignore */
    }
  }

  function clearStoredSession() {
    try {
      localStorage.removeItem(CHAT_SESSION_LS);
    } catch {
      /* ignore */
    }
  }

  async function buildJoinPayload({ preferSession = true, allowPublic = true } = {}) {
    const adapter = window.printrn?.wallet?.current?.();
    const wallet = adapter?.address || opts.wallet || "";
    if (!wallet) throw new Error("wallet not connected");
    const existing = preferSession ? readStoredSession(wallet) : null;
    if (existing) {
      triedSessionJoin = true;
      triedPublicJoin = false;
      return { wallet, payload: { type: "join", session: existing.token } };
    }
    if (allowPublic) {
      triedSessionJoin = false;
      triedPublicJoin = true;
      return { wallet, payload: { type: "joinPublic", wallet } };
    }
    triedSessionJoin = false;
    triedPublicJoin = false;
    if (!adapter?.address) throw new Error("connect wallet to verify admin chat");
    const nonceRes = await fetch("/api/auth/nonce", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ wallet: adapter.address }),
    });
    const nonceData = await nonceRes.json();
    if (!nonceRes.ok) throw new Error(nonceData.error || "nonce failed");
    const messageBytes = new TextEncoder().encode(nonceData.message);
    const signResult = await adapter.signMessage(messageBytes);
    const sig = signResult.signature ?? signResult;
    const signatureBase58 = bs58Encode(sig);
    return { wallet: adapter.address, payload: { type: "join", auth: {
      wallet: adapter.address,
      nonce: nonceData.nonce,
      expiresAt: nonceData.expiresAt,
      signature: signatureBase58,
    } } };
  }

  function wireSocket() {
    if (disposed) return;
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    setChatEnabled(false);
    if (joinBtn) joinBtn.disabled = true;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = 0;
    }
    setStatus("Joining...");
    ws = new WebSocket(wsUrl());
    ws.addEventListener("open", async () => {
      try {
        const join = await buildJoinPayload({ preferSession: true });
        ws.send(JSON.stringify(join.payload));
      } catch (e) {
        setStatus((e && e.message) || "join failed");
        if (joinBtn) joinBtn.disabled = false;
        ws?.close();
      }
    });
    ws.addEventListener("message", (ev) => {
      let data;
      try {
        data = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (data.type === "joined") {
        myClearance = Math.max(1, Math.min(5, Number(data.clearance) || 1));
        isAdmin = Boolean(data.isAdmin);
        joinedOnce = true;
        reconnectAttempts = 0;
        setStatus(`Connected - clearance ${myClearance}`);
        setChatEnabled(true);
        if (joinBtn) joinBtn.classList.add("hidden");
        if (adminOpenBtn) adminOpenBtn.classList.toggle("hidden", !isAdmin);
        const adapter = window.printrn?.wallet?.current?.();
        if (adapter?.address) storeSession(adapter.address, data.session);
        updateSettingsUi(data.settings);
        renderHistory(data.history);
        return;
      }
      if (data.type === "settings") {
        updateSettingsUi(data.settings);
        if (Array.isArray(data.history)) renderHistory(data.history);
        if (data.systemMessage) appendSystem(data.systemMessage);
        setStatus("Chat settings updated");
        return;
      }
      if (data.type === "chat" && data.msg) {
        appendMessage(data.msg);
        return;
      }
      if (data.type === "error") {
        if (!joinedOnce && triedPublicJoin && /admin wallet requires signed auth/i.test(String(data.message || ""))) {
          triedPublicJoin = false;
          buildJoinPayload({ preferSession: false, allowPublic: false })
            .then((join) => ws?.send(JSON.stringify(join.payload)))
            .catch((e) => {
              setStatus((e && e.message) || "join failed");
              if (joinBtn) joinBtn.disabled = false;
              joinBtn?.classList.remove("hidden");
              ws?.close();
            });
          return;
        }
        if (!joinedOnce && triedSessionJoin && /auth|signature|join/i.test(String(data.message || ""))) {
          clearStoredSession();
          triedSessionJoin = false;
          buildJoinPayload({ preferSession: false, allowPublic: true })
            .then((join) => ws?.send(JSON.stringify(join.payload)))
            .catch((e) => {
              setStatus((e && e.message) || "join failed");
              if (joinBtn) joinBtn.disabled = false;
              ws?.close();
            });
          return;
        }
        setStatus(data.message || "error");
      }
    });
    ws.addEventListener("close", () => {
      if (disposed) return;
      setChatEnabled(false);
      if (joinedOnce) {
        reconnectAttempts += 1;
        const delay = Math.min(10_000, 750 * reconnectAttempts);
        setStatus(`Chat disconnected - reconnecting...`);
        reconnectTimer = window.setTimeout(() => {
          reconnectTimer = 0;
          wireSocket();
        }, delay);
      } else {
        setStatus("Chat disconnected");
      }
      if (joinBtn) {
        joinBtn.disabled = false;
        joinBtn.textContent = "Rejoin chat";
        if (!joinedOnce) joinBtn.classList.remove("hidden");
      }
    });
    ws.addEventListener("error", () => {
      /* close handles UI */
    });
  }

  function sendChat() {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const text = (inputEl?.value || "").trim();
    if (!text) return;
    ws.send(JSON.stringify({ type: "chat", text }));
    if (inputEl) inputEl.value = "";
  }

  function saveSettings() {
    if (!ws || ws.readyState !== WebSocket.OPEN || !isAdmin) return;
    const fallbackSeconds = Number(currentSettings?.ttlSeconds ?? ((currentSettings?.ttlMinutes || 1440) * 60));
    const ttlSeconds = Number(ttlEl?.value || fallbackSeconds);
    ws.send(JSON.stringify({
      type: "settings",
      revealAll: Boolean(revealAllEl?.checked),
      ttlSeconds,
    }));
    setStatus("Saving chat settings...");
  }

  function clearChat() {
    if (!ws || ws.readyState !== WebSocket.OPEN || !isAdmin) return;
    if (!confirm("Clear all retained vault chat messages?")) return;
    ws.send(JSON.stringify({ type: "clear" }));
    setStatus("Clearing chat...");
  }

  sendBtn?.addEventListener("click", sendChat);
  inputEl?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendChat();
    }
  });
  saveSettingsBtn?.addEventListener("click", saveSettings);
  clearChatBtn?.addEventListener("click", clearChat);
  adminOpenBtn?.addEventListener("click", () => setAdminModal(true));
  adminCloseBtn?.addEventListener("click", () => setAdminModal(false));
  adminModal?.addEventListener("click", (e) => {
    if (e.target === adminModal) setAdminModal(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") setAdminModal(false);
  });

  if (sendBtn) sendBtn.disabled = true;
  appendSystem("Vault access uses your connected wallet. Chat opens automatically when your badge clears the gate.");
  joinBtn?.addEventListener("click", wireSocket);
  wireSocket();

  return () => {
    disposed = true;
    try {
      ws?.close();
    } catch {
      /* ignore */
    }
    if (reconnectTimer) clearTimeout(reconnectTimer);
    ws = null;
    host.innerHTML = "";
  };
}
