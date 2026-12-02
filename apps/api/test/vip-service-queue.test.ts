import assert from "node:assert/strict";
import { test } from "node:test";
import { ago, api, login, ownerQuery, sendEvents, setup, uid } from "./helpers.js";

test("fila VIP: prazos por nível, situação e espera, atendimento humano e isolamento", async (t) => {
  const ctx = await setup();
  t.after(() => ctx.close());
  const brand = ctx.a.brands[0]!;
  const playerA = uid("vip-open");
  const playerB = uid("vip-risk");
  for (const playerId of [playerA, playerB]) await sendEvents(ctx.url, brand, { event_id: uid(), player_id: playerId, occurred_at: ago(60), type: "cadastro", marketing_consent: { whatsapp: true } });
  const [a] = await ownerQuery(ctx.a.tenantId, `select id, external_id from players where external_id = $1`, [playerA]);
  const [b] = await ownerQuery(ctx.a.tenantId, `select id, external_id from players where external_id = $1`, [playerB]);
  await sendEvents(ctx.url, brand, { event_id: uid(), player_id: playerA, occurred_at: ago(90), type: "deposito_iniciado", transaction_id: "vip-deposit", amount: "10", currency: brand.currency });
  await sendEvents(ctx.url, brand, { event_id: uid(), player_id: playerB, occurred_at: ago(90), type: "saque_solicitado", transaction_id: "vip-withdrawal", amount: "10", currency: brand.currency });
  await ownerQuery(ctx.a.tenantId, `update players set value_tier='ouro', revenue_at_risk_base=900000 where id=$1`, [a.id]);
  await ownerQuery(ctx.a.tenantId, `update players set value_tier='diamante', self_excluded=true, rg_level=3, revenue_at_risk_base=0 where id=$1`, [b.id]);

  const owner = ctx.a.users.find((u) => u.role === "owner")!;
  const cookie = await login(ctx.url, owner.email, owner.password);
  const settings = await api(ctx.url, cookie, `/money/vip-service-queue/${brand.id}/settings`);
  assert.deepEqual(settings.body, { ouro: 1, diamante: 1 });
  const updateSla = await api(ctx.url, cookie, `/money/vip-service-queue/${brand.id}/settings`, { method: "PATCH", body: JSON.stringify({ ouro: 2, diamante: 3 }) });
  assert.equal(updateSla.status, 200, JSON.stringify(updateSla.body));

  const ticket = await api(ctx.url, cookie, "/money/vip-service-queue", { method: "POST", body: JSON.stringify({ brandId: brand.id, playerId: a.id, title: "Dúvida sobre pagamento" }) });
  assert.equal(ticket.status, 201, JSON.stringify(ticket.body));
  const list = await api(ctx.url, cookie, `/money/vip-service-queue?brandId=${brand.id}`);
  assert.equal(list.status, 200, JSON.stringify(list.body));
  assert.equal(list.body.items.length, 3); // 1 atendimento + 2 pagamentos pendentes
  assert.equal(list.body.items[0].playerId, b.id, "situação de autoexclusão vem antes; valor de perda não é consultado");
  const payment = list.body.items.find((x: any) => x.playerId === a.id && x.kind === "payment");
  assert.ok(payment);
  assert.equal(Math.round((new Date(payment.dueAt).getTime() - new Date(payment.createdAt).getTime()) / 3_600_000), 2);
  assert.equal(payment.whatsappConsent, true);
  assert.equal(payment.offerBlockedByResponsibleGaming, false);
  const risk = list.body.items.find((x: any) => x.playerId === b.id);
  assert.equal(risk.offerBlockedByResponsibleGaming, true);
  assert.equal(Math.round((new Date(risk.dueAt).getTime() - new Date(risk.createdAt).getTime()) / 3_600_000), 3);
  const foreign = await api(ctx.url, cookie, `/money/vip-service-queue?brandId=${ctx.b.brands[0]!.id}`);
  assert.equal(foreign.status, 200);
  assert.deepEqual(foreign.body.items, []);

  const item = list.body.items.find((x: any) => x.id === ticket.body.id);
  const resolve = await api(ctx.url, cookie, `/money/vip-service-queue/${item.id}`, { method: "PATCH", body: JSON.stringify({ status: "resolved", resolution: "Orientação registrada" }) });
  assert.equal(resolve.status, 200, JSON.stringify(resolve.body));
  const open = await api(ctx.url, cookie, `/money/vip-service-queue?brandId=${brand.id}`);
  assert.equal(open.body.items.some((x: any) => x.id === item.id), false);
});

test("oferta da fila VIP exige aprovação auditada e revalida jogo responsável", async (t) => {
  const ctx = await setup();
  t.after(async () => {
    const { configureClockForTests } = await import("../src/common/clock.js");
    configureClockForTests({ demo: false, speed: 1, originMs: Date.now() });
    await ctx.close();
  });
  const brand = ctx.a.brands[0]!;
  const externalId = uid("vip-offer");
  await sendEvents(ctx.url, brand, { event_id: uid(), player_id: externalId, occurred_at: ago(10), type: "cadastro", phone: "+5511991234567", email: `${externalId}@mail.test`, country: "BR", marketing_consent: { whatsapp: true, email: true } });
  const [player] = await ownerQuery(ctx.a.tenantId, `select id from players where external_id = $1`, [externalId]);
  await ownerQuery(ctx.a.tenantId, `update players set value_tier='ouro' where id=$1`, [player.id]);

  const owner = ctx.a.users.find((u) => u.role === "owner")!;
  const cookie = await login(ctx.url, owner.email, owner.password);
  await ownerQuery(ctx.a.tenantId, `insert into ai_settings (tenant_id, autonomy) values ($1, 'sugerir') on conflict (tenant_id) do update set autonomy='sugerir'`, [ctx.a.tenantId]);
  const item = await api(ctx.url, cookie, "/money/vip-service-queue", {
    method: "POST", body: JSON.stringify({ brandId: brand.id, playerId: player.id, title: "Atendimento VIP" }),
  });
  assert.equal(item.status, 201, JSON.stringify(item.body));
  const blockedOffer=()=>api(ctx.url,cookie,`/money/vip-service-queue/${item.body.id}/offer`,{
    method:"POST",body:JSON.stringify({channel:"whatsapp",text:"Olá, temos uma atualização da sua conta.",title:"Oferta VIP"}),
  });
  await ownerQuery(ctx.a.tenantId,`update players set self_excluded_until=now()+interval '1 hour' where id=$1`,[player.id]);
  assert.equal((await blockedOffer()).status,409,"autoexclusão temporária bloqueia a proposta");
  await ownerQuery(ctx.a.tenantId,`update players set self_excluded_until=null,responsible_pause_active=true where id=$1`,[player.id]);
  assert.equal((await blockedOffer()).status,409,"pausa responsável bloqueia a proposta");
  await ownerQuery(ctx.a.tenantId,`update players set responsible_pause_active=false,risk_score=80 where id=$1`,[player.id]);
  assert.equal((await blockedOffer()).status,409,"risco atual bloqueia a proposta");
  await ownerQuery(ctx.a.tenantId,`update players set risk_score=0,self_excluded_until=null where id=$1`,[player.id]);
  const proposal = await api(ctx.url, cookie, `/money/vip-service-queue/${item.body.id}/offer`, {
    method: "POST", body: JSON.stringify({ channel: "whatsapp", text: "Olá, temos uma atualização da sua conta.", title: "Oferta VIP" }),
  });
  assert.equal(proposal.status, 201, JSON.stringify(proposal.body));
  assert.equal(proposal.body.status, "sugerida");
  assert.equal((await ownerQuery(ctx.a.tenantId, `select status from ai_actions where id=$1`, [proposal.body.id]))[0].status, "sugerida");

  // Consentimento revogado depois da proposta é conferido de novo durante a aprovação.
  await ownerQuery(ctx.a.tenantId, `update players set marketing_consent=jsonb_set(marketing_consent, '{whatsapp}', 'false'::jsonb) where id=$1`, [player.id]);
  const consentApproval = await api(ctx.url, cookie, `/ai/actions/${proposal.body.id}/approve`, { method: "POST", body: "{}" });
  assert.equal(consentApproval.status, 200, JSON.stringify(consentApproval.body));
  assert.equal(consentApproval.body.status, "bloqueada");
  assert.equal(consentApproval.body.result.reason, "opt_out");

  // Mesmo em modo somente sugestão, ação VIP pode receber aprovação humana, mas RG nível 2 bloqueia o envio.
  await ownerQuery(ctx.a.tenantId, `update players set marketing_consent=jsonb_set(marketing_consent, '{whatsapp}', 'true'::jsonb) where id=$1`, [player.id]);
  const secondProposal = await api(ctx.url, cookie, `/money/vip-service-queue/${item.body.id}/offer`, {
    method: "POST", body: JSON.stringify({ channel: "whatsapp", text: "Olá, temos uma atualização da sua conta.", title: "Oferta VIP" }),
  });
  assert.equal(secondProposal.status, 201, JSON.stringify(secondProposal.body));
  await ownerQuery(ctx.a.tenantId, `update players set rg_level=2 where id=$1`, [player.id]);
  const approval = await api(ctx.url, cookie, `/ai/actions/${secondProposal.body.id}/approve`, { method: "POST", body: "{}" });
  assert.equal(approval.status, 200, JSON.stringify(approval.body));
  assert.equal(approval.body.status, "bloqueada");
  assert.equal(approval.body.result.reason, "jogo_responsavel");
  assert.equal((await ownerQuery(ctx.a.tenantId, `select status, result->>'reason' as reason from ai_actions where id=$1`, [secondProposal.body.id]))[0].reason, "jogo_responsavel");

  await ownerQuery(ctx.a.tenantId, `update players set rg_level=0, rg_hold_until=null,self_excluded_until=null where id=$1`, [player.id]);
  const thirdProposal = await api(ctx.url, cookie, `/money/vip-service-queue/${item.body.id}/offer`, {
    method: "POST", body: JSON.stringify({ channel: "whatsapp", text: "Olá, temos uma atualização da sua conta.", title: "Oferta VIP" }),
  });
  assert.equal(thirdProposal.status, 201, JSON.stringify(thirdProposal.body));
  await ownerQuery(ctx.a.tenantId, `update players set rg_hold_until=now() + interval '1 hour' where id=$1`, [player.id]);
  const holdApproval = await api(ctx.url, cookie, `/ai/actions/${thirdProposal.body.id}/approve`, { method: "POST", body: "{}" });
  assert.equal(holdApproval.status, 200, JSON.stringify(holdApproval.body));
  assert.equal(holdApproval.body.status, "bloqueada");
  assert.equal(holdApproval.body.result.reason, "jogo_responsavel");

  // WhatsApp também revalida RG no despacho assíncrono, após uma aprovação válida.
  const { configureClockForTests } = await import("../src/common/clock.js");
  const noon = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate(), 15, 0, 0));
  configureClockForTests({ demo: true, speed: 0, originMs: noon.getTime() });
  await ownerQuery(ctx.a.tenantId, `update players set rg_level=0, rg_hold_until=null where id=$1`, [player.id]);
  const waProposal = await api(ctx.url, cookie, `/money/vip-service-queue/${item.body.id}/offer`, {
    method: "POST", body: JSON.stringify({ channel: "whatsapp", text: "Olá, temos uma atualização da sua conta.", title: "Oferta VIP" }),
  });
  assert.equal(waProposal.status, 201, JSON.stringify(waProposal.body));
  const waApproval = await api(ctx.url, cookie, `/ai/actions/${waProposal.body.id}/approve`, { method: "POST", body: "{}" });
  assert.equal(waApproval.status, 200, JSON.stringify(waApproval.body));
  assert.equal(waApproval.body.status, "executada");
  await ownerQuery(ctx.a.tenantId, `update players set self_excluded_until=$2 where id=$1`, [player.id, new Date(noon.getTime() + 60 * 60_000)]);
  const { OutboundService } = await import("../src/automation/outbound.service.js");
  const waDispatch = await ctx.app.get(OutboundService).dispatchDue(ctx.a.tenantId, noon);
  assert.equal(waDispatch.suppressed, 1);
  const [waRiskSuppression] = await ownerQuery(ctx.a.tenantId, `select count(*)::int as n from outbound_messages where source_id=$1 and status='suprimida' and suppression_reason='autoexcluido'`, [item.body.id]);
  assert.equal(waRiskSuppression.n, 1, "o despacho deve registrar a supressão da autoexclusão temporária");

  // O RG volta a ser conferido no despacho assíncrono, após a aprovação.
  const emailConfig = await api(ctx.url, cookie, `/brands/${brand.id}/channels/email`, {
    method: "PUT", body: JSON.stringify({ enabled: true, mode: "brand", host: "smtp.casa.example", port: 587, user: "u", password: "test-secret", fromEmail: "contato@casa.example" }),
  });
  assert.equal(emailConfig.status, 200, JSON.stringify(emailConfig.body));
  await ownerQuery(ctx.a.tenantId, `update players set rg_level=0, rg_hold_until=null,self_excluded_until=null where id=$1`, [player.id]);
  const emailProposal = await api(ctx.url, cookie, `/money/vip-service-queue/${item.body.id}/offer`, {
    method: "POST", body: JSON.stringify({ channel: "email", text: "Olá, temos uma atualização da sua conta.", title: "Oferta VIP" }),
  });
  assert.equal(emailProposal.status, 201, JSON.stringify(emailProposal.body));
  const emailApproval = await api(ctx.url, cookie, `/ai/actions/${emailProposal.body.id}/approve`, { method: "POST", body: "{}" });
  assert.equal(emailApproval.status, 200, JSON.stringify(emailApproval.body));
  assert.equal(emailApproval.body.status, "executada");
  const { ChannelsService } = await import("../src/channels/channels.service.js");
  await ownerQuery(ctx.a.tenantId, `update channel_messages set scheduled_for=$2 where source_id=$1`, [item.body.id, noon]);
  await ownerQuery(ctx.a.tenantId, `update players set responsible_pause_active=true where id=$1`, [player.id]);
  const dispatch = await ctx.app.get(ChannelsService).dispatchDue(ctx.a.tenantId, noon);
  assert.equal(dispatch.suppressed, 1);
  const [message] = await ownerQuery(ctx.a.tenantId, `select status, suppression_reason from channel_messages where source_id=$1`, [item.body.id]);
  assert.deepEqual([message.status, message.suppression_reason], ["suprimida", "trava_de_risco"]);
  assert.equal((await ownerQuery(ctx.a.tenantId, `select count(*)::int as n from outbound_messages where player_id=$1 and status in ('na_fila','despachada','enviada','entregue','lida')`, [player.id]))[0].n, 0);
  configureClockForTests({ demo: false, speed: 1, originMs: Date.now() });
});
