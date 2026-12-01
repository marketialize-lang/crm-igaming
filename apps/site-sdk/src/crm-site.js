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
  var inboxHosts = [];
  var inboxGeneration = 0;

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
  async function api(method, path, body, auth, tokenSnapshot) {
    var c = need();
    var headers = { "content-type": "application/json", "x-brand-key": c.brandKey };
    if (auth !== false) {
      var tk = tokenSnapshot === undefined ? await token() : tokenSnapshot;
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
    inboxGeneration++;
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
    inboxGeneration++;
    c.playerToken = tk;
    inboxHosts.forEach(function (host) {
      var shadow = host.shadowRoot || host;
      while (shadow.firstChild) shadow.removeChild(shadow.firstChild);
    });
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

  /** Central de preferencias: o jogador desliga um canal ("email" | "webpush" | "popup" | "inbox"). */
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

  /** Mensagens e ofertas ativas do jogador, sem conteúdo expirado. */
  async function inbox() {
    var r = await api("GET", "/inbox");
    return (r && r.items) || [];
  }

  /** Marca uma mensagem como lida (id interno UUID). */
  async function markInboxRead(messageId) {
    if (!/^[0-9a-f-]{36}$/i.test(String(messageId || ""))) throw new Error("id de mensagem inválido");
    return api("POST", "/inbox/" + encodeURIComponent(messageId) + "/read", {});
  }
  async function markInboxReadWithToken(messageId, tokenSnapshot) {
    if (!/^[0-9a-f-]{36}$/i.test(String(messageId || ""))) throw new Error("id de mensagem inválido");
    return api("POST", "/inbox/" + encodeURIComponent(messageId) + "/read", {}, true, tokenSnapshot);
  }

  /**
   * Renderiza a caixa de entrada em um container da casa. Usa Shadow DOM e texto escapado por textContent.
   * Cada item exibe o estado lido/não lido e sua expiração; a pessoa marca as mensagens explicitamente como lidas.
   */
  async function renderInbox(target) {
    var c = need();
    var doc = c.env && c.env.document;
    var mount = !doc ? null : typeof target === "string" ? doc.querySelector(target) : target;
    if (!mount || !mount.appendChild) throw new Error("container da caixa de entrada não encontrado");
    var host = mount.querySelector && mount.querySelector("[data-crm-inbox-widget]");
    if (!host) { host = doc.createElement("div"); host.setAttribute("data-crm-inbox-widget", ""); mount.appendChild(host); }
    if (inboxHosts.indexOf(host) < 0) inboxHosts.push(host);
    var shadow = host.shadowRoot || (host.attachShadow ? host.attachShadow({ mode: "open" }) : host);
    var generation = inboxGeneration;
    var requestEpoch = (host.__crmInboxRequestEpoch || 0) + 1;
    host.__crmInboxRequestEpoch = requestEpoch;
    var lang = String(c.lang || (doc.documentElement && doc.documentElement.lang) || (c.env.navigator && c.env.navigator.language) || "en").toLowerCase();
    var locale = lang.indexOf("zh") === 0 ? "zh-CN" : lang.indexOf("es") === 0 ? "es" : lang.indexOf("pt") === 0 ? "pt-BR" : "en";
    var labels = {
      "pt-BR": { title: "Caixa de entrada", unread: "Não lida", read: "Lida", markRead: "Marcar como lida", offer: "Oferta", expires: "Expira em", expired: "Expirada", empty: "Nenhuma mensagem disponível.", error: "Não foi possível carregar as mensagens. Tente novamente.", loading: "Carregando…", readError: "Não foi possível marcar como lida. Tente novamente." },
      en: { title: "Inbox", unread: "Unread", read: "Read", markRead: "Mark as read", offer: "Offer", expires: "Expires", expired: "Expired", empty: "No messages available.", error: "Could not load messages. Please try again.", loading: "Loading…", readError: "Could not mark as read. Please try again." },
      "zh-CN": { title: "收件箱", unread: "未读", read: "已读", markRead: "标为已读", offer: "优惠", expires: "过期时间", expired: "已过期", empty: "暂无消息。", error: "无法加载消息，请重试。", loading: "正在加载…", readError: "无法标记为已读，请重试。" },
      es: { title: "Bandeja de entrada", unread: "No leída", read: "Leída", markRead: "Marcar como leída", offer: "Oferta", expires: "Vence", expired: "Vencida", empty: "No hay mensajes disponibles.", error: "No se pudieron cargar los mensajes. Inténtalo de nuevo.", loading: "Cargando…", readError: "No se pudo marcar como leída. Inténtalo de nuevo." },
    }[locale];
    var style = doc.createElement("style");
    style.textContent = ":host{all:initial;display:block;font:14px/1.5 system-ui,sans-serif;color:#17212b}.panel{border:1px solid #d7dee6;border-radius:14px;padding:16px;background:#fff}.head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:8px}.title{font-size:18px;font-weight:700;margin:0}.count{font-size:12px;color:#475569}.item{border-top:1px solid #e8edf2;padding:14px 0}.top{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.name{font-weight:650;margin:0}.badge{border-radius:999px;padding:2px 8px;font-size:11px;background:#edf2f7;color:#334155}.badge.new{background:#e8f4ed;color:#176b43}.badge.offer{background:#fff3d6;color:#805b00}.body{margin:8px 0;color:#334155;white-space:pre-line;overflow-wrap:anywhere}.expires,.empty,.error{font-size:12px;color:#64748b}.expired{color:#a33}.error{color:#b42318}button{margin-top:8px;border:0;border-radius:8px;padding:7px 11px;background:#176b43;color:#fff;font:inherit;font-weight:600;cursor:pointer}button:disabled{opacity:.55;cursor:wait}button:focus-visible{outline:3px solid #1c7ed6;outline-offset:2px}";
    var items = [];
    var tokenSnapshot;
    async function currentRequest() {
      if (generation !== inboxGeneration || host.__crmInboxRequestEpoch !== requestEpoch) return false;
      var activeToken = await token().catch(function () { return null; });
      return generation === inboxGeneration && host.__crmInboxRequestEpoch === requestEpoch && activeToken === tokenSnapshot;
    }
    function paint(errorText) {
      while (shadow.firstChild) shadow.removeChild(shadow.firstChild);
      shadow.appendChild(style);
      var panel = doc.createElement("section"); panel.className = "panel"; panel.setAttribute("aria-label", labels.title);
      var head = doc.createElement("header"); head.className = "head";
      var title = doc.createElement("h2"); title.className = "title"; title.textContent = labels.title; head.appendChild(title);
      var unreadCount = items.filter(function (m) { return !m.isRead && !m.readAt && !(Date.parse(m.expiresAt) <= Date.now()); }).length;
      var count = doc.createElement("span"); count.className = "count"; count.textContent = unreadCount + " · " + labels.unread; head.appendChild(count);
      panel.appendChild(head);
      if (errorText) { var error = doc.createElement("p"); error.className = "error"; error.setAttribute("role", "alert"); error.textContent = errorText; panel.appendChild(error); }
      else if (!items.length) { var empty = doc.createElement("p"); empty.className = "empty"; empty.textContent = labels.empty; panel.appendChild(empty); }
      items.forEach(function (m) {
        var row = doc.createElement("article"); row.className = "item";
        var top = doc.createElement("div"); top.className = "top";
        var h = doc.createElement("h3"); h.className = "name"; h.textContent = m.title || ""; top.appendChild(h);
        var state = doc.createElement("span"); state.className = "badge" + (m.isRead || m.readAt ? "" : " new"); state.textContent = m.isRead || m.readAt ? labels.read : labels.unread; top.appendChild(state);
        if (m.isOffer) { var offer = doc.createElement("span"); offer.className = "badge offer"; offer.textContent = labels.offer; top.appendChild(offer); }
        row.appendChild(top);
        var body = doc.createElement("p"); body.className = "body"; body.textContent = m.body || ""; row.appendChild(body);
        var expiry = doc.createElement("div"); expiry.className = "expires";
        var expiryTime = Date.parse(m.expiresAt);
        var isExpired = Number.isFinite(expiryTime) && expiryTime <= Date.now();
        var expiryText = Number.isFinite(expiryTime) ? new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(expiryTime)) : "—";
        expiry.textContent = labels.expires + ": " + expiryText + (isExpired ? " · " + labels.expired : "");
        if (isExpired) expiry.className += " expired";
        row.appendChild(expiry);
        if (!m.isRead && !m.readAt && !isExpired) {
          var button = doc.createElement("button"); button.type = "button"; button.textContent = labels.markRead;
          button.addEventListener("click", async function () {
            button.disabled = true;
            try {
              if (!(await currentRequest())) return;
              var result = await markInboxReadWithToken(m.id, tokenSnapshot);
              if (!(await currentRequest())) return;
              m.isRead = true; m.readAt = result.readAt || new Date().toISOString();
              paint();
            } catch (_) {
              var err = doc.createElement("p"); err.className = "error"; err.textContent = labels.readError; row.appendChild(err); button.disabled = false;
            }
          });
          row.appendChild(button);
        }
        panel.appendChild(row);
      });
      shadow.appendChild(panel);
    }
    try {
      tokenSnapshot = await token();
      if (!(await currentRequest())) return [];
      paint(labels.loading);
      var response = await api("GET", "/inbox", undefined, true, tokenSnapshot);
      if (!(await currentRequest())) return [];
      items = (response && response.items) || [];
      paint();
      return items;
    } catch (_) {
      if (!(await currentRequest())) return [];
      paint(labels.error);
      return [];
    }
  }

  /** Missões ativas do jogador. Comprovantes de segurança e contato vêm do servidor da casa no token assinado. */
  async function missions() {
    return api("GET", "/missions");
  }

  /** Confirma a leitura da orientação de jogo responsável. */
  async function completeMission(missionId, options) {
    if (!/^[0-9a-f-]{36}$/i.test(String(missionId || ""))) throw new Error("id de missão inválido");
    return api("POST", "/missions/" + encodeURIComponent(missionId) + "/complete", { readConfirmed: !!(options && options.readConfirmed) });
  }

  /** Renderiza o progresso em um container da casa. O Shadow DOM mantém o CSS do site isolado. */
  async function renderMissions(target) {
    var list = await missions();
    var doc = cfg && cfg.env && cfg.env.document;
    if (!target || !doc) return list;
    var mount = typeof target === "string" ? doc.querySelector(target) : target;
    if (!mount || !mount.appendChild) throw new Error("container de missões não encontrado");
    var host = mount.querySelector && mount.querySelector("[data-crm-missions-widget]");
    if (!host) {
      host = doc.createElement("div");
      host.setAttribute("data-crm-missions-widget", "");
      mount.appendChild(host);
    }
    var shadow = host.shadowRoot || (host.attachShadow ? host.attachShadow({ mode: "open" }) : host);
    var lang = String(cfg.lang || (doc.documentElement && doc.documentElement.lang) || "en").toLowerCase();
    var locale = lang.indexOf("zh") === 0 ? "zh-CN" : lang.indexOf("es") === 0 ? "es" : lang.indexOf("pt") === 0 ? "pt-BR" : "en";
    var labels = {
      "pt-BR": { title: "Missões", empty: "Nenhuma missão disponível.", complete: "Concluída", progress: "Em andamento", blocked: "Indisponível", control: "Concluída — grupo de controle, sem bônus", read: "Li a orientação", error: "Não foi possível atualizar. Tente novamente." },
      en: { title: "Missions", empty: "No missions available.", complete: "Completed", progress: "In progress", blocked: "Unavailable", control: "Completed — control group, no bonus", read: "I read the guidance", error: "Could not update. Please try again." },
      "zh-CN": { title: "任务", empty: "暂无可用任务。", complete: "已完成", progress: "进行中", blocked: "不可参与", control: "已完成 — 对照组，不发放彩金", read: "我已阅读指引", error: "无法更新，请重试。" },
      es: { title: "Misiones", empty: "No hay misiones disponibles.", complete: "Completada", progress: "En curso", blocked: "No disponible", control: "Completada — grupo de control, sin bono", read: "Leí la orientación", error: "No se pudo actualizar. Inténtelo de nuevo." },
    }[locale];
    var style = doc.createElement("style");
    style.textContent = ":host{all:initial;display:block;font:14px/1.45 system-ui,sans-serif;color:#17212b}.panel{border:1px solid #d7dee6;border-radius:14px;padding:16px;background:#fff}.title{font-size:18px;font-weight:700;margin:0 0 12px}.item{padding:12px 0;border-top:1px solid #e8edf2}.name{font-weight:650;margin:0 0 4px}.desc{margin:0 0 8px;color:#475569;white-space:pre-line}.state{font-size:12px;color:#475569}.reward{margin-top:6px;font-weight:600;color:#166534}button{margin-top:9px;border:0;border-radius:8px;padding:8px 12px;background:#176b43;color:#fff;font:inherit;font-weight:600;cursor:pointer}button:disabled{opacity:.6;cursor:wait}.error{color:#b42318;font-size:12px}";
    function textOf(map) { return map && (map[locale] || map["pt-BR"] || map.en) || ""; }
    function paint(items) {
      while (shadow.firstChild) shadow.removeChild(shadow.firstChild);
      shadow.appendChild(style);
      var panel = doc.createElement("section"); panel.className = "panel"; panel.setAttribute("aria-label", labels.title);
      var heading = doc.createElement("h2"); heading.className = "title"; heading.textContent = labels.title; panel.appendChild(heading);
      if (!items.length) { var empty = doc.createElement("p"); empty.textContent = labels.empty; panel.appendChild(empty); }
      items.forEach(function (m) {
        var row = doc.createElement("article"); row.className = "item";
        var h = doc.createElement("h3"); h.className = "name"; h.textContent = textOf(m.title); row.appendChild(h);
        var p = doc.createElement("p"); p.className = "desc"; p.textContent = textOf(m.description); row.appendChild(p);
        var state = doc.createElement("div"); state.className = "state";
        state.textContent = m.blocked ? labels.blocked : m.control && m.completed ? labels.control : m.completed ? labels.complete : labels.progress;
        row.appendChild(state);
        if (m.reward) { var reward = doc.createElement("div"); reward.className = "reward"; reward.textContent = [m.reward.value, m.reward.code].filter(Boolean).join(" · "); row.appendChild(reward); }
        if (!m.completed && !m.blocked && !m.control && m.task === "read_rg") {
          var button = doc.createElement("button"); button.type = "button"; button.textContent = labels.read;
          button.addEventListener("click", async function () {
            button.disabled = true;
            try { await completeMission(m.id, { readConfirmed: true }); await renderMissions(target); }
            catch (_) { var err = doc.createElement("div"); err.className = "error"; err.textContent = labels.error; row.appendChild(err); button.disabled = false; }
          });
          row.appendChild(button);
        }
        panel.appendChild(row);
      });
      shadow.appendChild(panel);
    }
    paint(list);
    return list;
  }

  async function gamification() { return api("GET", "/gamification"); }
  async function trackGamificationEvent(event, eventId, value, seconds) {
    if (["loss", "loss_amount", "net_loss"].includes(String(event))) throw new Error("perdas nunca podem gerar pontos ou prêmios");
    return api("POST", "/gamification/events", { event: event, eventId: eventId, value: value === undefined ? 1 : value, seconds: seconds || 0 });
  }
  async function spinRoulette() { return api("POST", "/gamification/roulette/spin", {}); }
  function makeIdempotencyKey() { var c=cfg&&cfg.env&&cfg.env.crypto; if(c&&typeof c.randomUUID==="function")return c.randomUUID();return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g,function(ch){var r=Math.random()*16|0;return(ch==="x"?r:(r&3|8)).toString(16);}); }
  async function buyShopItem(itemId, idempotencyKey) { return api("POST", "/gamification/shop/" + encodeURIComponent(itemId) + "/buy", { idempotencyKey: idempotencyKey || makeIdempotencyKey() }); }
  async function renderGamification(target) {
    var items = await gamification(); var c = need(); var doc = c.env && c.env.document;
    if (!target || !doc) return items;
    var mount = typeof target === "string" ? doc.querySelector(target) : target;
    if (!mount || !mount.appendChild) throw new Error("container de gamificação não encontrado");
    var host = mount.querySelector && mount.querySelector("[data-crm-gamification-widget]");
    if (!host) { host = doc.createElement("div"); host.setAttribute("data-crm-gamification-widget", ""); mount.appendChild(host); }
    var shadow = host.shadowRoot || (host.attachShadow ? host.attachShadow({ mode: "open" }) : host);
    var lang=String(c.lang||(doc.documentElement&&doc.documentElement.lang)||"en").toLowerCase();
    var locale=lang.indexOf("zh")===0?"zh-CN":lang.indexOf("es")===0?"es":lang.indexOf("pt")===0?"pt-BR":"en";
    var labels={
      "pt-BR":{title:"Gamificação",challenge:"Desafios",levels:"Níveis",coins:"Moedas",shop:"Loja",tournament:"Ranking",roulette:"Roleta",spin:"Girar",buy:"Resgatar",progress:"Progresso",blocked:"Indisponível",responsible:"As atividades respeitam seus limites. Faça pausas; pontos não dependem de perdas.",empty:"Nenhuma atividade disponível.",error:"Não foi possível concluir. Tente novamente."},
      en:{title:"Gamification",challenge:"Challenges",levels:"Levels",coins:"Coins",shop:"Shop",tournament:"Ranking",roulette:"Roulette",spin:"Spin",buy:"Redeem",progress:"Progress",blocked:"Unavailable",responsible:"Activities respect your limits. Take breaks; points never depend on losses.",empty:"No activities available.",error:"Could not complete. Please try again."},
      "zh-CN":{title:"游戏化",challenge:"挑战",levels:"等级",coins:"金币",shop:"商店",tournament:"排行榜",roulette:"转盘",spin:"开始",buy:"兑换",progress:"进度",blocked:"暂不可用",responsible:"活动遵守您的限额。请适时休息；积分绝不取决于损失。",empty:"暂无可用活动。",error:"操作失败，请重试。"},
      es:{title:"Gamificación",challenge:"Desafíos",levels:"Niveles",coins:"Monedas",shop:"Tienda",tournament:"Clasificación",roulette:"Ruleta",spin:"Girar",buy:"Canjear",progress:"Progreso",blocked:"No disponible",responsible:"Las actividades respetan tus límites. Haz pausas; los puntos nunca dependen de pérdidas.",empty:"No hay actividades disponibles.",error:"No se pudo completar. Inténtalo de nuevo."}
    }[locale];
    function textOf(map){return map&&(map[locale]||map["pt-BR"]||map.en)||"";}
    var style=doc.createElement("style");style.textContent=":host{all:initial;display:block;font:14px/1.45 system-ui,sans-serif;color:#17212b}.panel{border:1px solid #d7dee6;border-radius:14px;padding:16px;background:#fff}.title{font-size:18px;font-weight:700;margin:0 0 12px}.card{border-top:1px solid #e8edf2;padding:12px 0}.row{display:flex;justify-content:space-between;gap:12px}.muted{color:#475569;font-size:12px}.safe{border-radius:8px;background:#eff8f2;color:#176b43;padding:9px;font-size:12px;margin:8px 0}button{border:0;border-radius:8px;padding:7px 11px;background:#176b43;color:#fff;font:inherit;font-weight:600;cursor:pointer}button:disabled{opacity:.5}.err{color:#b42318;font-size:12px}";
    function paint(){while(shadow.firstChild)shadow.removeChild(shadow.firstChild);shadow.appendChild(style);var panel=doc.createElement("section");panel.className="panel";var h=doc.createElement("h2");h.className="title";h.textContent=labels.title;panel.appendChild(h);var safe=doc.createElement("p");safe.className="safe";safe.textContent=labels.responsible;panel.appendChild(safe);
      if(!items.length){var empty=doc.createElement("p");empty.textContent=labels.empty;panel.appendChild(empty);}
      items.forEach(function(m){var row=doc.createElement("article");row.className="card";var title=doc.createElement("h3");title.textContent=textOf(m.title)||labels[m.kind]||m.kind;row.appendChild(title);var meta=doc.createElement("div");meta.className="muted";meta.textContent=labels[m.kind]||m.kind;if(!m.eligible)meta.textContent+=" · "+labels.blocked;row.appendChild(meta);
        if(m.kind==="challenge"){var p=doc.createElement("p");p.textContent=labels.progress+": "+m.progress+" / "+Number(m.config.target||1);row.appendChild(p);}
        if(m.kind==="levels"){var level=m.currentLevel;if(level){var p2=doc.createElement("p");p2.textContent=textOf(level.name)||textOf(level.title);row.appendChild(p2);}var pts=doc.createElement("p");pts.textContent=labels.progress+": "+Number(m.score||0);row.appendChild(pts);}
        if(m.kind==="coins"||m.kind==="shop"){var bal=doc.createElement("p");bal.textContent=labels.coins+": "+Number(m.balance||0);row.appendChild(bal);}
        if(m.kind==="tournament"){(m.ranking||[]).slice(0,5).forEach(function(x){var r=doc.createElement("div");r.className="row muted";var a=doc.createElement("span");a.textContent="#"+x.rank+" "+x.player;var b=doc.createElement("span");b.textContent=String(x.score);r.appendChild(a);r.appendChild(b);row.appendChild(r);});}
        if(m.kind==="shop"){(m.config.items||[]).forEach(function(item){var r=doc.createElement("div");r.className="row";var nm=doc.createElement("span");nm.textContent=textOf(item.title)+" · "+item.costCoins;var btn=doc.createElement("button");btn.textContent=labels.buy;btn.disabled=!m.eligible;btn.addEventListener("click",async function(){btn.disabled=true;try{await buyShopItem(item.id);items=await gamification();paint();}catch(_){var e=doc.createElement("div");e.className="err";e.textContent=labels.error;row.appendChild(e);btn.disabled=false;}});r.appendChild(nm);r.appendChild(btn);row.appendChild(r);});}
        if(m.kind==="roulette"){(m.probability||[]).forEach(function(p){var odds=doc.createElement("div");odds.className="row muted";var nm=doc.createElement("span");var prize=(m.config.prizes||[]).find(function(x){return x.id===p.id;});nm.textContent=textOf(prize&&prize.title)||p.id;var pct=doc.createElement("span");pct.textContent=(Number(p.probability||0)*100).toFixed(1)+"%";odds.appendChild(nm);odds.appendChild(pct);row.appendChild(odds);});var btn2=doc.createElement("button");btn2.textContent=labels.spin;btn2.disabled=!m.eligible;btn2.addEventListener("click",async function(){btn2.disabled=true;try{var result=await spinRoulette();var rr=doc.createElement("p");rr.textContent=result.prize?textOf(result.prize.title):labels.blocked;row.appendChild(rr);items=await gamification();}catch(_){var e=doc.createElement("div");e.className="err";e.textContent=labels.error;row.appendChild(e);btn2.disabled=false;}});row.appendChild(btn2);}
        panel.appendChild(row);});shadow.appendChild(panel);}
    paint();return items;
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
    getInbox: inbox,
    inbox: inbox,
    markInboxRead: markInboxRead,
    renderInbox: renderInbox,
    missions: missions,
    completeMission: completeMission,
    renderMissions: renderMissions,
    gamification: gamification,
    trackGamificationEvent: trackGamificationEvent,
    spinRoulette: spinRoulette,
    buyShopItem: buyShopItem,
    renderGamification: renderGamification,
    _internal: { urlBase64ToUint8Array: urlBase64ToUint8Array },
  };
  root.CrmSite = CrmSite;
  if (typeof module === "object" && module.exports) module.exports = CrmSite;
})(typeof globalThis !== "undefined" ? globalThis : typeof self !== "undefined" ? self : this);
