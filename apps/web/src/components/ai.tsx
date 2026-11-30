"use client";
/** Agente de IA (chave propria): Gerente do dia, Pergunte aos dados, Escrever com IA e Traduzir. So API real (apps/api/src/ai). */
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { ArrowUpRight, Bot, Languages, MessageCircleQuestion, RefreshCw, Sparkles, ThumbsDown, ThumbsUp } from "lucide-react";
import { aiApi, ApiRequestError, type AiLocale, type AiManagerAction, type AiManagerResult, type AiWriteResult } from "@/lib/data";
import { useApp } from "@/components/providers";
import { Modal, Skeleton } from "@/components/ui";
import { Field, Pill } from "@/components/p2";
import { SupportModal } from "@/components/support";
import { cn } from "@/lib/cn";

export const AI_LOCALES: AiLocale[] = ["pt-BR", "en", "zh-CN", "es"];
const LABEL: Record<AiLocale, string> = { "pt-BR": "PT", en: "EN", "zh-CN": "中文", es: "ES" };

export function useAiStatus() {
  return useQuery({ queryKey: ["ai-status"], queryFn: aiApi.status, staleTime: 60_000, retry: false });
}

/** Mensagem de erro traduzida quando o codigo e conhecido. */
export function useAiError() {
  const t = useTranslations("ai.errors");
  return (e: unknown): string => {
    if (e instanceof ApiRequestError && t.has(e.code)) return t(e.code);
    return e instanceof Error ? e.message : String(e);
  };
}

/** "Quero comprar creditos de IA" (sem preco): abre o contato de suporte da instalacao. */
export function BuyCreditsButton({ className, recharge = false }: { className?: string; recharge?: boolean }) {
  const t = useTranslations("ai");
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" data-tour="ai-buy-credits" className={cn("btn-primary", className)} onClick={() => setOpen(true)}>
        <Sparkles size={15} /> {t(recharge ? "tokens.recharge" : "buyCredits")}
      </button>
      <SupportModal open={open} onClose={() => setOpen(false)} subject={t("buyCreditsMsg")} />
    </>
  );
}

export function TokenBalanceNotice() {
  const t = useTranslations("ai.tokens");
  const { can } = useApp();
  const account = useQuery({
    queryKey: ["ai-token-account"], queryFn: aiApi.tokenAccount, enabled: can("users.manage"), refetchInterval: 60_000,
  });
  const level = account.data?.level;
  if (!level) return null;
  return (
    <aside className="card flex flex-wrap items-center justify-between gap-3 p-4" role="status">
      <p className="text-sm text-amber-200">{t(level)}</p>
      <Link className="btn-ghost" href="/settings/ai">{t("title")}</Link>
    </aside>
  );
}

function NotConfigured({ compact }: { compact?: boolean }) {
  const t = useTranslations("ai");
  const { can } = useApp();
  return (
    <div className={cn("flex flex-wrap items-center gap-3", compact ? "" : "rounded-2xl border border-dashed border-line px-4 py-5")}>
      <p className="min-w-[200px] flex-1 text-sm text-muted">{t("notConfigured")}</p>
      <BuyCreditsButton />
      {can("settings.manage") && (
        <Link href="/settings/ai" className="btn-ghost">
          {t("setupOwnKey")}
        </Link>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ Gerente do dia
export function ManagerPanel() {
  const t = useTranslations("ai.manager");
  const { locale, brandId, readOnly } = useApp();
  const st = useAiStatus();
  const err = useAiError();
  const [res, setRes] = useState<AiManagerResult | null>(null);
  const run = useMutation({ mutationFn: () => aiApi.manager(locale as AiLocale, brandId || undefined), onSuccess: setRes });
  return (
    <div className="card space-y-3 p-5" data-tour="ai-manager">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-display text-2xl leading-none">
            <Bot size={18} className="text-accent" /> {t("title")}
          </h2>
          <p className="mt-1 text-xs text-muted">{t("desc")}</p>
        </div>
        {st.data?.configured && (
          <button className="btn-primary" onClick={() => run.mutate()} disabled={run.isPending || readOnly || st.data.capReached} data-tour="ai-manager-run">
            <RefreshCw size={14} className={run.isPending ? "animate-spin" : ""} /> {res ? t("refresh") : t("generate")}
          </button>
        )}
      </div>
      {st.isLoading ? <Skeleton className="h-16" /> : !st.data?.configured ? <NotConfigured /> : null}
      {st.data?.capReached && <p className="rounded-xl border border-yellow-500/30 bg-yellow-500/10 px-3 py-2 text-xs text-yellow-100">{t("capReached")}</p>}
      {run.error && <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{err(run.error)}</p>}
      {res && (
        <div className="space-y-3">
          <p className="whitespace-pre-line text-sm">{res.summary}</p>
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted">
            <Pill tone="gray">{t(`autonomy.${res.autonomy}`)}</Pill>
            <span>{t("estimatedCost")}</span>
          </div>
          <ul className="space-y-2">
            {res.actions.map((a, i) => (
              <ActionRow key={i} a={a} autonomy={res.autonomy} />
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function ActionRow({ a, autonomy }: { a: AiManagerAction; autonomy: AiManagerResult["autonomy"] }) {
  const t = useTranslations("ai.manager");
  const tr = useTranslations("ai.rules");
  const err = useAiError();
  const qc = useQueryClient();
  const [status, setStatus] = useState(a.status);
  const decide = useMutation({
    mutationFn: (ok: boolean) => (ok ? aiApi.approve(a.actionId!) : aiApi.reject(a.actionId!)),
    onSuccess: (r) => {
      setStatus(r.status as typeof status);
      qc.invalidateQueries({ queryKey: ["ai-status"] });
    },
  });
  return (
    <li className="rounded-xl border border-line bg-panel2 px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">{a.title}</span>
        <Pill>{t(`kind.${a.kind}`)}</Pill>
        {a.link && (
          <Link href={a.link} className="ml-auto inline-flex items-center gap-1 text-xs text-accent hover:underline">
            {t("open")} <ArrowUpRight size={12} />
          </Link>
        )}
      </div>
      {a.why && <p className="mt-0.5 text-xs text-muted">{a.why}</p>}
      {a.blocked.length > 0 && <p className="mt-1.5 text-[11px] text-yellow-200">{t("blocked", { rules: a.blocked.map((b) => tr(b)).join(", ") })}</p>}
      {a.message && a.actionId && (
        <div className="mt-2 space-y-1.5 rounded-lg border border-line/70 bg-panel px-3 py-2">
          <div className="text-[11px] text-muted">{t("draft", { channel: a.message.channel })}</div>
          <p className="whitespace-pre-line text-sm">{a.message.text}</p>
          {status === "sugerida" && autonomy === "aprovar" && (
            <div className="flex gap-2">
              <button className="btn-primary px-2.5 py-1 text-xs" disabled={decide.isPending} onClick={() => decide.mutate(true)} data-tour="ai-approve">
                <ThumbsUp size={12} /> {t("approve")}
              </button>
              <button className="btn-ghost px-2.5 py-1 text-xs" disabled={decide.isPending} onClick={() => decide.mutate(false)}>
                <ThumbsDown size={12} /> {t("reject")}
              </button>
            </div>
          )}
          {status === "sugerida" && autonomy === "sugerir" && <p className="text-[11px] text-muted">{t("suggestOnly")}</p>}
          {status && status !== "sugerida" && <Pill tone={status === "executada" ? "green" : "yellow"}>{t(`status.${status}`)}</Pill>}
          {decide.error && <p className="text-xs text-red-300">{err(decide.error)}</p>}
        </div>
      )}
    </li>
  );
}

// ------------------------------------------------------------------ Pergunte aos dados
export function AskDataBox() {
  const t = useTranslations("ai.ask");
  const { locale } = useApp();
  const st = useAiStatus();
  const err = useAiError();
  const [q, setQ] = useState("");
  const ask = useMutation({ mutationFn: () => aiApi.ask(q.trim(), locale as AiLocale) });
  const tt = useTranslations("ai.tools");
  return (
    <div className="card space-y-3 p-5" data-tour="ai-ask">
      <div>
        <h2 className="flex items-center gap-2 font-display text-2xl leading-none">
          <MessageCircleQuestion size={18} className="text-accent" /> {t("title")}
        </h2>
        <p className="mt-1 text-xs text-muted">{t("desc")}</p>
      </div>
      {!st.data?.configured ? (
        st.isLoading ? <Skeleton className="h-10" /> : <NotConfigured compact />
      ) : (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (q.trim().length >= 3) ask.mutate();
          }}
        >
          <input className="input" value={q} maxLength={500} onChange={(e) => setQ(e.target.value)} placeholder={t("placeholder")} />
          <button className="btn-primary" disabled={ask.isPending || q.trim().length < 3 || st.data.capReached}>
            {ask.isPending ? "…" : t("button")}
          </button>
        </form>
      )}
      {ask.error && <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{err(ask.error)}</p>}
      {ask.data && (
        <div className="space-y-2">
          <p className="whitespace-pre-line text-sm">{ask.data.answer}</p>
          {ask.data.figures.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {ask.data.figures.map((f, i) => (
                <span key={i} className="rounded-xl border border-line bg-panel2 px-3 py-1.5 text-xs">
                  <span className="text-muted">{f.label}: </span>
                  <b>{f.value}</b>
                </span>
              ))}
            </div>
          )}
          {ask.data.tools.length > 0 && <p className="text-[11px] text-muted">{t("used", { tools: ask.data.tools.map((x) => (tt.has(x) ? tt(x) : x)).join(", ") })}</p>}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ Escrever com IA
export type AiVariantApply = (lang: AiLocale, v: { subject?: string; text: string }) => void;

/** Botao do editor de mensagens: gera o texto nos 3 idiomas no tom escolhido, com as regras de jogo responsavel. */
export function AiWriteButton({ channel, onApply, className }: { channel: "whatsapp" | "email" | "sms" | "push" | "popup"; onApply: AiVariantApply; className?: string }) {
  const t = useTranslations("ai.write");
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" data-tour="ai-write" className={cn("inline-flex items-center gap-1.5 rounded-lg border border-accent/50 px-2 py-1 text-xs text-accent hover:bg-accent/10", className)} onClick={() => setOpen(true)}>
        <Sparkles size={12} /> {t("button")}
      </button>
      {open && <WriteModal channel={channel} onApply={onApply} onClose={() => setOpen(false)} />}
    </>
  );
}

function WriteModal({ channel, onApply, onClose }: { channel: "whatsapp" | "email" | "sms" | "push" | "popup"; onApply: AiVariantApply; onClose: () => void }) {
  const t = useTranslations("ai.write");
  const tr = useTranslations("ai.rules");
  const st = useAiStatus();
  const err = useAiError();
  const [goal, setGoal] = useState("");
  const [offer, setOffer] = useState("");
  const [tone, setTone] = useState<"amigavel" | "profissional" | "direto" | "caloroso" | "vip">("amigavel");
  const [langs, setLangs] = useState<AiLocale[]>(AI_LOCALES);
  const [res, setRes] = useState<AiWriteResult | null>(null);
  const gen = useMutation({ mutationFn: () => aiApi.write({ goal: goal.trim(), tone, channel, langs, ...(offer.trim() ? { offer: offer.trim() } : {}) }), onSuccess: setRes });
  return (
    <Modal open onClose={onClose} title={t("title")} wide>
      {!st.data?.configured ? (
        st.isLoading ? <Skeleton className="h-16" /> : <NotConfigured />
      ) : (
        <div className="space-y-3">
          <Field label={t("goal")}>
            <textarea className="input min-h-[70px]" maxLength={800} value={goal} onChange={(e) => setGoal(e.target.value)} placeholder={t("goalPh")} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t("offer")}>
              <input className="input" maxLength={300} value={offer} onChange={(e) => setOffer(e.target.value)} placeholder={t("offerPh")} />
            </Field>
            <Field label={t("tone")}>
              <select className="input" value={tone} onChange={(e) => setTone(e.target.value as typeof tone)}>
                {(["amigavel", "profissional", "direto", "caloroso", "vip"] as const).map((x) => (
                  <option key={x} value={x}>
                    {t(`tones.${x}`)}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <span className="label mb-0 mr-2">{t("languages")}</span>
            {AI_LOCALES.map((l) => (
              <button key={l} type="button" className={cn("chip py-0.5", langs.includes(l) && "border-accent text-white")} onClick={() => setLangs((x) => (x.includes(l) ? (x.length > 1 ? x.filter((y) => y !== l) : x) : [...x, l]))}>
                {LABEL[l]}
              </button>
            ))}
          </div>
          <p className="text-[11px] text-muted">{t("rules")}</p>
          <button className="btn-primary" disabled={gen.isPending || goal.trim().length < 3 || st.data.capReached} onClick={() => gen.mutate()}>
            <Sparkles size={14} /> {gen.isPending ? "…" : res ? t("again") : t("generate")}
          </button>
          {gen.error && <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{err(gen.error)}</p>}
          {res && (
            <div className="space-y-2 border-t border-line/60 pt-3">
              <p className="text-[11px] text-yellow-200">{t("review")}</p>
              {langs.map((l) => {
                const v = res.variants[l];
                if (!v) return null;
                return (
                  <div key={l} className="rounded-xl border border-line bg-panel2 p-3">
                    <div className="mb-1 flex items-center gap-2">
                      <Pill>{LABEL[l]}</Pill>
                      {v.blocked.length > 0 ? <Pill tone="yellow">{t("withheld")}</Pill> : null}
                      {v.text && (
                        <button
                          type="button"
                          className="btn-ghost ml-auto px-2.5 py-1 text-xs"
                          onClick={() => {
                            onApply(l, { subject: v.subject, text: v.text! });
                          }}
                        >
                          {t("use")}
                        </button>
                      )}
                    </div>
                    {v.blocked.length > 0 ? (
                      <p className="text-xs text-yellow-200">{t("blockedBy", { rules: v.blocked.map((b) => tr(b)).join(", ") })}</p>
                    ) : (
                      <>
                        {v.subject && <p className="text-xs text-muted">{v.subject}</p>}
                        <p className="whitespace-pre-line text-sm">{v.text}</p>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

// ------------------------------------------------------------------ Tradutor (caixa de conversas)
/** Traduz uma mensagem recebida (para o idioma do painel) e mostra o resultado abaixo. */
export function TranslateIncoming({ text }: { text: string }) {
  const t = useTranslations("ai.translate");
  const { locale } = useApp();
  const st = useAiStatus();
  const err = useAiError();
  const tr = useMutation({ mutationFn: () => aiApi.translate(text, locale as AiLocale, "incoming") });
  if (!st.data?.configured) return null;
  return (
    <div className="mt-1">
      {!tr.data && (
        <button type="button" className="inline-flex items-center gap-1 text-[10px] text-accent hover:underline disabled:opacity-50" disabled={tr.isPending} onClick={() => tr.mutate()} data-tour="ai-translate">
          <Languages size={10} /> {tr.isPending ? "…" : t("button")}
        </button>
      )}
      {tr.data && <p className="whitespace-pre-line rounded-lg bg-black/20 px-2 py-1 text-xs italic">{tr.data.translation}</p>}
      {tr.error && <p className="text-[10px] text-red-300">{err(tr.error)}</p>}
    </div>
  );
}

/** Traduz a resposta do atendente antes de enviar (o texto do campo e substituido pela traducao). */
export function TranslateComposer({ text, onTranslated, defaultTarget = "en" }: { text: string; onTranslated: (v: string) => void; defaultTarget?: AiLocale }) {
  const t = useTranslations("ai.translate");
  const tr2 = useTranslations("ai.rules");
  const st = useAiStatus();
  const err = useAiError();
  const [target, setTarget] = useState<AiLocale>(defaultTarget);
  const [warn, setWarn] = useState<string[]>([]);
  const tr = useMutation({
    mutationFn: () => aiApi.translate(text, target, "outgoing"),
    onSuccess: (r) => {
      setWarn(r.warnings);
      onTranslated(r.translation);
    },
  });
  if (!st.data?.configured) return null;
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5" data-tour="ai-translate-reply">
      <Languages size={12} className="text-muted" />
      <select className="rounded-md border border-line bg-panel px-1 py-0.5 text-[11px]" value={target} onChange={(e) => setTarget(e.target.value as AiLocale)} aria-label={t("target")}>
        {AI_LOCALES.map((l) => (
          <option key={l} value={l}>
            {LABEL[l]}
          </option>
        ))}
      </select>
      <button type="button" className="text-[11px] text-accent hover:underline disabled:opacity-40" disabled={!text.trim() || tr.isPending} onClick={() => tr.mutate()}>
        {tr.isPending ? "…" : t("reply")}
      </button>
      {warn.length > 0 && <span className="text-[11px] text-yellow-200">{t("warn", { rules: warn.map((b) => tr2(b)).join(", ") })}</span>}
      {tr.error && <span className="text-[11px] text-red-300">{err(tr.error)}</span>}
    </div>
  );
}
