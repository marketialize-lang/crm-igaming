/*!
 * CRM site SDK — service worker. Publique em /crm-sw.js (na RAIZ do site: o escopo precisa cobrir todas as paginas).
 * O CrmSite.init registra com ?api=<apiUrl>, que e de onde o worker le o endereco da API para registrar "exibida" e "clicada".
 */
/* eslint-env serviceworker */
var API = "";
try { API = new URL(self.location.href).searchParams.get("api") || ""; } catch (e) { /* sem api */ }

function track(token, event) {
  if (!API || !token) return Promise.resolve();
  return fetch(API + "/public/site/track", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: token, event: event }), keepalive: true,
  }).catch(function () {});
}

self.addEventListener("install", function () { self.skipWaiting(); });
self.addEventListener("activate", function (e) { e.waitUntil(self.clients.claim()); });

self.addEventListener("push", function (event) {
  var d = {};
  try { d = event.data ? event.data.json() : {}; } catch (e) { d = { title: "", body: event.data ? event.data.text() : "" }; }
  var opts = { body: d.body || "", icon: d.icon || undefined, tag: d.id, data: { url: d.url || "/", evt: d.evt, id: d.id }, lang: d.lang || undefined };
  event.waitUntil(Promise.all([self.registration.showNotification(d.title || self.location.hostname, opts), track(d.evt, "shown")]));
});

self.addEventListener("notificationclick", function (event) {
  event.notification.close();
  var data = event.notification.data || {};
  // O link ja e o link rastreado do CRM (/r/<codigo>): o clique tambem e registrado la; o "clicked" abaixo cobre mensagens sem link.
  var url = new URL(data.url || "/", self.location.origin).href;
  event.waitUntil(
    Promise.all([
      track(data.evt, "clicked"),
      self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
        for (var i = 0; i < list.length; i++) {
          if ("focus" in list[i] && list[i].url.indexOf(self.location.origin) === 0) { list[i].navigate(url); return list[i].focus(); }
        }
        return self.clients.openWindow(url);
      }),
    ]),
  );
});
