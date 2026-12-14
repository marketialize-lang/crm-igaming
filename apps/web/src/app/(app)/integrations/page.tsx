"use client";
import { useMutation, useQuery, useQueryClient, useInfiniteQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { KeyRound, Plus, ShieldAlert, Trash2, Webhook, Play, RotateCcw, Code2, ArrowRight, CheckCircle2, XCircle } from "lucide-react";
import type { ApiKeyCreated } from "@crm/shared/browser";
import { ds, type FieldMappingRule } from "@/lib/data";
import { useApp } from "@/components/providers";
import { BrandTabs, useBrandForPage } from "@/components/brand-tabs";
import { CopyButton, Empty, Modal, PageTitle } from "@/components/ui";
import { codeSamples, SAMPLE_EVENT } from "@/components/code-samples";
import { dateTime } from "@/lib/format";
import { cn } from "@/lib/cn";
import { ScreenGuide, SpreadsheetConnector } from "@/components/spreadsheet-connector";
import { ApiConnector } from "@/components/api-connector";
import { PixelConnector } from "@/components/pixel-connector";

const TRANSFORMS = ["", "cents_to_decimal", "unix_to_iso", "lowercase", "status_map"] as const;
const CRM_FIELDS = ["event_id", "type", "occurred_at", "player_id", "name", "phone", "email", "country", "currency", "amount", "transaction_id", "ref_id", "method", "gateway", "utm_source", "utm_campaign", "fbp", "fbc", "ad_id"];

export default function IntegrationsPage() {
  const t = useTranslations("integrations");
  const [brandId] = useBrandForPage();
  const { brands } = useApp();
  const brand = brands.find((b) => b.id === brandId);
  if (!brandId) return null;
  return (
    <div className="space-y-5">
      <PageTitle title={t("titleA")} accent={t("titleB")} subtitle={t("subtitle", { brand: brand?.name ?? "" })} />
      <BrandTabs />
      <ApiConnector key={brandId} brandId={brandId} />
      <div className="grid gap-5 xl:grid-cols-2">
        <ApiKeys brandId={brandId} />
        <WebhookInfo />
      </div>
      <div className="grid gap-5 xl:grid-cols-2">
        <Mapping brandId={brandId} />
        <ConnectionTest brandId={brandId} />
      </div>
      <IntegrationValidation brandId={brandId} />
      <div className="grid gap-5 xl:grid-cols-2">
        <SpreadsheetConnector brandId={brandId} />
        <ScreenGuide brandId={brandId} />
      </div>
      <PixelConnector brandId={brandId} />
      <EventsLog brandId={brandId} />
      <Examples brandId={brandId} />
    </div>
  );
}

function IntegrationValidation({ brandId }: { brandId: string }) {
  const t = useTranslations("integrations.validation");
  const { can } = useApp();
  const validate = useMutation({ mutationFn: () => ds.validateIntegration(brandId) });
  const report = validate.data;
  const missing = [...(report?.missingRequiredEvents ?? []), ...(report?.missingRecommendedEvents ?? [])];
  return (
    <section className="card space-y-4 p-5" data-tour="integration-validation">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl">{t("title")}</h2>
          <p className="mt-1 text-xs text-muted">{t("description")}</p>
        </div>
        <button className="btn-primary" onClick={() => validate.mutate()} disabled={validate.isPending || !can("settings.manage")}>
          <Play size={14} /> {validate.isPending ? t("running") : t("run")}
        </button>
      </div>
      {validate.error && <p role="alert" className="text-sm text-red-300">{t("error")}</p>}
      {report && (
        <div className="space-y-4" aria-live="polite">
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-panel2 p-4">
            <div className="grid size-16 place-items-center rounded-full border-2 border-accent text-2xl font-semibold tabular-nums">{report.score}</div>
            <div>
              <p className="font-medium">{t("score", { score: report.score })}</p>
              <p className="text-xs text-muted">{t("window", { days: report.windowDays })} · {report.timezone} · {report.currency}</p>
            </div>
          </div>
          <div className="grid gap-2 sm:grid-cols-3">
            <div className="rounded-lg border border-line p-3"><p className="text-xs text-muted">{t("events")}</p><p className="text-xl tabular-nums">{report.totals.events}</p></div>
            <div className="rounded-lg border border-line p-3"><p className="text-xs text-muted">{t("delayed")}</p><p className="text-xl tabular-nums">{report.delayedEvents}</p></div>
            <div className="rounded-lg border border-line p-3"><p className="text-xs text-muted">{t("duplicates")}</p><p className="text-xl tabular-nums">{report.duplicates.eventIds + report.duplicates.transactions}</p></div>
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <div>
              <h3 className="mb-2 text-sm font-medium">{t("missing")}</h3>
              {missing.length ? <ul className="space-y-1 text-xs text-amber-200">{missing.map((type) => <li key={type}>• {type}</li>)}</ul> : <p className="text-xs text-muted">{t("none")}</p>}
            </div>
            <div>
              <h3 className="mb-2 text-sm font-medium">{t("checks")}</h3>
              <ul className="space-y-1 text-xs text-muted">
                <li>{t("currencyIssues", { n: report.currencyIssues.mismatched + report.currencyIssues.missing })}</li>
                <li>{t("timezoneIssues", { n: report.timezoneIssues.rejectedTimestamp + report.timezoneIssues.acceptedWithoutOffset })}</li>
                <li>{t("rejected", { n: report.totals.rejected })}</li>
                {report.requiredFields.map((field) => <li key={field.field}>{field.field}: {field.count}</li>)}
              </ul>
            </div>
          </div>
          <div>
            <h3 className="mb-2 text-sm font-medium">{t("reports.title")}</h3>
            <ul className="grid gap-2 sm:grid-cols-2">{report.reports.map((item) => <li key={item.reportType} className="rounded-lg border border-line bg-panel2 p-3 text-xs">
              <p className="flex items-center justify-between gap-2"><span className="font-medium">{t(`reports.types.${item.reportType}`)}</span><span className={item.arrived ? "text-emerald-300" : "text-amber-200"}>{item.arrived ? t("reports.arrived", { n: item.events }) : t("reports.missing")}</span></p>
              {item.limitedFeatures.length > 0 && <p className="mt-1 text-muted">{t("reports.limits", { features: item.limitedFeatures.map((feature) => t(`reports.features.${feature}`)).join(", ") })}</p>}
            </li>)}</ul>
          </div>
          <details>
            <summary className="cursor-pointer text-xs text-muted">{t("byType")}</summary>
            <ul className="mt-2 grid gap-1 text-xs sm:grid-cols-2">{report.eventTypes.map((item) => <li key={item.type}>{item.type}: {item.count} ({t("rejected", { n: item.rejected })})</li>)}</ul>
          </details>
          <p className="text-[11px] text-muted">{t("privacy")}</p>
        </div>
      )}
    </section>
  );
}

function useWebhookUrl() {
  const [url, setUrl] = useState("/api/v1/events");
  useEffect(() => setUrl(`${window.location.origin}/api/v1/events`), []);
  return url;
}

function ApiKeys({ brandId }: { brandId: string }) {
  const t = useTranslations("integrations");
  const tc = useTranslations("common");
  const { locale, can } = useApp();
  const qc = useQueryClient();
  const keys = useQuery({ queryKey: ["apikeys", brandId], queryFn: () => ds.listApiKeys(brandId) });
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [ips, setIps] = useState("");
  const [created, setCreated] = useState<ApiKeyCreated | null>(null);
  const [revoke, setRevoke] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: () => ds.createApiKey(brandId, { name: name || t("defaultKeyName"), allowedIps: ips.split(/[\s,]+/).filter(Boolean) }),
    onSuccess: (k) => {
      setCreated(k);
      setOpen(false);
      setName("");
      setIps("");
      qc.invalidateQueries({ queryKey: ["apikeys", brandId] });
    },
  });
  return (
    <div className="card p-5" data-tour="api-keys">
      <div className="mb-4 flex items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 font-display text-2xl leading-none">
            <KeyRound size={18} className="text-accent" /> {t("apiKeys")}
          </h2>
          <p className="mt-1 text-xs text-muted">{t("apiKeysDesc")}</p>
        </div>
        <button className="btn-primary" data-tour="api-new-key" onClick={() => setOpen(true)} disabled={!can("apikeys.manage")}>
          <Plus size={15} /> {t("newKey")}
        </button>
      </div>
      <div className="space-y-2">
        {keys.data?.length === 0 && <Empty>{t("noKeys")}</Empty>}
        {keys.data?.map((k) => (
          <div key={k.id} className={cn("flex flex-wrap items-center gap-3 rounded-xl border border-line bg-panel2 px-3 py-2.5", k.revokedAt && "opacity-50")}>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-sm font-medium">
                {k.name}
                {k.revokedAt ? <span className="pill bg-down/15 text-down">{t("revoked")}</span> : <span className="pill bg-up/15 text-up">{t("active")}</span>}
              </div>
              <div className="truncate font-mono text-[11px] text-muted">{k.publicKey}</div>
              <div className="text-[10px] text-muted">
                {t("lastUsed")}: {k.lastUsedAt ? dateTime(k.lastUsedAt, locale) : tc("never")}
                {k.allowedIps.length > 0 && ` · IPs: ${k.allowedIps.join(", ")}`}
              </div>
            </div>
            <CopyButton text={k.publicKey} />
            {!k.revokedAt && can("apikeys.manage") && (
              <button className="btn-danger px-2.5 py-1.5 text-xs" onClick={() => setRevoke(k.id)}>
                <Trash2 size={13} /> {t("revoke")}
              </button>
            )}
          </div>
        ))}
      </div>

      <Modal open={open} onClose={() => setOpen(false)} title={t("newKey")}>
        <div className="space-y-3">
          <div>
            <label className="label">{t("keyName")}</label>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder={t("defaultKeyName")} />
          </div>
          <div>
            <label className="label">{t("allowedIps")}</label>
            <input className="input" value={ips} onChange={(e) => setIps(e.target.value)} placeholder="203.0.113.10, 198.51.100.0/24" />
            <p className="mt-1 text-[11px] text-muted">{t("allowedIpsHelp")}</p>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button className="btn-ghost" onClick={() => setOpen(false)}>
              {tc("cancel")}
            </button>
            <button className="btn-primary" onClick={() => create.mutate()} disabled={create.isPending}>
              {t("generate")}
            </button>
          </div>
        </div>
      </Modal>

      <Modal open={!!created} onClose={() => setCreated(null)} title={t("keyCreated")} wide>
        {created && (
          <div className="space-y-3">
            <p className="flex items-start gap-2 rounded-xl border border-accent/40 bg-accent/10 px-3 py-2 text-sm text-[#ffd2b0]">
              <ShieldAlert size={18} className="mt-0.5 shrink-0" /> {t("secretOnce")}
            </p>
            <Field label={t("publicKey")} value={created.publicKey} />
            <Field label={t("secret")} value={created.secret} secret />
            <Field label={t("webhookUrl")} value={created.webhookUrl} />
            <div className="flex justify-end pt-2">
              <button className="btn-primary" onClick={() => setCreated(null)}>
                {t("savedIt")}
              </button>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={!!revoke} onClose={() => setRevoke(null)} title={t("revoke")}>
        <p className="text-sm text-muted">{t("revokeConfirm")}</p>
        <div className="mt-4 flex justify-end gap-2">
          <button className="btn-ghost" onClick={() => setRevoke(null)}>
            {tc("cancel")}
          </button>
          <button
            className="btn-danger"
            onClick={async () => {
              await ds.revokeApiKey(brandId, revoke!);
              setRevoke(null);
              qc.invalidateQueries({ queryKey: ["apikeys", brandId] });
            }}
          >
            {t("revoke")}
          </button>
        </div>
      </Modal>
    </div>
  );
}

function Field({ label, value, secret }: { label: string; value: string; secret?: boolean }) {
  return (
    <div>
      <div className="label">{label}</div>
      <div className="flex items-center gap-2">
        <code className={cn("min-w-0 flex-1 break-all rounded-xl border px-3 py-2 font-mono text-xs", secret ? "border-accent/50 bg-black text-accent" : "border-line bg-black/40")}>{value}</code>
        <CopyButton text={value} />
      </div>
    </div>
  );
}

function WebhookInfo() {
  const t = useTranslations("integrations");
  const url = useWebhookUrl();
  return (
    <div className="card p-5" data-tour="webhook-url">
      <h2 className="flex items-center gap-2 font-display text-2xl leading-none">
        <Webhook size={18} className="text-accent" /> {t("webhook")}
      </h2>
      <p className="mb-4 mt-1 text-xs text-muted">{t("webhookDesc")}</p>
      <Field label={t("webhookUrl")} value={url} />
      <div className="mt-4 grid gap-2 text-xs">
        {[
          ["X-Brand-Key", t("hBrandKey")],
          ["X-Timestamp", t("hTimestamp")],
          ["X-Signature", t("hSignature")],
        ].map(([h, d]) => (
          <div key={h} className="flex gap-3 rounded-xl bg-panel2 px-3 py-2">
            <code className="w-28 shrink-0 font-mono text-accent">{h}</code>
            <span className="text-muted">{d}</span>
          </div>
        ))}
      </div>
      <div className="mt-4 rounded-xl border border-line bg-black/30 p-3 text-xs text-muted">
        <b className="text-white">{t("minimumTitle")}</b> {t("minimumDesc")}
      </div>
    </div>
  );
}

function Mapping({ brandId }: { brandId: string }) {
  const t = useTranslations("integrations");
  const tc = useTranslations("common");
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["mapping", brandId], queryFn: () => ds.getFieldMapping(brandId) });
  const [rules, setRules] = useState<FieldMappingRule[]>([]);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (q.data) setRules(q.data.rules);
  }, [q.data]);
  const update = (i: number, patch: Partial<FieldMappingRule>) => setRules((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  async function save() {
    await ds.putFieldMapping(brandId, rules.filter((r) => r.from && r.to));
    qc.invalidateQueries({ queryKey: ["mapping", brandId] });
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }
  return (
    <div className="card p-5" data-tour="field-mapping">
      <h2 className="font-display text-2xl leading-none">{t("mapping")}</h2>
      <p className="mb-4 mt-1 text-xs text-muted">{t("mappingDesc")}</p>
      <div className="space-y-2">
        <div className="hidden grid-cols-[1fr_auto_1fr_1fr_auto] gap-2 px-1 text-[10px] uppercase tracking-wide text-muted sm:grid">
          <span>{t("from")}</span>
          <span />
          <span>{t("to")}</span>
          <span>{t("transform")}</span>
          <span />
        </div>
        {rules.map((r, i) => (
          <div key={i} className="grid grid-cols-[1fr_auto_1fr] gap-2 sm:grid-cols-[1fr_auto_1fr_1fr_auto]">
            <input className="input font-mono text-xs" value={r.from} placeholder="user_phone" onChange={(e) => update(i, { from: e.target.value })} />
            <ArrowRight size={14} className="self-center text-muted" />
            <select className="input text-xs" value={r.to} onChange={(e) => update(i, { to: e.target.value })}>
              <option value="">—</option>
              {CRM_FIELDS.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
            <select className="input col-span-2 text-xs sm:col-span-1" value={r.transform ?? ""} onChange={(e) => update(i, { transform: (e.target.value || undefined) as FieldMappingRule["transform"] })}>
              {TRANSFORMS.map((x) => (
                <option key={x} value={x}>
                  {x ? t(`tf.${x}`) : t("tf.none")}
                </option>
              ))}
            </select>
            <button className="btn-ghost px-2" onClick={() => setRules((rs) => rs.filter((_, j) => j !== i))} aria-label={tc("delete")}>
              <Trash2 size={14} />
            </button>
          </div>
        ))}
        {rules.length === 0 && <Empty>{t("noRules")}</Empty>}
      </div>
      <div className="mt-3 flex justify-between gap-2">
        <button className="btn-ghost text-xs" onClick={() => setRules((r) => [...r, { from: "", to: "" }])}>
          <Plus size={14} /> {t("addRule")}
        </button>
        <button className="btn-primary text-xs" onClick={save}>
          {saved ? tc("saved") : tc("save")}
        </button>
      </div>
    </div>
  );
}

function ConnectionTest({ brandId }: { brandId: string }) {
  const t = useTranslations("integrations");
  const [text, setText] = useState(JSON.stringify(SAMPLE_EVENT, null, 2));
  const test = useMutation({
    mutationFn: async () => {
      let sample: unknown;
      try {
        sample = JSON.parse(text);
      } catch {
        return { ok: false, rulesApplied: 0, results: [{ ok: false, mapped: {}, reason: t("invalidJson") }] };
      }
      return ds.connectionTest(brandId, sample);
    },
  });
  return (
    <div className="card p-5" data-tour="api-test">
      <h2 className="font-display text-2xl leading-none">{t("test")}</h2>
      <p className="mb-3 mt-1 text-xs text-muted">{t("testDesc")}</p>
      <textarea className="input h-44 font-mono text-xs" value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} />
      <button className="btn-primary mt-3" onClick={() => test.mutate()} disabled={test.isPending}>
        <Play size={14} /> {t("runTest")}
      </button>
      {test.error && <p role="alert" className="mt-3 rounded-xl bg-down/10 px-3 py-2 text-sm text-down">{t("testError")}</p>}
      {test.data && (
        <div className="mt-3 space-y-2">
          <p className={cn("flex items-center gap-2 rounded-xl px-3 py-2 text-sm", test.data.ok ? "bg-up/10 text-up" : "bg-down/10 text-down")}>
            {test.data.ok ? <CheckCircle2 size={16} /> : <XCircle size={16} />}
            {test.data.ok ? t("testOk") : t("testFail")}
          </p>
          <p className="text-xs text-muted">{t("rulesApplied")}: {test.data.rulesApplied}</p>
          {test.data.results.length === 0 ? <p role="status" className="rounded-lg bg-panel2 px-3 py-2 text-sm text-muted">{t("emptyTestResult")}</p> : test.data.results.map((result, i) => (
            <section key={i} className="space-y-2 rounded-xl border border-line bg-panel2 p-3" aria-label={t("eventResult", { number: i + 1 })}>
              <h3 className="text-sm font-medium">{t("eventResult", { number: i + 1 })}{result.type ? ` · ${result.type}` : ""}</h3>
              <p className={cn("text-sm", result.ok ? "text-up" : "text-down")}>{result.ok ? t("testOk") : t("testFail")}</p>
              {result.reason && <p className="break-words text-xs text-muted"><span className="font-medium">{t("reason")}:</span> {result.reason}</p>}
              {result.details != null && <div><p className="text-xs font-medium text-muted">{t("details")}</p><pre className="mt-1 max-h-36 overflow-auto rounded-lg border border-line bg-black/30 p-2 text-[11px] text-[#cfd2d8]">{JSON.stringify(result.details, null, 2)}</pre></div>}
              <div><p className="text-xs font-medium text-muted">{t("mappedData")}</p><pre className="mt-1 max-h-48 overflow-auto rounded-lg border border-line bg-black/30 p-2 text-[11px] text-[#cfd2d8]">{JSON.stringify(result.mapped, null, 2)}</pre></div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

function EventsLog({ brandId }: { brandId: string }) {
  const t = useTranslations("integrations");
  const { locale } = useApp();
  const qc = useQueryClient();
  const [status, setStatus] = useState("");
  const q = useInfiniteQuery({
    queryKey: ["events", brandId, status],
    queryFn: ({ pageParam }) => ds.listEvents(brandId, { status: status || undefined, cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (l) => l.nextCursor,
    refetchInterval: 10_000,
  });
  const rows = q.data?.pages.flatMap((p) => p.items) ?? [];
  const color: Record<string, string> = { accepted: "bg-up/15 text-up", processed: "bg-up/15 text-up", duplicate: "bg-white/10 text-muted", rejected: "bg-down/15 text-down", failed: "bg-down/15 text-down" };
  return (
    <div className="card overflow-hidden" data-tour="events-log">
      <div className="flex flex-wrap items-center justify-between gap-2 p-5 pb-3">
        <div>
          <h2 className="font-display text-2xl leading-none">{t("eventsLog")}</h2>
          <p className="mt-1 text-xs text-muted">{t("eventsLogDesc")}</p>
        </div>
        <select className="input w-auto text-xs" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">{t("allStatuses")}</option>
          {["accepted", "duplicate", "rejected", "processed", "failed"].map((s) => (
            <option key={s} value={s}>
              {t(`st.${s}`)}
            </option>
          ))}
        </select>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-xs">
          <thead>
            <tr className="border-y border-line/60 text-left text-[10px] uppercase tracking-wide text-muted">
              <th className="px-5 py-2 font-medium">{t("receivedAt")}</th>
              <th className="px-2 py-2 font-medium">{t("type")}</th>
              <th className="px-2 py-2 font-medium">event_id</th>
              <th className="px-2 py-2 font-medium">player_id</th>
              <th className="px-2 py-2 font-medium">{t("status")}</th>
              <th className="px-5 py-2" />
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="px-5 py-6 text-center text-muted">
                  {t("noEvents")}
                </td>
              </tr>
            )}
            {rows.map((e) => (
              <tr key={e.id} className="border-b border-line/40">
                <td className="whitespace-nowrap px-5 py-2 text-muted">{dateTime(e.receivedAt, locale)}</td>
                <td className="px-2 py-2 font-mono">{e.type}</td>
                <td className="px-2 py-2 font-mono text-muted">{e.eventId}</td>
                <td className="px-2 py-2 font-mono text-muted">{e.playerId}</td>
                <td className="px-2 py-2">
                  <span className={cn("pill", color[e.status])}>{t(`st.${e.status}`)}</span>
                  {e.reason && <div className="mt-0.5 max-w-xs truncate text-[10px] text-down">{e.reason}</div>}
                </td>
                <td className="px-5 py-2 text-right">
                  {(e.status === "rejected" || e.status === "failed") && (
                    <button
                      className="btn-ghost px-2 py-1 text-[11px]"
                      onClick={async () => {
                        await ds.reprocessEvent(brandId, e.id);
                        qc.invalidateQueries({ queryKey: ["events", brandId] });
                      }}
                    >
                      <RotateCcw size={12} /> {t("reprocess")}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {q.hasNextPage && (
        <div className="p-3">
          <button className="btn-ghost w-full text-xs" onClick={() => q.fetchNextPage()}>
            {t("loadMore")}
          </button>
        </div>
      )}
    </div>
  );
}

function Examples({ brandId }: { brandId: string }) {
  const t = useTranslations("integrations");
  const url = useWebhookUrl();
  const keys = useQuery({ queryKey: ["apikeys", brandId], queryFn: () => ds.listApiKeys(brandId) });
  const key = keys.data?.find((k) => !k.revokedAt)?.publicKey ?? "brk_live_SUA_CHAVE";
  const samples = codeSamples(url, key);
  const langs = Object.keys(samples) as (keyof typeof samples)[];
  const [lang, setLang] = useState<keyof typeof samples>("Node");
  return (
    <div className="card p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 font-display text-2xl leading-none">
            <Code2 size={18} className="text-accent" /> {t("examples")}
          </h2>
          <p className="mt-1 text-xs text-muted">{t("examplesDesc")}</p>
        </div>
        <div className="flex flex-wrap gap-1 rounded-xl border border-line bg-panel2 p-0.5">
          {langs.map((l) => (
            <button key={l} onClick={() => setLang(l)} className={cn("rounded-lg px-3 py-1.5 text-xs font-semibold", lang === l ? "bg-accent text-black" : "text-muted hover:text-white")}>
              {l}
            </button>
          ))}
        </div>
      </div>
      <div className="relative">
        <div className="absolute right-2 top-2">
          <CopyButton text={samples[lang]} />
        </div>
        <pre className="max-h-[420px] overflow-auto rounded-xl border border-line bg-black/50 p-4 text-[12px] leading-relaxed text-[#d7dae0]">
          <code>{samples[lang]}</code>
        </pre>
      </div>
    </div>
  );
}
