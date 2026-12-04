"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useState } from "react";
import { Activity, AlertTriangle, CheckCircle2, Cloud, FlaskConical, Image as ImageIcon, LogOut, MessageSquareText, Pencil, Plug, Plus, QrCode, RefreshCw, ShieldAlert } from "lucide-react";
import { DAILY_LIMIT_CAP } from "@crm/shared/browser";
import { ds, TEMPLATE_LANGS, TEMPLATE_VARS, type MessageTemplate, type TemplateLang, type WaAccount, type WaProvider } from "@/lib/data";
import { aiWorkflowsApi } from "@/lib/data";
import { AiMediaPicker } from "@/components/ai-workflows";
import { useApp } from "@/components/providers";
import { Modal, PageTitle, Skeleton, Toggle } from "@/components/ui";
import { Field, Pill, QueryError, ReadOnlyNote, Stat, previewText, useBrandFilter, type Tone } from "@/components/p2";
import { dateTime, num, percent } from "@/lib/format";
import { cn } from "@/lib/cn";
import { QrImage } from "@/components/qr";
import { BmSection } from "@/components/bm";
import { EconomySection, WalletSection, useWalletAccess } from "@/components/wa-economy";

const RISK_TERMS_VERSION = "qr-2026-11";

export default function WhatsAppPage() {
  const t = useTranslations("wa");
  const [tab, setTab] = useState<"accounts" | "templates" | "bms" | "economy" | "wallet">("accounts");
  const wallet = useWalletAccess();
  const tabs = ["accounts", "templates", "bms", "economy", ...(wallet.show ? (["wallet"] as const) : [])] as const;
  return (
    <div>
      <PageTitle title={t("titleA")} accent={t("titleB")} subtitle={t("subtitle")} />
      <ReadOnlyNote />
      <div className="mb-5 inline-flex rounded-xl border border-line bg-panel p-0.5" role="tablist">
        {tabs.map((k) => (
          <button key={k} role="tab" data-tour={`wa-tab-${k}`} aria-selected={tab === k} onClick={() => setTab(k)} className={cn("rounded-lg px-4 py-1.5 text-sm", tab === k ? "bg-white text-black" : "text-muted hover:text-white")}>
            {t(`tabs.${k}`)}
          </button>
        ))}
      </div>
      {tab === "accounts" ? <Accounts /> : tab === "templates" ? <Templates /> : tab === "bms" ? <BmSection /> : tab === "economy" ? <EconomySection /> : <WalletSection vendor={wallet.vendor} trials={wallet.trials} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Contas
// ---------------------------------------------------------------------------
const statusTone: Record<WaAccount["status"], Tone> = { connected: "green", pending: "yellow", disconnected: "gray", restricted: "red" };
const qualityTone: Record<string, Tone> = { green: "green", yellow: "yellow", red: "red" };

function Accounts() {
  const t = useTranslations("wa");
  const { brands, locale, can, chinese } = useApp();
  const brandId = useBrandFilter();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["wa-accounts", brandId], queryFn: () => ds.listWaAccounts(brandId) });
  const [open, setOpen] = useState(false);
  const manage = can("settings.manage");
  const brandName = (id: string) => brands.find((b) => b.id === id)?.name ?? "—";

  async function toggle(a: WaAccount, enabled: boolean) {
    await ds.updateWaAccount(a.id, { enabled });
    qc.invalidateQueries({ queryKey: ["wa-accounts"] });
  }
  async function action(a: WaAccount, act: "connect" | "logout") {
    await ds.waAccountAction(a.id, act);
    qc.invalidateQueries({ queryKey: ["wa-accounts"] });
  }

  // Saude geral dos numeros: capacidade usada hoje, entrega/leitura medias e alertas.
  const list = q.data ?? [];
  const active = list.filter((a) => a.enabled);
  const sent = active.reduce((s, a) => s + a.health.sentToday, 0);
  const cap = active.reduce((s, a) => s + a.dailyLimit, 0);
  const avg = (k: "deliveredRate" | "readRate") => {
    const v = active.map((a) => a.health[k]).filter((x): x is number => x !== null);
    return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
  };
  const alerts = list.filter((a) => a.status === "restricted" || a.health.quality === "red").length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-muted">{t("accountsIntro")}</p>
        <button className="btn-primary" onClick={() => setOpen(true)} disabled={!manage}>
          <Plus size={15} /> {t("connect")}
        </button>
      </div>
      {q.isLoading && <Skeleton className="h-40" />}
      {q.error && <QueryError error={q.error} />}
      {list.length > 0 && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label={t("health.numbers")} value={`${active.length}/${list.length}`} sub={t("health.numbersSub")} />
          <Stat label={t("health.capacity")} value={cap ? percent(sent / cap, locale, 0) : "—"} sub={`${num(sent, locale, chinese)} / ${num(cap, locale, chinese)}`} accent />
          <Stat label={t("health.delivery")} value={percent(avg("deliveredRate"), locale, 0)} sub={`${t("read")} ${percent(avg("readRate"), locale, 0)}`} />
          <Stat label={t("health.alerts")} value={<span className={alerts ? "text-red-300" : "text-emerald-400"}>{alerts}</span>} sub={alerts ? t("health.alertsSub") : t("health.allGood")} />
        </div>
      )}
      <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
        {q.data?.map((a) => {
          const usage = a.dailyLimit ? Math.min(100, Math.round((a.health.sentToday / a.dailyLimit) * 100)) : 0;
          return (
            <div key={a.id} className={cn("card space-y-4 p-5", !a.enabled && "opacity-60")}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <ProviderIcon p={a.provider} />
                    <span className="truncate font-semibold">{a.label}</span>
                  </div>
                  <div className="mt-0.5 font-mono text-xs text-muted">{a.phoneNumber}</div>
                  <div className="text-[11px] text-muted">{brandName(a.brandId)}</div>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <Pill tone={statusTone[a.status]}>{t(`status.${a.status}`)}</Pill>
                  <Pill tone="gray">{t(`provider.${a.provider.startsWith("plugin:") ? "plugin" : a.provider}`)}</Pill>
                </div>
              </div>

              {a.provider === "plugin:whatsapp-qr" && <p className="rounded-xl border border-amber-400/40 bg-amber-500/5 p-3 text-xs text-amber-100">{t("qr.bulkRestriction")}</p>}

              {a.health.lastError && (
                <p className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">
                  <AlertTriangle size={14} className="mt-0.5 shrink-0" /> {a.health.lastError}
                </p>
              )}

              <div>
                <div className="mb-1 flex justify-between text-xs text-muted">
                  <span>{t("sentToday")}</span>
                  <span>
                    {num(a.health.sentToday, locale, chinese)} / {num(a.dailyLimit, locale, chinese)}
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
                  <div className={cn("h-full rounded-full", usage >= 90 ? "bg-red-400" : "bg-accent")} style={{ width: `${usage}%` }} />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center">
                <Metric label={t("delivered")} value={percent(a.health.deliveredRate, locale, 0)} />
                <Metric label={t("read")} value={percent(a.health.readRate, locale, 0)} />
                <Metric label={t("replied")} value={percent(a.health.replyRate, locale, 0)} />
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-line/60 pt-3 text-xs">
                <span className="flex items-center gap-1.5 text-muted">
                  {t("quality")}: {a.health.quality ? <Pill tone={qualityTone[a.health.quality]}>{t(`qualityLevel.${a.health.quality}`)}</Pill> : "—"}
                  {a.health.tier && <span className="font-mono text-[10px]">{a.health.tier}</span>}
                </span>
                <Toggle checked={a.enabled} onChange={(v) => toggle(a, v)} label={<span className="text-xs text-muted">{t("enabled")}</span>} />
              </div>
              {a.provider.startsWith("plugin:") && a.status === "pending" && manage && <QrBox accountId={a.id} />}
              {a.provider.startsWith("plugin:") && manage && (
                <div className="flex gap-2">
                  <button className="btn-ghost flex-1 px-2 py-1.5 text-xs" onClick={() => action(a, "connect")}>
                    <RefreshCw size={13} /> {t("qr.newQr")}
                  </button>
                  <button className="btn-ghost flex-1 px-2 py-1.5 text-xs" onClick={() => action(a, "logout")}>
                    <LogOut size={13} /> {t("qr.logout")}
                  </button>
                </div>
              )}
              {a.riskAcceptedAt && (
                <p className="text-[11px] text-muted">
                  {t("riskAcceptedAt")} {dateTime(a.riskAcceptedAt, locale)}
                </p>
              )}
            </div>
          );
        })}
      </div>
      {q.data && q.data.length === 0 && <div className="rounded-2xl border border-dashed border-line px-4 py-10 text-center text-sm text-muted">{t("noAccounts")}</div>}

      <div className="card flex items-start gap-3 p-4 text-xs text-muted">
        <ShieldAlert size={16} className="mt-0.5 shrink-0 text-accent" />
        <span>{t("rulesNote")}</span>
      </div>

      <ConnectModal open={open} onClose={() => setOpen(false)} defaultBrand={brandId ?? brands[0]?.id ?? ""} />
    </div>
  );
}

/** QR do conector: chega so para quem tem settings.manage, expira em ~60 s e nunca e gravado. */
function QrBox({ accountId }: { accountId: string }) {
  const t = useTranslations("wa.qr");
  const q = useQuery({ queryKey: ["wa-qr", accountId], queryFn: () => ds.waQr(accountId), refetchInterval: 5000, staleTime: 0 });
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const i = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(i);
  }, []);
  const left = q.data?.expiresAt ? Math.max(0, Math.round((Date.parse(q.data.expiresAt) - now) / 1000)) : null;
  return (
    <div className="flex items-center gap-4 rounded-2xl border border-yellow-500/30 bg-yellow-500/5 p-3">
      <div className="flex h-28 w-28 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white">
        {q.data?.text ? (
          <QrImage text={q.data.text} alt={t("scanAlt")} className="h-full w-full" />
        ) : q.data?.image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={q.data.image} alt={t("scanAlt")} className="h-full w-full" />
        ) : (
          <QrCode size={36} className="text-black/30" />
        )}
      </div>
      <div className="min-w-0 text-xs">
        <div className="flex items-center gap-1.5 font-semibold text-yellow-200">
          <Activity size={13} /> {t("scanTitle")}
        </div>
        <p className="mt-1 text-muted">{t("scanText")}</p>
        {left !== null && <p className="mt-1 font-mono text-[11px] text-yellow-200">{t("expiresIn", { s: left })}</p>}
      </div>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-panel2/60 px-2 py-2">
      <div className="font-display text-xl leading-none">{value}</div>
      <div className="mt-0.5 text-[10px] uppercase tracking-wide text-muted">{label}</div>
    </div>
  );
}

function ProviderIcon({ p }: { p: WaProvider }) {
  if (p === "cloud") return <Cloud size={16} className="shrink-0 text-emerald-400" />;
  if (p === "simulated") return <FlaskConical size={16} className="shrink-0 text-sky-300" />;
  return <QrCode size={16} className="shrink-0 text-yellow-300" />;
}

function ConnectModal({ open, onClose, defaultBrand }: { open: boolean; onClose: () => void; defaultBrand: string }) {
  const t = useTranslations("wa");
  const tc = useTranslations("common");
  const { brands } = useApp();
  const qc = useQueryClient();
  const [kind, setKind] = useState<"cloud" | "simulated" | "qr">("cloud");
  const [form, setForm] = useState({ brandId: defaultBrand, label: "", phoneNumber: "", dailyLimit: 250, phoneNumberId: "", wabaId: "", accessToken: "" });
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (kind === "qr" && !accepted) return setError(t("qr.mustAccept"));
    setBusy(true);
    try {
      await ds.createWaAccount({
        brandId: form.brandId || defaultBrand,
        provider: kind === "qr" ? "plugin:whatsapp-qr" : kind,
        label: form.label,
        phoneNumber: form.phoneNumber,
        dailyLimit: form.dailyLimit,
        cloud: kind === "cloud" ? { phoneNumberId: form.phoneNumberId, wabaId: form.wabaId, accessToken: form.accessToken } : undefined,
        riskAcceptance: kind === "qr" ? { termsVersion: RISK_TERMS_VERSION } : undefined,
      });
      qc.invalidateQueries({ queryKey: ["wa-accounts"] });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={t("connect")} wide>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-2 sm:grid-cols-3">
          {(
            [
              { k: "cloud", icon: Cloud },
              { k: "simulated", icon: FlaskConical },
              { k: "qr", icon: QrCode },
            ] as const
          ).map(({ k, icon: Icon }) => (
            <button type="button" key={k} onClick={() => setKind(k)} className={cn("rounded-2xl border p-3 text-left transition", kind === k ? "border-accent bg-accent/10" : "border-line hover:border-[#3a3a44]")}>
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Icon size={15} className="text-accent" /> {t(`kind.${k}.title`)}
              </div>
              <p className="mt-1 text-[11px] text-muted">{t(`kind.${k}.text`)}</p>
            </button>
          ))}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("brand")}>
            <select className="input" value={form.brandId || defaultBrand} onChange={(e) => setForm({ ...form, brandId: e.target.value })}>
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("label")}>
            <input className="input" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} required maxLength={80} placeholder={t("labelPh")} />
          </Field>
          <Field label={t("phone")} hint={t("phoneHint")}>
            <input className="input font-mono" value={form.phoneNumber} onChange={(e) => setForm({ ...form, phoneNumber: e.target.value })} required pattern="^\+\d{6,15}$" placeholder="+5511999990000" />
          </Field>
          <Field label={t("dailyLimit")} hint={t("dailyLimitHint")}>
            <input className="input" type="number" min={1} max={kind === "qr" ? DAILY_LIMIT_CAP.plugin : DAILY_LIMIT_CAP.cloud} value={form.dailyLimit} onChange={(e) => setForm({ ...form, dailyLimit: Number(e.target.value) })} />
          </Field>
        </div>

        {kind === "cloud" && (
          <div className="grid gap-3 rounded-2xl border border-line p-4 sm:grid-cols-2">
            <Field label="Phone number ID">
              <input className="input font-mono" value={form.phoneNumberId} onChange={(e) => setForm({ ...form, phoneNumberId: e.target.value })} required />
            </Field>
            <Field label="WABA ID">
              <input className="input font-mono" value={form.wabaId} onChange={(e) => setForm({ ...form, wabaId: e.target.value })} required />
            </Field>
            <Field label={t("accessToken")} hint={t("accessTokenHint")} className="sm:col-span-2">
              <input className="input font-mono" type="password" autoComplete="off" value={form.accessToken} onChange={(e) => setForm({ ...form, accessToken: e.target.value })} required />
            </Field>
            <p className="text-[11px] text-muted sm:col-span-2">{t("cloudPolicy")}</p>
          </div>
        )}

        {kind === "qr" && (
          <div className="space-y-3 rounded-2xl border border-yellow-500/40 bg-yellow-500/5 p-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-yellow-200">
              <AlertTriangle size={16} /> {t("qr.title")}
            </div>
            <ul className="list-disc space-y-1 pl-5 text-xs text-yellow-100/80">
              {(["r1", "r2", "r3", "r4"] as const).map((k) => (
                <li key={k}>{t(`qr.${k}`)}</li>
              ))}
            </ul>
            <label className="flex items-start gap-2 text-xs">
              <input type="checkbox" className="mt-0.5" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} />
              <span>{t("qr.accept", { v: RISK_TERMS_VERSION })}</span>
            </label>
          </div>
        )}

        {error && <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={onClose}>
            {tc("cancel")}
          </button>
          <button type="submit" className="btn-primary" disabled={busy}>
            <Plug size={15} /> {busy ? "…" : t("connectSubmit")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Modelos de mensagem
// ---------------------------------------------------------------------------
const tplTone: Record<MessageTemplate["status"], Tone> = { approved: "green", pending: "yellow", rejected: "red", local: "blue" };

function Templates() {
  const t = useTranslations("wa");
  const { locale, can } = useApp();
  const brandId = useBrandFilter();
  const q = useQuery({ queryKey: ["templates", brandId], queryFn: () => ds.listTemplates(brandId) });
  const [editing, setEditing] = useState<MessageTemplate | "new" | null>(null);
  const manage = can("settings.manage");

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-muted">{t("templatesIntro")}</p>
        <button className="btn-primary" onClick={() => setEditing("new")} disabled={!manage}>
          <Plus size={15} /> {t("newTemplate")}
        </button>
      </div>
      {q.isLoading && <Skeleton className="h-40" />}
      {q.error && <QueryError error={q.error} />}
      <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
        {q.data?.map((tpl) => (
          <div key={tpl.id} className="card flex flex-col gap-3 p-5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate font-mono text-sm font-semibold">{tpl.name}</div>
                <div className="text-[11px] text-muted">
                  {t(`category.${tpl.category}`)} · {dateTime(tpl.updatedAt, locale)}
                </div>
              </div>
              <Pill tone={tplTone[tpl.status]}>{t(`tplStatus.${tpl.status}`)}</Pill>
            </div>
            <p className="line-clamp-4 flex-1 whitespace-pre-line rounded-xl bg-panel2/60 p-3 text-sm">{tpl.bodies[locale as TemplateLang] ?? tpl.bodies["pt-BR"] ?? Object.values(tpl.bodies)[0]}</p>
            <div className="flex items-center justify-between gap-2">
              <div className="flex gap-1">
                {TEMPLATE_LANGS.map((l) => (
                  <span key={l} className={cn("rounded-md border px-1.5 text-[10px]", tpl.bodies[l] ? "border-accent/50 text-accent" : "border-line text-muted line-through")}>
                    {l === "zh-CN" ? "中" : l === "pt-BR" ? "PT" : l === "es" ? "ES" : "EN"}
                  </span>
                ))}
                {tpl.media && (
                  <span className="rounded-md border border-line px-1.5 text-[10px] text-muted">
                    <ImageIcon size={10} className="inline" />
                  </span>
                )}
              </div>
              <button className="btn-ghost px-2.5 py-1 text-xs" onClick={() => setEditing(tpl)} disabled={!manage}>
                <Pencil size={13} /> {t("edit")}
              </button>
            </div>
          </div>
        ))}
      </div>
      {editing && <TemplateEditor tpl={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function TemplateEditor({ tpl, onClose }: { tpl: MessageTemplate | null; onClose: () => void }) {
  const t = useTranslations("wa");
  const tc = useTranslations("common");
  const { brands, brandId } = useApp();
  const qc = useQueryClient();
  const [name, setName] = useState(tpl?.name ?? "");
  const [category, setCategory] = useState<MessageTemplate["category"]>(tpl?.category ?? "marketing");
  const [scope, setScope] = useState<string>(tpl?.brandId ?? brandId ?? "");
  const [bodies, setBodies] = useState<Partial<Record<TemplateLang, string>>>(tpl?.bodies ?? { "pt-BR": "" });
  const [lang, setLang] = useState<TemplateLang>("pt-BR");
  const [aiMediaId, setAiMediaId] = useState(tpl?.media?.type === "image" && "aiMediaId" in tpl.media ? tpl.media.aiMediaId : "");
  const [legacyImageUrl, setLegacyImageUrl] = useState(tpl?.media?.type === "image" && "url" in tpl.media ? tpl.media.url : "");
  const [mediaUrl, setMediaUrl] = useState(tpl?.media && tpl.media.type !== "image" && "url" in tpl.media ? tpl.media.url : "");
  const [mediaType, setMediaType] = useState<"image" | "video" | "document">(tpl?.media?.type ?? "image");
  const [error, setError] = useState<string | null>(null);
  const sample = useMemo(
    () => ({ nome: "Ana", bonus: "100%", codigo_bonus: "BEMVINDO", jogo_recomendado: "Fortune Tiger (RTP 96.8%)", valor_ultimo_deposito: "R$ 150", dias_sem_depositar: "6", link: "https://go.example/x7", casa: brands.find((b) => b.id === scope)?.name ?? "Casa", atendente: "Wei" }),
    [brands, scope],
  );
  const body = bodies[lang] ?? "";

  function insertVar(v: string) {
    setBodies({ ...bodies, [lang]: `${body}{${v}}` });
  }
  async function save() {
    setError(null);
    if (!/^[a-z0-9_]{3,60}$/.test(name)) return setError(t("nameRule"));
    if (!Object.values(bodies).some((b) => b && b.trim())) return setError(t("bodyRequired"));
    try {
      await ds.saveTemplate({
        id: tpl?.id,
        brandId: scope || null,
        name,
        category,
        bodies,
        media: mediaType === "image" ? (aiMediaId ? { type: "image", aiMediaId } : legacyImageUrl ? { type: "image", url: legacyImageUrl } : null) : mediaUrl ? { type: mediaType, url: mediaUrl } : null,
      });
      qc.invalidateQueries({ queryKey: ["templates"] });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <Modal open onClose={onClose} title={tpl ? t("editTemplate") : t("newTemplate")} wide>
      <div className="grid gap-5 lg:grid-cols-[1fr_280px]">
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={t("tplName")} className="sm:col-span-1">
              <input className="input font-mono" value={name} onChange={(e) => setName(e.target.value.toLowerCase())} placeholder="boas_vindas" />
            </Field>
            <Field label={t("tplCategory")}>
              <select className="input" value={category} onChange={(e) => setCategory(e.target.value as MessageTemplate["category"])}>
                {(["marketing", "utility", "service"] as const).map((c) => (
                  <option key={c} value={c}>
                    {t(`category.${c}`)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("brand")}>
              <select className="input" value={scope} onChange={(e) => setScope(e.target.value)}>
                <option value="">{t("allBrands")}</option>
                {brands.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <div className="flex gap-1">
            {TEMPLATE_LANGS.map((l) => (
              <button key={l} type="button" onClick={() => setLang(l)} className={cn("chip", lang === l && "border-accent text-white")}>
                {l === "zh-CN" ? "中文" : l === "pt-BR" ? "Português" : l === "es" ? "Español" : "English"}
                {bodies[l] ? <CheckCircle2 size={11} className="text-emerald-400" /> : null}
              </button>
            ))}
          </div>
          <textarea className="input min-h-[140px] font-sans" value={body} onChange={(e) => setBodies({ ...bodies, [lang]: e.target.value })} maxLength={1024} placeholder={t("bodyPh")} />
          <div className="flex flex-wrap gap-1">
            {TEMPLATE_VARS.map((v) => (
              <button key={v} type="button" className="rounded-md border border-line px-1.5 py-0.5 font-mono text-[11px] text-muted hover:border-accent hover:text-white" onClick={() => insertVar(v)}>
                {`{${v}}`}
              </button>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-[120px_1fr]">
            <Field label={t("media")}>
              <select className="input" value={mediaType} onChange={(e) => setMediaType(e.target.value as typeof mediaType)}>
                <option value="image">{t("mediaType.image")}</option>
                <option value="video">{t("mediaType.video")}</option>
                <option value="document">{t("mediaType.document")}</option>
              </select>
            </Field>
            {mediaType !== "image" && <Field label={t("mediaUrl")}>
              <input className="input" value={mediaUrl} onChange={(e) => setMediaUrl(e.target.value)} placeholder="https://…" />
            </Field>}
          </div>
          {mediaType === "image" && <>
            {scope ? <AiMediaPicker brandId={scope} value={aiMediaId} onChange={(id) => { setAiMediaId(id); if (id) setLegacyImageUrl(""); }} channels={["whatsapp"]} /> : <p className="text-xs text-muted">{t("chooseBrandForMedia")}</p>}
            {legacyImageUrl && <button type="button" className="btn-ghost text-xs" onClick={() => setLegacyImageUrl("")}>{t("clearImage")}</button>}
          </>}
          <p className="text-[11px] text-muted">{t("buttonHint")}</p>
          {category !== "service" && <p className="text-[11px] text-muted">{t("approvalNote")}</p>}
        </div>

        {/* previa estilo celular */}
        <div>
          <div className="label">{t("preview")}</div>
          <div className="rounded-[28px] border border-line bg-[#0b141a] p-3">
            <div className="mb-2 flex items-center gap-2 border-b border-white/10 pb-2 text-xs text-white/70">
              <MessageSquareText size={14} /> {sample.casa}
            </div>
            <div className="ml-auto max-w-[92%] overflow-hidden rounded-xl rounded-tr-sm bg-[#005c4b] text-[13px] text-white">
              {aiMediaId && mediaType === "image" && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={aiWorkflowsApi.imageUrl(aiMediaId)} alt="" className="h-28 w-full object-cover" />
              )}
              {!aiMediaId && legacyImageUrl && mediaType === "image" && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={legacyImageUrl} alt="" className="h-28 w-full object-cover" />
              )}
              {mediaUrl && mediaType !== "image" && <div className="bg-black/30 px-3 py-2 text-xs">📎 {t(`mediaType.${mediaType}`)}</div>}
              <p className="whitespace-pre-line px-3 py-2">{previewText(body, sample) || "…"}</p>
              <div className="px-3 pb-1 text-right text-[10px] text-white/60">12:30 ✓✓</div>
            </div>
          </div>
        </div>
      </div>
      {error && <p className="mt-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <button className="btn-ghost" onClick={onClose}>
          {tc("cancel")}
        </button>
        <button className="btn-primary" onClick={save}>
          {tc("save")}
        </button>
      </div>
    </Modal>
  );
}
