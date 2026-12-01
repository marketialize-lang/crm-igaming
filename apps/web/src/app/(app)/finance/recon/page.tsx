"use client";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Upload, Wand2 } from "lucide-react";
import { fin, n2 } from "@/lib/finance";
import { useErrText, useHas } from "@/components/money-common";
import { Empty, Field, Pill, QueryError, Skeleton, useLists, useRefresh } from "../parts";

export default function ReconPage() {
  const t = useTranslations("finance");
  const err = useErrText();
  const has = useHas();
  const refresh = useRefresh();
  const lists = useLists();
  const [accountId, setAccountId] = useState("");
  const [status, setStatus] = useState("pending");
  const [csv, setCsv] = useState("");
  const [msg, setMsg] = useState("");
  const acc = accountId || lists.data?.accounts.find((a) => a.active)?.id || "";
  const q = useQuery({ queryKey: ["fin-recon", acc, status], queryFn: () => fin.reconLines(acc, status), enabled: !!acc });
  const run = (p: Promise<unknown>, ok?: (r: never) => string) => { setMsg(""); p.then((r) => { if (ok) setMsg((ok as (x: unknown) => string)(r)); refresh(); }).catch((e) => setMsg(err(e))); };
  return (
    <div className="space-y-4" data-tour="fin-recon">
      <p className="text-sm text-muted">{t("rec.note")}</p>
      <div className="flex flex-wrap items-end gap-2">
        <Field label={t("f.account")}><select className="input" value={acc} onChange={(e) => setAccountId(e.target.value)}>{lists.data?.accounts.filter((a) => a.active).map((a) => <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>)}</select></Field>
        <Field label={t("f.status")}><select className="input" value={status} onChange={(e) => setStatus(e.target.value)}>{["pending", "matched", "ignored"].map((s) => <option key={s} value={s}>{t(`rec.st.${s}`)}</option>)}</select></Field>
        {has("finance.manage") && <button className="btn-ghost" disabled={!acc} onClick={() => run(fin.reconAuto(acc), (r) => t("rec.autoDone", { n: (r as { matched: number }).matched }))}><Wand2 size={14} /> {t("rec.auto")}</button>}
      </div>
      {has("finance.manage") && (
        <div className="card space-y-2 p-4"><h3 className="font-display text-lg">{t("rec.import")}</h3>
          <input type="file" accept=".csv,text/csv,text/plain" className="text-sm" onChange={(e) => e.target.files?.[0]?.text().then(setCsv)} />
          <textarea className="input h-24 font-mono text-xs" placeholder="date;description;amount" value={csv} onChange={(e) => setCsv(e.target.value)} />
          <button className="btn-primary" disabled={!csv || !acc} onClick={() => run(fin.reconImport({ accountId: acc, csv }).then((r) => { setCsv(""); return r; }), (r) => t("rec.imported", r as { imported: number; duplicates: number; rejected: number }))}><Upload size={14} /> {t("rec.importBtn")}</button></div>
      )}
      {msg && <p className="text-sm text-muted">{msg}</p>}
      {q.error && <QueryError error={q.error} />}
      {q.isLoading && <Skeleton className="h-40" />}
      {q.data && (q.data.items.length === 0 ? <Empty>{t("empty")}</Empty> : (
        <div className="card divide-y divide-line/40">{q.data.items.map((l) => (
          <div key={l.id} className="space-y-1 p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2"><span><span className="text-muted">{l.date}</span> · {l.description}</span><span className={`font-display text-lg tabular-nums ${Number(l.amount) < 0 ? "text-red-300" : "text-green-300"}`}>{n2(l.amount)}</span></div>
            {status === "pending" && has("finance.manage") && (
              <div className="flex flex-wrap items-center gap-2">
                {l.suggestions.map((s) => <button key={s.id} className="btn-ghost px-2 py-1 text-xs" onClick={() => run(fin.reconMatch(l.id, s.kind === "entry" ? { entryId: s.id } : { settlementId: s.id }))}><Pill tone={s.score >= 85 ? "green" : "yellow"}>{s.score}</Pill> {s.description} · {s.date} · {n2(s.amount)}</button>)}
                {l.suggestions.length === 0 && <span className="text-xs text-muted">{t("rec.noSuggestion")}</span>}
                <button className="btn-ghost ml-auto px-2 py-1 text-xs" onClick={() => run(fin.reconSet(l.id, "ignore"))}>{t("rec.ignore")}</button>
              </div>)}
            {status !== "pending" && has("finance.manage") && <button className="btn-ghost px-2 py-1 text-xs" onClick={() => run(fin.reconSet(l.id, "unmatch"))}>{t("rec.unmatch")}</button>}
          </div>))}</div>))}
      <ProviderRecon accountId={acc} />
    </div>
  );
}

function ProviderRecon({ accountId }: { accountId: string }) {
  const t = useTranslations("finance.rec");
  const err = useErrText();
  const has = useHas();
  const refresh = useRefresh();
  const [provider, setProvider] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("pix");
  const [columns, setColumns] = useState({ transactionId: "transaction_id", date: "date", amount: "amount", currency: "currency", fee: "fee", status: "status" });
  const [delimiter, setDelimiter] = useState(",");
  const [toleranceMinutes, setToleranceMinutes] = useState(1440);
  const [webhookSecret, setWebhookSecret] = useState("");
  const [apiSecret, setApiSecret] = useState("");
  const [apiAuthHeader, setApiAuthHeader] = useState("Authorization");
  const [pollUrl, setPollUrl] = useState("");
  const [pollIntervalSeconds, setPollIntervalSeconds] = useState("");
  const [adapterConfig, setAdapterConfig] = useState("{}");
  const [webhookDetails, setWebhookDetails] = useState<{ path?: string; secret?: string; apiSecret?: string } | null>(null);
  const [csv, setCsv] = useState("");
  const [status, setStatus] = useState("open");
  const [msg, setMsg] = useState("");
  const maps = useQuery({ queryKey: ["fin-provider-mappings", accountId], queryFn: () => fin.providerMappings(accountId), enabled: !!accountId });
  const items = useQuery({ queryKey: ["fin-provider-recon", accountId, status], queryFn: () => fin.providerReconItems(accountId, status), enabled: !!accountId });
  const run = (p: Promise<unknown>, ok?: (r: never) => string) => { setMsg(""); p.then((r) => { if (ok) setMsg((ok as (x: unknown) => string)(r)); refresh(); }).catch((e) => setMsg(err(e))); };
  const save = () => {
    let parsedAdapterConfig: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(adapterConfig);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("object required");
      parsedAdapterConfig = parsed as Record<string, unknown>;
    } catch {
      setMsg(t("adapterConfigInvalid"));
      return;
    }
    setWebhookDetails(null);
    run(fin.saveProviderMapping({ accountId, provider, paymentMethod, columns, delimiter, toleranceMinutes, webhookSecret: webhookSecret || undefined, apiSecret: apiSecret || undefined, apiAuthHeader, pollUrl: pollUrl || undefined, pollIntervalSeconds: pollIntervalSeconds ? Number(pollIntervalSeconds) : undefined, adapterConfig: parsedAdapterConfig }), (r) => {
      const saved = r as { webhookSecret?: string; apiSecret?: string; webhookPath: string };
      setWebhookSecret(""); setApiSecret("");
      setWebhookDetails(saved);
      return t("mappingSaved");
    });
  };
  const importFile = () => run(fin.importProvider({ accountId, provider, csv }).then((r) => { setCsv(""); return r; }), (raw) => {
    const r = raw as { imported: number; rejected: number; issues: number };
    return t("providerImported", r);
  });
  const resolve = (id: string) => {
    const note = window.prompt(t("resolvePrompt"));
    if (note?.trim()) run(fin.resolveProviderRecon(id, note.trim()), () => t("resolved"));
  };
  const pickMapping = (id: string) => {
    const m = maps.data?.find((x) => x.id === id);
    if (!m) return;
    setProvider(m.provider); setPaymentMethod(m.paymentMethod); setColumns(m.columns as typeof columns); setDelimiter(m.delimiter); setToleranceMinutes(m.toleranceMinutes);
    setWebhookSecret(""); setApiSecret(""); setApiAuthHeader(m.apiAuthHeader || "Authorization"); setPollUrl(m.pollUrl ?? ""); setPollIntervalSeconds(m.pollIntervalSeconds ? String(m.pollIntervalSeconds) : ""); setAdapterConfig(JSON.stringify(m.adapterConfig ?? {}, null, 2)); setWebhookDetails(null);
  };
  const fields = ["transactionId", "date", "amount", "currency", "fee", "status"] as const;
  return (
    <section className="space-y-3 border-t border-line/50 pt-4" data-tour="provider-reconciliation">
      <div><h3 className="font-display text-xl">{t("providerTitle")}</h3><p className="text-sm text-muted">{t("providerNote")}</p></div>
      {has("finance.manage") && <div className="card space-y-3 p-4">
        <h4 className="font-display text-lg">{t("mappingTitle")}</h4>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {maps.data && maps.data.length > 0 && <Field label={t("savedMapping")}><select className="input" defaultValue="" onChange={(e) => pickMapping(e.target.value)}><option value="">{t("newMapping")}</option>{maps.data.map((m) => <option key={m.id} value={m.id}>{m.provider}</option>)}</select></Field>}
          <Field label={t("provider")}><input className="input" value={provider} maxLength={80} onChange={(e) => setProvider(e.target.value)} placeholder={t("providerPlaceholder")} /></Field>
          <Field label={t("paymentMethod")}><input className="input" value={paymentMethod} maxLength={64} onChange={(e) => setPaymentMethod(e.target.value)} placeholder="pix" /></Field>
          {fields.map((key) => <Field key={key} label={t(`column.${key}`)}><input className="input" value={columns[key]} onChange={(e) => setColumns({ ...columns, [key]: e.target.value })} /></Field>)}
          <Field label={t("delimiter")}><select className="input" value={delimiter} onChange={(e) => setDelimiter(e.target.value)}><option value=",">,</option><option value=";">;</option><option value="\t">{t("tab")}</option></select></Field>
          <Field label={t("tolerance")}><input className="input" type="number" min={0} max={10080} value={toleranceMinutes} onChange={(e) => setToleranceMinutes(Number(e.target.value))} /></Field>
          <Field label={t("webhookSecret")}><input className="input" type="password" autoComplete="new-password" value={webhookSecret} onChange={(e) => setWebhookSecret(e.target.value)} placeholder={t("webhookSecretPlaceholder")} /></Field>
          <Field label={t("apiSecret")}><input className="input" type="password" autoComplete="new-password" value={apiSecret} onChange={(e) => setApiSecret(e.target.value)} placeholder={t("apiSecretPlaceholder")} /></Field>
          <Field label={t("apiAuthHeader")}><input className="input" value={apiAuthHeader} maxLength={100} onChange={(e) => setApiAuthHeader(e.target.value)} placeholder="Authorization" /></Field>
          <Field label={t("pollUrl")}><input className="input" type="url" value={pollUrl} onChange={(e) => setPollUrl(e.target.value)} placeholder="https://api.example.com/settlements" /></Field>
          <Field label={t("pollInterval")}><input className="input" type="number" min={60} max={86400} value={pollIntervalSeconds} onChange={(e) => setPollIntervalSeconds(e.target.value)} placeholder="300" /></Field>
          <Field label={t("adapterConfig")}><textarea className="input h-24 font-mono text-xs" value={adapterConfig} onChange={(e) => setAdapterConfig(e.target.value)} /></Field>
        </div>
        <p className="text-xs text-muted">{t("integrationHelp", { secret: maps.data?.find((m) => m.provider === provider)?.hasWebhookSecret ? t("secretConfigured") : t("secretMissing"), apiSecret: maps.data?.find((m) => m.provider === provider)?.hasApiSecret ? t("secretConfigured") : t("secretMissing") })}</p>
        <button className="btn-ghost" disabled={!accountId || !provider.trim()} onClick={save}>{t("saveMapping")}</button>
        {webhookDetails?.path && <div className="rounded border border-line/50 p-3 text-xs"><p>{t("webhookEndpoint")}</p><code className="break-all">{webhookDetails.path}</code>{webhookDetails.secret && <><p className="mt-2">{t("webhookSecretOnce")}</p><code className="break-all">{webhookDetails.secret}</code></>}{webhookDetails.apiSecret && <><p className="mt-2">{t("apiSecretOnce")}</p><code className="break-all">{webhookDetails.apiSecret}</code></>}</div>}
        <div className="space-y-2 border-t border-line/40 pt-3"><h4 className="font-display">{t("providerImport")}</h4>
          <input type="file" accept=".csv,text/csv,text/plain" className="text-sm" onChange={(e) => e.target.files?.[0]?.text().then(setCsv)} />
          <textarea className="input h-24 font-mono text-xs" placeholder={t("csvPlaceholder")} value={csv} onChange={(e) => setCsv(e.target.value)} />
          <button className="btn-primary" disabled={!csv || !provider.trim() || !accountId} onClick={importFile}><Upload size={14} /> {t("importProvider")}</button>
        </div>
      </div>}
      <div className="flex flex-wrap items-end gap-2"><Field label={t("issueStatus")}><select className="input" value={status} onChange={(e) => setStatus(e.target.value)}><option value="open">{t("open")}</option><option value="resolved">{t("resolvedStatus")}</option></select></Field></div>
      {msg && <p className="text-sm text-muted">{msg}</p>}
      {maps.error && <QueryError error={maps.error} />}{items.error && <QueryError error={items.error} />}
      {items.data?.items.length === 0 ? <Empty>{t("noIssues")}</Empty> : <div className="card divide-y divide-line/40">{items.data?.items.map((item) => (
        <div key={item.id} className="space-y-1 p-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-medium">{t(`issue.${item.issue}`)} · {item.provider} · {t("row", { row: item.rowNumber })}</span><Pill tone={item.status === "resolved" ? "green" : "yellow"}>{item.status === "resolved" ? t("resolvedStatus") : t("open")}</Pill></div>
          <div className="text-muted">{item.providerTransactionId ?? item.transactionId ?? "—"} · {item.statementDate ? new Date(item.statementDate).toLocaleString() : "—"} · {item.statementAmount ? `${n2(item.statementAmount)} ${item.statementCurrency ?? ""}` : "—"}{item.crmAmount ? ` · CRM ${n2(item.crmAmount)} ${item.crmCurrency ?? ""}` : ""}{item.statementFee ? ` · ${t("fee")}: ${n2(item.statementFee)}${item.expectedFee ? ` / ${n2(item.expectedFee)}` : ""}` : ""}</div>
          {item.resolutionNote && <p>{item.resolutionNote}</p>}
          {item.status === "open" && has("finance.manage") && <button className="btn-ghost px-2 py-1 text-xs" onClick={() => resolve(item.id)}>{t("resolve")}</button>}
        </div>))}</div>}
    </section>
  );
}
