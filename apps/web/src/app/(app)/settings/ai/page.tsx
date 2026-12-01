"use client";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { ArrowLeft, Bot, KeyRound, LifeBuoy, Save, Trash2, Zap } from "lucide-react";
import { aiApi, supportApi, type AiAutonomy, type AiProvider, type AiSettings, type TokenAccount } from "@/lib/data";
import { useApp } from "@/components/providers";
import { PageTitle, Skeleton } from "@/components/ui";
import { Field, Pill, QueryError, ReadOnlyNote } from "@/components/p2";
import { BuyCreditsButton, useAiError } from "@/components/ai";
import { cn } from "@/lib/cn";

const PROVIDERS: AiProvider[] = ["anthropic", "openai", "openai_compat"];
const AUTONOMY: AiAutonomy[] = ["sugerir", "aprovar", "piloto"];
const usd = (v: number) => `US$ ${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: v < 1 ? 4 : 2 })}`;

export default function AiSettingsPage() {
  const t = useTranslations("ai.settings");
  const ta = useTranslations("ai.agents");
  const { can, user } = useApp();
  const q = useQuery({ queryKey: ["ai-settings"], queryFn: aiApi.settings, retry: false, enabled: can("settings.manage") });
  return (
    <div className="space-y-5">
      <PageTitle title={t("titleA")} accent={t("titleB")} subtitle={t("subtitle")} actions={<>
        {can("settings.manage") && <>
          <Link href="/settings/ai/agents" className="btn-ghost">{ta("title")}</Link>
          <Link href="/settings/ai/media" className="btn-ghost">{ta("image")}</Link>
        </>}
        <Link href="/settings" className="btn-ghost"><ArrowLeft size={14} /> {t("back")}</Link>
      </>} />
      <ReadOnlyNote />
      {!can("settings.manage") ? (
        <p className="rounded-xl border border-line px-4 py-6 text-sm text-muted">{t("noPermission", { role: user.role })}</p>
      ) : q.isLoading ? (
        <Skeleton className="h-80" />
      ) : q.error || !q.data ? (
        <QueryError error={q.error} />
      ) : (
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <AiForm s={q.data} />
          <div className="space-y-5">
            {can("users.manage") && <TokenAccountCard />}
            <UsageCard s={q.data} />
            <SupportCard />
          </div>
        </div>
      )}
    </div>
  );
}

function AiForm({ s }: { s: AiSettings }) {
  const t = useTranslations("ai.settings");
  const tt = useTranslations("ai.tokens");
  const { readOnly } = useApp();
  const qc = useQueryClient();
  const err = useAiError();
  const [f, setF] = useState({
    enabled: s.enabled, provider: s.provider, model: s.model, baseUrl: s.baseUrl ?? "", apiKey: "", cap: String(s.monthlyCapUsd), autonomy: s.autonomy, pilot: String(s.pilotDailyCap),
    pin: s.priceInPerMtok == null ? "" : String(s.priceInPerMtok), pout: s.priceOutPerMtok == null ? "" : String(s.priceOutPerMtok),
  });
  const [removeKey, setRemoveKey] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => setMsg(null), [f]);
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const save = useMutation({
    mutationFn: () =>
      aiApi.putSettings({
        enabled: f.enabled, provider: f.provider, model: f.model.trim(), baseUrl: f.baseUrl.trim() || null,
        ...(removeKey ? { apiKey: "" } : f.apiKey.trim() ? { apiKey: f.apiKey.trim() } : {}),
        monthlyCapUsd: Number(f.cap) || 0, autonomy: f.autonomy, pilotDailyCap: Math.max(0, Math.floor(Number(f.pilot) || 0)),
        priceInPerMtok: f.pin === "" ? null : Number(f.pin), priceOutPerMtok: f.pout === "" ? null : Number(f.pout),
      }),
    onSuccess: (d) => {
      qc.setQueryData(["ai-settings"], d);
      qc.invalidateQueries({ queryKey: ["ai-status"] });
      set({ apiKey: "" });
      setRemoveKey(false);
      setMsg({ ok: true, text: t("saved") });
    },
    onError: (e) => setMsg({ ok: false, text: err(e) }),
  });
  const test = useMutation({
    mutationFn: aiApi.test,
    onSuccess: (result) => setMsg({
      ok: result.text.ok && result.image.ok,
      text: `${t("testText")}: ${result.text.ok ? t("testOk") : t("testFailed")} · ${t("testImage")}: ${result.image.ok ? t("testOk") : t("testFailed")}`,
    }),
    onError: (e) => setMsg({ ok: false, text: err(e) }),
  });
  const models = s.suggestions[f.provider] ?? [];
  return (
    <div className="card space-y-5 p-5" data-tour="ai-settings">
      <div>
        <h2 className="flex items-center gap-2 font-display text-2xl leading-none">
          <Bot size={18} className="text-accent" /> {t("cardTitle")}
        </h2>
        <p className="mt-1 text-xs text-muted">{t("cardDesc")}</p>
      </div>

      <div>
        <span className="label">{t("provider")}</span>
        <div className="flex flex-wrap gap-2" data-tour="ai-provider">
          {PROVIDERS.map((p) => (
            <button key={p} type="button" className={cn("chip", f.provider === p && "border-accent text-white")} onClick={() => set({ provider: p, model: f.provider === p ? f.model : "" })}>
              {t(`providers.${p}`)}
            </button>
          ))}
          {s.vendorBaseUrl && (
            <button type="button" className="chip" onClick={() => set({ provider: "openai_compat", baseUrl: s.vendorBaseUrl ?? "", model: "" })}>
              {tt("vendor")}
            </button>
          )}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("model")} hint={t("modelHint")}>
          <input className="input font-mono text-xs" list="ai-models" value={f.model} maxLength={100} onChange={(e) => set({ model: e.target.value })} placeholder={models[0] ?? ""} />
          <datalist id="ai-models">
            {models.map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
        </Field>
        <Field label={f.provider === "openai_compat" ? t("baseUrlRequired") : t("baseUrl")} hint={f.provider === "openai_compat" ? t("baseUrlCompatHint") : t("baseUrlHint", { url: s.defaults.baseUrl })}>
          <input className="input font-mono text-xs" type="url" value={f.baseUrl} onChange={(e) => set({ baseUrl: e.target.value })} placeholder={f.provider === "openai_compat" ? "https://api.exemplo.com/v1" : s.defaults.baseUrl} />
        </Field>
      </div>

      <Field label={t("apiKey")} hint={s.hasKey ? t("keyKept", { last4: s.keyLast4 ?? "" }) : t("keyHint")}>
        <div className="flex gap-2">
          <div className="relative flex-1">
            <KeyRound size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input className="input pl-9" type="password" autoComplete="new-password" value={f.apiKey} onChange={(e) => set({ apiKey: e.target.value })} placeholder={s.hasKey ? `••••••••${s.keyLast4 ?? ""}` : "sk-…"} disabled={removeKey} />
          </div>
          {s.hasKey && (
            <button type="button" className={cn("btn-ghost", removeKey && "border-red-500 text-red-300")} onClick={() => setRemoveKey((v) => !v)}>
              <Trash2 size={14} /> {removeKey ? t("keyWillRemove") : t("keyRemove")}
            </button>
          )}
        </div>
        <p className="mt-1 text-[11px] text-muted">{t("keyStored")}</p>
      </Field>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("cap")} hint={t("capHint")}>
          <input className="input" type="number" min={0} step="1" value={f.cap} onChange={(e) => set({ cap: e.target.value })} />
        </Field>
        <div className="flex items-end pb-2 text-xs text-muted">{t("costNote")}</div>
      </div>

      <div data-tour="ai-autonomy">
        <span className="label">{t("autonomy")}</span>
        <div className="grid gap-2 sm:grid-cols-3">
          {AUTONOMY.map((a) => (
            <button key={a} type="button" onClick={() => set({ autonomy: a })} className={cn("rounded-xl border px-3 py-2.5 text-left text-sm", f.autonomy === a ? "border-accent bg-accent/10" : "border-line bg-panel2 hover:border-white/30")}>
              <div className="flex items-center gap-2 font-medium">
                {t(`autonomies.${a}`)} {a === "aprovar" && <Pill tone="green">{t("default")}</Pill>}
              </div>
              <p className="mt-1 text-[11px] text-muted">{t(`autonomyDesc.${a}`)}</p>
            </button>
          ))}
        </div>
        {f.autonomy === "piloto" && (
          <div className="mt-3 max-w-xs">
            <Field label={t("pilotCap")} hint={t("pilotCapHint")}>
              <input className="input" type="number" min={0} max={1000} value={f.pilot} onChange={(e) => set({ pilot: e.target.value })} />
            </Field>
          </div>
        )}
        <p className="mt-2 text-[11px] text-muted">{t("guardNote")}</p>
      </div>

      <details className="rounded-xl border border-line px-3 py-2">
        <summary className="cursor-pointer text-sm text-muted">{t("advanced")}</summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label={t("priceIn")} hint={t("priceHint", { v: s.defaults.price.in })}>
            <input className="input" type="number" min={0} step="0.01" value={f.pin} onChange={(e) => set({ pin: e.target.value })} />
          </Field>
          <Field label={t("priceOut")} hint={t("priceHint", { v: s.defaults.price.out })}>
            <input className="input" type="number" min={0} step="0.01" value={f.pout} onChange={(e) => set({ pout: e.target.value })} />
          </Field>
        </div>
      </details>

      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-primary" disabled={readOnly || save.isPending || !f.model.trim()} onClick={() => save.mutate()}>
          <Save size={14} /> {t("save")}
        </button>
        <button className="btn-ghost" disabled={readOnly || test.isPending || !s.configured} onClick={() => test.mutate()}>
          <Zap size={14} /> {test.isPending ? "…" : t("test")}
        </button>
        {msg && <span className={cn("text-sm", msg.ok ? "text-up" : "text-red-300")}>{msg.text}</span>}
      </div>
      <div className="border-t border-line/60 pt-4">
        <p className="mb-2 text-xs text-muted">{t("noKeyHelp")}</p>
        <BuyCreditsButton />
      </div>
    </div>
  );
}

function TokenAccountCard() {
  const q = useQuery({ queryKey: ["ai-token-account"], queryFn: aiApi.tokenAccount, refetchInterval: 60_000, retry: false });
  if (q.isLoading) return <Skeleton className="h-40" />;
  if (q.error) return <QueryError error={q.error} />;
  return <TokenAccountEditor account={q.data ?? null} />;
}

function TokenAccountEditor({ account }: { account: TokenAccount | null }) {
  const t = useTranslations("ai.tokens");
  const { readOnly, locale } = useApp();
  const qc = useQueryClient();
  const error = useAiError();
  const estimate = account?.source === "estimate" ? account : null;
  const [credit, setCredit] = useState("");
  const [warning, setWarning] = useState(String(estimate?.warningPercent ?? 20));
  const [critical, setCritical] = useState(String(estimate?.criticalPercent ?? 10));
  const save = useMutation({
    mutationFn: () => aiApi.putTokenAccount({
      ...(credit === "" ? {} : { credit: Number(credit) }),
      warningPercent: Number(warning),
      criticalPercent: Number(critical),
    }),
    onSuccess: (value) => {
      qc.setQueryData(["ai-token-account"], value);
      qc.invalidateQueries({ queryKey: ["ai-status"] });
      setCredit("");
    },
  });
  const alert = account?.level;
  return (
    <section className="card space-y-4 p-5" data-tour="ai-token-account">
      <h2 className="font-display text-2xl">{t("title")}</h2>
      {estimate ? (
        <p className="text-sm">{t("estimate", { amount: new Intl.NumberFormat(locale).format(estimate.remaining) })}</p>
      ) : <p className="text-sm text-muted">{t("unconfigured")}</p>}
      {alert && <p className="text-sm text-amber-200" role="status">{t(alert)}</p>}
      <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); save.mutate(); }}>
        <Field label={t("credit")} hint={t("creditHint")}>
          <input className="input" type="number" min={0} max={1_000_000_000_000} step={1} value={credit} required={!estimate} onChange={(e) => setCredit(e.target.value)} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("warningPercent")}>
            <input className="input" type="number" min={2} max={100} step={1} required value={warning} onChange={(e) => setWarning(e.target.value)} />
          </Field>
          <Field label={t("criticalPercent")}>
            <input className="input" type="number" min={1} max={99} step={1} required value={critical} onChange={(e) => setCritical(e.target.value)} />
          </Field>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className="btn-ghost" disabled={readOnly || save.isPending} type="submit">{t("save")}</button>
          <BuyCreditsButton recharge />
        </div>
        {save.error && <p role="alert" className="text-sm text-red-300">{error(save.error)}</p>}
        {save.isSuccess && <p role="status" className="text-sm text-up">{t("saved")}</p>}
      </form>
    </section>
  );
}

function UsageCard({ s }: { s: AiSettings }) {
  const t = useTranslations("ai.settings");
  const tt = useTranslations("ai.tokens");
  const { locale } = useApp();
  const number = new Intl.NumberFormat(locale);
  const u = useQuery({ queryKey: ["ai-usage"], queryFn: aiApi.usage, retry: false });
  const pct = s.monthlyCapUsd > 0 ? Math.min(100, (s.spentMonthUsd / s.monthlyCapUsd) * 100) : 100;
  return (
    <div className="card space-y-3 p-5" data-tour="ai-usage">
      <h2 className="font-display text-2xl leading-none">{t("usage")}</h2>
      <div>
        <div className="mb-1 flex justify-between text-xs">
          <span>{usd(s.spentMonthUsd)}</span>
          <span className="text-muted">{t("ofCap", { cap: usd(s.monthlyCapUsd) })}</span>
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-line">
          <div className={cn("h-full rounded-full", pct >= 90 ? "bg-down" : "bg-accent")} style={{ width: `${pct}%` }} />
        </div>
        <p className="mt-1 text-[11px] text-muted">{t("estimated")}</p>
      </div>
      {u.data && u.data.month.length > 0 ? (
        <table className="w-full text-xs">
          <thead className="text-left text-muted">
            <tr>
              <th className="py-1">{t("function")}</th>
              <th className="text-right">{t("calls")}</th>
              <th className="text-right">{t("tokens")}</th>
              <th className="text-right">{t("cost")}</th>
            </tr>
          </thead>
          <tbody>
            {u.data.month.map((r) => (
              <tr key={r.fn} className="border-t border-line/40">
                <td className="py-1">{t.has(`fn.${r.fn}`) ? t(`fn.${r.fn}`) : r.fn}</td>
                <td className="text-right">{r.calls}</td>
                <td className="text-right">{(r.input_tokens + r.output_tokens).toLocaleString()}</td>
                <td className="text-right">{usd(r.cost_usd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="text-xs text-muted">{t("noUsage")}</p>
      )}
      {u.error && <QueryError error={u.error} />}
      {u.data?.top && (
        <p className="text-sm">{tt("top", {
          agent: u.data.top.agent_name ?? (t.has(`fn.${u.data.top.fn}`) ? t(`fn.${u.data.top.fn}`) : u.data.top.fn),
          model: u.data.top.model,
          tokens: number.format(u.data.top.tokens),
        })}</p>
      )}
      {!!u.data?.days.length && (
        <details data-tour="ai-token-usage">
          <summary className="cursor-pointer text-sm">{tt("byDay")}</summary>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-left text-muted">
                <tr>
                  <th>{tt("day")}</th><th>{tt("brand")}</th><th>{t("function")}</th><th>{t("model")}</th>
                  <th className="text-right">{t("tokens")}</th>
                </tr>
              </thead>
              <tbody>
                {u.data.days.map((row) => (
                  <tr key={[row.day, row.brand_id, row.agent_id, row.fn, row.model].join(":")} className="border-t border-line/40">
                    <td>{row.day}</td><td>{row.brand_name ?? "—"}</td>
                    <td>{row.agent_name ?? (t.has(`fn.${row.fn}`) ? t(`fn.${row.fn}`) : row.fn)}</td><td>{row.model}</td>
                    <td className="text-right">{number.format(row.tokens)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </div>
  );
}

function SupportCard() {
  const t = useTranslations("support");
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["support"], queryFn: supportApi.get, retry: false });
  const [f, setF] = useState({ whatsapp: "", telegram: "", email: "", firstResponseBusinessDays: null as number | null });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    if (q.data) setF({ whatsapp: q.data.whatsapp ? `+${q.data.whatsapp}` : "", telegram: q.data.telegram ? `@${q.data.telegram}` : "", email: q.data.email ?? "", firstResponseBusinessDays: q.data.firstResponseBusinessDays });
  }, [q.data]);
  const save = useMutation({
    mutationFn: () => supportApi.put(f),
    onSuccess: (d) => {
      qc.setQueryData(["support"], d);
      setMsg({ ok: true, text: t("saved") });
    },
    onError: (e) => setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }),
  });
  if (!q.data?.canEdit) return null;
  return (
    <div className="card space-y-3 p-5" data-tour="support-config">
      <div>
        <h2 className="flex items-center gap-2 font-display text-2xl leading-none">
          <LifeBuoy size={18} className="text-accent" /> {t("cardTitle")}
        </h2>
        <p className="mt-1 text-xs text-muted">{t("cardDesc")}</p>
      </div>
      <Field label={t("whatsappLabel")} hint={t("whatsappHint")}>
        <input className="input" value={f.whatsapp} onChange={(e) => setF({ ...f, whatsapp: e.target.value })} placeholder="+55 11 99999-0000" />
      </Field>
      <Field label={t("telegramLabel")}>
        <input className="input" value={f.telegram} onChange={(e) => setF({ ...f, telegram: e.target.value })} placeholder="@meu_suporte" />
      </Field>
      <Field label={t("emailLabel")}>
        <input className="input" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} placeholder="suporte@exemplo.com" />
      </Field>
      <Field label={t("responseDaysLabel")} hint={t("responseDaysHint")}>
        <input className="input" type="number" min={1} max={30} value={f.firstResponseBusinessDays ?? ""} onChange={(e) => setF({ ...f, firstResponseBusinessDays: e.target.value ? Number(e.target.value) : null })} />
      </Field>
      <p className="text-[11px] text-muted">{t("envNote", { source: t(`source.${q.data.source}`) })}</p>
      <div className="flex items-center gap-3">
        <button className="btn-primary" onClick={() => save.mutate()} disabled={save.isPending}>
          <Save size={14} /> {t("save")}
        </button>
        {msg && <span className={cn("text-sm", msg.ok ? "text-up" : "text-red-300")}>{msg.text}</span>}
      </div>
    </div>
  );
}
