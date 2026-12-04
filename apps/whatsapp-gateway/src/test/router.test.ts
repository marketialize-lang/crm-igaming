import { test } from "node:test";
import assert from "node:assert/strict";
import type { Provider } from "../providers/types.js";
import { route } from "../router.js";
import { account, request } from "./helpers.js";

const qr: Provider = {
  kind: "plugin:whatsapp-qr",
  supportsTemplates: false,
  requiresRiskAcceptance: false,
  connect: async () => {},
  disconnect: async () => {},
  send: async () => ({ providerMessageId: "qr-message" }),
  close: async () => {},
};

test("QR blocks campaigns and automations while keeping player-started service replies", () => {
  const qrAccount = account({ id: "qr", provider: "plugin:whatsapp-qr", simulated: undefined });
  const candidates = [{ account: qrAccount, status: "connected" as const, sentToday: 0 }];
  const providers = new Map([[qr.kind, qr]]);

  for (const req of [request({ campaignId: "campaign-1" }), request({ journeyRunId: "journey-1" }), request()]) {
    const result = route(req, candidates, providers, null);
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.reason, "account_unavailable");
      assert.match(result.detail, /QR restrito/);
    }
  }

  const reply = route(request({ category: "service" }), candidates, providers, null);
  assert.deepEqual(reply, { ok: true, ordered: [qrAccount], pinned: false });
});
