"use client";
/** Pecas compartilhadas dos canais: seletor em ordem (regua e campanha), tabela de relatorio por canal e metadados. */
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState, type ComponentType } from "react";
import { AppWindow, ArrowDown, ArrowUp, Bell, GripVertical, Inbox, Mail, MessageCircle, Plus, Smartphone, X } from "lucide-react";
import { CHANNELS, TEMPLATE_LANGS, channelsApi, ds, type Channel, type ChannelsReport, type LangText, type MultiChannelFields, type TemplateLang } from "@/lib/data";
import { useApp } from "@/components/providers";
import { Skeleton, Toggle } from "@/components/ui";
import { Pill } from "@/components/p2";
import { AiWriteButton } from "@/components/ai";
import { money, num } from "@/lib/format";
import { cn } from "@/lib/cn";

export const CHANNEL_ICON: Record<Channel, ComponentType<{ size?: number; className?: string }>> = { webpush: Bell, email: Mail, popup: AppWindow, inbox: Inbox, sms: Smartphone, whatsapp: MessageCircle };
const CHANNEL_COLOR: Record<Channel, string> = { webpush: "text-sky-300", email: "text-accent", popup: "text-violet-300", inbox: "text-cyan-300", sms: "text-orange-300", whatsapp: "text-emerald-300" };

export function ChannelBadge({ channel }: { channel: Channel }) {
  const t = useTranslations("channels.names");
  const Icon = CHANNEL_ICON[channel];
  return (
    <span className="inline-flex items-center gap-1.5">
      <Icon size={14} className={CHANNEL_COLOR[channel]} /> {t(channel)}
    </span>
  );
}

export interface ChannelsFormValue {
  channels: Channel[];
  freeOnly: boolean;
  subject: LangText;
  emailTemplateId: string;
  channelBody: LangText;
}
export const EMPTY_CHANNELS: ChannelsFormValue = { channels: [], freeOnly: false, subject: {}, emailTemplateId: "", channelBody: {} };

export function channelsFrom(f?: MultiChannelFields & { channelBody?: LangText }): ChannelsFormValue {
  return { channels: f?.channels ?? [], freeOnly: !!f?.freeOnly, subject: f?.subject ?? {}, emailTemplateId: f?.emailTemplateId ?? "", channelBody: f?.channelBody ?? {} };
}

const clean = (o: LangText) => Object.fromEntries(Object.entries(o).filter(([, v]) => v?.trim())) as LangText;

/** Campos para a API. Sem canais escolhidos = comportamento antigo (so WhatsApp), nada e enviado. */
export function channelsPayload(v: ChannelsFormValue, opts: { body?: boolean; allowInbox?: boolean } = {}): MultiChannelFields & { channelBody?: LangText } {
  const channels = opts.allowInbox ? v.channels : v.channels.filter((channel) => channel !== "inbox");
  if (!channels.length) return {};
  const hasEmail = channels.includes("email");
  const subject = clean(v.subject);
  const body = clean(v.channelBody);
  return {
    channels,
    freeOnly: v.freeOnly || undefined,
    ...(Object.keys(subject).length ? { subject } : {}),
    ...(hasEmail && v.emailTemplateId ? { emailTemplateId: v.emailTemplateId } : {}),
    ...(opts.body && Object.keys(body).length ? { channelBody: body } : {}),
  };
}

/** Canais cobrados por mensagem (BM do WhatsApp e SMS do provedor do dono). */
export const isPaid = (c: Channel) => c === "whatsapp" || c === "sms";

/** Erro de validacao do formulario (chave em channels.picker.errors) ou null. */
export function channelsError(v: ChannelsFormValue, opts: { bodyRequired?: boolean } = {}): "freeOnly" | "body" | null {
  if (!v.channels.length) return null;
  if (v.freeOnly && !v.channels.some((c) => !isPaid(c))) return "freeOnly";
  const free = v.channels.some((c) => c !== "whatsapp");
  if (opts.bodyRequired && free && !Object.values(v.channelBody).some((x) => x?.trim()) && !v.emailTemplateId) return "body";
  return null;
}

/**
 * Seletor de canais em ordem de preferencia (arrastar ou setas). O primeiro canal que serve para a pessoa envia.
 * bodyMode: "none" (regua: o texto do passo vale para todos), "optional" ou "required" (campanha de BM: o WhatsApp usa o modelo da BM).
 */
export function ChannelPicker({ brandId, value, onChange, bodyMode = "none", includeInbox = false }: { brandId: string; value: ChannelsFormValue; onChange: (v: ChannelsFormValue) => void; bodyMode?: "none" | "optional" | "required"; includeInbox?: boolean }) {
  const t = useTranslations("channels.picker");
  const tn = useTranslations("channels.names");
  const [lang, setLang] = useState<TemplateLang>("pt-BR");
  const [drag, setDrag] = useState<number | null>(null);
  const cfgQ = useQuery({ queryKey: ["channels-config", brandId], queryFn: () => channelsApi.config(brandId), enabled: !!brandId, retry: false, staleTime: 60_000 });
  const waQ = useQuery({ queryKey: ["wa-accounts", brandId], queryFn: () => ds.listWaAccounts(brandId), enabled: !!brandId, retry: false, staleTime: 60_000 });
  const tplQ = useQuery({ queryKey: ["email-templates", brandId], queryFn: () => channelsApi.templates(brandId), enabled: !!brandId && value.channels.includes("email"), retry: false });
  const set = (patch: Partial<ChannelsFormValue>) => onChange({ ...value, ...patch });
  const list = value.channels.filter((c) => includeInbox || c !== "inbox");
  const qrAccountsAvailable = waQ.data?.some((account) => account.provider === "plugin:whatsapp-qr") ?? false;
  const officialWaAvailable = waQ.data?.some((account) => account.provider === "cloud" && account.enabled && account.status === "connected") ?? false;
  const simulatedWaAvailable = waQ.data?.some((account) => account.provider === "simulated" && account.enabled) ?? false;
  const whatsappAvailable = !qrAccountsAvailable || officialWaAvailable || simulatedWaAvailable;
  const available = CHANNELS.filter((c) => (includeInbox || c !== "inbox") && !list.includes(c) && !(value.freeOnly && isPaid(c)) && (c !== "whatsapp" || whatsappAvailable));
  const off = (c: Channel) => (c === "whatsapp" ? !whatsappAvailable : c === "inbox" || !cfgQ.data ? false : c === "webpush" ? !cfgQ.data.push.enabled : c === "popup" ? !cfgQ.data.popup.enabled : c === "sms" ? !cfgQ.data.sms.usable : !cfgQ.data.email.enabled);
  const move = (from: number, to: number) => {
    if (to < 0 || to >= list.length || from === to) return;
    const n = [...list];
    const [x] = n.splice(from, 1);
    n.splice(to, 0, x!);
    set({ channels: n });
  };
  const hasEmail = list.includes("email");
  const hasFree = list.some((c) => c !== "whatsapp");
  const aiChannel = list.includes("email") ? "email" : list.includes("sms") ? "sms" : list.includes("webpush") ? "push" : list.includes("popup") || list.includes("inbox") ? "popup" : "whatsapp";
  const showText = bodyMode !== "none" && hasFree;
  const tpl = tplQ.data?.find((x) => x.id === value.emailTemplateId);

  return (
    <div className="space-y-3 rounded-2xl border border-line bg-panel2/40 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="label mb-0">{t("title")}</span>
        <Toggle
          checked={value.freeOnly}
          onChange={(v) =>
            set({ freeOnly: v, channels: v ? (list.filter((c) => !isPaid(c)).length ? list.filter((c) => !isPaid(c)) : ["email"]) : list })
          }
          label={<span className="text-xs">{t("freeOnly")}</span>}
        />
      </div>
      <p className="text-[11px] text-muted">{value.freeOnly ? t("freeOnlyHint") : t("hint")}</p>
      {qrAccountsAvailable && !officialWaAvailable && !simulatedWaAvailable && <p className="rounded-lg border border-amber-400/40 bg-amber-500/5 p-2 text-[11px] text-amber-100">{t("qrBulkRestriction")} <Link href="/whatsapp" className="underline">{t("connectOfficial")}</Link></p>}

      {list.length === 0 && <p className="rounded-xl border border-dashed border-line px-3 py-3 text-center text-xs text-muted">{t("legacy")}</p>}
      <ol className="space-y-1.5">
        {list.map((c, i) => {
          const Icon = CHANNEL_ICON[c];
          return (
            <li
              key={c}
              draggable
              onDragStart={() => setDrag(i)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => {
                if (drag !== null) move(drag, i);
                setDrag(null);
              }}
              onDragEnd={() => setDrag(null)}
              className={cn("flex items-center gap-2 rounded-xl border border-line bg-panel px-2 py-1.5 text-sm", drag === i && "opacity-40")}
            >
              <GripVertical size={14} className="cursor-grab text-muted" aria-hidden />
              <span className="flex h-5 w-5 items-center justify-center rounded-md bg-white/10 text-[10px] font-semibold">{i + 1}</span>
              <Icon size={15} className={CHANNEL_COLOR[c]} />
              <span className="font-medium">{tn(c)}</span>
              {isPaid(c) ? <Pill tone="yellow">{t("paid")}</Pill> : <Pill tone="green">{t("free")}</Pill>}
              {off(c) && (
                <Link href={c === "whatsapp" ? "/whatsapp" : "/channels"} className="text-[11px] text-yellow-200 underline">
                  {c === "whatsapp" ? t("connectOfficial") : t("off")}
                </Link>
              )}
              <span className="ml-auto flex items-center gap-0.5">
                <button type="button" className="rounded-md p-1 text-muted hover:text-white disabled:opacity-30" onClick={() => move(i, i - 1)} disabled={i === 0} aria-label={t("up")}>
                  <ArrowUp size={13} />
                </button>
                <button type="button" className="rounded-md p-1 text-muted hover:text-white disabled:opacity-30" onClick={() => move(i, i + 1)} disabled={i === list.length - 1} aria-label={t("down")}>
                  <ArrowDown size={13} />
                </button>
                <button type="button" className="rounded-md p-1 text-muted hover:text-red-300" onClick={() => set({ channels: list.filter((x) => x !== c) })} aria-label={t("remove")}>
                  <X size={13} />
                </button>
              </span>
            </li>
          );
        })}
      </ol>
      {available.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {available.map((c) => {
            const Icon = CHANNEL_ICON[c];
            return (
              <button key={c} type="button" className="chip" onClick={() => set({ channels: [...list, c] })}>
                <Plus size={12} /> <Icon size={12} /> {tn(c)}
              </button>
            );
          })}
        </div>
      )}

      {hasFree && (
        <div className="space-y-2 border-t border-line/60 pt-3">
          <AiWriteButton
            channel={aiChannel}
            onApply={(l, v) => set({ ...(v.subject ? { subject: { ...value.subject, [l]: v.subject } } : {}), ...(showText ? { channelBody: { ...value.channelBody, [l]: v.text } } : {}) })}
          />
          <div className="flex gap-1">
            {TEMPLATE_LANGS.map((l) => (
              <button key={l} type="button" onClick={() => setLang(l)} className={cn("chip py-0.5", lang === l && "border-accent text-white")}>
                {l === "zh-CN" ? "中文" : l === "pt-BR" ? "PT" : l === "es" ? "ES" : "EN"}
                {value.subject[l]?.trim() || value.channelBody[l]?.trim() ? " ✓" : ""}
              </button>
            ))}
          </div>
          <div>
            <span className="label">{t("subject")}</span>
            <input className="input" maxLength={200} value={value.subject[lang] ?? ""} onChange={(e) => set({ subject: { ...value.subject, [lang]: e.target.value } })} placeholder={t("subjectPh")} />
            <p className="mt-1 text-[11px] text-muted">{t("subjectHint")}</p>
          </div>
          {hasEmail && (
            <div>
              <span className="label">{t("emailTemplate")}</span>
              <select className="input" value={value.emailTemplateId} onChange={(e) => set({ emailTemplateId: e.target.value })}>
                <option value="">{t("noEmailTemplate")}</option>
                {tplQ.data?.filter((x) => x.active).map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
              {tpl && <p className="mt-1 text-[11px] text-muted">{tpl.content[lang]?.subject ?? Object.values(tpl.content)[0]?.subject}</p>}
              {tplQ.data?.length === 0 && (
                <p className="mt-1 text-[11px] text-muted">
                  {t("noTemplates")}{" "}
                  <Link href="/channels" className="underline">
                    {t("goChannels")}
                  </Link>
                </p>
              )}
            </div>
          )}
          {showText && (
            <div>
              <span className="label">{bodyMode === "required" ? t("textRequired") : t("text")}</span>
              <textarea className="input min-h-[72px]" maxLength={4000} value={value.channelBody[lang] ?? ""} onChange={(e) => set({ channelBody: { ...value.channelBody, [lang]: e.target.value } })} placeholder={t("textPh")} />
              <p className="mt-1 text-[11px] text-muted">{bodyMode === "required" ? t("textHintBm") : t("textHint")}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Tabela por canal (campanha, regua e casa). Custo dos canais gratis e sempre zero. */
export function ChannelsReportTable({ q, className }: { q: { data?: ChannelsReport; isLoading: boolean; error: unknown }; className?: string }) {
  const t = useTranslations("channels.report");
  const { locale, chinese, baseCurrency } = useApp();
  if (q.isLoading) return <Skeleton className="h-24" />;
  const rows = q.data?.channels ?? [];
  if (q.error || rows.length === 0) return <p className={cn("rounded-xl border border-dashed border-line px-3 py-4 text-center text-xs text-muted", className)}>{t("empty")}</p>;
  const n = (v: number) => num(v, locale, chinese);
  return (
    <div className={cn("overflow-x-auto", className)}>
      <table className="w-full min-w-[640px] text-xs">
        <thead>
          <tr className="border-b border-line/60 text-left text-[10px] uppercase tracking-wide text-muted">
            <th className="py-2 pr-2 font-medium">{t("channel")}</th>
            <th className="px-2 py-2 text-right font-medium">{t("sent")}</th>
            <th className="px-2 py-2 text-right font-medium">{t("delivered")}</th>
            <th className="px-2 py-2 text-right font-medium">{t("opened")}</th>
            <th className="px-2 py-2 text-right font-medium">{t("clicked")}</th>
            <th className="px-2 py-2 text-right font-medium">{t("suppressed")}</th>
            <th className="px-2 py-2 text-right font-medium">{t("failed")}</th>
            <th className="px-2 py-2 text-right font-medium">{t("deposited")}</th>
            <th className="py-2 pl-2 text-right font-medium">{t("cost")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.channel} className="border-b border-line/40">
              <td className="py-2 pr-2 text-sm">
                <ChannelBadge channel={r.channel} />
              </td>
              <td className="px-2 py-2 text-right tabular-nums">{n(r.sent)}</td>
              <td className="px-2 py-2 text-right tabular-nums">{n(r.delivered)}</td>
              <td className="px-2 py-2 text-right tabular-nums">{n(r.opened)}</td>
              <td className="px-2 py-2 text-right tabular-nums">{n(r.clicked)}</td>
              <td className="px-2 py-2 text-right tabular-nums">{n(r.suppressed)}</td>
              <td className="px-2 py-2 text-right tabular-nums">{n(r.failed)}</td>
              <td className="px-2 py-2 text-right tabular-nums">
                {n(r.depositors)} <span className="text-muted">· {money(r.depositedBase, baseCurrency, locale, { chinese, compact: true })}</span>
              </td>
              <td className={cn("py-2 pl-2 text-right tabular-nums", !r.paid && "text-up")}>{r.paid ? money(r.cost, r.costCurrency ?? "USD", locale, { chinese }) : t("free")}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-[10px] text-muted">{t("window", { n: q.data?.windowDays ?? 7 })}</p>
    </div>
  );
}
