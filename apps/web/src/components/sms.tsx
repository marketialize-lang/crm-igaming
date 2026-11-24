"use client";
/** Aba SMS da tela Canais: provedor do dono, webhook assinado, tabela de custo por pais, estimativa e lista de opt-out. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Plus, Save, Send, Smartphone, Trash2 } from "lucide-react";
import { channelsApi, type ChannelsConfig, type SmsConfigInput, type SmsCostRow, type SmsEstimate } from "@/lib/data";
import { useApp } from "@/components/providers";
import { CopyButton, Skeleton, Toggle } from "@/components/ui";
import { Field, Pill, QueryError } from "@/components/p2";
import { AiWriteButton } from "@/components/ai";
import { smsLength } from "@/lib/sms";
import { cn } from "@/lib/cn";

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
type Provider = "twilio" | "vonage" | "http";

export function SmsTab({ brandId, cfg }: { brandId: string; cfg: ChannelsConfig }) {
  return (
    <div className="space-y-5">
      <SmsConfigCard brandId={brandId} cfg={cfg} />
      <div className="grid gap-5 xl:grid-cols-2">
        <WebhookCard brandId={brandId} cfg={cfg} />
        <OptOutCard brandId={brandId} />
      </div>
      <CostsCard brandId={brandId} />
      <EstimateCard brandId={brandId} />
    </div>
  );
}

function SmsConfigCard({ brandId, cfg }: { brandId: string; cfg: ChannelsConfig }) {
  const t = useTranslations("channels.sms");
  const { can, user } = useApp();
  const qc = useQueryClient();
  const s = cfg.sms;
  const [f, setF] = useState({
    enabled: s.enabled, provider: s.provider as Provider, senderId: s.senderId,
    sid: s.twilio.accountSid, token: "", msid: s.twilio.messagingServiceSid, tbase: s.twilio.apiBase,
    vkey: s.vonage.apiKey, vsecret: "", vbase: s.vonage.apiBase,
    url: s.http.url, method: s.http.method, headers: "", body: s.http.bodyTemplate || '{"to":"{to}","text":"{text}","from":"{from}"}', okPath: s.http.successPath, okValue: s.http.successValue, idPath: s.http.idPath,
  });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [to, setTo] = useState("");
  const manage = can("settings.manage");
  const set = (p: Partial<typeof f>) => {
    setMsg(null);
    setF((x) => ({ ...x, ...p }));
  };
  function input(): SmsConfigInput {
    const base = { enabled: f.enabled, provider: f.provider, senderId: f.senderId.trim() };
    if (f.provider === "twilio") return { ...base, twilio: { accountSid: f.sid.trim(), ...(f.token ? { authToken: f.token } : {}), ...(f.msid.trim() ? { messagingServiceSid: f.msid.trim() } : {}), ...(f.tbase.trim() ? { apiBase: f.tbase.trim() } : {}) } };
    if (f.provider === "vonage") return { ...base, vonage: { apiKey: f.vkey.trim(), ...(f.vsecret ? { apiSecret: f.vsecret } : {}), ...(f.vbase.trim() ? { apiBase: f.vbase.trim() } : {}) } };
    const headers = Object.fromEntries(
      f.headers
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => [l.slice(0, l.indexOf(":")).trim(), l.slice(l.indexOf(":") + 1).trim()] as const)
        .filter(([k]) => k),
    );
    return { ...base, http: { url: f.url.trim(), method: f.method, bodyTemplate: f.body, ...(Object.keys(headers).length ? { headers } : {}), ...(f.okPath.trim() ? { successPath: f.okPath.trim() } : {}), ...(f.okValue.trim() ? { successValue: f.okValue.trim() } : {}), ...(f.idPath.trim() ? { idPath: f.idPath.trim() } : {}) } };
  }
  const save = useMutation({
    mutationFn: () => channelsApi.putSms(brandId, input()),
    onSuccess: (d) => {
      qc.setQueryData(["channels-config", brandId], d);
      set({ token: "", vsecret: "", headers: "" });
      setMsg({ ok: true, text: t("saved") });
    },
    onError: (e) => setMsg({ ok: false, text: errMsg(e) }),
  });
  const test = useMutation({
    mutationFn: () => channelsApi.testSms(brandId, to.trim()),
    onSuccess: (r) => setMsg({ ok: r.ok, text: r.ok ? t("testOk") : t("testFail", { error: r.error ?? "" }) }),
    onError: (e) => setMsg({ ok: false, text: errMsg(e) }),
  });
  return (
    <div className="card space-y-4 p-5" data-tour="sms-config">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-display text-2xl leading-none">
            <Smartphone size={18} className="text-accent" /> {t("title")}
          </h2>
          <p className="mt-1 text-xs text-muted">{t("desc")}</p>
        </div>
        <div className="flex items-center gap-3">
          <Pill tone={s.usable ? "green" : "yellow"}>{s.usable ? t("usable") : t("notUsable")}</Pill>
          <Toggle checked={f.enabled} onChange={(v) => set({ enabled: v })} label={t("enabled")} />
        </div>
      </div>
      <div className="flex flex-wrap gap-2" data-tour="sms-provider">
        {(["twilio", "vonage", "http"] as const).map((p) => (
          <button key={p} type="button" className={cn("chip", f.provider === p && "border-accent text-white")} onClick={() => set({ provider: p })}>
            {t(`providers.${p}`)}
          </button>
        ))}
      </div>
      <Field label={t("senderId")} hint={t("senderHint")}>
        <input className="input max-w-sm" value={f.senderId} maxLength={40} onChange={(e) => set({ senderId: e.target.value })} placeholder="MinhaCasa / +15005550006" />
      </Field>
      {f.provider === "twilio" && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Account SID">
            <input className="input font-mono text-xs" value={f.sid} autoComplete="off" onChange={(e) => set({ sid: e.target.value })} placeholder="AC…" />
          </Field>
          <Field label="Auth Token" hint={s.twilio.hasAuthToken ? t("secretKept") : undefined}>
            <input className="input" type="password" autoComplete="new-password" value={f.token} onChange={(e) => set({ token: e.target.value })} placeholder={s.twilio.hasAuthToken ? "••••••••" : ""} />
          </Field>
          <Field label={t("messagingService")} hint={t("messagingServiceHint")}>
            <input className="input font-mono text-xs" value={f.msid} onChange={(e) => set({ msid: e.target.value })} placeholder="MG…" />
          </Field>
        </div>
      )}
      {f.provider === "vonage" && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="API key">
            <input className="input font-mono text-xs" value={f.vkey} autoComplete="off" onChange={(e) => set({ vkey: e.target.value })} />
          </Field>
          <Field label="API secret" hint={s.vonage.hasApiSecret ? t("secretKept") : undefined}>
            <input className="input" type="password" autoComplete="new-password" value={f.vsecret} onChange={(e) => set({ vsecret: e.target.value })} placeholder={s.vonage.hasApiSecret ? "••••••••" : ""} />
          </Field>
        </div>
      )}
      {f.provider === "http" && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="URL" className="sm:col-span-2">
            <div className="flex gap-2">
              <select className="input w-24" value={f.method} onChange={(e) => set({ method: e.target.value as "POST" | "PUT" | "GET" })}>
                {["POST", "PUT", "GET"].map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
              <input className="input font-mono text-xs" value={f.url} onChange={(e) => set({ url: e.target.value })} placeholder="https://api.meuprovedor.com/sms/send" />
            </div>
          </Field>
          <Field label={t("headers")} hint={s.http.headerNames.length ? t("headersKept", { names: s.http.headerNames.join(", ") }) : t("headersHint")}>
            <textarea className="input min-h-[80px] font-mono text-xs" value={f.headers} onChange={(e) => set({ headers: e.target.value })} placeholder={"Authorization: Bearer …\nContent-Type: application/json"} />
          </Field>
          <Field label={t("bodyTemplate")} hint={t("bodyHint")}>
            <textarea className="input min-h-[80px] font-mono text-xs" value={f.body} onChange={(e) => set({ body: e.target.value })} />
          </Field>
          <Field label={t("successPath")} hint={t("successHint")}>
            <div className="flex gap-2">
              <input className="input font-mono text-xs" value={f.okPath} onChange={(e) => set({ okPath: e.target.value })} placeholder="data.status" />
              <input className="input w-32 font-mono text-xs" value={f.okValue} onChange={(e) => set({ okValue: e.target.value })} placeholder="ok" />
            </div>
          </Field>
          <Field label={t("idPath")}>
            <input className="input font-mono text-xs" value={f.idPath} onChange={(e) => set({ idPath: e.target.value })} placeholder="data.id" />
          </Field>
        </div>
      )}
      <p className="text-[11px] text-muted">{t("rulesNote")}</p>
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-primary" onClick={() => save.mutate()} disabled={!manage || save.isPending || !f.senderId.trim()}>
          <Save size={14} /> {t("save")}
        </button>
        {msg && <span className={cn("text-sm", msg.ok ? "text-up" : "text-red-300")}>{msg.text}</span>}
      </div>
      <div className="border-t border-line/60 pt-4">
        <span className="label">{t("test")}</span>
        <div className="flex flex-wrap gap-2">
          <input className="input w-full max-w-xs" value={to} onChange={(e) => setTo(e.target.value)} placeholder={user?.name ? "+5511999999999" : ""} />
          <button className="btn-ghost" onClick={() => test.mutate()} disabled={!manage || !to.trim() || test.isPending || !s.usable}>
            <Send size={14} /> {test.isPending ? "…" : t("testSend")}
          </button>
        </div>
        <p className="mt-1 text-[11px] text-muted">{t("testHint")}</p>
      </div>
    </div>
  );
}

function WebhookCard({ brandId, cfg }: { brandId: string; cfg: ChannelsConfig }) {
  const t = useTranslations("channels.sms.webhook");
  const { can } = useApp();
  const qc = useQueryClient();
  const [origin, setOrigin] = useState("https://crm.suacasa.com");
  const [secret, setSecret] = useState<string | null>(null);
  useEffect(() => setOrigin(window.location.origin), []);
  const gen = useMutation({
    mutationFn: () => channelsApi.smsWebhookSecret(brandId),
    onSuccess: (r) => {
      setSecret(r.secret);
      qc.invalidateQueries({ queryKey: ["channels-config", brandId] });
    },
  });
  const url = `${origin}/api/v1/public/sms/${brandId}/receipt`;
  return (
    <div className="card space-y-3 p-5" data-tour="sms-webhook">
      <h2 className="font-display text-2xl leading-none">{t("title")}</h2>
      <p className="text-xs text-muted">{t("desc")}</p>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-lg bg-panel2 px-2 py-1.5 text-[11px]">{url}</code>
        <CopyButton text={url} />
      </div>
      <p className="text-[11px] text-muted">{t("signature")}</p>
      {secret ? (
        <div className="space-y-1 rounded-xl border border-yellow-500/30 bg-yellow-500/10 p-3">
          <p className="text-xs text-yellow-100">{t("showOnce")}</p>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate text-[11px]">{secret}</code>
            <CopyButton text={secret} />
          </div>
        </div>
      ) : (
        cfg.sms.webhook.hasSecret && <p className="text-xs text-muted">{t("hasSecret", { last4: cfg.sms.webhook.secretLast4 ?? "" })}</p>
      )}
      <button className="btn-ghost" onClick={() => gen.mutate()} disabled={!can("settings.manage") || gen.isPending}>
        {cfg.sms.webhook.hasSecret ? t("rotate") : t("generate")}
      </button>
      <p className="text-[11px] text-muted">{t("payload")}</p>
    </div>
  );
}

function OptOutCard({ brandId }: { brandId: string }) {
  const t = useTranslations("channels.sms.optout");
  const { can } = useApp();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["sms-optouts", brandId], queryFn: () => channelsApi.smsOptOuts(brandId), retry: false });
  const [phone, setPhone] = useState("");
  const [error, setError] = useState<string | null>(null);
  const done = (d: Awaited<ReturnType<typeof channelsApi.smsOptOuts>>) => qc.setQueryData(["sms-optouts", brandId], d);
  const add = useMutation({ mutationFn: () => channelsApi.addSmsOptOut(brandId, phone.trim()), onSuccess: (d) => (done(d), setPhone(""), setError(null)), onError: (e) => setError(errMsg(e)) });
  const del = useMutation({ mutationFn: (id: string) => channelsApi.removeSmsOptOut(brandId, id), onSuccess: done });
  const manage = can("settings.manage");
  return (
    <div className="card space-y-3 p-5" data-tour="sms-optout">
      <h2 className="font-display text-2xl leading-none">{t("title")}</h2>
      <p className="text-xs text-muted">{t("desc")}</p>
      {q.isLoading && <Skeleton className="h-12" />}
      {q.data && <p className="text-xs">{t("players", { n: q.data.players })}</p>}
      <div className="flex gap-2">
        <input className="input" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+5511999999999" />
        <button className="btn-ghost" onClick={() => add.mutate()} disabled={!manage || !phone.trim() || add.isPending}>
          <Plus size={14} /> {t("add")}
        </button>
      </div>
      {error && <p className="text-xs text-red-300">{error}</p>}
      <ul className="max-h-40 space-y-1 overflow-auto text-xs">
        {q.data?.list.map((r) => (
          <li key={r.id} className="flex items-center gap-2 rounded-lg bg-panel2 px-2 py-1">
            <code>#{r.ref}</code>
            <Pill>{t(`source.${r.source}` as never)}</Pill>
            <span className="text-muted">{new Date(r.at).toLocaleDateString()}</span>
            <button className="ml-auto text-muted hover:text-red-300" onClick={() => del.mutate(r.id)} disabled={!manage} aria-label={t("remove")}>
              <Trash2 size={12} />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function CostsCard({ brandId }: { brandId: string }) {
  const t = useTranslations("channels.sms.costs");
  const { can } = useApp();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["sms-costs", brandId], queryFn: () => channelsApi.smsCosts(brandId), retry: false });
  const [rows, setRows] = useState<{ country: string; currency: string; price: string }[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    if (q.data) setRows(q.data.rows.map((r) => ({ country: r.country, currency: r.currency, price: String(r.pricePerSegment) })));
  }, [q.data]);
  const save = useMutation({
    mutationFn: () => channelsApi.putSmsCosts(brandId, rows.filter((r) => r.country.trim()).map((r): SmsCostRow => ({ country: r.country.trim().toUpperCase(), currency: r.currency.trim().toUpperCase(), pricePerSegment: Number(r.price) || 0 }))),
    onSuccess: (d) => {
      qc.setQueryData(["sms-costs", brandId], d);
      setMsg({ ok: true, text: t("saved") });
    },
    onError: (e) => setMsg({ ok: false, text: errMsg(e) }),
  });
  const upd = (i: number, p: Partial<(typeof rows)[number]>) => (setMsg(null), setRows((r) => r.map((x, j) => (j === i ? { ...x, ...p } : x))));
  return (
    <div className="card space-y-3 p-5" data-tour="sms-costs">
      <div>
        <h2 className="font-display text-2xl leading-none">{t("title")}</h2>
        <p className="mt-1 text-xs text-muted">{t("desc")}</p>
      </div>
      {q.error ? <QueryError error={q.error} /> : null}
      <div className="space-y-1.5">
        {rows.map((r, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2">
            <input className="input w-24 uppercase" maxLength={2} value={r.country} onChange={(e) => upd(i, { country: e.target.value })} placeholder="BR / *" aria-label={t("country")} />
            <input className="input w-24 uppercase" maxLength={3} value={r.currency} onChange={(e) => upd(i, { currency: e.target.value })} placeholder="USD" aria-label={t("currency")} />
            <input className="input w-32" type="number" min={0} step="0.0001" value={r.price} onChange={(e) => upd(i, { price: e.target.value })} aria-label={t("price")} />
            <button className="text-muted hover:text-red-300" onClick={() => setRows((x) => x.filter((_, j) => j !== i))} aria-label={t("remove")}>
              <Trash2 size={14} />
            </button>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-ghost" onClick={() => setRows((x) => [...x, { country: "", currency: "USD", price: "0.05" }])}>
          <Plus size={14} /> {t("addRow")}
        </button>
        <button className="btn-primary" onClick={() => save.mutate()} disabled={!can("settings.manage") || save.isPending}>
          <Save size={14} /> {t("save")}
        </button>
        {msg && <span className={cn("text-sm", msg.ok ? "text-up" : "text-red-300")}>{msg.text}</span>}
      </div>
      <p className="text-[11px] text-muted">{t("note")}</p>
    </div>
  );
}

function EstimateCard({ brandId }: { brandId: string }) {
  const t = useTranslations("channels.sms.estimate");
  const [text, setText] = useState("");
  const [rec, setRec] = useState<{ country: string; n: string }[]>([{ country: "BR", n: "1000" }]);
  const [res, setRes] = useState<SmsEstimate | null>(null);
  const len = smsLength(text);
  const est = useMutation({
    mutationFn: () => channelsApi.smsEstimate(brandId, { "pt-BR": text }, rec.filter((r) => r.country.trim() || Number(r.n)).map((r) => ({ country: r.country.trim() ? r.country.trim().toUpperCase().slice(0, 2) : null, n: Math.max(0, Math.floor(Number(r.n) || 0)) }))),
    onSuccess: setRes,
  });
  return (
    <div className="card space-y-3 p-5" data-tour="sms-estimate">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl leading-none">{t("title")}</h2>
          <p className="mt-1 text-xs text-muted">{t("desc")}</p>
        </div>
        <AiWriteButton channel="sms" onApply={(_l, v) => setText(v.text)} />
      </div>
      <textarea className="input min-h-[80px]" value={text} maxLength={1000} onChange={(e) => (setRes(null), setText(e.target.value))} placeholder={t("textPh")} />
      <p className="text-xs text-muted">{t("counter", { enc: len.encoding, units: len.units, segments: len.segments, per: len.perSegment })}</p>
      <div className="space-y-1.5">
        {rec.map((r, i) => (
          <div key={i} className="flex items-center gap-2">
            <input className="input w-24 uppercase" maxLength={2} value={r.country} onChange={(e) => setRec((x) => x.map((y, j) => (j === i ? { ...y, country: e.target.value } : y)))} placeholder="BR" />
            <input className="input w-36" type="number" min={0} value={r.n} onChange={(e) => setRec((x) => x.map((y, j) => (j === i ? { ...y, n: e.target.value } : y)))} />
            <span className="text-xs text-muted">{t("recipients")}</span>
            <button className="text-muted hover:text-red-300" onClick={() => setRec((x) => x.filter((_, j) => j !== i))} aria-label={t("remove")}>
              <Trash2 size={13} />
            </button>
          </div>
        ))}
        <button className="btn-ghost px-2.5 py-1 text-xs" onClick={() => setRec((x) => [...x, { country: "", n: "100" }])}>
          <Plus size={12} /> {t("addCountry")}
        </button>
      </div>
      <button className="btn-primary" onClick={() => est.mutate()} disabled={!text.trim() || est.isPending}>
        {est.isPending ? "…" : t("button")}
      </button>
      {est.error && <p className="text-xs text-red-300">{errMsg(est.error)}</p>}
      {res && (
        <div className="space-y-2 rounded-xl border border-line bg-panel2 p-3 text-sm">
          <div className="flex flex-wrap gap-4 text-xs">
            <span>
              {t("segments")}: <b>{res.segments}</b> ({res.encoding})
            </span>
            <span>
              {t("billable")}: <b>{res.billable.toLocaleString()}</b>
            </span>
            {res.totals.map((x) => (
              <span key={x.currency}>
                {t("total")}: <b>{x.cost.toLocaleString(undefined, { minimumFractionDigits: 2 })} {x.currency}</b>
              </span>
            ))}
          </div>
          {res.missingRates.length > 0 && <p className="text-xs text-yellow-200">{t("missing", { list: res.missingRates.join(", ") })}</p>}
          <p className="text-[11px] text-muted">{t("upperBound")}</p>
        </div>
      )}
    </div>
  );
}
