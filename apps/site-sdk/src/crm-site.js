/*!
 * CRM site SDK — sem dependencias. Inclua no site da casa:  <script src="/crm-site.js" defer></script>
 *
 *   CrmSite.init({ apiUrl: "https://crm.suacasa.com/api/v1", brandKey: "<chave publica>", playerToken: "<token assinado pelo seu servidor>" });
 *   CrmSite.requestPush();   // chame DEPOIS do cadastro (ou de um clique), nunca ao abrir a pagina
 *
 * O token do jogador e gerado NO SERVIDOR da casa (HMAC com o segredo da chave); o segredo nunca vai ao navegador.
 */
(function (root) {
  "use strict";

  var VERSION = "0.1.0";
  var cfg = null;
  var serverConfig = null;
  var popupTimer = null;
  var popupBusy = false;

  var T = {
    "pt-BR": { cta: "Ver agora", close: "Fechar" },
    en: { cta: "View now", close: "Close" },
    "zh-CN": { cta: "立即查看", close: "关闭" },
  };
  function t(lang) {
    var l = String(lang || (root.navigator && root.navigator.language) || "pt-BR").toLowerCase();
    return l.indexOf("zh") === 0 ? T["zh-CN"] : l.indexOf("en") === 0 ? T.en : T["pt-BR"];
  }

  function urlBase64ToUint8Array(b64) {
    var pad = "=".repeat((4 - (b64.length % 4)) % 4);
    var raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
    var out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function need() { if (!cfg) throw new Error("CrmSite.init(...) ainda nao foi chamado"); return cfg; }

  async function token() {
    var c = need();
    if (typeof c.getPlayerToken === "function") return c.getPlayerToken();
    return c.playerToken || "";
  }

  /** Chamada a API publica do CRM. `auth: false` so manda a chave publica. */
  async function api(method, path, body, auth) {
    var c = need();
    var headers = { "content-type": "application/json", "x-brand-key": c.brandKey };
    if (auth !== false) {
      var tk = await token();
      if (!tk) throw Object.assign(new Error("sem token do jogador"), { code: "no_token" });
      headers.authorization = "Bearer " + tk;
    }
    var res = await c.fetch(c.apiUrl + "/public/site" + path, { method: method, headers: headers, body: body === undefined ? undefined : JSON.stringify(body), keepalive: true });
    var data = null;
    try { data = await res.json(); } catch (e) { /* sem corpo */ }
    if (!res.ok) throw Object.assign(new Error((data && data.error && data.error.message) || "erro " + res.status), { status: res.status, code: data && data.error && data.error.code });
    return data;
  }

  function supportsPush() {
    var r = cfg ? cfg.env : root;
    return !!(r.navigator && r.navigator.serviceWorker && r.PushManager && r.Notification);
  }

  /**
   * Inicializa. Opcoes: apiUrl, brandKey, playerToken | getPlayerToken(), serviceWorkerPath ("/crm-sw.js"), popup (true),
   * popupPollSeconds (0 = so ao iniciar e quando a aba volta ao foco), onPopup(msg, helpers) para desenhar o seu proprio pop-up,
   * lang, fetch/env (testes).
   */
  async function init(options) {
    if (!options || !options.apiUrl || !options.brandKey) throw new Error("apiUrl e brandKey sao obrigatorios");
    cfg = {
      apiUrl: String(options.apiUrl).replace(/\/$/, ""),
      brandKey: options.brandKey,
      playerToken: options.playerToken,
      getPlayerToken: options.getPlayerToken,
      serviceWorkerPath: options.serviceWorkerPath || "/crm-sw.js",
      popup: options.popup !== false,
      popupPollSeconds: options.popupPollSeconds || 0,
      onPopup: options.onPopup,
      lang: options.lang,
      fetch: options.fetch || root.fetch.bind(root),
      env: options.env || root,
    };
    serverConfig = await api("GET", "/config", undefined, false).catch(function () { return null; });
    if (!serverConfig) return { push: false, popup: false };
    // Quem ja deu permissao antes: renova a inscricao em silencio (e a presenca no site) a cada visita.
    if (serverConfig.push.enabled && supportsPush() && cfg.env.Notification.permission === "granted") {
      subscribe(false).catch(function () { /* silencioso */ });
    }
    if (serverConfig.popup.enabled && cfg.popup) startPopup();
    return { push: !!serverConfig.push.enabled, popup: !!serverConfig.popup.enabled };
  }

  /** Troca o jogador (login/logout no mesmo carregamento de pagina). */
  function setPlayerToken(tk) {
    var c = need();
    c.playerToken = tk;
    if (!tk) stopPopup();
    else if (serverConfig && serverConfig.popup.enabled && c.popup) startPopup();
  }

  /**
   * Pede permissao de notificacao e registra a inscricao no CRM. Chame no MOMENTO CERTO: logo apos o cadastro concluido
   * (ou em um botao "ativar avisos"), nunca no carregamento da pagina. Devolve: "subscribed" | "denied" | "unsupported" | "disabled" | "dismissed" | "failed".
   */
  async function requestPush() {
    var c = need();
    if (!serverConfig) serverConfig = await api("GET", "/config", undefined, false).catch(function () { return null; });
    if (!serverConfig || !serverConfig.push.enabled || !serverConfig.vapidPublicKey) return "disabled";
    if (!supportsPush()) return "unsupported";
    var perm = c.env.Notification.permission;
    if (perm === "denied") return "denied";
    if (perm === "default") {
      perm = await c.env.Notification.requestPermission();
      if (perm === "denied") return "denied";
      if (perm !== "granted") return "dismissed";
    }
    try {
      await subscribe(true);
      return "subscribed";
    } catch (e) {
      return "failed";
    }
  }

  async function subscribe(withRetry) {
    var c = need();
    var swUrl = c.serviceWorkerPath + (c.serviceWorkerPath.indexOf("?") < 0 ? "?" : "&") + "api=" + encodeURIComponent(c.apiUrl);
    var reg = await c.env.navigator.serviceWorker.register(swUrl);
    await c.env.navigator.serviceWorker.ready;
    var sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(serverConfig.vapidPublicKey) });
    var body = { subscription: sub.toJSON ? sub.toJSON() : sub, userAgent: (c.env.navigator.userAgent || "").slice(0, 300), language: (c.lang || c.env.navigator.language || "").slice(0, 10) };
    // O cadastro pode ainda estar na fila do CRM (player_not_found): tenta de novo com espera.
    var waits = withRetry ? [2000, 5000, 10000] : [];
    for (var i = 0; ; i++) {
      try {
        await api("POST", "/push/subscribe", body);
        return;
      } catch (e) {
        if (e.code === "player_not_found" && i < waits.length) { await sleep(waits[i]); continue; }
        throw e;
      }
    }
  }

  async function unsubscribePush() {
    var c = need();
    if (!supportsPush()) return false;
    var reg = await c.env.navigator.serviceWorker.getRegistration();
    var sub = reg && (await reg.pushManager.getSubscription());
    if (!sub) return false;
    await api("POST", "/push/unsubscribe", { endpoint: sub.endpoint }).catch(function () { /* o navegador cancela de qualquer forma */ });
    await sub.unsubscribe();
    return true;
  }

  /** Central de preferencias: o jogador desliga um canal ("email" | "webpush" | "popup"). */
  async function optOut(channel) {
    if (channel === "webpush") await unsubscribePush().catch(function () {});
    await api("POST", "/optout", { channel: channel });
    return true;
  }

  // ---------------------------------------------------------------- pop-up

  function startPopup() {
    stopPopup();
    checkPopup();
    var c = need();
    if (c.env.document && c.env.document.addEventListener) c.env.document.addEventListener("visibilitychange", onVisible);
    if (c.popupPollSeconds > 0) popupTimer = setInterval(checkPopup, c.popupPollSeconds * 1000);
  }
  function stopPopup() {
    if (popupTimer) clearInterval(popupTimer);
    popupTimer = null;
    if (cfg && cfg.env.document && cfg.env.document.removeEventListener) cfg.env.document.removeEventListener("visibilitychange", onVisible);
  }
  function onVisible() { if (cfg && cfg.env.document.visibilityState === "visible") checkPopup(); }

  /** Busca a proxima mensagem pendente e mostra (uma por vez). Devolve a mensagem exibida ou null. */
  async function checkPopup() {
    if (popupBusy || !cfg) return null;
    popupBusy = true;
    try {
      var r = await api("GET", "/popup/next");
      var m = r && r.message;
      if (!m) return null;
      var helpers = {
        shown: function () { return api("POST", "/track", { token: m.token, event: "shown" }, false).catch(function () {}); },
        clicked: function () { return api("POST", "/track", { token: m.token, event: "clicked" }, false).catch(function () {}); },
      };
      if (typeof cfg.onPopup === "function") cfg.onPopup(m, helpers);
      else renderPopup(m, helpers);
      return m;
    } catch (e) {
      return null;
    } finally {
      popupBusy = false;
    }
  }

  function renderPopup(m, helpers) {
    var doc = cfg.env.document;
    if (!doc || !doc.body) return;
    var tx = t(m.lang || cfg.lang);
    var host = doc.createElement("div");
    host.setAttribute("data-crm-popup", m.id);
    var shadow = host.attachShadow ? host.attachShadow({ mode: "open" }) : host;
    var style = doc.createElement("style");
    style.textContent =
      ".o{position:fixed;inset:0;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;z-index:2147483647;font-family:system-ui,sans-serif}" +
      ".b{background:#fff;color:#111;max-width:360px;width:calc(100% - 32px);border-radius:12px;padding:24px;box-shadow:0 10px 40px rgba(0,0,0,.4)}" +
      "img{display:block;max-width:100%;max-height:40vh;margin:0 auto 12px}" +
      "h2{margin:0 0 8px;font-size:20px}p{margin:0 0 16px;line-height:1.4;white-space:pre-line}" +
      "a.c{display:block;text-align:center;background:#16a34a;color:#fff;text-decoration:none;padding:12px;border-radius:8px;font-weight:600}" +
      "button{display:block;margin:12px auto 0;background:none;border:0;color:#555;cursor:pointer;font-size:14px}";
    var o = doc.createElement("div");
    o.className = "o";
    var b = doc.createElement("div");
    b.className = "b";
    b.setAttribute("role", "dialog");
    var h = doc.createElement("h2");
    h.textContent = m.title || "";
    var p = doc.createElement("p");
    p.textContent = m.body || "";
    if (typeof m.image === "string" && m.image.length <= 740000 && /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(m.image)) {
      var img = doc.createElement("img");
      img.src = m.image;
      img.alt = "";
      b.appendChild(img);
    }
    b.appendChild(h);
    b.appendChild(p);
    function close() { if (host.parentNode) host.parentNode.removeChild(host); }
    if (m.url) {
      var a = doc.createElement("a");
      a.className = "c";
      a.href = m.url;
      a.textContent = tx.cta;
      a.addEventListener("click", function () { helpers.clicked(); close(); });
      b.appendChild(a);
    }
    var x = doc.createElement("button");
    x.type = "button";
    x.textContent = tx.close;
    x.addEventListener("click", close);
    b.appendChild(x);
    o.appendChild(b);
    shadow.appendChild(style);
    shadow.appendChild(o);
    doc.body.appendChild(host);
    helpers.shown();
  }

  /**
   * Vitrine de jogos: ranking por afinidade do jogador logado, com RTP exibido e selo de jogo do criador do CAIYUAN.
   * Devolve [{ gameId, name, provider, category, rtp, creatorGame, label }] (vazio se o jogador nao puder receber recomendacao).
   * A casa desenha a vitrine/pop-up como quiser; o royalty nunca vem na resposta.
   */
  async function recommendedGames(limit) {
    var r = await api("GET", "/games/recommended?limit=" + encodeURIComponent(String(limit || 5)));
    return (r && r.games) || [];
  }

  var CrmSite = {
    version: VERSION,
    init: init,
    setPlayerToken: setPlayerToken,
    requestPush: requestPush,
    unsubscribePush: unsubscribePush,
    optOut: optOut,
    checkPopup: checkPopup,
    recommendedGames: recommendedGames,
    _internal: { urlBase64ToUint8Array: urlBase64ToUint8Array },
  };
  root.CrmSite = CrmSite;
  if (typeof module === "object" && module.exports) module.exports = CrmSite;
})(typeof globalThis !== "undefined" ? globalThis : typeof self !== "undefined" ? self : this);
