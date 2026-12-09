"use client";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { ArrowLeft, Mic, Save, Send, Trash2 } from "lucide-react";
import { pocketApi, type PocketAlert, type PocketChannel, type PocketConfig, type PocketLink, type PocketLinkCode } from "@/lib/data";
import { useApp } from "@/components/providers";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import { PageTitle, Skeleton } from "@/components/ui";
import { Field, Pill, QueryError, ReadOnlyNote } from "@/components/p2";
import { cn } from "@/lib/cn";

const msgOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default function PocketPage() {
  const t = useTranslations("pocket");
  const { user } = useApp();
  const allowed = ["owner", "admin", "manager"].includes(user.role);
  const q = useQuery({ queryKey: ["pocket"], queryFn: pocketApi.config, retry: false, enabled: allowed });
  return (
    <div className="space-y-5">
      <PageTitle title={t("titleA")} accent={t("titleB")} subtitle={t("subtitle")} help="pocket-boss" actions={<Link href="/settings" className="btn-ghost"><ArrowLeft size={14} /> {t("back")}</Link>} />
      <ReadOnlyNote />
      {!allowed ? (
        <p className="rounded-xl border border-line px-4 py-6 text-sm text-muted">{t("noPermission")}</p>
      ) : q.isLoading ? (
        <Skeleton className="h-80" />
      ) : q.error || !q.data ? (
        <QueryError error={q.error} />
      ) : (
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
          <div className="space-y-5">
            <LinksCard c={q.data} />
          </div>
          {q.data.canConfigure ? (
            <div className="space-y-5">
              <TelegramCard c={q.data} />
              <WhatsappCard c={q.data} />
              <VoiceCard c={q.data} />
            </div>
          ) : (
            <p className="rounded-xl border border-line px-4 py-6 text-sm text-muted">{t("adminOnly")}</p>
          )}
        </div>
      )}
    </div>
  );
}

function useSave<T>(fn: (v: T) => Promise<unknown>, okText: string) {
  const qc = useQueryClient();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const m = useMutation({
    mutationFn: fn,
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["pocket"] }); setMsg({ ok: true, text: okText }); },
    onError: (e) => setMsg({ ok: false, text: msgOf(e) }),
  });
  return { m, msg, setMsg };
}
const Msg = ({ s }: { s: { ok: boolean; text: string } | null }) => (s ? <span className={cn("text-sm", s.ok ? "text-up" : "text-red-300")}>{s.text}</span> : null);

function TelegramCard({ c }: { c: PocketConfig }) {
  const t = useTranslations("pocket");
  const { readOnly } = useApp();
  const [token, setToken] = useState("");
  const [enabled, setEnabled] = useState(c.telegram.enabled || !c.telegram.configured);
  const s = useSave(() => pocketApi.putTelegram({ ...(token.trim() ? { botToken: token.trim() } : {}), enabled }), t("saved"));
  const rm = useSave(() => pocketApi.removeChannel("telegram"), t("removed"));
  return (
    <div className="card space-y-4 p-5" data-tour="pocket-telegram">
      <h2 className="flex items-center gap-2 font-display text-2xl leading-none"><Send size={18} className="text-accent" /> Telegram {c.telegram.configured && <Pill tone={c.telegram.enabled ? "green" : "gray"}>{c.telegram.botUsername ? `@${c.telegram.botUsername}` : t("on")}</Pill>}</h2>
      <p className="text-xs text-muted">{t("telegramDesc")}</p>
      <Field label={t("botToken")} hint={c.telegram.configured ? t("tokenKept") : t("botTokenHint")}>
        <input className="input font-mono text-xs" type="password" autoComplete="new-password" value={token} onChange={(e) => setToken(e.target.value)} placeholder={c.telegram.configured ? "••••••••" : "123456789:AA…"} />
      </Field>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> {t("enabled")}</label>
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-primary" disabled={readOnly || s.m.isPending || (!c.telegram.configured && !token.trim())} onClick={() => s.m.mutate(undefined)}><Save size={14} /> {t("save")}</button>
        {c.telegram.configured && <button className="btn-ghost" disabled={readOnly || rm.m.isPending} onClick={() => confirm(t("confirmRemove")) && rm.m.mutate(undefined)}><Trash2 size={14} /> {t("remove")}</button>}
        <Msg s={s.msg ?? rm.msg} />
      </div>
    </div>
  );
}

function WhatsappCard({ c }: { c: PocketConfig }) {
  const t = useTranslations("pocket");
  const { readOnly } = useApp();
  const w = c.whatsapp;
  const [f, setF] = useState({ accessToken: "", appSecret: "", phoneNumberId: w.phoneNumberId ?? "", displayPhone: w.displayPhone ?? "", templateName: w.templateName ?? "", templateLang: w.templateLang, enabled: w.enabled || !w.configured });
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const s = useSave(() => pocketApi.putWhatsapp({
    ...(f.accessToken.trim() ? { accessToken: f.accessToken.trim() } : {}), ...(f.appSecret.trim() ? { appSecret: f.appSecret.trim() } : {}),
    phoneNumberId: f.phoneNumberId.trim(), displayPhone: f.displayPhone.trim() || undefined, templateName: f.templateName.trim(), templateLang: f.templateLang.trim() || "pt_BR", enabled: f.enabled,
  }), t("saved"));
  const rm = useSave(() => pocketApi.removeChannel("whatsapp"), t("removed"));
  return (
    <div className="card space-y-4 p-5" data-tour="pocket-whatsapp">
      <h2 className="flex items-center gap-2 font-display text-2xl leading-none"><WhatsAppIcon size={18} /> WhatsApp {w.configured && <Pill tone={w.enabled ? "green" : "gray"}>{t("on")}</Pill>}</h2>
      <p className="text-xs text-muted">{t("whatsappDesc")}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("phoneNumberId")}><input className="input font-mono text-xs" value={f.phoneNumberId} onChange={(e) => set({ phoneNumberId: e.target.value })} /></Field>
        <Field label={t("displayPhone")}><input className="input" value={f.displayPhone} onChange={(e) => set({ displayPhone: e.target.value })} placeholder="+63…" /></Field>
        <Field label={t("accessToken")} hint={w.configured ? t("tokenKept") : undefined}><input className="input font-mono text-xs" type="password" autoComplete="new-password" value={f.accessToken} onChange={(e) => set({ accessToken: e.target.value })} /></Field>
        <Field label={t("appSecret")} hint={w.hasAppSecret ? t("tokenKept") : t("appSecretHint")}><input className="input font-mono text-xs" type="password" autoComplete="new-password" value={f.appSecret} onChange={(e) => set({ appSecret: e.target.value })} /></Field>
        <Field label={t("templateName")} hint={t("templateHint")}><input className="input font-mono text-xs" value={f.templateName} onChange={(e) => set({ templateName: e.target.value })} placeholder="relatorio_pronto" /></Field>
        <Field label={t("templateLang")}><input className="input font-mono text-xs" value={f.templateLang} onChange={(e) => set({ templateLang: e.target.value })} placeholder="pt_BR" /></Field>
      </div>
      {w.webhookUrl && (
        <div className="space-y-1 rounded-xl border border-line bg-panel2 p-3 text-xs">
          <p className="text-muted">{t("webhookHelp")}</p>
          <p className="break-all font-mono">{w.webhookUrl}</p>
          <p className="font-mono">{t("verifyToken")}: {w.verifyToken}</p>
        </div>
      )}
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.enabled} onChange={(e) => set({ enabled: e.target.checked })} /> {t("enabled")}</label>
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-primary" disabled={readOnly || s.m.isPending || !f.phoneNumberId.trim() || !f.templateName.trim() || (!w.configured && !f.accessToken.trim())} onClick={() => s.m.mutate(undefined)}><Save size={14} /> {t("save")}</button>
        {w.configured && <button className="btn-ghost" disabled={readOnly || rm.m.isPending} onClick={() => confirm(t("confirmRemove")) && rm.m.mutate(undefined)}><Trash2 size={14} /> {t("remove")}</button>}
        <Msg s={s.msg ?? rm.msg} />
      </div>
    </div>
  );
}

function VoiceCard({ c }: { c: PocketConfig }) {
  const t = useTranslations("pocket");
  const { readOnly } = useApp();
  const [provider, setProvider] = useState(c.tts.provider);
  const [url, setUrl] = useState(c.tts.url ?? "");
  const [token, setToken] = useState("");
  const s = useSave(() => pocketApi.putTts({ provider, ...(provider === "http" ? { url: url.trim(), ...(token ? { token } : {}) } : {}) }), t("saved"));
  return (
    <div className="card space-y-4 p-5" data-tour="pocket-voice">
      <h2 className="flex items-center gap-2 font-display text-2xl leading-none"><Mic size={18} className="text-accent" /> {t("voice")}</h2>
      <p className="text-xs text-muted">{t("voiceDesc")}</p>
      <div className="flex gap-2">
        {(["none", "http"] as const).map((p) => (
          <button key={p} type="button" className={cn("chip", provider === p && "border-accent text-white")} onClick={() => setProvider(p)}>{t(`provider.${p}`)}</button>
        ))}
      </div>
      {provider === "http" && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("ttsUrl")} hint={t("ttsUrlHint")}><input className="input font-mono text-xs" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="http://127.0.0.1:8881/" /></Field>
          <Field label={t("ttsToken")} hint={c.tts.hasToken ? t("tokenKept") : undefined}><input className="input font-mono text-xs" type="password" autoComplete="new-password" value={token} onChange={(e) => setToken(e.target.value)} /></Field>
        </div>
      )}
      <p className="text-[11px] text-muted">{c.tts.ffmpeg ? t("ffmpegOk") : t("ffmpegMissing")}</p>
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-primary" disabled={readOnly || s.m.isPending || (provider === "http" && !url.trim())} onClick={() => s.m.mutate(undefined)}><Save size={14} /> {t("save")}</button>
        <Msg s={s.msg} />
      </div>
    </div>
  );
}

function LinksCard({ c }: { c: PocketConfig }) {
  const t = useTranslations("pocket");
  const { readOnly } = useApp();
  const [code, setCode] = useState<(PocketLinkCode & { channel: PocketChannel }) | null>(null);
  const [err, setErr] = useState("");
  const gen = useMutation({
    mutationFn: (ch: PocketChannel) => pocketApi.linkCode(ch).then((r) => ({ ...r, channel: ch })),
    onSuccess: (r) => { setCode(r); setErr(""); },
    onError: (e) => { setCode(null); setErr(msgOf(e)); },
  });
  const channels: PocketChannel[] = (["telegram", "whatsapp"] as const).filter((ch) => c[ch].configured && c[ch].enabled);
  return (
    <div className="card space-y-4 p-5" data-tour="pocket-links">
      <h2 className="font-display text-2xl leading-none">{t("linksTitle")}</h2>
      <p className="text-xs text-muted">{t("linksDesc")}</p>
      {channels.length === 0 ? (
        <p className="text-sm text-muted">{c.canConfigure ? t("configureFirst") : t("adminConfigures")}</p>
      ) : (
        <div className="flex flex-wrap gap-2" data-tour="pocket-link-code">
          {channels.map((ch) => (
            <button key={ch} className="btn-primary" disabled={readOnly || gen.isPending} onClick={() => gen.mutate(ch)}>{t("generate", { channel: ch === "telegram" ? "Telegram" : "WhatsApp" })}</button>
          ))}
        </div>
      )}
      {err && <p className="text-sm text-red-300">{err}</p>}
      {code && (
        <div className="space-y-1 rounded-xl border border-accent/40 bg-accent/10 p-4">
          <p className="font-mono text-3xl tracking-[0.3em]">{code.code}</p>
          <p className="text-xs text-muted">{t("codeValid")}</p>
          <p className="text-sm">{code.channel === "telegram" ? t("sendTelegram") : t("sendWhatsapp")}</p>
          {code.deepLink && <a className="break-all text-sm text-accent underline" href={code.deepLink} target="_blank" rel="noreferrer">{code.deepLink}</a>}
        </div>
      )}
      {c.links.length === 0 ? <p className="text-sm text-muted">{t("noLinks")}</p> : c.links.map((l) => <LinkRow key={l.id} l={l} c={c} />)}
    </div>
  );
}

function LinkRow({ l, c }: { l: PocketLink; c: PocketConfig }) {
  const t = useTranslations("pocket");
  const { readOnly } = useApp();
  const qc = useQueryClient();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const patch = useMutation({
    mutationFn: (b: Parameters<typeof pocketApi.patchLink>[1]) => pocketApi.patchLink(l.id, b),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["pocket"] }); setMsg(null); },
    onError: (e) => setMsg({ ok: false, text: msgOf(e) }),
  });
  const del = useMutation({ mutationFn: () => pocketApi.deleteLink(l.id), onSuccess: () => qc.invalidateQueries({ queryKey: ["pocket"] }), onError: (e) => setMsg({ ok: false, text: msgOf(e) }) });
  const test = useMutation({ mutationFn: () => pocketApi.test(l.id), onSuccess: (r) => setMsg({ ok: r.ok, text: r.ok ? t("testSent") : t("testFailed") }), onError: (e) => setMsg({ ok: false, text: msgOf(e) }) });
  const toggleAlert = (a: PocketAlert) => patch.mutate({ alerts: l.alerts.includes(a) ? l.alerts.filter((x) => x !== a) : [...l.alerts, a] });
  return (
    <div className={cn("space-y-3 rounded-xl border border-line p-4", !l.active && "opacity-60")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Pill tone="blue">{l.channel === "telegram" ? "Telegram" : "WhatsApp"}</Pill>
          <span className="font-medium">{l.userName ?? t("me")}</span>
          {l.userRole && <span className="text-xs text-muted">{l.userRole}</span>}
          <span className="font-mono text-xs text-muted">{l.chatHint}</span>
          {l.windowOpen !== null && <Pill tone={l.windowOpen ? "green" : "gray"}>{l.windowOpen ? t("window24Open") : t("window24Closed")}</Pill>}
        </div>
        <div className="flex gap-2">
          <button className="btn-ghost" disabled={readOnly || test.isPending} onClick={() => test.mutate()}><Send size={14} /> {t("test")}</button>
          <button className="btn-ghost" disabled={readOnly || del.isPending} onClick={() => confirm(t("confirmUnlink")) && del.mutate()}><Trash2 size={14} /></button>
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={readOnly} checked={l.active} onChange={(e) => patch.mutate({ active: e.target.checked })} /> {t("active")}</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={readOnly} checked={l.reportEnabled} onChange={(e) => patch.mutate({ reportEnabled: e.target.checked })} /> {t("dailyReport")}</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={readOnly} checked={l.topActions} onChange={(e) => patch.mutate({ topActions: e.target.checked })} /> {t("topActions")}</label>
        <Field label={t("hour")}>
          <select className="input" disabled={readOnly} value={l.reportHour} onChange={(e) => patch.mutate({ reportHour: Number(e.target.value) })}>
            {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>)}
          </select>
        </Field>
        <Field label={t("language")}>
          <select className="input" disabled={readOnly} value={l.locale ?? ""} onChange={(e) => patch.mutate({ locale: (e.target.value || null) as PocketLink["locale"] })}>
            <option value="">{t("languageAuto")}</option>
            <option value="pt-BR">Português</option><option value="en">English</option><option value="zh-CN">中文</option><option value="es">Español</option>
          </select>
        </Field>
        <Field label={t("dropPct")} hint={t("dropPctHint")}>
          <input className="input" type="number" min={10} max={90} disabled={readOnly} defaultValue={l.dropPct} onBlur={(e) => { const v = Math.round(Number(e.target.value)); if (v >= 10 && v <= 90 && v !== l.dropPct) patch.mutate({ dropPct: v }); }} />
        </Field>
      </div>
      <div>
        <span className="label">{t("alerts")}</span>
        <div className="flex flex-wrap gap-2" data-tour="pocket-alerts">
          {c.alertCategories.map((a) => (
            <button key={a} type="button" disabled={readOnly} className={cn("chip", l.alerts.includes(a) && "border-accent text-white")} onClick={() => toggleAlert(a)}>{t(`alert.${a}`)}</button>
          ))}
        </div>
      </div>
      <label className="flex items-center gap-2 text-sm" data-tour="pocket-voice-toggle">
        <input type="checkbox" disabled={readOnly || c.tts.provider !== "http"} checked={l.voice} onChange={(e) => patch.mutate({ voice: e.target.checked })} /> {t("voiceReplies")}
        {c.tts.provider !== "http" && <span className="text-xs text-muted">({t("voiceOff")})</span>}
      </label>
      <Msg s={msg} />
    </div>
  );
}
