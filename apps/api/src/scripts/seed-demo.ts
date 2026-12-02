/**
 * Conteudo de demonstracao das Fases 2 e 3 na 1a casa do tenant (Casa Colômbia): numero de WhatsApp simulado, modelos, bonus,
 * reguas ativas, campanha concluida com grupo de controle, equipes com atendentes, influenciadores (mesmos ref_id do simulador),
 * acordos fixo/CPA e Pixel em modo simulado. Roda dentro da transacao do seed (tenant ja definido).
 */
import type pg from "pg";
import { randomBytes } from "node:crypto";
import { CryptoService } from "../common/crypto.service.js";
import { hashPassword } from "../auth/auth.service.js";
import { JOURNEY_LIBRARY } from "../automation/journey-library.js";

/** ref_id usados pelo simulador (apps/simulator/src/generator.ts): INF-0001..INF-0004 (+ INF-0666, o de fraude, fica sem cadastro de proposito). */
export const SIM_INFLUENCERS = [
  { refId: "INF-0001", name: "Rei do Green", deal: { fixo: { valor: "1500", periodicidade: "mes" } } },
  { refId: "INF-0002", name: "Lucky Lily", deal: { cpa: { valor: "40", minDepositosValor: "30", carenciaDias: 0 } } },
  { refId: "INF-0003", name: "Mestre das Odds", deal: { fixo: { valor: "800", periodicidade: "mes" }, cpa: { valor: "25", minDepositosValor: "20", carenciaDias: 0 } } },
  { refId: "INF-0004", name: "Dragon Bet TV", deal: { cpa: { valor: "35", minDepositosValor: "30", carenciaDias: 7 } } },
] as const;

const DEMO_PLAYER_NAMES = [
  "Sofía García", "Valentina Rodríguez", "Isabella Martínez", "Camila López", "Mariana González",
  "Luciana Hernández", "Daniel Pérez", "Samuel Sánchez", "Mateo Ramírez", "Sebastián Torres",
  "Nicolás Díaz", "Andrés Moreno", "Laura Castro", "Gabriela Vargas", "Manuela Rojas",
  "Tomás Jiménez", "Paula Ortiz", "Alejandro Ruiz", "Daniela Muñoz", "Juan Esteban Herrera",
];

export interface DemoSummary {
  waAccounts: number; templates: number; bonuses: number; journeys: number; campaigns: number; teams: number; agents: number; influencers: number; pixel: boolean;
}

export async function seedDemoContent(
  c: pg.Client,
  ctx: { tenantId: string; brandId: string; ownerId: string; agentId: string; emailDomain: string; locale: "pt-BR" | "en" | "zh-CN" | "es"; crypto: CryptoService },
): Promise<{ summary: DemoSummary; extraUsers: { email: string; password: string; role: string }[] }> {
  const { tenantId, brandId, ownerId, agentId, emailDomain, locale, crypto } = ctx;
  const q = async (text: string, params: unknown[] = []) => (await c.query(text, params)).rows;

  // --- atendentes extras e equipes
  const extra: { email: string; password: string; role: string; id: string }[] = [];
  for (const [name, email] of [["Atendente Conversao 2", `agente2@${emailDomain}`], ["Atendente Manutencao", `agente3@${emailDomain}`]] as const) {
    await c.query(`delete from users where lower(email) = lower($1)`, [email]);
    const password = randomBytes(9).toString("base64url");
    const r = await q(`insert into users (tenant_id, name, email, password_hash, role, brand_ids, locale) values ($1,$2,$3,$4,'agent',null,$5) returning id`, [tenantId, name, email, await hashPassword(password), locale]);
    extra.push({ email, password, role: "agent", id: r[0].id });
  }
  const teamIds: string[] = [];
  for (const [name, kind, members] of [
    ["Conversao", "conversao", [agentId, extra[0]!.id]],
    ["Manutencao", "manutencao", [extra[1]!.id]],
  ] as const) {
    // regra de 提成 (comissao da equipe): 2% dos depositos atribuidos na conversao, 1% na manutencao
    const t = await q(`insert into teams (tenant_id, name, kind, brand_ids, commission_rule) values ($1,$2,$3,null,$4::jsonb) returning id`, [tenantId, name, kind, JSON.stringify({ tipo: "pct_depositos", pct: kind === "conversao" ? "2" : "1" })]);
    teamIds.push(t[0].id);
    for (const u of members) await c.query(`insert into team_members (tenant_id, team_id, user_id) values ($1,$2,$3)`, [tenantId, t[0].id, u]);
  }

  // --- numero de WhatsApp simulado, conectado
  await c.query(
    `insert into wa_accounts (tenant_id, brand_id, provider, label, phone_number, enabled, daily_limit, agent_ids, simulated, status, quality, messaging_tier, created_by)
     values ($1,$2,'simulated','Numero demo (simulado)','+573001234501',true,250,$3::uuid[],'{}'::jsonb,'connected','GREEN','TIER_1K',$4)`,
    [tenantId, brandId, [agentId, extra[0]!.id, extra[1]!.id], ownerId],
  );

  // --- modelos de mensagem (pt/en/zh)
  const templates: [string, string, Record<string, string>][] = [
    ["Bienvenida", "marketing", { "pt-BR": "Oi {nome}, seja bem-vindo! Qualquer dúvida no primeiro depósito, é só responder aqui.", en: "Hi {nome}, welcome! If you need help with your first deposit, just reply here.", "zh-CN": "{nome} 您好，欢迎加入！首次充值有任何问题，直接回复即可。", es: "¡Hola {nome}, le damos la bienvenida! Si necesita ayuda con su cuenta, responda aquí." }],
    ["Oferta de bono", "marketing", { "pt-BR": "{nome}, seu bônus está esperando: {bonus}. Código: {codigo_bonus}", en: "{nome}, your bonus is waiting: {bonus}. Code: {codigo_bonus}", "zh-CN": "{nome}，您的彩金已准备好：{bonus}，邀请码：{codigo_bonus}", es: "{nome}, consulte las condiciones de su bono: {bonus}. Código: {codigo_bonus}" }],
    ["Estamos disponibles", "marketing", { "pt-BR": "{nome}, faz um tempo que você não aparece. Volte hoje e aproveite {bonus}!", en: "{nome}, it has been a while. Come back today and enjoy {bonus}!", "zh-CN": "{nome}，好久不见！今天回来即可享受 {bonus}！", es: "{nome}, nuestro equipo está disponible si necesita ayuda con su cuenta." }],
  ];
  const tplIds: string[] = [];
  for (const [name, category, body] of templates) {
    const r = await q(`insert into message_templates (tenant_id, brand_id, name, category, body, created_by) values ($1,$2,$3,$4,$5::jsonb,$6) returning id`, [tenantId, brandId, name, category, JSON.stringify(body), ownerId]);
    tplIds.push(r[0].id);
  }

  // --- bonus
  const bonusIds: string[] = [];
  for (const [name, type, value, code] of [
    ["Primer depósito 100%", "deposito", "100% hasta COP 200.000", "BIENVENIDO100"],
    ["Cashback semanal", "cashback", "10% de vuelta cada lunes", "CASH10"],
    ["Giros gratis", "free_spins", "50 giros gratis", "GIROS50"],
  ] as const) {
    const r = await q(`insert into bonus_catalog (tenant_id, brand_id, name, type, value, code, created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id`, [tenantId, brandId, name, type, value, code, ownerId]);
    bonusIds.push(r[0].id);
  }

  // --- 3 reguas prontas, ativas
  let journeys = 0;
  for (const key of ["boas_vindas_sem_deposito", "deposito_pendente", "segundo_deposito"]) {
    const item = JOURNEY_LIBRARY.find((l) => l.key === key);
    if (!item) continue;
    const def = structuredClone(item.definition);
    for (const s of def.steps) {
      if (s.type === "mensagem" && Object.values(s.body).some((t) => /\{(bonus|codigo_bonus)\}/.test(t))) s.bonusId = bonusIds[0];
    }
    const j = await q(
      `insert into journeys (tenant_id, brand_id, name, library_key, status, active_version, trigger_type, created_by) values ($1,$2,$3,$4,'ativa',1,$5,$6) returning id`,
      [tenantId, brandId, item.name.es, key, def.trigger.type, ownerId],
    );
    await c.query(`insert into journey_versions (tenant_id, journey_id, version, definition, created_by) values ($1,$2,1,$3::jsonb,$4)`, [tenantId, j[0].id, JSON.stringify(def), ownerId]);
    journeys++;
  }

  // --- influenciadores com os ref_id do simulador + acordos
  // Acordos comecam no 1o dia do mes ATUAL: o periodo fica aberto e o extrato e calculado sobre os jogadores reais do simulador
  // (previa recalculada a cada pedido); so vira snapshot imutavel quando o periodo e fechado (manual ou automatico).
  const monthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)).toISOString().slice(0, 10);
  for (const inf of SIM_INFLUENCERS) {
    const r = await q(
      `insert into influencers (tenant_id, brand_id, ref_id, name, public_name, socials, country, language, status, currency, starts_on, created_by)
       values ($1,$2,$3,$4,$4,$5::jsonb,'CO','es','ativo','COP',$6::date,$7) returning id`,
      [tenantId, brandId, inf.refId, inf.name, JSON.stringify([{ network: "instagram", handle: "@" + inf.name.toLowerCase().replace(/[^a-z0-9]/g, "") }]), monthStart, ownerId],
    );
    await c.query(`insert into influencer_deals (tenant_id, brand_id, influencer_id, version, starts_on, currency, terms, created_by) values ($1,$2,$3,1,$4::date,'COP',$5::jsonb,$6)`, [tenantId, brandId, r[0].id, monthStart, JSON.stringify(inf.deal), ownerId]);
  }

  // --- Pixel da Meta em modo simulado
  await c.query(
    `insert into meta_pixel_config (brand_id, tenant_id, enabled, provider, pixel_id, modo_teste, website_url, updated_by) values ($1,$2,true,'simulated','123456789012345',true,'https://casa-demo.example',$3)`,
    [brandId, tenantId, ownerId],
  );

  // --- campanha concluida com grupo de controle (20 jogadores de demonstracao: 16 teste, 4 controle)
  const DAY = 86_400_000;
  const started = new Date(Date.now() - 5 * DAY);
  const camp = await q(
    `insert into campaigns (tenant_id, brand_id, name, status, filters, message, control_pct, started_at, completed_at, created_by, created_at)
     values ($1,$2,'Reativação de fim de semana','concluida','{}'::jsonb,$3::jsonb,20,$4,$5,$6,$4) returning id`,
    [tenantId, brandId, JSON.stringify({ body: templates[2]![2], bonusId: bonusIds[2], templateId: tplIds[2] }), started, new Date(started.getTime() + 600_000), ownerId],
  );
  const campaignId: string = camp[0].id;
  const acc = (await q(`select id from wa_accounts where brand_id = $1 limit 1`, [brandId]))[0].id;
  for (let i = 1; i <= 20; i++) {
    const control = i > 16;
    const deposits = control ? i === 17 : i <= 9; // 9/16 teste e 1/4 controle depositaram depois da campanha
    const amount = (40 + (i % 5) * 20) * 1000;
    const phone = `+57300${String(1000000 + i).slice(-7)}`;
    const regAt = new Date(Date.now() - (30 + i) * DAY);
    const lastDep = deposits ? new Date(started.getTime() + (i % 4 + 1) * DAY) : new Date(Date.now() - (14 + i) * DAY);
    const p = await q(
      `insert into players (tenant_id, brand_id, external_id, name, phone_enc, phone_last4, phone_cc, country, language, currency, registered_at,
                            deposit_count, total_deposited, total_deposited_base, first_deposit_at, last_deposit_at, temperature, marketing_consent)
       values ($1,$2,$3,$4,$5,$6,'57','CO','es','COP',$7,$8,$9,$10,$11,$12,$13,'{"whatsapp":true}'::jsonb) returning id`,
      [tenantId, brandId, `DEMO-${String(i).padStart(3, "0")}`, DEMO_PLAYER_NAMES[i - 1]!, crypto.encrypt(phone), phone.slice(-4), regAt, deposits ? 3 : 2, amount * (deposits ? 3 : 2),
        (amount * (deposits ? 3 : 2) * 0.00025).toFixed(2), new Date(regAt.getTime() + DAY), lastDep, deposits ? "quente" : "frio"],
    );
    const pid: string = p[0].id;
    // historico de depositos: sempre 2 antes da campanha; os "convertidos" tem 1 depois.
    for (let k = 0; k < (deposits ? 3 : 2); k++) {
      const after = deposits && k === 2;
      const at = after ? lastDep : new Date(regAt.getTime() + (k + 1) * 3 * DAY);
      await c.query(
        `insert into transactions (tenant_id, brand_id, player_id, kind, transaction_id, status, state_rank, amount, currency, amount_base, method, gateway, occurred_at, first_seen_at)
         values ($1,$2,$3,'deposit',$4,'confirmado',3,$5,'COP',$6,$7,'demo-pay',$8,$8)`,
        [tenantId, brandId, pid, `DEMO-TX-${i}-${k}`, amount, (amount * 0.00025).toFixed(2), k % 2 === 0 ? "pse" : "nequi", at],
      );
    }
    // 提成: os que depositaram apos a campanha tem dono da carteira e uma ligacao registrada ~6h antes do deposito (contato valido, janela de 72h)
    if (deposits) {
      const owner = [agentId, extra[0]!.id, extra[1]!.id][i % 3]!;
      await c.query(`update players set assignee_id = $1 where id = $2`, [owner, pid]);
      await c.query(`insert into player_assignments (tenant_id, brand_id, player_id, to_user, team_id, reason, by_user, at) values ($1,$2,$3,$4,$5,'manual',$6,$7)`, [tenantId, brandId, pid, owner, owner === extra[1]!.id ? teamIds[1] : teamIds[0], ownerId, started]);
      await c.query(`insert into contact_log (tenant_id, brand_id, player_id, user_id, channel, direction, note, at) values ($1,$2,$3,$4,'telefone','saida','Ligacao de reativacao (demo)',$5)`, [tenantId, brandId, pid, owner, new Date(lastDep.getTime() - 6 * 3_600_000)]);
    }
    let messageId: string | null = null;
    if (!control) {
      const m = await q(
        `insert into outbound_messages (tenant_id, brand_id, player_id, channel, locale, body_enc, variables_enc, source_type, source_id, campaign_id, bonus_id, is_offer, status, scheduled_for,
                account_id, created_at, sent_at, delivered_at, read_at, replied_at)
         values ($1,$2,$3,'whatsapp','es',$4,$5,'campaign',$6,$6,$7,true,$8,$9,$10,$9,$9,$9,$11,$12) returning id`,
        [tenantId, brandId, pid, crypto.encrypt(`${DEMO_PLAYER_NAMES[i - 1]}, hace un tiempo que no te vemos. Si necesitas ayuda, responde este mensaje.`), crypto.encrypt("{}"), campaignId, bonusIds[2],
          i <= 14 ? "lida" : "entregue", started, acc, i <= 14 ? started : null, i <= 5 ? started : null],
      );
      messageId = m[0].id;
    }
    await c.query(`insert into campaign_recipients (tenant_id, campaign_id, player_id, grp, message_id) values ($1,$2,$3,$4,$5)`, [tenantId, campaignId, pid, control ? "controle" : "teste", messageId]);
  }

  return {
    summary: { waAccounts: 1, templates: templates.length, bonuses: bonusIds.length, journeys, campaigns: 1, teams: teamIds.length, agents: 3, influencers: SIM_INFLUENCERS.length, pixel: true },
    extraUsers: extra.map(({ email, password, role }) => ({ email, password, role })),
  };
}
