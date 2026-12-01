"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";
import { BadgeCheck, CheckCircle2, Download, FileCheck2, Lock, Plus, Printer, ShieldAlert, Trash2 } from "lucide-react";
import { ApiRequestError } from "@/lib/data";
import { f3, isModuleLocked, type CommissionStatement, type DealTerms, type InfluencerInput, type QualityScore } from "@/lib/data/fase3";
import { useApp } from "./providers";
import { Modal, Skeleton } from "./ui";
import { Field, Pill, type Tone } from "./p2";
import { dateTime, money, num } from "@/lib/format";
import { cn } from "@/lib/cn";

/** Modulo `influencers_advanced` na licenca (RevShare, hibrido, minimo, 2 niveis, selo, fraude). */
export function useAdvanced(): boolean {
  const { license } = useApp();
  if (!license) return true; // sem informacao: deixa a API decidir (module_not_licensed)
  return license.modules.some((m) => m.key === "influencers_advanced" && m.active);
}

/** Erro da API com texto traduzido; module_not_licensed vira o aviso do modulo avancado. */
export function useErrText() {
  const t = useTranslations("inf.errors");
  return (e: unknown) => {
    if (isModuleLocked(e)) return t("module_not_licensed");
    if (e instanceof ApiRequestError && t.has(e.code)) return t(e.code);
    return e instanceof Error ? e.message : String(e);
  };
}

export function LockedNote({ children }: { children?: ReactNode }) {
  const t = useTranslations("inf");
  return (
    <div className="flex items-start gap-2 rounded-xl border border-dashed border-line bg-white/[0.02] px-3 py-2 text-xs text-muted">
      <Lock size={13} className="mt-0.5 shrink-0 text-accent" />
      <span>
        <b className="text-white">{t("advancedOnly")}</b> {children}
      </span>
    </div>
  );
}

const SEAL_TONE: Record<QualityScore["faixa"], Tone> = { verde: "green", amarelo: "yellow", vermelho: "red", dados_insuficientes: "gray" };
export function SealPill({ q, locked }: { q: QualityScore | null | undefined; locked?: boolean }) {
  const t = useTranslations("inf.seal");
  if (locked) return <Pill tone="gray"><Lock size={10} /> {t("locked")}</Pill>;
  if (!q) return <span className="text-xs text-muted">—</span>;
  return (
    <Pill tone={SEAL_TONE[q.faixa]}>
      <BadgeCheck size={11} /> {t(q.faixa)}
      {q.nota !== null && <b className="tabular-nums">{q.nota}</b>}
    </Pill>
  );
}

const ST_TONE: Record<string, Tone> = { previa: "blue", pendente: "yellow", aprovado: "orange", pago: "green", contestado: "red" };
export function StatusPill({ s }: { s: string }) {
  const t = useTranslations("inf.st");
  return <Pill tone={ST_TONE[s] ?? "gray"}>{t.has(s) ? t(s) : s}</Pill>;
}

// ---------------------------------------------------------------------------
// Cadastro do influenciador (ID automatico INF-0001…)
// ---------------------------------------------------------------------------
const NETWORKS = ["instagram", "tiktok", "youtube", "telegram", "kwai", "x", "facebook", "outra"];
export function InfluencerForm({ defaultBrand, refId, onClose, onSaved }: { defaultBrand: string; refId?: string; onClose: () => void; onSaved: (id: string, retro: number) => void }) {
  const t = useTranslations("inf.form");
  const tc = useTranslations("common");
  const { brands } = useApp();
  const advanced = useAdvanced();
  const err = useErrText();
  const [f, setF] = useState({ brandId: defaultBrand, name: "", publicName: "", refId: refId ?? "", network: "instagram", handle: "", country: "", language: "pt-BR", contact: "", parentId: "", currency: "USD", notes: "" });
  const parents = useQuery({ queryKey: ["influencers", f.brandId, "parents"], queryFn: () => f3.listInfluencers({ brandId: f.brandId, status: "ativo" }), enabled: !!f.brandId && advanced });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const body: InfluencerInput = {
        brandId: f.brandId, name: f.name.trim(), status: "ativo", socials: f.handle.trim() ? [{ network: f.network, handle: f.handle.trim() }] : [],
        ...(f.publicName.trim() ? { publicName: f.publicName.trim() } : {}), ...(f.refId.trim() ? { refId: f.refId.trim().toUpperCase() } : {}),
        ...(f.country ? { country: f.country.toUpperCase() } : {}), language: f.language, ...(f.contact.trim() ? { contact: f.contact.trim() } : {}),
        ...(f.parentId ? { parentId: f.parentId } : {}), currency: f.currency, ...(f.notes.trim() ? { notes: f.notes.trim() } : {}),
      };
      const r = await f3.createInfluencer(body);
      onSaved(r.id, r.retroLinked ?? 0);
    } catch (e2) {
      setError(err(e2));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open onClose={onClose} title={t("title")} wide>
      <form onSubmit={submit} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("brand")}>
            <select className="input" value={f.brandId} onChange={(e) => setF({ ...f, brandId: e.target.value })}>
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("refId")} hint={t("refIdHint")}>
            <input className="input font-mono uppercase" value={f.refId} onChange={(e) => setF({ ...f, refId: e.target.value })} placeholder={t("refIdAuto")} maxLength={40} />
          </Field>
          <Field label={t("name")}>
            <input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required maxLength={120} />
          </Field>
          <Field label={t("publicName")}>
            <input className="input" value={f.publicName} onChange={(e) => setF({ ...f, publicName: e.target.value })} maxLength={120} />
          </Field>
          <Field label={t("social")}>
            <div className="flex gap-2">
              <select className="input w-32" value={f.network} onChange={(e) => setF({ ...f, network: e.target.value })}>
                {NETWORKS.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
              <input className="input" value={f.handle} onChange={(e) => setF({ ...f, handle: e.target.value })} placeholder="@perfil" />
            </div>
          </Field>
          <Field label={t("contact")} hint={t("contactHint")}>
            <input className="input" value={f.contact} onChange={(e) => setF({ ...f, contact: e.target.value })} autoComplete="off" />
          </Field>
          <Field label={t("country")}>
            <input className="input uppercase" value={f.country} onChange={(e) => setF({ ...f, country: e.target.value.slice(0, 2) })} placeholder="BR" />
          </Field>
          <Field label={t("currency")} hint={t("currencyHint")}>
            <input className="input uppercase" value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value.toUpperCase().slice(0, 10) })} />
          </Field>
          <Field label={t("parent")} className="sm:col-span-2">
            {advanced ? (
              <select className="input" value={f.parentId} onChange={(e) => setF({ ...f, parentId: e.target.value })}>
                <option value="">{t("noParent")}</option>
                {parents.data
                  ?.filter((x) => !x.parentId)
                  .map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.refId} · {x.name}
                    </option>
                  ))}
              </select>
            ) : (
              <LockedNote>{t("parentLocked")}</LockedNote>
            )}
          </Field>
          <Field label={t("notes")} className="sm:col-span-2">
            <textarea className="input min-h-[60px]" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} maxLength={2000} />
          </Field>
        </div>
        {error && <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={onClose}>
            {tc("cancel")}
          </button>
          <button className="btn-primary" disabled={busy}>
            <Plus size={14} /> {busy ? "…" : tc("create")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Acordo: fixo, CPA e (modulo avancado) RevShare com prejuizo acumulado e faixas, hibrido, minimo, 2 niveis
// ---------------------------------------------------------------------------
type Band = { ate: string; pct: string };
const pctIn = (v?: string) => (v ? String(Math.round(Number(v) * 10000) / 100) : "");
const pctOut = (v: string) => (v.trim() === "" ? undefined : String(Number(v.replace(",", ".")) / 100));
const dec = (v: string) => (v.trim() === "" ? undefined : v.replace(",", ".").trim());

function Section({ on, set, title, children, locked }: { on: boolean; set: (v: boolean) => void; title: string; children: ReactNode; locked?: boolean }) {
  return (
    <div className={cn("rounded-2xl border p-3", on && !locked ? "border-accent/50 bg-accent/5" : "border-line")}>
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" checked={on && !locked} disabled={locked} onChange={(e) => set(e.target.checked)} /> {title}
        {locked && <Lock size={12} className="text-accent" />}
      </label>
      {locked ? (
        <div className="mt-2">
          <LockedNote />
        </div>
      ) : (
        on && <div className="mt-3 grid gap-2 sm:grid-cols-3">{children}</div>
      )}
    </div>
  );
}

export function DealEditor({ influencerId, currency: cur0, current, onClose }: { influencerId: string; currency: string; current: DealTerms | null; onClose: () => void }) {
  const t = useTranslations("inf.deal");
  const tc = useTranslations("common");
  const { locale, chinese } = useApp();
  const advanced = useAdvanced();
  const err = useErrText();
  const qc = useQueryClient();
  const now = new Date();
  const nextMonth = `${now.getFullYear() + (now.getMonth() === 11 ? 1 : 0)}-${String(((now.getMonth() + 1) % 12) + 1).padStart(2, "0")}`;
  const [startsOn, setStartsOn] = useState(nextMonth);
  const [currency, setCurrency] = useState(cur0);
  const c = current ?? {};
  const [useFixo, setUseFixo] = useState(!!c.fixo);
  const [fixo, setFixo] = useState({ valor: c.fixo?.valor ?? "", periodicidade: c.fixo?.periodicidade ?? ("mes" as "mes" | "entrega") });
  const [useCpa, setUseCpa] = useState(c.cpa ? true : !current);
  const [cpa, setCpa] = useState({ valor: c.cpa?.valor ?? "", minDepositosValor: c.cpa?.minDepositosValor ?? "", minDepositosQtd: String(c.cpa?.minDepositosQtd ?? ""), carenciaDias: String(c.cpa?.carenciaDias ?? ""), janelaQualificacaoDias: String(c.cpa?.janelaQualificacaoDias ?? ""), tetoPorPeriodo: String(c.cpa?.tetoPorPeriodo ?? "") });
  const [useRs, setUseRs] = useState(!!c.revshare);
  const [rs, setRs] = useState({ pct: pctIn(c.revshare?.pct), carry: c.revshare?.carry ?? true, taxaAdminPct: pctIn(c.revshare?.taxaAdminPct), impostoPct: pctIn(c.revshare?.impostoPct) });
  const [bands, setBands] = useState<Band[]>(c.revshare?.faixas?.map((b) => ({ ate: b.ate ?? "", pct: pctIn(b.pct) })) ?? []);
  const [minimo, setMinimo] = useState(c.minimo ?? "");
  const [override, setOverride] = useState(pctIn(c.overridePct));
  const [preview, setPreview] = useState<{ period: string; total: string; currency: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function terms(): DealTerms {
    const out: DealTerms = {};
    if (useFixo && fixo.valor) out.fixo = { valor: dec(fixo.valor)!, periodicidade: fixo.periodicidade };
    if (useCpa && cpa.valor) {
      out.cpa = { valor: dec(cpa.valor)! };
      if (cpa.minDepositosValor) out.cpa.minDepositosValor = dec(cpa.minDepositosValor);
      if (cpa.minDepositosQtd) out.cpa.minDepositosQtd = Number(cpa.minDepositosQtd);
      if (cpa.carenciaDias) out.cpa.carenciaDias = Number(cpa.carenciaDias);
      if (cpa.janelaQualificacaoDias) out.cpa.janelaQualificacaoDias = Number(cpa.janelaQualificacaoDias);
      if (cpa.tetoPorPeriodo) out.cpa.tetoPorPeriodo = Number(cpa.tetoPorPeriodo);
    }
    if (advanced && useRs) {
      out.revshare = { carry: rs.carry };
      if (bands.length) out.revshare.faixas = bands.map((b) => ({ ate: b.ate.trim() ? dec(b.ate)! : null, pct: pctOut(b.pct) ?? "0" }));
      else if (rs.pct) out.revshare.pct = pctOut(rs.pct);
      if (rs.taxaAdminPct) out.revshare.taxaAdminPct = pctOut(rs.taxaAdminPct);
      if (rs.impostoPct) out.revshare.impostoPct = pctOut(rs.impostoPct);
    }
    if (advanced && minimo.trim()) out.minimo = dec(minimo);
    if (advanced && override.trim()) out.overridePct = pctOut(override);
    return out;
  }
  async function doPreview() {
    setError(null);
    try {
      setPreview(await f3.previewDeal(influencerId, { currency, terms: terms() }));
    } catch (e) {
      setError(err(e));
    }
  }
  async function save() {
    setError(null);
    const tm = terms();
    if (!Object.keys(tm).length) return setError(t("empty"));
    setBusy(true);
    try {
      await f3.addDeal(influencerId, { startsOn, currency, terms: tm });
      qc.invalidateQueries({ queryKey: ["influencer", influencerId] });
      qc.invalidateQueries({ queryKey: ["inf-overview", influencerId] });
      onClose();
    } catch (e) {
      setError(err(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open onClose={onClose} title={t("title")} wide>
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={t("startsOn")} hint={t("startsOnHint")}>
            <input className="input" type="month" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
          </Field>
          <Field label={t("currency")}>
            <input className="input uppercase" value={currency} onChange={(e) => setCurrency(e.target.value.toUpperCase().slice(0, 10))} />
          </Field>
        </div>
        <Section on={useFixo} set={setUseFixo} title={t("fixo")}>
          <Field label={t("value")}><input className="input" inputMode="decimal" value={fixo.valor} onChange={(e) => setFixo({ ...fixo, valor: e.target.value })} /></Field>
          <Field label={t("periodicity")}>
            <select className="input" value={fixo.periodicidade} onChange={(e) => setFixo({ ...fixo, periodicidade: e.target.value as "mes" | "entrega" })}>
              <option value="mes">{t("perMonth")}</option>
              <option value="entrega">{t("perDelivery")}</option>
            </select>
          </Field>
        </Section>
        <Section on={useCpa} set={setUseCpa} title={t("cpa")}>
          <Field label={t("cpaValue")}><input className="input" inputMode="decimal" value={cpa.valor} onChange={(e) => setCpa({ ...cpa, valor: e.target.value })} /></Field>
          <Field label={t("minDepValue")}><input className="input" inputMode="decimal" value={cpa.minDepositosValor} onChange={(e) => setCpa({ ...cpa, minDepositosValor: e.target.value })} /></Field>
          <Field label={t("minDepQty")}><input className="input" type="number" min={0} value={cpa.minDepositosQtd} onChange={(e) => setCpa({ ...cpa, minDepositosQtd: e.target.value })} /></Field>
          <Field label={t("qualWindow")}><input className="input" type="number" min={0} value={cpa.janelaQualificacaoDias} onChange={(e) => setCpa({ ...cpa, janelaQualificacaoDias: e.target.value })} /></Field>
          <Field label={t("grace")}><input className="input" type="number" min={0} value={cpa.carenciaDias} onChange={(e) => setCpa({ ...cpa, carenciaDias: e.target.value })} /></Field>
          <Field label={t("cap")}><input className="input" type="number" min={0} value={cpa.tetoPorPeriodo} onChange={(e) => setCpa({ ...cpa, tetoPorPeriodo: e.target.value })} /></Field>
        </Section>
        <Section on={useRs} set={setUseRs} title={t("revshare")} locked={!advanced}>
          {bands.length === 0 && <Field label={t("pct")}><input className="input" inputMode="decimal" value={rs.pct} onChange={(e) => setRs({ ...rs, pct: e.target.value })} placeholder="30" /></Field>}
          <Field label={t("adminFee")}><input className="input" inputMode="decimal" value={rs.taxaAdminPct} onChange={(e) => setRs({ ...rs, taxaAdminPct: e.target.value })} placeholder="10" /></Field>
          <Field label={t("tax")}><input className="input" inputMode="decimal" value={rs.impostoPct} onChange={(e) => setRs({ ...rs, impostoPct: e.target.value })} placeholder="5" /></Field>
          <label className="flex items-center gap-2 text-xs sm:col-span-3">
            <input type="checkbox" checked={rs.carry} onChange={(e) => setRs({ ...rs, carry: e.target.checked })} /> {t("carry")}
          </label>
          <div className="space-y-1.5 sm:col-span-3">
            <span className="label">{t("bands")}</span>
            {bands.map((b, i) => (
              <div key={i} className="flex items-center gap-2 text-xs">
                <span className="text-muted">{t("upTo")}</span>
                <input className="input w-32" inputMode="decimal" value={b.ate} onChange={(e) => setBands(bands.map((x, j) => (j === i ? { ...x, ate: e.target.value } : x)))} placeholder={t("noLimit")} />
                <input className="input w-20" inputMode="decimal" value={b.pct} onChange={(e) => setBands(bands.map((x, j) => (j === i ? { ...x, pct: e.target.value } : x)))} placeholder="%" />
                <span className="text-muted">%</span>
                <button type="button" className="rounded p-1 text-muted hover:text-red-300" onClick={() => setBands(bands.filter((_, j) => j !== i))} aria-label="remove">
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
            <button type="button" className="btn-ghost px-2 py-1 text-xs" onClick={() => setBands([...bands, { ate: "", pct: "" }])}>
              <Plus size={12} /> {t("addBand")}
            </button>
          </div>
        </Section>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("minimum")} hint={t("minimumHint")}>
            {advanced ? <input className="input" inputMode="decimal" value={minimo} onChange={(e) => setMinimo(e.target.value)} /> : <LockedNote />}
          </Field>
          <Field label={t("override")} hint={t("overrideHint")}>
            {advanced ? <input className="input" inputMode="decimal" value={override} onChange={(e) => setOverride(e.target.value)} placeholder="10" /> : <LockedNote />}
          </Field>
        </div>
        {preview && (
          <p className="rounded-xl border border-accent/40 bg-accent/10 px-3 py-2 text-sm">
            {t("previewText", { period: preview.period })} <b className="font-display text-xl text-accent">{money(preview.total, preview.currency, locale, { chinese })}</b>
          </p>
        )}
        {error && <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button className="btn-ghost" onClick={doPreview}>{t("preview")}</button>
          <button className="btn-ghost" onClick={onClose}>{tc("cancel")}</button>
          <button className="btn-primary" onClick={save} disabled={busy}>{busy ? "…" : t("save")}</button>
        </div>
      </div>
    </Modal>
  );
}

/** Texto curto do acordo: "CPA US$ 50 + RevShare 30% (prejuizo acumulado)". */
export function useDealText() {
  const t = useTranslations("inf.deal");
  const { locale, chinese } = useApp();
  return (terms: DealTerms | undefined | null, currency: string) => {
    if (!terms) return t("none");
    const p: string[] = [];
    const m = (v: string) => money(v, currency, locale, { chinese });
    if (terms.fixo) p.push(`${t("fixo")} ${m(terms.fixo.valor)}/${terms.fixo.periodicidade === "mes" ? t("perMonthShort") : t("perDeliveryShort")}`);
    if (terms.cpa) p.push(`CPA ${m(terms.cpa.valor)}`);
    if (terms.revshare) p.push(`RevShare ${terms.revshare.faixas?.length ? t("banded", { n: terms.revshare.faixas.length }) : `${pctIn(terms.revshare.pct)}%`}${terms.revshare.carry ? ` · ${t("carryShort")}` : ""}`);
    if (terms.minimo) p.push(`${t("minimumShort")} ${m(terms.minimo)}`);
    if (terms.overridePct) p.push(`${t("overrideShort")} ${pctIn(terms.overridePct)}%`);
    return p.join(" + ") || t("none");
  };
}

// ---------------------------------------------------------------------------
// Extrato: pendente → aprovado → pago; contestado; ajustes; hash; CSV
// ---------------------------------------------------------------------------
const RESUMO_KEYS = ["ggr", "bonus", "chargebacks", "taxaAdmin", "imposto", "ngr", "ajustesNgr", "carryAnterior", "base", "carryNovo", "fixo", "cpa", "revshare", "override", "complemento", "estornos"] as const;
const escHtml = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
/** Extrato pronto para imprimir / salvar como PDF no navegador (mesmo modelo do holerite). Telefone sempre mascarado, como na tela. */
function printStatement(s: CommissionStatement, t: (k: string, v?: Record<string, string>) => string, m: (v: string | number) => string) {
  const w = window.open("", "_blank", "noopener=no");
  if (!w) return;
  const rows = RESUMO_KEYS.map((k) => `<tr><td>${escHtml(t(`r.${k}`))}</td><td class="n">${escHtml(m(s.resumo[k]))}</td></tr>`).join("");
  const lines = (s.lines ?? []).map((l) => `<tr><td>${escHtml(t(`type.${l.tipo}`))}</td><td>${escHtml(l.descricao)}${l.player ? ` (${escHtml(l.player.externalId)}${l.player.phoneMasked ? ` · ${escHtml(l.player.phoneMasked)}` : ""})` : ""}${l.periodoRef ? ` [${escHtml(l.periodoRef)}]` : ""}</td><td class="n">${escHtml(m(l.valor))}</td></tr>`).join("");
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escHtml(s.number ?? s.period)}</title><style>body{font:13px/1.45 system-ui,sans-serif;color:#111;margin:24px}h1{font-size:18px;margin:0 0 4px}.m{color:#555;font-size:12px}table{width:100%;border-collapse:collapse;margin-top:14px}td,th{border-bottom:1px solid #ddd;padding:5px 6px;text-align:left}.n{text-align:right;font-variant-numeric:tabular-nums}.tot{font-size:22px;font-weight:700;margin-top:12px}button{margin-bottom:12px;padding:6px 12px}@media print{button{display:none}body{margin:8mm}}</style></head><body>
<button onclick="window.print()">${escHtml(t("print"))}</button>
<h1>${escHtml(s.number ?? t("previewTitle", { period: s.period }))}</h1>
<div class="m">${escHtml(s.influencer.refId)} · ${escHtml(s.influencer.name)} · ${escHtml(s.period)} · ${escHtml(s.status)}${s.hash ? ` · hash ${escHtml(s.hash)}` : ""}</div>
<div class="tot">${escHtml(t("total"))}: ${escHtml(m(s.total))}</div>
<table>${rows}<tr><td>${escHtml(t("r.ftds"))}</td><td class="n">${escHtml(`${s.resumo.ftds} / ${s.resumo.qualificados}`)}</td></tr></table>
${lines ? `<table><tr><th>${escHtml(t("line"))}</th><th>${escHtml(t("description"))}</th><th class="n">${escHtml(t("value"))}</th></tr>${lines}</table>` : ""}
</body></html>`);
  w.document.close();
}
export function StatementModal({ id, influencerId, period, onClose }: { id: string | null; influencerId: string; period: string; onClose: () => void }) {
  const t = useTranslations("inf.statement");
  const { locale, chinese, can } = useApp();
  const err = useErrText();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["statement", id ?? `${influencerId}:${period}`], queryFn: () => (id ? f3.statement(id) : f3.influencerStatement(influencerId, period)) });
  const [action, setAction] = useState<"pay" | "contest" | "resolve" | null>(null);
  const [form, setForm] = useState({ method: "PIX", reference: "", amount: "", comment: "" });
  const [verify, setVerify] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const s = q.data;
  const m = (v: string | number) => money(v, s?.currency ?? "USD", locale, { chinese });

  async function run(f: () => Promise<CommissionStatement | unknown>) {
    setError(null);
    try {
      await f();
      setAction(null);
      qc.invalidateQueries({ queryKey: ["statement"] });
      qc.invalidateQueries({ queryKey: ["period-statements"] });
      qc.invalidateQueries({ queryKey: ["commission-periods"] });
      qc.invalidateQueries({ queryKey: ["inf-overview"] });
    } catch (e) {
      setError(err(e));
    }
  }
  return (
    <Modal open onClose={onClose} title={s?.number ?? t("previewTitle", { period })} wide>
      {!s ? (
        q.error ? <p className="text-sm text-red-300">{err(q.error)}</p> : <Skeleton className="h-60" />
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
            <StatusPill s={s.status} />
            <span>{s.influencer.refId} · {s.influencer.name} · {s.period}</span>
            {s.hash && (
              <span className="flex items-center gap-1 font-mono">
                <FileCheck2 size={12} className={s.hashOk ? "text-emerald-400" : "text-red-300"} /> {s.hash.slice(0, 12)}…
                {s.id && (
                  <button className="ml-1 underline hover:text-white" onClick={async () => setVerify((await f3.verifyStatement(s.id!)).matches)}>
                    {t("verify")}
                  </button>
                )}
                {verify !== null && <span className={verify ? "text-emerald-400" : "text-red-300"}>{verify ? t("verified") : t("mismatch")}</span>}
              </span>
            )}
          </div>
          <div className="flex items-end justify-between gap-3">
            <div>
              <div className="text-[11px] uppercase tracking-wide text-muted">{t("total")}</div>
              <div className="font-display text-5xl leading-none text-accent">{m(s.total)}</div>
            </div>
            {s.ajustesRef.length > 0 && <Pill tone="blue">{t("adjustments", { periods: s.ajustesRef.join(", ") })}</Pill>}
          </div>
          <div className="grid grid-cols-2 gap-x-6 gap-y-1.5 rounded-2xl border border-line bg-panel2/40 p-4 text-sm sm:grid-cols-4">
            {RESUMO_KEYS.map((k) => (
              <div key={k} className="flex justify-between gap-2 sm:col-span-2">
                <span className="text-xs text-muted">{t(`r.${k}`)}</span>
                <span className={cn("tabular-nums", k === "ngr" && "font-semibold")}>{m(s.resumo[k])}</span>
              </div>
            ))}
            <div className="flex justify-between gap-2 sm:col-span-2">
              <span className="text-xs text-muted">{t("r.ftds")}</span>
              <span className="tabular-nums">{s.resumo.ftds} / {s.resumo.qualificados}</span>
            </div>
          </div>
          {s.lines && s.lines.length > 0 && (
            <div className="max-h-56 overflow-y-auto rounded-2xl border border-line">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-panel">
                  <tr className="text-left text-[10px] uppercase tracking-wide text-muted">
                    <th className="px-3 py-2">{t("line")}</th>
                    <th className="px-2 py-2">{t("description")}</th>
                    <th className="px-3 py-2 text-right">{t("value")}</th>
                  </tr>
                </thead>
                <tbody>
                  {s.lines.map((l, i) => (
                    <tr key={i} className="border-t border-line/40">
                      <td className="px-3 py-1.5"><Pill tone={l.tipo === "ajuste" || l.tipo === "estorno" ? "blue" : "gray"}>{t(`type.${l.tipo}`)}</Pill></td>
                      <td className="px-2 py-1.5 text-muted">
                        {l.descricao}
                        {l.player && <span className="ml-1 font-mono">({l.player.externalId}{l.player.phoneMasked ? ` · ${l.player.phoneMasked}` : ""})</span>}
                        {l.periodoRef && <span className="ml-1">[{l.periodoRef}]</span>}
                      </td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{m(l.valor)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {s.history.length > 0 && (
            <ol className="space-y-1 text-[11px] text-muted">
              {s.history.map((h, i) => (
                <li key={i}>
                  {dateTime(h.at, locale)} · {h.byName}: {h.from ? `${h.from} → ` : ""}<b className="text-white">{h.to}</b>
                  {h.comment ? ` — ${h.comment}` : ""}
                </li>
              ))}
            </ol>
          )}
          {s.payment && (
            <p className="flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
              <CheckCircle2 size={14} /> {t("paidInfo", { amount: money(s.payment.amount, s.payment.currency, locale, { chinese }), method: s.payment.method, ref: s.payment.reference, at: dateTime(s.payment.paidAt, locale) })}
            </p>
          )}
          {action && (
            <div className="grid gap-2 rounded-2xl border border-line p-3 sm:grid-cols-3">
              {action === "pay" ? (
                <>
                  <input className="input" value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })} placeholder={t("method")} />
                  <input className="input" value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} placeholder={t("reference")} />
                  <input className="input" inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} placeholder={t("amountOpt", { total: s.total })} />
                  <button className="btn-primary sm:col-span-3" disabled={!form.method || !form.reference} onClick={() => run(() => f3.pay(s.id!, { method: form.method, reference: form.reference, ...(form.amount ? { amount: form.amount.replace(",", ".") } : {}) }))}>
                    {t("confirmPay")}
                  </button>
                </>
              ) : (
                <>
                  <input className="input sm:col-span-2" value={form.comment} onChange={(e) => setForm({ ...form, comment: e.target.value })} placeholder={t("comment")} />
                  <button className="btn-primary" disabled={!form.comment.trim()} onClick={() => run(() => (action === "contest" ? f3.contest(s.id!, form.comment) : f3.resolve(s.id!, form.comment)))}>
                    {action === "contest" ? t("contest") : t("resolve")}
                  </button>
                </>
              )}
            </div>
          )}
          {error && <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            {s.id && (
              <button className="btn-ghost" onClick={() => f3.statementCsv(s.id!)}>
                <Download size={14} /> CSV
              </button>
            )}
            <button className="btn-ghost" onClick={() => printStatement(s, t as never, m)}>
              <Printer size={14} /> PDF
            </button>
            {s.status === "pendente" && can("influencers.approve") && <button className="btn-primary" onClick={() => run(() => f3.approve(s.id!))}>{t("approve")}</button>}
            {s.status === "aprovado" && can("influencers.pay") && <button className="btn-primary" onClick={() => setAction("pay")}>{t("pay")}</button>}
            {(s.status === "pendente" || s.status === "aprovado") && s.id && <button className="btn-danger" onClick={() => setAction("contest")}><ShieldAlert size={14} /> {t("contest")}</button>}
            {s.status === "contestado" && can("influencers.approve") && <button className="btn-ghost" onClick={() => setAction("resolve")}>{t("resolve")}</button>}
            {s.status === "previa" && <span className="self-center text-xs text-muted">{t("previewNote")}</span>}
          </div>
        </div>
      )}
    </Modal>
  );
}

export { num };
