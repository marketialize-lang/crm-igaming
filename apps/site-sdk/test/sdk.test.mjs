import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import { signPlayerToken } from "../server/sign-token.mjs";
import "../src/crm-site.js";

const CrmSite = globalThis.CrmSite;

test("token do jogador: mesmo formato que a API do CRM valida", () => {
  const t = signPlayerToken({ secret: "seg", publicKey: "pk", playerId: "j-1", ttlSeconds: 600 });
  const [payload, sig] = t.split(".");
  const d = JSON.parse(Buffer.from(payload, "base64url").toString());
  assert.equal(d.p, "j-1");
  assert.ok(d.e > Date.now() / 1000 && d.e <= Date.now() / 1000 + 601);
  assert.equal(sig, createHmac("sha256", "seg").update(`site-player.v1:pk:${payload}`).digest("base64url"));
});

test("urlBase64ToUint8Array converte a chave VAPID (65 bytes)", () => {
  const key = "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U";
  const u8 = CrmSite._internal.urlBase64ToUint8Array(key);
  assert.equal(u8.length, 65);
  assert.equal(u8[0], 0x04);
});

function fakeApi(routes, calls) {
  return async (url, init) => {
    const path = new URL(url).pathname.replace("/api/v1/public/site", "");
    calls.push({ path, method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : null });
    const r = routes[`${init.method} ${path}`];
    const out = typeof r === "function" ? r() : r;
    return { ok: (out?.status ?? 200) < 400, status: out?.status ?? 200, json: async () => out?.body ?? out };
  };
}

test("init manda a chave publica; pop-up usa o token do jogador, mostra uma vez e marca exibida/clicada", async () => {
  const calls = [];
  const shown = [];
  const fetch = fakeApi({
    "GET /config": { push: { enabled: false }, popup: { enabled: true }, vapidPublicKey: null },
    "GET /popup/next": { message: { id: "m1", title: "Oi", body: "Corpo", url: "https://crm/r/abc", token: "evt.tok", lang: "en" } },
    "POST /track": { ok: true },
  }, calls);
  const r = await CrmSite.init({ apiUrl: "https://crm.test/api/v1/", brandKey: "pk_1", playerToken: "TOKEN", fetch, env: {}, onPopup: (m, h) => { shown.push(m); h.shown(); h.clicked(); } });
  assert.deepEqual(r, { push: false, popup: true });
  await new Promise((res) => setTimeout(res, 20));
  assert.equal(calls[0].path, "/config");
  assert.equal(calls[0].headers["x-brand-key"], "pk_1");
  assert.equal(calls[0].headers.authorization, undefined, "config so precisa da chave publica");
  const next = calls.find((c) => c.path === "/popup/next");
  assert.equal(next.headers.authorization, "Bearer TOKEN");
  assert.equal(shown.length, 1);
  assert.deepEqual(calls.filter((c) => c.path === "/track").map((c) => c.body), [{ token: "evt.tok", event: "shown" }, { token: "evt.tok", event: "clicked" }]);
});

test("requestPush: respeita permissao negada / sem suporte / canal desligado e nunca pede permissao sem suporte", async () => {
  const calls = [];
  const fetch = fakeApi({ "GET /config": { push: { enabled: true }, popup: { enabled: false }, vapidPublicKey: "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U" } }, calls);
  await CrmSite.init({ apiUrl: "https://crm.test/api/v1", brandKey: "pk", playerToken: "T", fetch, env: {} });
  assert.equal(await CrmSite.requestPush(), "unsupported");
  const env = { navigator: { serviceWorker: {} }, PushManager: {}, Notification: { permission: "denied", requestPermission: async () => assert.fail("nao deve pedir") } };
  await CrmSite.init({ apiUrl: "https://crm.test/api/v1", brandKey: "pk", playerToken: "T", fetch, env });
  assert.equal(await CrmSite.requestPush(), "denied");
});

test("requestPush: pede permissao, registra o service worker com ?api= e envia a inscricao (com nova tentativa se o cadastro ainda esta na fila)", async () => {
  const calls = [];
  let tries = 0;
  const fetch = fakeApi({
    "GET /config": { push: { enabled: true }, popup: { enabled: false }, vapidPublicKey: "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U" },
    "POST /push/subscribe": () => (++tries < 2 ? { status: 404, body: { error: { code: "player_not_found", message: "x" } } } : { status: 201, body: { ok: true } }),
  }, calls);
  let registered = "";
  const sub = { endpoint: "https://fcm.googleapis.com/fcm/send/x", toJSON: () => ({ endpoint: "https://fcm.googleapis.com/fcm/send/x", keys: { p256dh: "a", auth: "b" } }) };
  const env = {
    navigator: { userAgent: "UA", language: "pt-BR", serviceWorker: { register: async (u) => { registered = u; return { pushManager: { getSubscription: async () => null, subscribe: async () => sub } }; }, ready: Promise.resolve() } },
    PushManager: {}, Notification: { permission: "default", requestPermission: async () => "granted" },
  };
  const realSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn) => realSetTimeout(fn, 0);
  try {
    await CrmSite.init({ apiUrl: "https://crm.test/api/v1", brandKey: "pk", playerToken: "T", fetch, env });
    assert.equal(await CrmSite.requestPush(), "subscribed");
  } finally {
    globalThis.setTimeout = realSetTimeout;
  }
  assert.equal(registered, "/crm-sw.js?api=" + encodeURIComponent("https://crm.test/api/v1"));
  assert.equal(tries, 2);
  assert.deepEqual(calls.filter((c) => c.path === "/push/subscribe").at(-1).body.subscription.keys, { p256dh: "a", auth: "b" });
});

test("service worker: exibe a notificacao, registra exibida/clicada e abre o link rastreado", async () => {
  const src = await readFile(new URL("../src/crm-sw.js", import.meta.url), "utf8");
  const listeners = {};
  const fetched = [];
  const shownNotifs = [];
  const self = {
    location: { href: "https://casa.example/crm-sw.js?api=https%3A%2F%2Fcrm.test%2Fapi%2Fv1", origin: "https://casa.example", hostname: "casa.example" },
    addEventListener: (n, f) => { listeners[n] = f; },
    registration: { showNotification: async (title, o) => { shownNotifs.push({ title, o }); } },
    clients: { claim: async () => {}, matchAll: async () => [], openWindow: async (u) => { self.opened = u; } },
    skipWaiting() {},
  };
  new Function("self", "fetch", "URL", src)(self, async (u, i) => { fetched.push({ u, body: JSON.parse(i.body) }); }, URL);
  let p;
  listeners.push({ data: { json: () => ({ id: "m1", title: "Oferta", body: "Corpo", url: "https://crm.test/r/abc", evt: "TOK" }) }, waitUntil: (x) => { p = x; } });
  await p;
  assert.equal(shownNotifs[0].title, "Oferta");
  assert.deepEqual(fetched[0], { u: "https://crm.test/api/v1/public/site/track", body: { token: "TOK", event: "shown" } });
  const n = { close() {}, data: shownNotifs[0].o.data };
  listeners.notificationclick({ notification: n, waitUntil: (x) => { p = x; } });
  await p;
  assert.equal(self.opened, "https://crm.test/r/abc");
  assert.deepEqual(fetched[1].body, { token: "TOK", event: "clicked" });
});

test("V11-8: signPlayerToken inclui a versao de revogacao so quando > 0 e o TTL padrao e 24h", async () => {
  const { signPlayerToken } = await import("../server/sign-token.mjs");
  const dec = (t) => JSON.parse(Buffer.from(t.split(".")[0], "base64url").toString());
  const now = Math.floor(Date.now() / 1000);
  const a = dec(signPlayerToken({ secret: "s", publicKey: "pk", playerId: "j" }));
  assert.equal(a.v, undefined);
  assert.ok(a.e - now >= 24 * 3600 - 2 && a.e - now <= 24 * 3600 + 2);
  assert.equal(dec(signPlayerToken({ secret: "s", publicKey: "pk", playerId: "j", version: 3 })).v, 3);
  assert.deepEqual(dec(signPlayerToken({ secret: "s", publicKey: "pk", playerId: "j", missionClaims: ["secure_account", "email_verified", "invalid"] })).m, ["secure_account", "email_verified"]);
});

test("recommendedGames: GET /games/recommended com token e devolve a lista", async () => {
  const calls = [];
  const fetch = fakeApi({
    "GET /config": { push: { enabled: false }, popup: { enabled: false }, vapidPublicKey: null },
    "GET /games/recommended": { games: [{ gameId: "g1", rtp: 96, creatorGame: true, label: "G1 (RTP 96.0%)" }] },
  }, calls);
  await CrmSite.init({ apiUrl: "https://crm.test/api/v1", brandKey: "pk", playerToken: "T", fetch, env: {}, popup: false });
  const g = await CrmSite.recommendedGames(3);
  assert.equal(g.length, 1);
  assert.equal(g[0].creatorGame, true);
});

test("free missions: o SDK lê o progresso e confirma a orientação de jogo responsável", async () => {
  const id = "123e4567-e89b-42d3-a456-426614174000";
  const calls = [];
  const fetch = fakeApi({
    "GET /config": { push: { enabled: false }, popup: { enabled: false }, vapidPublicKey: null },
    "GET /missions": [{ id, task: "read_rg", status: "started" }],
    [`POST /missions/${id}/complete`]: { body: { status: "completed", control: false, granted: true } },
  }, calls);
  await CrmSite.init({ apiUrl: "https://crm.test/api/v1", brandKey: "pk", playerToken: "signed", fetch, env: {}, popup: false });
  assert.deepEqual(await CrmSite.missions(), [{ id, task: "read_rg", status: "started" }]);
  assert.deepEqual(await CrmSite.completeMission(id, { readConfirmed: true }), { status: "completed", control: false, granted: true });
  assert.equal(calls.at(-1).body.readConfirmed, true);
  await assert.rejects(CrmSite.completeMission("bad-id"), /id de missão inválido/);
});

test("gamificação: widgets usam token assinado, eventos idempotentes, roleta e loja", async () => {
  const eventId="123e4567-e89b-42d3-a456-426614174000";const calls=[];
  const snapshot=[{id:"c1",kind:"challenge",title:{"pt-BR":"Sequência"},progress:2,score:2,config:{target:5},eligible:true}];
  const fetch=fakeApi({
    "GET /config":{push:{enabled:false},popup:{enabled:false},vapidPublicKey:null},
    "GET /gamification":snapshot,
    "POST /gamification/events":{accepted:true,granted:2},
    "POST /gamification/roulette/spin":{eligible:true,prize:{id:"p1",coins:10}},
    "POST /gamification/shop/item-1/buy":{eligible:true,balance:5},
  },calls);
  await CrmSite.init({apiUrl:"https://crm.test/api/v1",brandKey:"pk",playerToken:"signed",fetch,env:{},popup:false});
  assert.deepEqual(await CrmSite.gamification(),snapshot);
  assert.deepEqual(await CrmSite.trackGamificationEvent("spin",eventId,1,0),{accepted:true,granted:2});
  assert.deepEqual(await CrmSite.spinRoulette(),{eligible:true,prize:{id:"p1",coins:10}});
  assert.deepEqual(await CrmSite.buyShopItem("item-1"),{eligible:true,balance:5});
  assert.deepEqual(calls.filter(x=>x.path==="/gamification/events")[0].body,{event:"spin",eventId,value:1,seconds:0});
  assert.ok(calls.filter(x=>x.path!=="/config").every(x=>x.headers.authorization==="Bearer signed"));
  const shopCall=calls.find(x=>x.path==="/gamification/shop/item-1/buy");
  assert.match(shopCall.body.idempotencyKey,/^[0-9a-f-]{36}$/i);
  await assert.rejects(CrmSite.trackGamificationEvent("loss",eventId),/perdas nunca/);
});

test("inbox: lista com token, renderiza texto sem HTML, informa expiração e permite marcar como lida", async () => {
  const id = "123e4567-e89b-42d3-a456-426614174000";
  const calls = [];
  const message = {
    id, title: "<script>título</script>", body: "<img src=x onerror=alert(1)>", isOffer: true,
    createdAt: "2026-12-01T10:00:00.000Z", expiresAt: "2027-01-01T10:00:00.000Z", readAt: null, isRead: false,
  };
  const fetch = fakeApi({
    "GET /config": { push: { enabled: false }, popup: { enabled: false }, vapidPublicKey: null },
    "GET /inbox": { items: [message] },
    [`POST /inbox/${id}/read`]: { ok: true, readAt: "2026-12-01T12:00:00.000Z" },
  }, calls);
  function element(tag) {
    const node = {
      tag, children: [], attributes: {}, handlers: {}, parentNode: null,
      appendChild(child) { child.parentNode = this; this.children.push(child); return child; },
      removeChild(child) { this.children = this.children.filter((x) => x !== child); child.parentNode = null; return child; },
      setAttribute(name, value) { this.attributes[name] = value; },
      addEventListener(name, fn) { this.handlers[name] = fn; },
      querySelector(selector) { return this.children.find((x) => x.attributes[selector.slice(1, -1)] !== undefined) ?? null; },
      attachShadow() { this.shadowRoot = element("shadow"); return this.shadowRoot; },
    };
    Object.defineProperty(node, "firstChild", { get() { return this.children[0] ?? null; } });
    return node;
  }
  const mount = element("mount");
  const doc = { documentElement: { lang: "pt-BR" }, querySelector: (selector) => selector === "#inbox" ? mount : null, createElement: element };
  await CrmSite.init({ apiUrl: "https://crm.test/api/v1", brandKey: "pk", playerToken: "signed-player", lang: "pt-BR", popup: false, fetch, env: { document: doc, navigator: { language: "pt-BR" } } });
  assert.deepEqual(await CrmSite.getInbox(), [message]);
  await CrmSite.renderInbox("#inbox");
  const host = mount.children[0];
  const all = (node) => [node, ...(node.children ?? []).flatMap(all)];
  let nodes = all(host.shadowRoot);
  assert.ok(nodes.some((n) => n.textContent === "<script>título</script>"), "untrusted title is assigned as text, not interpreted as markup");
  assert.ok(nodes.some((n) => n.textContent === "<img src=x onerror=alert(1)>"), "untrusted body is assigned as text, not interpreted as markup");
  assert.ok(nodes.some((n) => n.textContent === "Oferta"));
  assert.ok(nodes.some((n) => typeof n.textContent === "string" && n.textContent.startsWith("Expira em:")));
  const markRead = nodes.find((n) => n.tag === "button" && n.textContent === "Marcar como lida");
  assert.ok(markRead);
  await markRead.handlers.click();
  nodes = all(host.shadowRoot);
  assert.ok(nodes.some((n) => n.textContent === "Lida"));
  assert.equal(nodes.some((n) => n.textContent === "Marcar como lida"), false);
  assert.deepEqual(calls.filter((c) => c.path === "/inbox").map((c) => c.headers.authorization), ["Bearer signed-player", "Bearer signed-player"]);
  assert.equal(calls.at(-1).method, "POST");
  assert.equal(calls.at(-1).path, `/inbox/${id}/read`);
  assert.equal(calls.at(-1).body && Object.keys(calls.at(-1).body).length, 0);
});

test("inbox descarta GET e erro atrasados quando troca a conta ou faz logout", async () => {
  const calls = [];
  let resolveAccountA;
  let rejectAfterLogout;
  let signalAccountA;
  let signalAfterLogout;
  const accountAStarted = new Promise((resolve) => { signalAccountA = resolve; });
  const afterLogoutStarted = new Promise((resolve) => { signalAfterLogout = resolve; });
  let inboxGets = 0;
  const response = (body) => ({ ok: true, status: 200, json: async () => body });
  const fetch = async (url, init) => {
    const path = new URL(url).pathname.replace("/api/v1/public/site", "");
    calls.push({ path, method: init.method, headers: init.headers });
    if (path === "/config") return response({ push: { enabled: false }, popup: { enabled: false }, vapidPublicKey: null });
    if (path === "/inbox") {
      inboxGets++;
      if (inboxGets === 1) {
        signalAccountA();
        return new Promise((resolve) => { resolveAccountA = () => resolve(response({ items: [{ id: "a", title: "Account A private message", body: "A", isRead: true, readAt: "2026-01-01", isOffer: false, expiresAt: "2027-01-01" }] })); });
      }
      if (inboxGets === 2) return response({ items: [{ id: "b", title: "Account B private message", body: "B", isRead: true, readAt: "2026-01-01", isOffer: false, expiresAt: "2027-01-01" }] });
      signalAfterLogout();
      return new Promise((_, reject) => { rejectAfterLogout = () => reject(new Error("stale request failed")); });
    }
    throw new Error(`unexpected route ${init.method} ${path}`);
  };
  function element(tag) {
    const node = {
      tag, children: [], attributes: {}, handlers: {}, parentNode: null,
      appendChild(child) { child.parentNode = this; this.children.push(child); return child; },
      removeChild(child) { this.children = this.children.filter((x) => x !== child); child.parentNode = null; return child; },
      setAttribute(name, value) { this.attributes[name] = value; },
      addEventListener(name, fn) { this.handlers[name] = fn; },
      querySelector(selector) { return this.children.find((x) => x.attributes[selector.slice(1, -1)] !== undefined) ?? null; },
      attachShadow() { this.shadowRoot = element("shadow"); return this.shadowRoot; },
    };
    Object.defineProperty(node, "firstChild", { get() { return this.children[0] ?? null; } });
    return node;
  }
  const mount = element("mount");
  const doc = { documentElement: { lang: "en" }, querySelector: (selector) => selector === "#inbox" ? mount : null, createElement: element };
  await CrmSite.init({ apiUrl: "https://crm.test/api/v1", brandKey: "pk", playerToken: "token-A", lang: "en", popup: false, fetch, env: { document: doc, navigator: { language: "en" } } });
  const staleA = CrmSite.renderInbox("#inbox");
  await accountAStarted;
  CrmSite.setPlayerToken("token-B");
  const freshB = await CrmSite.renderInbox("#inbox");
  assert.equal(freshB[0].title, "Account B private message");
  resolveAccountA();
  assert.deepEqual(await staleA, [], "stale account response is discarded");
  const all = (node) => [node, ...(node.children ?? []).flatMap(all)];
  let nodes = all(mount.children[0].shadowRoot);
  assert.ok(nodes.some((n) => n.textContent === "Account B private message"));
  assert.equal(nodes.some((n) => n.textContent === "Account A private message"), false);

  const staleOnLogout = CrmSite.renderInbox("#inbox");
  await afterLogoutStarted;
  CrmSite.setPlayerToken(null);
  nodes = all(mount.children[0].shadowRoot);
  assert.equal(mount.children[0].shadowRoot.children.length, 0, "logout clears content already rendered");
  rejectAfterLogout();
  assert.deepEqual(await staleOnLogout, [], "stale request failure is also discarded");
  nodes = all(mount.children[0].shadowRoot);
  assert.equal(mount.children[0].shadowRoot.children.length, 0, "a stale error does not render into the logged-out page");
  assert.deepEqual(calls.filter((c) => c.path === "/inbox").map((c) => c.headers.authorization), ["Bearer token-A", "Bearer token-B", "Bearer token-B"]);
});
