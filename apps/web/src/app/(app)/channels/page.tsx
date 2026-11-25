"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState } from "react";
import { AppWindow, BarChart3, Bell, ExternalLink, KeyRound, Mail, Pencil, Plus, Send, Smartphone, Trash2 } from "lucide-react";
import { channelsApi, ds, EMAIL_VARS, TEMPLATE_LANGS, type ChannelsConfig, type EmailTemplate, type TemplateLang } from "@/lib/data";
import { useApp } from "@/components/providers";
import { BrandTabs, useBrandForPage } from "@/components/brand-tabs";
import { CopyButton, Empty, Modal, PageTitle, Skeleton, Toggle } from "@/components/ui";
import { Field, Pill, QueryError, ReadOnlyNote, Stat, previewText } from "@/components/p2";
import { ChannelsReportTable } from "@/components/channels";
import { SmsTab } from "@/components/sms";
import { num } from "@/lib/format";
import { cn } from "@/lib/cn";

const TABS = [
  { k: "email", icon: Mail },
  { k: "push", icon: Bell },
  { k: "popup", icon: AppWindow },
  { k: "sms", icon: Smartphone },
  { k: "report", icon: BarChart3 },
] as const;
type TabKey = (typeof TABS)[number]["k"];
const SDK_README = "https://github.com/marketialize-lang/crm-igaming/blob/HEAD/apps/site-sdk/README.md";
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default function ChannelsPage() {
  const t = useTranslations("channels");
  const [brandId] = useBrandForPage();
  const { brands } = useApp();
  const [tab, setTab] = useState<TabKey>("email");
  const brand = brands.find((b) => b.id === brandId);
  const cfg = useQuery({ queryKey: ["channels-config", brandId], queryFn: () => channelsApi.config(brandId!), enabled: !!brandId, retry: false });
  if (!brandId) return null;
  return (
    <div className="space-y-5">
      <PageTitle title={t("titleA")} accent={t("titleB")} subtitle={t("subtitle", { brand: brand?.name ?? "" })} />
      <ReadOnlyNote />
      <BrandTabs />
      <div className="inline-flex flex-wrap rounded-xl border border-line bg-panel p-0.5" role="tablist">
        {TABS.map(({ k, icon: Icon }) => (
          <button key={k} role="tab" data-tour={`channels-tab-${k}`} aria-selected={tab === k} onClick={() => setTab(k)} className={cn("flex items-center gap-2 rounded-lg px-4 py-1.5 text-sm", tab === k ? "bg-white text-black" : "text-muted hover:text-white")}>
            <Icon size={14} /> {t(`tabs.${k}`)}
          </button>
        ))}
      </div>
      {tab === "report" ? (
        <ReportTab brandId={brandId} />
      ) : cfg.isLoading ? (
        <Skeleton className="h-60" />
      ) : cfg.error || !cfg.data ? (
        <QueryError error={cfg.error} />
      ) : tab === "email" ? (
        <div className="space-y-5">
          <EmailConfigCard brandId={brandId} cfg={cfg.data} />
          <TemplatesCard brandId={brandId} />
        </div>
      ) : tab === "push" ? (
        <PushTab brandId={brandId} cfg={cfg.data} />
      ) : tab === "sms" ? (
        <SmsTab brandId={brandId} cfg={cfg.data} />
      ) : (
        <PopupTab brandId={brandId} cfg={cfg.data} />
      )}
    </div>
  );
}

function useSaveConfig(brandId: string) {
  const qc = useQueryClient();
  return (data: ChannelsConfig) => qc.setQueryData(["channels-config", brandId], data);
}

function Saved({ ok, error }: { ok: boolean; error: string | null }) {
  const tc = useTranslations("common");
  return (
    <>
      {error && <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}
      {ok && <span className="text-xs text-emerald-400">{tc("saved")}</span>}
    </>
  );
}

// ---------------------------------------------------------------- e-mail: SMTP e remetente
function EmailConfigCard({ brandId, cfg }: { brandId: string; cfg: ChannelsConfig }) {
  const t = useTranslations("channels.email");
  const { can, user } = useApp();
  const apply = useSaveConfig(brandId);
  const e = cfg.email;
  const [f, setF] = useState({ enabled: e.enabled, mode: e.mode, host: e.host ?? "", port: String(e.port ?? 587), secure: !!e.secure, user: e.user ?? "", password: "", fromName: e.fromName ?? "", fromEmail: e.fromEmail ?? "", replyTo: e.replyTo ?? "" });
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const [to, setTo] = useState(user?.email ?? "");
  const [testMsg, setTestMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const manage = can("settings.manage");
  const set = (p: Partial<typeof f>) => {
    setOk(false);
    setF((x) => ({ ...x, ...p }));
  };
  const save = useMutation({
    mutationFn: () =>
      channelsApi.putEmail(brandId, {
        enabled: f.enabled,
        mode: f.mode,
        ...(f.mode === "brand" ? { host: f.host.trim(), port: Number(f.port) || 587, secure: f.secure, user: f.user.trim() || undefined, ...(f.password ? { password: f.password } : {}) } : {}),
        fromName: f.fromName.trim() || undefined,
        fromEmail: f.fromEmail.trim() || undefined,
        replyTo: f.replyTo.trim() || undefined,
      }),
    onSuccess: (d) => {
      apply(d);
      setF((x) => ({ ...x, password: "" }));
      setOk(true);
      setError(null);
    },
    onError: (x) => setError(errMsg(x)),
  });
  const test = useMutation({
    mutationFn: () => channelsApi.testEmail(brandId, to.trim()),
    onSuccess: (r) => setTestMsg({ ok: r.ok, text: r.ok ? t("testOk", { to }) : t("testFail") }),
    onError: (x) => setTestMsg({ ok: false, text: errMsg(x) }),
  });
  return (
    <div className="card space-y-4 p-5" data-tour="email-smtp">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-display text-2xl leading-none">
            <Mail size={18} className="text-accent" /> {t("smtp")}
          </h2>
          <p className="mt-1 text-xs text-muted">{t("smtpDesc")}</p>
        </div>
        <div className="flex items-center gap-3">
          <Pill tone={e.usable ? "green" : "yellow"}>{e.usable ? t("usable") : t("notUsable")}</Pill>
          <Toggle checked={f.enabled} onChange={(v) => set({ enabled: v })} label={t("enabled")} />
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {(["instance", "brand"] as const).map((m) => (
          <button key={m} type="button" onClick={() => set({ mode: m })} className={cn("chip", f.mode === m && "border-accent text-white")}>
            {t(`mode.${m}`)}
          </button>
        ))}
      </div>
      {f.mode === "instance" ? (
        <p className={cn("rounded-xl border px-3 py-2 text-xs", e.instanceSmtpAvailable ? "border-line text-muted" : "border-yellow-500/30 bg-yellow-500/10 text-yellow-100")}>{e.instanceSmtpAvailable ? t("instanceHint") : t("instanceMissing")}</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label={t("host")} className="lg:col-span-2">
            <input className="input font-mono text-xs" value={f.host} onChange={(x) => set({ host: x.target.value })} placeholder="smtp.exemplo.com" />
          </Field>
          <Field label={t("port")}>
            <input className="input" type="number" min={1} max={65535} value={f.port} onChange={(x) => set({ port: x.target.value })} />
          </Field>
          <div className="flex items-end pb-2">
            <Toggle checked={f.secure} onChange={(v) => set({ secure: v })} label={<span className="text-xs">{t("secure")}</span>} />
          </div>
          <Field label={t("user")} className="lg:col-span-2">
            <input className="input" value={f.user} autoComplete="off" onChange={(x) => set({ user: x.target.value })} />
          </Field>
          <Field label={t("password")} hint={e.hasPassword ? t("passwordKept") : undefined} className="lg:col-span-2">
            <input className="input" type="password" autoComplete="new-password" value={f.password} onChange={(x) => set({ password: x.target.value })} placeholder={e.hasPassword ? "••••••••" : ""} />
          </Field>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={t("fromName")}>
          <input className="input" value={f.fromName} maxLength={100} onChange={(x) => set({ fromName: x.target.value })} />
        </Field>
        <Field label={t("fromEmail")}>
          <input className="input" type="email" value={f.fromEmail} onChange={(x) => set({ fromEmail: x.target.value })} placeholder="contato@suacasa.com" />
        </Field>
        <Field label={t("replyTo")}>
          <input className="input" type="email" value={f.replyTo} onChange={(x) => set({ replyTo: x.target.value })} />
        </Field>
      </div>
      <p className="text-[11px] text-muted">{t("unsubNote")}</p>
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-primary" onClick={() => save.mutate()} disabled={!manage || save.isPending}>
          {t("save")}
        </button>
        <Saved ok={ok} error={error} />
      </div>
      <div className="border-t border-line/60 pt-4">
        <span className="label">{t("test")}</span>
        <div className="flex flex-wrap gap-2">
          <input className="input w-full max-w-xs" type="email" value={to} onChange={(x) => setTo(x.target.value)} placeholder={t("testTo")} />
          <button className="btn-ghost" onClick={() => test.mutate()} disabled={!manage || !to.trim() || test.isPending}>
            <Send size={14} /> {test.isPending ? "…" : t("testSend")}
          </button>
        </div>
        <p className="mt-1 text-[11px] text-muted">{t("testHint")}</p>
        {testMsg && <p className={cn("mt-2 rounded-xl px-3 py-2 text-sm", testMsg.ok ? "bg-up/10 text-up" : "bg-down/10 text-down")}>{testMsg.text}</p>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- e-mail: modelos
const SAMPLE = { nome: "Ana", bonus: "100%", codigo_bonus: "BEMVINDO", jogo_recomendado: "Fortune Tiger (RTP 96.8%)", link: "https://go.example/x7", valor_ultimo_deposito: "R$ 150", dias_sem_depositar: "9", unsubscribe_url: "https://crm.example/e/u/…" };
type Draft = { id?: string; name: string; active: boolean; content: Record<TemplateLang, { subject: string; html: string; text: string }> };
const blankDraft = (): Draft => ({ name: "", active: true, content: { "pt-BR": { subject: "", html: "", text: "" }, en: { subject: "", html: "", text: "" }, "zh-CN": { subject: "", html: "", text: "" }, es: { subject: "", html: "", text: "" } } });
const fromTemplate = (x: EmailTemplate): Draft => {
  const d = blankDraft();
  d.id = x.id;
  d.name = x.name;
  d.active = x.active;
  for (const l of TEMPLATE_LANGS) d.content[l] = { subject: x.content[l]?.subject ?? "", html: x.content[l]?.html ?? "", text: x.content[l]?.text ?? "" };
  return d;
};

function TemplatesCard({ brandId }: { brandId: string }) {
  const t = useTranslations("channels.templates");
  const { can } = useApp();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["email-templates", brandId], queryFn: () => channelsApi.templates(brandId) });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [del, setDel] = useState<EmailTemplate | null>(null);
  const manage = can("settings.manage");
  const refresh = () => qc.invalidateQueries({ queryKey: ["email-templates", brandId] });
  return (
    <div className="card space-y-3 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl leading-none">{t("title")}</h2>
          <p className="mt-1 text-xs text-muted">{t("desc")}</p>
        </div>
        <button className="btn-primary" onClick={() => setDraft(blankDraft())} disabled={!manage}>
          <Plus size={15} /> {t("new")}
        </button>
      </div>
      {q.isLoading && <Skeleton className="h-16" />}
      {q.error && <QueryError error={q.error} />}
      {q.data?.length === 0 && <Empty>{t("empty")}</Empty>}
      {q.data?.map((x) => (
        <div key={x.id} className={cn("flex flex-wrap items-center gap-3 rounded-xl border border-line bg-panel2 px-3 py-2.5", !x.active && "opacity-60")}>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 text-sm font-medium">
              {x.name} {!x.active && <Pill>{t("inactive")}</Pill>}
            </div>
            <div className="truncate text-[11px] text-muted">{x.content["pt-BR"]?.subject ?? Object.values(x.content)[0]?.subject}</div>
          </div>
          <div className="flex gap-1">
            {TEMPLATE_LANGS.map((l) => (
              <span key={l} className={cn("pill", x.content[l] ? "bg-up/15 text-up" : "bg-white/5 text-muted")}>
                {l === "zh-CN" ? "中文" : l === "pt-BR" ? "PT" : l === "es" ? "ES" : "EN"}
              </span>
            ))}
          </div>
          <button className="btn-ghost px-2.5 py-1.5 text-xs" onClick={() => setDraft(fromTemplate(x))} disabled={!manage}>
            <Pencil size={13} /> {t("edit")}
          </button>
          <button className="btn-danger px-2.5 py-1.5 text-xs" onClick={() => setDel(x)} disabled={!manage} aria-label={t("delete")}>
            <Trash2 size={13} />
          </button>
        </div>
      ))}
      {draft && (
        <TemplateModal
          brandId={brandId}
          draft={draft}
          onClose={() => setDraft(null)}
          onSaved={() => {
            setDraft(null);
            refresh();
          }}
        />
      )}
      <Modal open={!!del} onClose={() => setDel(null)} title={t("delete")}>
        <p className="text-sm text-muted">{t("deleteConfirm", { name: del?.name ?? "" })}</p>
        <div className="mt-4 flex justify-end gap-2">
          <button className="btn-ghost" onClick={() => setDel(null)}>
            {t("cancel")}
          </button>
          <button
            className="btn-danger"
            onClick={async () => {
              await channelsApi.deleteTemplate(del!.id);
              setDel(null);
              refresh();
            }}
          >
            {t("delete")}
          </button>
        </div>
      </Modal>
    </div>
  );
}

function TemplateModal({ brandId, draft, onClose, onSaved }: { brandId: string; draft: Draft; onClose: () => void; onSaved: () => void }) {
  const t = useTranslations("channels.templates");
  const [d, setD] = useState(draft);
  const [lang, setLang] = useState<TemplateLang>("pt-BR");
  const [field, setField] = useState<"subject" | "html" | "text">("html");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const refs = useRef<Record<string, HTMLInputElement | HTMLTextAreaElement | null>>({});
  const c = d.content[lang];
  const setC = (p: Partial<typeof c>) => setD((x) => ({ ...x, content: { ...x.content, [lang]: { ...x.content[lang], ...p } } }));
  const insert = (v: string) => {
    const el = refs.current[field];
    const cur = c[field];
    const at = el?.selectionStart ?? cur.length;
    const end = el?.selectionEnd ?? at;
    setC({ [field]: `${cur.slice(0, at)}{${v}}${cur.slice(end)}` });
  };
  const filled = (l: TemplateLang) => !!d.content[l].subject.trim() && !!(d.content[l].html.trim() || d.content[l].text.trim());
  const html = useMemo(() => (c.html.trim() ? previewText(c.html, SAMPLE) : ""), [c.html]);

  async function save() {
    setError(null);
    if (!d.name.trim()) return setError(t("errors.name"));
    const content: Record<string, { subject: string; html?: string; text?: string }> = {};
    for (const l of TEMPLATE_LANGS) {
      const x = d.content[l];
      const any = x.subject.trim() || x.html.trim() || x.text.trim();
      if (!any) continue;
      if (!filled(l)) return setError(t("errors.incomplete", { lang: l }));
      content[l] = { subject: x.subject.trim(), ...(x.html.trim() ? { html: x.html } : {}), ...(x.text.trim() ? { text: x.text } : {}) };
    }
    if (!Object.keys(content).length) return setError(t("errors.empty"));
    setBusy(true);
    try {
      if (d.id) await channelsApi.updateTemplate(d.id, { name: d.name.trim(), active: d.active, content });
      else await channelsApi.createTemplate(brandId, { name: d.name.trim(), active: d.active, content });
      onSaved();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={d.id ? t("editTitle") : t("new")} wide>
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
            <Field label={t("name")}>
              <input className="input" value={d.name} maxLength={80} onChange={(e) => setD({ ...d, name: e.target.value })} />
            </Field>
            <div className="flex items-end pb-2">
              <Toggle checked={d.active} onChange={(v) => setD({ ...d, active: v })} label={<span className="text-xs">{t("active")}</span>} />
            </div>
          </div>
          <div className="flex gap-1">
            {TEMPLATE_LANGS.map((l) => (
              <button key={l} type="button" onClick={() => setLang(l)} className={cn("chip py-0.5", lang === l && "border-accent text-white")}>
                {l === "zh-CN" ? "中文" : l === "pt-BR" ? "PT" : l === "es" ? "ES" : "EN"}
                {filled(l) ? " ✓" : ""}
              </button>
            ))}
          </div>
          <Field label={t("subject")}>
            <input ref={(el) => void (refs.current.subject = el)} onFocus={() => setField("subject")} className="input" maxLength={200} value={c.subject} onChange={(e) => setC({ subject: e.target.value })} />
          </Field>
          <Field label={t("html")} hint={t("htmlHint")}>
            <textarea ref={(el) => void (refs.current.html = el)} onFocus={() => setField("html")} className="input min-h-[150px] font-mono text-xs" maxLength={100000} value={c.html} onChange={(e) => setC({ html: e.target.value })} spellCheck={false} />
          </Field>
          <Field label={t("text")} hint={t("textHint")}>
            <textarea ref={(el) => void (refs.current.text = el)} onFocus={() => setField("text")} className="input min-h-[80px]" maxLength={20000} value={c.text} onChange={(e) => setC({ text: e.target.value })} />
          </Field>
          <div>
            <span className="label">{t("vars")}</span>
            <div className="flex flex-wrap gap-1">
              {EMAIL_VARS.map((v) => (
                <button key={v} type="button" className="rounded-md border border-line px-1.5 py-0.5 font-mono text-[10px] text-muted hover:border-accent hover:text-white" onClick={() => insert(v)}>
                  {`{${v}}`}
                </button>
              ))}
            </div>
            <p className="mt-1 text-[11px] text-muted">{t("footerNote")}</p>
          </div>
        </div>
        <div>
          <span className="label">{t("preview")}</span>
          <div className="overflow-hidden rounded-2xl border border-line bg-white text-black">
            <div className="border-b border-black/10 bg-neutral-100 px-3 py-2 text-xs">
              <span className="text-neutral-500">{t("subject")}:</span> <b>{previewText(c.subject, SAMPLE) || "…"}</b>
            </div>
            {html ? (
              <iframe title={t("preview")} sandbox="" srcDoc={html} className="h-[360px] w-full bg-white" />
            ) : (
              <pre className="min-h-[200px] whitespace-pre-wrap p-4 font-sans text-sm">{previewText(c.text, SAMPLE) || "…"}</pre>
            )}
            <div className="border-t border-black/10 px-3 py-2 text-[10px] text-neutral-500">{t("previewFooter")}</div>
          </div>
          <p className="mt-2 text-[11px] text-muted">{t("previewNote")}</p>
        </div>
      </div>
      {error && <p className="mt-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <button className="btn-ghost" onClick={onClose}>
          {t("cancel")}
        </button>
        <button className="btn-primary" onClick={save} disabled={busy}>
          {busy ? "…" : t("save")}
        </button>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- notificacao web
function PushTab({ brandId, cfg }: { brandId: string; cfg: ChannelsConfig }) {
  const t = useTranslations("channels.push");
  const { can } = useApp();
  const apply = useSaveConfig(brandId);
  const p = cfg.push;
  const [enabled, setEnabled] = useState(p.enabled);
  const [ttl, setTtl] = useState(String(p.ttlSeconds));
  const [icon, setIcon] = useState(p.iconUrl ?? "");
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const [origin, setOrigin] = useState("https://crm.suacasa.com");
  useEffect(() => setOrigin(window.location.origin), []);
  const keys = useQuery({ queryKey: ["apikeys", brandId], queryFn: () => ds.listApiKeys(brandId), retry: false });
  const brandKey = keys.data?.find((k) => !k.revokedAt)?.publicKey ?? "brk_live_SUA_CHAVE";
  const save = useMutation({
    mutationFn: () => channelsApi.putPush(brandId, { enabled, ttlSeconds: Math.min(2_419_200, Math.max(60, Number(ttl) || 86_400)), ...(icon.trim() ? { iconUrl: icon.trim() } : {}) }),
    onSuccess: (d) => {
      apply(d);
      setOk(true);
      setError(null);
    },
    onError: (x) => setError(errMsg(x)),
  });
  const snippet = `<!-- 1. ${t("step3")} -->
<script src="/crm-site.js" defer></script>
<script>
  window.addEventListener("load", function () {
    CrmSite.init({
      apiUrl: "${origin}/api/v1",
      brandKey: "${brandKey}",
      playerToken: "<${t("tokenPh")}>",
      serviceWorkerPath: "/crm-sw.js"
    });
  });
</script>

<!-- 2. ${t("step4")} -->
<script>
  CrmSite.requestPush().then(function (status) {
    // "subscribed" | "denied" | "dismissed" | "unsupported" | "disabled" | "failed"
  });
</script>`;
  const manage = can("settings.manage");
  return (
    <div className="grid gap-5 xl:grid-cols-2">
      <div className="card space-y-4 p-5" data-tour="push-config">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 font-display text-2xl leading-none">
              <Bell size={18} className="text-accent" /> {t("title")}
            </h2>
            <p className="mt-1 text-xs text-muted">{t("desc")}</p>
          </div>
          <Toggle checked={enabled} onChange={(v) => (setOk(false), setEnabled(v))} label={t("enabled")} />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("ttl")} hint={t("ttlHint")}>
            <input className="input" type="number" min={60} max={2419200} value={ttl} onChange={(e) => (setOk(false), setTtl(e.target.value))} />
          </Field>
          <Field label={t("icon")} hint={t("iconHint")}>
            <input className="input" type="url" value={icon} onChange={(e) => (setOk(false), setIcon(e.target.value))} placeholder="https://…/icone.png" />
          </Field>
        </div>
        <div>
          <span className="label flex items-center gap-1.5">
            <KeyRound size={12} /> {t("vapid")}
          </span>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 break-all rounded-xl border border-line bg-black/40 px-3 py-2 font-mono text-xs">{p.vapidPublicKey}</code>
            <CopyButton text={p.vapidPublicKey} />
          </div>
          <p className="mt-1 text-[11px] text-muted">{t("vapidHint")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button className="btn-primary" onClick={() => save.mutate()} disabled={!manage || save.isPending}>
            {t("save")}
          </button>
          <Saved ok={ok} error={error} />
        </div>
      </div>

      <div className="card space-y-3 p-5" data-tour="sdk-install">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="font-display text-2xl leading-none">{t("install")}</h2>
            <p className="mt-1 text-xs text-muted">{t("installDesc")}</p>
          </div>
          <a href={SDK_README} target="_blank" rel="noreferrer" className="btn-ghost px-3 py-1.5 text-xs">
            <ExternalLink size={13} /> {t("readme")}
          </a>
        </div>
        <ol className="list-decimal space-y-1 pl-5 text-xs text-muted">
          {(["step1", "step2", "step3", "step4"] as const).map((k) => (
            <li key={k}>{t(k)}</li>
          ))}
        </ol>
        <div className="relative">
          <div className="absolute right-2 top-2">
            <CopyButton text={snippet} />
          </div>
          <pre className="max-h-[360px] overflow-auto rounded-xl border border-line bg-black/50 px-4 pb-4 pt-12 text-[12px] leading-relaxed text-[#d7dae0]">
            <code>{snippet}</code>
          </pre>
        </div>
        <p className="text-[11px] text-muted">{t("secretNote")}</p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- pop-up no site
function PopupTab({ brandId, cfg }: { brandId: string; cfg: ChannelsConfig }) {
  const t = useTranslations("channels.popup");
  const { can } = useApp();
  const apply = useSaveConfig(brandId);
  const [enabled, setEnabled] = useState(cfg.popup.enabled);
  const [hours, setHours] = useState(String(cfg.popup.ttlHours));
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const save = useMutation({
    mutationFn: () => channelsApi.putPopup(brandId, { enabled, ttlHours: Math.min(720, Math.max(1, Math.round(Number(hours)) || 72)) }),
    onSuccess: (d) => {
      apply(d);
      setOk(true);
      setError(null);
    },
    onError: (x) => setError(errMsg(x)),
  });
  const manage = can("settings.manage");
  return (
    <div className="grid gap-5 xl:grid-cols-2">
      <div className="card space-y-4 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 font-display text-2xl leading-none">
              <AppWindow size={18} className="text-accent" /> {t("title")}
            </h2>
            <p className="mt-1 text-xs text-muted">{t("desc")}</p>
          </div>
          <Toggle checked={enabled} onChange={(v) => (setOk(false), setEnabled(v))} label={t("enabled")} />
        </div>
        <Field label={t("ttl")} hint={t("ttlHint")}>
          <input className="input w-40" type="number" min={1} max={720} value={hours} onChange={(e) => (setOk(false), setHours(e.target.value))} />
        </Field>
        <p className="rounded-xl border border-line px-3 py-2 text-xs text-muted">{t("sdkNote")}</p>
        <div className="flex flex-wrap items-center gap-3">
          <button className="btn-primary" onClick={() => save.mutate()} disabled={!manage || save.isPending}>
            {t("save")}
          </button>
          <Saved ok={ok} error={error} />
        </div>
      </div>
      <div className="card p-5">
        <span className="label">{t("preview")}</span>
        <div className="flex min-h-[220px] items-center justify-center rounded-2xl border border-dashed border-line bg-black/30 p-4">
          <div className="w-full max-w-xs rounded-2xl bg-white p-5 text-black shadow-2xl">
            <div className="text-sm font-bold">{t("sampleTitle")}</div>
            <p className="mt-1 text-xs text-neutral-600">{t("sampleBody")}</p>
            <div className="mt-3 inline-block rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-black">{t("sampleButton")}</div>
          </div>
        </div>
        <p className="mt-2 text-[11px] text-muted">{t("previewNote")}</p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- relatorio por canal
function ReportTab({ brandId }: { brandId: string }) {
  const t = useTranslations("channels.report");
  const { locale, chinese } = useApp();
  const [days, setDays] = useState(30);
  const q = useQuery({ queryKey: ["channels-report", brandId, days], queryFn: () => channelsApi.brandReport(brandId, days, 7), retry: false });
  const rows = q.data?.channels ?? [];
  const sum = (k: "sent" | "opened" | "clicked" | "depositors") => rows.reduce((s, r) => s + r[k], 0);
  const free = rows.filter((r) => !r.paid);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted">{t("desc")}</p>
        <div className="flex gap-1 rounded-xl border border-line bg-panel2 p-0.5">
          {[7, 30, 90].map((d) => (
            <button key={d} onClick={() => setDays(d)} className={cn("rounded-lg px-3 py-1.5 text-xs font-semibold", days === d ? "bg-accent text-black" : "text-muted hover:text-white")}>
              {t("lastDays", { n: d })}
            </button>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label={t("sent")} value={num(sum("sent"), locale, chinese)} accent />
        <Stat label={t("opened")} value={num(sum("opened"), locale, chinese)} />
        <Stat label={t("clicked")} value={num(sum("clicked"), locale, chinese)} />
        <Stat label={t("deposited")} value={num(sum("depositors"), locale, chinese)} sub={t("windowSub", { n: q.data?.windowDays ?? 7 })} />
        <Stat label={t("cost")} value={free.length ? "0" : "—"} sub={t("freeSub")} />
      </div>
      <div className="card p-5">
        <ChannelsReportTable q={q} />
      </div>
    </div>
  );
}
