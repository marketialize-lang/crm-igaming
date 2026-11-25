/**
 * "Levar para outras casas": copia uma automacao com estado `provado_lucro` para casas do MESMO dono, como RASCUNHO.
 *  - a copia NUNCA herda o resultado: nasce `aprendendo`, sem prova e sem atribuicoes; recebe holdout proprio novo (outro id => outro hash)
 *    e linha propria em `automation_controls` com o controle padrao do dono (nunca abaixo do minimo);
 *  - adaptacoes: idioma (tradutor de IA se configurado; senao o texto da origem entra como placeholder e e marcado para revisao),
 *    moeda do bonus pelo cambio do dono, limitado pelo teto da casa (`brand_policy.bonus_cap`), canais habilitados, modelos/links da casa
 *    de origem removidos (marcados), silencio e jogo responsavel do destino valem no envio;
 *  - vinculo origem -> copias em `automation_copies` (+ auditoria). Casa de outro dono = 404 (RLS).
 */
import { Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { Dec, MissingFxRateError, type Fx } from "@crm/commission";
import { DbService, one, rows, type Row, type Tx } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { BrandsService, DEFAULT_AUTOMATION } from "../brands/brands.service.js";
import { allowedBrand } from "../auth/permissions.js";
import { ApiException, badRequest, notFound } from "../common/http.js";
import { now as clockNow } from "../common/clock.js";
import { loadFx } from "../influencers/facts.js";
import { AiService, AI_LANGS, type AiLang } from "../ai/ai.service.js";
import { journeyDefinitionSchema } from "../automation/journey-def.js";
import { loadUpliftSettings } from "./holdout.js";
import { loadPolicy } from "../games/games.service.js";

export const copySchema = z.object({ brandIds: z.array(z.string().uuid()).min(1).max(20) });
const FREE_CHANNELS = new Set(["email", "webpush", "popup"]);

export interface BonusAdaptation {
  sourceBonusId: string; name: string; fromAmount: string | null; fromCurrency: string | null; toAmount: string | null; toCurrency: string;
  rate: string | null; cap: string | null; capped: boolean; newBonusId: string | null; flags: string[];
}
interface Ctx {
  tx: Tx; user: SessionUser; write: boolean; today: string; fx: Fx;
  src: { brandId: string; currency: string; locale: string };
  dest: { brandId: string; name: string; currency: string; locale: string; country: string | null; channels: Set<string>; quiet: { start: number; end: number }; timezone: string; policyCap: number | null };
  translate: ((text: string) => Promise<{ text: string; warnings: string[] } | null>) | null;
  bonusMemo: Map<string, BonusAdaptation>;
  bonusList: BonusAdaptation[];
  languageNotes: { mode: "ia" | "revisao" | "mantido"; from: string; to: string; texts: number }[];
  flags: string[]; blockers: string[];
  userId: string; tenantId: string;
}

const amt = (d: Dec) => d.toFixed(2);
/** Troca o valor numerico do bonus no texto exibido ("100% ate R$ 200" -> "... 1000"). Sem achar o numero, devolve null. */
export function replaceAmountInText(text: string, from: string, to: string): string | null {
  const n = Number(from);
  if (!Number.isFinite(n)) return null;
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const forms = [...new Set([String(n), n.toFixed(2), n.toFixed(2).replace(".", ",")])];
  const toTxt = Number(to) % 1 === 0 ? String(Number(to)) : to;
  for (const f of forms) {
    const re = new RegExp(`(?<![\\d.,])${esc(f)}(?![\\d])`);
    if (re.test(text)) return text.replace(re, toTxt);
  }
  return null;
}

async function adaptBonus(c: Ctx, bonusId: string): Promise<BonusAdaptation | null> {
  const memo = c.bonusMemo.get(bonusId);
  if (memo) return memo;
  const b = await one(c.tx, sql`select * from bonus_catalog where id = ${bonusId} and brand_id = ${c.src.brandId}`);
  if (!b) { c.flags.push("bonus_origem_nao_encontrado"); return null; }
  const flags: string[] = [];
  const fromCur = b.amount != null ? (b.amount_currency ?? c.src.currency) : null;
  let toAmount: string | null = null, rate: string | null = null, capped = false;
  const cap = c.dest.policyCap;
  let value: string = b.value;
  if (b.amount != null) {
    try {
      rate = c.fx.convert("1", fromCur!, c.dest.currency, c.today).toFixed(6);
      let conv = c.fx.convert(String(b.amount), fromCur!, c.dest.currency, c.today);
      toAmount = amt(conv);
      if (cap !== null && Number(toAmount) > cap) { capped = true; conv = Dec.of(cap.toFixed(2)); toAmount = amt(conv); }
    } catch (e) {
      if (e instanceof MissingFxRateError) c.blockers.push(`cambio_ausente:${fromCur}->${c.dest.currency}`);
      else throw e;
    }
    if (toAmount !== null) {
      const rep = replaceAmountInText(value, String(b.amount), toAmount);
      if (rep) value = rep; else { value = `${toAmount} ${c.dest.currency}`; flags.push("texto_do_bonus_para_revisar"); }
    }
  } else {
    flags.push("bonus_sem_valor_numerico");
    if (cap !== null) flags.push("teto_nao_aplicado_sem_valor");
  }
  if (b.code) flags.push("codigo_do_bonus_conferir");
  let fsValue: string | null = null;
  if (b.type === "rodadas_gratis" && b.fs_value_per_round != null) {
    try { fsValue = c.fx.convert(String(b.fs_value_per_round), b.fs_currency ?? c.src.currency, c.dest.currency, c.today).toFixed(8).replace(/0+$/, "").replace(/\.$/, "") || "0"; }
    catch (e) { if (e instanceof MissingFxRateError) c.blockers.push(`cambio_ausente:${b.fs_currency ?? c.src.currency}->${c.dest.currency}`); else throw e; }
  }
  let newId: string | null = null;
  if (c.write && !c.blockers.length) {
    // o bonus copiado nasce INATIVO: o dono revisa valor, texto e codigo antes de ligar
    const r = await one(c.tx, sql`
      insert into bonus_catalog (tenant_id, brand_id, name, type, value, code, valid_until, rules_text, active, created_by, fs_game_id, fs_rounds, fs_value_per_round, fs_currency, amount, amount_currency)
      values (${c.tenantId}, ${c.dest.brandId}, ${b.name}, ${b.type}, ${value}, ${b.code ?? null}, ${b.valid_until ?? null}, ${b.rules_text ?? null}, false, ${c.userId},
              ${b.fs_game_id ?? null}, ${b.fs_rounds ?? null}, ${fsValue}, ${fsValue === null ? null : c.dest.currency}, ${toAmount}, ${toAmount === null ? null : c.dest.currency}) returning id`);
    newId = r!.id as string;
  }
  const out: BonusAdaptation = { sourceBonusId: bonusId, name: b.name, fromAmount: b.amount == null ? null : String(b.amount), fromCurrency: fromCur, toAmount, toCurrency: c.dest.currency, rate, cap: cap === null ? null : cap.toFixed(2), capped, newBonusId: newId, flags };
  c.bonusMemo.set(bonusId, out);
  c.bonusList.push(out);
  return out;
}

async function adaptRecord(c: Ctx, rec: Record<string, string> | undefined | null, label: string): Promise<Record<string, string> | undefined> {
  if (!rec) return undefined;
  const out = { ...rec };
  const dl = c.dest.locale;
  if (out[dl]?.trim()) return out;
  const keys = Object.keys(out).filter((k) => out[k]?.trim());
  if (!keys.length) return out;
  const fromKey = keys.includes(c.src.locale) ? c.src.locale : keys[0]!;
  const text = out[fromKey]!;
  let note = c.languageNotes.find((n) => n.from === fromKey && n.to === dl);
  if (!note) { note = { mode: "revisao", from: fromKey, to: dl, texts: 0 }; c.languageNotes.push(note); }
  note.texts += 1;
  if (c.translate) {
    const r = await c.translate(text);
    if (r) {
      out[dl] = r.text;
      note.mode = "ia";
      c.flags.push(r.warnings.length ? `${label}:traducao_com_alerta_de_jogo_responsavel` : `${label}:traduzido_por_ia_revisar`);
      return out;
    }
  }
  out[dl] = text; // placeholder (texto da origem) ate a revisao
  c.flags.push(`${label}:texto_para_revisar`);
  return out;
}

/** Adapta um "objeto de mensagem" (passo `mensagem` de regua ou `message` de campanha). */
async function adaptMessage(c: Ctx, m: Record<string, any>, label: string): Promise<Record<string, any>> {
  const o = structuredClone(m);
  if (o.body) o.body = await adaptRecord(c, o.body, `${label}.body`);
  if (o.subject) o.subject = await adaptRecord(c, o.subject, `${label}.subject`);
  if (o.channelBody) o.channelBody = await adaptRecord(c, o.channelBody, `${label}.channelBody`);
  if (o.bonusId) {
    const a = await adaptBonus(c, o.bonusId);
    o.bonusId = a?.newBonusId ?? null;
    if (a && !c.write) o.bonusId = null; // previa nao cria bonus
  }
  if (o.channels) {
    const kept = (o.channels as string[]).filter((ch) => ch === "whatsapp" || ch === "sms" ? true : c.dest.channels.has(ch));
    const dropped = (o.channels as string[]).filter((ch) => !kept.includes(ch));
    if (dropped.length) c.flags.push(`${label}:canais_desabilitados_no_destino:${dropped.join("+")}`);
    o.channels = kept.length ? kept : undefined;
    if (o.freeOnly && !(kept as string[]).some((k) => FREE_CHANNELS.has(k))) c.blockers.push(`${label}:somente_gratis_sem_canal_gratis_habilitado`);
  }
  if (o.emailTemplateId) { o.emailTemplateId = null; c.flags.push(`${label}:modelo_de_email_da_origem_removido`); }
  if (o.templateId) { o.templateId = null; c.flags.push(`${label}:modelo_whatsapp_da_origem_removido`); }
  if (o.linkUrl) { o.linkUrl = null; c.flags.push(`${label}:link_da_origem_removido`); }
  return o;
}

@Injectable()
export class AutomationCopyService {
  constructor(private readonly db: DbService, private readonly audit: AuditService, private readonly brands: BrandsService, private readonly ai: AiService) {}

  private async findOrigin(tx: Tx, user: SessionUser, id: string) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound("automacao");
    const j = await one(tx, sql`select 'journey' as kind, id, brand_id, name, status from journeys where id = ${id}`);
    const o = j ?? (await one(tx, sql`select 'campaign' as kind, id, brand_id, name, status from campaigns where id = ${id}`));
    if (!o) throw notFound("automacao");
    if (!allowedBrand(user, o.brand_id)) throw notFound("automacao");
    return o as { kind: "journey" | "campaign"; id: string; brand_id: string; name: string; status: string };
  }

  private async loadDefinition(tx: Tx, o: { kind: string; id: string }): Promise<Record<string, any>> {
    if (o.kind === "journey") {
      const v = await one(tx, sql`
        select definition from journey_versions where journey_id = ${o.id}
          and version = coalesce((select active_version from journeys where id = ${o.id}), (select max(version) from journey_versions where journey_id = ${o.id}))`);
      return structuredClone(v!.definition as Record<string, any>);
    }
    const c = await one(tx, sql`select * from campaigns where id = ${o.id}`);
    if (c!.bm_id) throw badRequest("campanha de BM usa modelos aprovados da conta de origem: crie a campanha na casa de destino");
    return { filters: c!.filters, message: c!.message, smart: c!.smart };
  }

  private async makeCtx(tx: Tx, user: SessionUser, src: Row, destId: string, write: boolean, fx: Fx, translateOk: boolean): Promise<Ctx> {
    const dest = await this.brands.getBrand(tx, destId, user); // outra casa do dono; casa de outro dono => 404 (RLS)
    const sb = await this.brands.getBrand(tx, src.brand_id, user);
    const ch = await one(tx, sql`select email, push, popup, sms from brand_channels where brand_id = ${destId}`);
    const enabled = new Set<string>();
    for (const [k, name] of [["email", "email"], ["push", "webpush"], ["popup", "popup"], ["sms", "sms"]] as const) if ((ch as any)?.[k]?.enabled) enabled.add(name);
    const policy = await loadPolicy(tx, destId);
    const dl = dest.settings.defaultLocale as string;
    const c: Ctx = {
      tx, user, write, today: clockNow().toISOString().slice(0, 10), fx,
      src: { brandId: src.brand_id, currency: sb.settings.currency, locale: sb.settings.defaultLocale },
      dest: {
        brandId: destId, name: dest.name, currency: dest.settings.currency, locale: dl, country: dest.settings.countries?.[0] ?? null, channels: enabled,
        quiet: { ...DEFAULT_AUTOMATION.quietHours, ...(dest.settings.automation?.quietHours ?? {}) }, timezone: dest.settings.timezone, policyCap: policy.bonusCap,
      },
      translate: null, bonusMemo: new Map(), bonusList: [], languageNotes: [], flags: [], blockers: [], userId: user.id, tenantId: user.tenantId,
    };
    if (translateOk && (AI_LANGS as readonly string[]).includes(dl)) {
      c.translate = async (text) => {
        try { const r = await this.ai.translate(user, { text, target: dl as AiLang, direction: "outgoing" }); return { text: r.translation, warnings: r.warnings as string[] }; }
        catch { return null; }
      };
    }
    return c;
  }

  private async adaptAll(c: Ctx, o: { kind: string }, def: Record<string, any>) {
    if (o.kind === "journey") {
      const steps = def.steps as Record<string, any>[];
      for (let i = 0; i < steps.length; i++) if (steps[i]!.type === "mensagem") steps[i] = await adaptMessage(c, steps[i]!, `passo${i + 1}`);
    } else {
      def.message = await adaptMessage(c, def.message, "mensagem");
      const f = { ...(def.filters ?? {}) } as Record<string, any>;
      if (f.country) { if (c.dest.country) f.country = c.dest.country; else delete f.country; c.flags.push("filtro_pais_ajustado"); }
      for (const k of ["assigneeId", "influencerId"]) if (f[k]) { delete f[k]; c.flags.push(`filtro_${k}_removido`); }
      def.filters = f;
    }
    return def;
  }

  private summary(c: Ctx) {
    return {
      language: c.languageNotes, bonuses: c.bonusList,
      currency: { from: c.src.currency, to: c.dest.currency, rate: (() => { try { return c.fx.convert("1", c.src.currency, c.dest.currency, c.today).toFixed(6); } catch { return null; } })() },
      localRules: { quietHours: c.dest.quiet, timezone: c.dest.timezone, enabledChannels: ["whatsapp", ...c.dest.channels], bonusCap: c.dest.policyCap, responsibleGaming: "travas do destino valem no envio (autoexclusao, risco, limites)" },
      holdout: { fresh: true, inheritsResult: false },
    };
  }

  private async assertProven(tx: Tx, id: string) {
    const p = await one(tx, sql`select state from automation_proof where automation_id = ${id} order by day desc limit 1`);
    if (p?.state !== "provado_lucro") throw new ApiException(409, "not_proven", "so automacoes com estado \"provado lucro\" podem ser levadas para outras casas");
  }

  async preview(user: SessionUser, id: string, brandIds: string[]) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const o = await this.findOrigin(tx, user, id);
      await this.assertProven(tx, id);
      const def = await this.loadDefinition(tx, o);
      const { fx } = await loadFx(tx, user.tenantId);
      const ai = await this.ai.status(user).catch(() => null);
      const translateOk = !!ai?.configured && !ai.capReached;
      const targets = [];
      for (const b of [...new Set(brandIds)]) {
        if (b === o.brand_id) { targets.push({ brandId: b, ok: false, error: "mesma_casa_da_origem" }); continue; }
        const c = await this.makeCtx(tx, user, o, b, false, fx, false);
        await this.adaptAll(c, o, structuredClone(def));
        for (const n of c.languageNotes) n.mode = translateOk && (AI_LANGS as readonly string[]).includes(c.dest.locale) ? "ia" : "revisao";
        targets.push({ brandId: b, brandName: c.dest.name, country: c.dest.country, ok: !c.blockers.length, blockers: c.blockers, flags: c.flags, ...this.summary(c), translator: translateOk ? "ia" : "revisao" });
      }
      return { origin: { id: o.id, kind: o.kind, name: o.name, brandId: o.brand_id }, targets };
    });
  }

  async copy(user: SessionUser, id: string, brandIds: string[], ip?: string) {
    const ai = await this.ai.status(user).catch(() => null);
    const translateOk = !!ai?.configured && !ai.capReached;
    const results: any[] = [];
    // valida TODAS as casas antes de copiar qualquer uma (casa de outro dono = 404 pelo RLS; nada e criado)
    await this.db.withTenant(user.tenantId, async (tx) => {
      await this.findOrigin(tx, user, id);
      await this.assertProven(tx, id);
      for (const b of brandIds) await this.brands.getBrand(tx, b, user);
    });
    for (const destId of [...new Set(brandIds)]) {
      // uma transacao por casa: falha em uma nao desfaz as outras (e a traducao nao segura uma transacao longa de todas)
      try {
        results.push(await this.db.withTenant(user.tenantId, async (tx) => {
          const o = await this.findOrigin(tx, user, id);
          await this.assertProven(tx, id);
          if (destId === o.brand_id) throw badRequest("a casa de destino e a mesma da origem");
          const def = await this.loadDefinition(tx, o);
          const { fx } = await loadFx(tx, user.tenantId);
          const c = await this.makeCtx(tx, user, o, destId, true, fx, translateOk);
          await this.adaptAll(c, o, def);
          if (c.blockers.length) throw badRequest(`copia bloqueada: ${c.blockers.join("; ")}`);
          const S = await loadUpliftSettings(tx, user.tenantId);
          const name = `${o.name} (${c.dest.name})`.slice(0, 120);
          let copyId: string;
          if (o.kind === "journey") {
            const parsed = journeyDefinitionSchema.safeParse(def);
            if (!parsed.success) throw badRequest(`definicao adaptada invalida: ${parsed.error.issues[0]?.message}`);
            const j = await one(tx, sql`
              insert into journeys (tenant_id, brand_id, name, library_key, status, trigger_type, created_by)
              values (${user.tenantId}, ${destId}, ${name}, null, 'rascunho', ${parsed.data.trigger.type}, ${user.id}) returning id`);
            await tx.execute(sql`insert into journey_versions (tenant_id, journey_id, version, definition, created_by) values (${user.tenantId}, ${j!.id}, 1, ${JSON.stringify(parsed.data)}::jsonb, ${user.id})`);
            copyId = j!.id;
          } else {
            const cp = Math.round(Math.max(S.defaultControlPct, S.minControlPct));
            const r = await one(tx, sql`
              insert into campaigns (tenant_id, brand_id, name, status, filters, message, control_pct, created_by, smart)
              values (${user.tenantId}, ${destId}, ${name}, 'rascunho', ${JSON.stringify(def.filters ?? {})}::jsonb, ${JSON.stringify(def.message)}::jsonb, ${cp}, ${user.id}, ${JSON.stringify(def.smart ?? {})}::jsonb) returning id`);
            copyId = r!.id;
          }
          // holdout proprio e novo: id novo => hash novo; controle padrao do dono; nenhuma prova/atribuicao herdada
          await tx.execute(sql`
            insert into automation_controls (tenant_id, automation_id, automation_kind, control_pct, auto_pause)
            values (${user.tenantId}, ${copyId}, ${o.kind}, ${Math.max(S.defaultControlPct, S.minControlPct)}, null)`);
          const summary = this.summary(c);
          await tx.execute(sql`
            insert into automation_copies (tenant_id, origin_kind, origin_id, origin_brand_id, copy_kind, copy_id, copy_brand_id, adaptations, review_flags, created_by)
            values (${user.tenantId}, ${o.kind}, ${o.id}, ${o.brand_id}, ${o.kind}, ${copyId}, ${destId}, ${JSON.stringify(summary)}::jsonb, ${JSON.stringify(c.flags)}::jsonb, ${user.id})`);
          await this.audit.log(tx, user.tenantId, user, "automation.copy", { type: o.kind, id: o.id }, { copyId, fromBrandId: o.brand_id, toBrandId: destId, flags: c.flags.length, translator: translateOk ? "ia" : "revisao" }, ip);
          return { brandId: destId, brandName: c.dest.name, ok: true, copyId, kind: o.kind, status: "rascunho", flags: c.flags, ...summary };
        }));
      } catch (e) {
        if (e instanceof ApiException && e.getStatus() === 404) throw e; // casa de outro dono / inexistente
        results.push({ brandId: destId, ok: false, error: (e as Error).message });
      }
    }
    return { results };
  }

  /** Vinculo origem -> copias com o estado atual de cada copia (a medicao e propria; nunca herdada). */
  async copies(user: SessionUser, originId?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const r = await rows(tx, sql`select * from automation_copies ${originId ? sql`where origin_id = ${originId}` : sql``} order by created_at desc limit 500`);
      const out = [];
      for (const x of r) {
        if (!allowedBrand(user, x.origin_brand_id) && !allowedBrand(user, x.copy_brand_id)) continue;
        const cur = await one(tx, x.copy_kind === "journey" ? sql`select name, status from journeys where id = ${x.copy_id}` : sql`select name, status from campaigns where id = ${x.copy_id}`);
        const p = await one(tx, sql`select state, n_treated, n_control, days_observed from automation_proof where automation_id = ${x.copy_id} order by day desc limit 1`);
        const o = await one(tx, x.origin_kind === "journey" ? sql`select name from journeys where id = ${x.origin_id}` : sql`select name from campaigns where id = ${x.origin_id}`);
        const bn = new Map((await rows(tx, sql`select id, name from brands where id in (${x.origin_brand_id}, ${x.copy_brand_id})`)).map((b) => [b.id, b.name]));
        out.push({
          id: x.id, originId: x.origin_id, originName: o?.name ?? null, originBrandId: x.origin_brand_id, originBrandName: bn.get(x.origin_brand_id) ?? null, kind: x.copy_kind,
          copyId: x.copy_id, copyName: cur?.name ?? null, copyBrandId: x.copy_brand_id, copyBrandName: bn.get(x.copy_brand_id) ?? null,
          status: cur?.status ?? "removida", proofState: (p?.state ?? "aprendendo") as string, nTreated: p?.n_treated ?? 0, nControl: p?.n_control ?? 0, daysObserved: p?.days_observed ?? 0,
          reviewFlags: x.review_flags as string[], adaptations: x.adaptations, createdAt: x.created_at, createdBy: x.created_by,
        });
      }
      return { items: out };
    });
  }
}
