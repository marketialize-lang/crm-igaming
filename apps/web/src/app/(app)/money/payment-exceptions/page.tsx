"use client";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { PageTitle } from "@/components/ui";
import { useBrandFilter } from "@/components/p2";
import { Field, Pill, QueryError } from "@/components/p2";
import { Skeleton } from "@/components/ui";
import { useApp } from "@/components/providers";
import { paymentExceptionsApi, type PaymentException } from "@/lib/data/payment-exceptions";

export default function PaymentExceptionsPage() {
  const t = useTranslations("paymentExceptions");
  const brandId = useBrandFilter();
  const { locale, user } = useApp();
  const qc = useQueryClient();
  const [gateway, setGateway] = useState(""); const [source, setSource] = useState(""); const [kind, setKind] = useState("");
  const [status, setStatus] = useState("open"); const [hours, setHours] = useState(24); const [message, setMessage] = useState("");
  const q = useQuery({ queryKey: ["payment-exceptions", brandId, gateway, source, kind, status], queryFn: () => paymentExceptionsApi.list({ brandId, gateway: gateway || undefined, source: source || undefined, kind: kind || undefined, status }), refetchInterval: 60_000 });
  const all = useQuery({ queryKey: ["payment-exceptions", brandId], queryFn: () => paymentExceptionsApi.list({ brandId }), refetchInterval: 60_000 });
  const settings = useQuery({ queryKey: ["payment-exceptions-sla", brandId], queryFn: () => paymentExceptionsApi.settings(brandId!), enabled: !!brandId });
  useEffect(() => { if (settings.data) setHours(settings.data.withdrawalHours); }, [settings.data]);
  const save = useMutation({ mutationFn: (args: { item: PaymentException; body: { status?: string; owner?: string | null; resolution?: string | null } }) => paymentExceptionsApi.update(args.item, args.body), onSuccess: () => { setMessage(t("saved")); qc.invalidateQueries({ queryKey: ["payment-exceptions"] }); }, onError: () => setMessage(t("error")) });
  const sla = useMutation({ mutationFn: () => brandId ? paymentExceptionsApi.putSettings(brandId, hours) : Promise.reject(), onSuccess: () => setMessage(t("slaSaved")), onError: () => setMessage(t("error")) });
  const unique = useMemo(() => (values: (string | null)[]) => [...new Set(values.filter((x): x is string => !!x))].sort(), [q.data]);
  const fmtDate = (s: string) => new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" }).format(new Date(s));
  const open = (item: PaymentException) => save.mutate({ item, body: { status: "in_progress", owner: user.name || user.email || user.id } });
  const resolve = (item: PaymentException) => { const note = window.prompt(t("resolutionPrompt")); if (note?.trim()) save.mutate({ item, body: { status: "resolved", resolution: note.trim() } }); };
  return <div className="space-y-5">
    <PageTitle title={t("titleA")} accent={t("titleB")} subtitle={t("subtitle")} />
    <div className="card grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
      <Field label={t("gateway")}><select className="input" value={gateway} onChange={(e) => setGateway(e.target.value)}><option value="">{t("all")}</option>{unique((all.data?.items ?? []).map((x) => x.gateway)).map((x) => <option key={x}>{x}</option>)}</select></Field>
      <Field label={t("source")}><select className="input" value={source} onChange={(e) => setSource(e.target.value)}><option value="">{t("all")}</option>{unique((all.data?.items ?? []).map((x) => x.source)).map((x) => <option key={x}>{x}</option>)}</select></Field>
      <Field label={t("kindLabel")}><select className="input" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">{t("all")}</option>{["deposit_pending", "withdrawal_delayed", "chargeback"].map((x) => <option key={x} value={x}>{t(`kind.${x}`)}</option>)}</select></Field>
      <Field label={t("statusLabel")}><select className="input" value={status} onChange={(e) => setStatus(e.target.value)}>{["open", "in_progress", "resolved", "dismissed"].map((x) => <option key={x} value={x}>{t(`status.${x}`)}</option>)}</select></Field>
    </div>
    {brandId && <div className="card flex flex-wrap items-end gap-3 p-4"><Field label={t("slaLabel")} hint={t("slaHint")}><input className="input w-32" type="number" min={1} max={720} value={hours} onChange={(e) => setHours(Number(e.target.value))} /></Field><button className="btn-primary" onClick={() => sla.mutate()} disabled={sla.isPending}>{t("saveSla")}</button>{message && <span className="text-sm text-muted">{message}</span>}</div>}
    {q.isLoading ? <Skeleton /> : q.isError ? <QueryError error={q.error} /> : !q.data?.items.length ? <div className="card p-8 text-center text-muted">{t("empty")}</div> : <div className="space-y-3">{q.data.items.map((item) => <ExceptionRow key={`${item.brandId}:${item.kind}:${item.transactionId}`} item={item} t={t} date={fmtDate} onOpen={() => open(item)} onResolve={() => resolve(item)} busy={save.isPending} />)}</div>}
  </div>;
}

function ExceptionRow({ item, t, date, onOpen, onResolve, busy }: { item: PaymentException; t: (key: string) => string; date: (s: string) => string; onOpen: () => void; onResolve: () => void; busy: boolean }) {
  return <article className="card flex flex-col gap-3 p-4 md:flex-row md:items-center md:justify-between">
    <div className="min-w-0 space-y-1"><div className="flex flex-wrap items-center gap-2"><strong>{t(`kind.${item.kind}`)}</strong><Pill tone={item.kind === "chargeback" ? "red" : item.kind === "withdrawal_delayed" ? "yellow" : "blue"}>{t(`status.${item.status}`)}</Pill><span className="text-xs text-muted">{item.brandName}</span></div>
      <div className="text-sm">{item.amount ? `${item.amount} ${item.currency ?? ""}` : "—"} · {item.gateway ?? item.method ?? t("unknownGateway")} · {item.source}</div>
      <div className="text-xs text-muted">{t("seen")}: {date(item.firstSeenAt)} · {t("due")}: {date(item.dueAt)} · {item.owner ? `${t("owner")}: ${item.owner}` : t("unassigned")}</div>
      {item.resolutionNote && <div className="text-xs text-muted">{t("resolution")}: {item.resolutionNote}</div>}
    </div><div className="flex shrink-0 gap-2">{item.status === "open" && <button className="btn-secondary" disabled={busy} onClick={onOpen}>{t("assign")}</button>}{(item.status === "open" || item.status === "in_progress") && <button className="btn-primary" disabled={busy} onClick={onResolve}>{t("resolve")}</button>}</div>
  </article>;
}
