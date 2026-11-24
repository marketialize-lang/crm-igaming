"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { Bot, Check, CheckCheck, Clock, Lock, LogOut, SendHorizontal } from "lucide-react";
import { MANDATORY_OPT_OUT_KEYWORDS } from "@crm/shared/browser";
import { ds, ApiRequestError, type Conversation, type ConversationMessage } from "@/lib/data";
import { useApp } from "./providers";
import { TranslateComposer, TranslateIncoming } from "./ai";
import { dateTime } from "@/lib/format";
import { cn } from "@/lib/cn";

const OPT_OUT = new Set<string>(MANDATORY_OPT_OUT_KEYWORDS.map((k) => k.toUpperCase()));
/** Mensagem do jogador que parece pedido de saida (G-9: o atendente confere). */
export const looksLikeOptOut = (text: string) => OPT_OUT.has(text.trim().toUpperCase());

/** Janela de atendimento de 24h: aberta = texto livre; fechada = so modelo aprovado (pela regua/campanha). */
export function windowOpen(c: Pick<Conversation, "windowOpenUntil">) {
  return !!c.windowOpenUntil && Date.parse(c.windowOpenUntil) > Date.now();
}

/** Mensagens + caixa de envio de uma conversa (caixa multiatendente e aba da ficha). */
export function ChatThread({ conversation, className }: { conversation: Conversation; className?: string }) {
  const t = useTranslations("inbox");
  const { locale, can } = useApp();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["messages", conversation.id], queryFn: () => ds.conversationMessages(conversation.id), refetchInterval: 8000 });
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const open = windowOpen(conversation);
  const canSend = can("players.write") && open;

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [q.data?.length]);
  // Abriu a conversa = lida (zera o contador da caixa de entrada).
  useEffect(() => {
    if (!conversation.unread) return;
    ds.markConversationRead(conversation.id)
      .then(() => qc.invalidateQueries({ queryKey: ["conversations"] }))
      .catch(() => undefined);
  }, [conversation.id, conversation.unread, qc]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const v = text.trim();
    if (!v) return;
    setBusy(true);
    setError(null);
    try {
      await ds.sendMessage(conversation.id, v);
      setText("");
      qc.invalidateQueries({ queryKey: ["messages", conversation.id] });
      qc.invalidateQueries({ queryKey: ["conversations"] });
    } catch (err) {
      // Erros conhecidos da API com texto traduzido (ex.: fora da janela de 24h).
      if (err instanceof ApiRequestError && t.has(`errors.${err.code}`)) setError(t(`errors.${err.code}`));
      else setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={cn("flex min-h-0 flex-col", className)}>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-4">
        {q.data?.map((m) => (
          <Bubble key={m.id} m={m} locale={locale} />
        ))}
        <div ref={end} />
      </div>
      <div className="border-t border-line/60 p-3">
        {!open && (
          <p className="mb-2 flex items-start gap-2 rounded-lg border border-yellow-500/30 bg-yellow-500/10 px-3 py-2 text-[11px] text-yellow-100">
            <Lock size={13} className="mt-0.5 shrink-0" /> {t("windowClosed")}
          </p>
        )}
        <form onSubmit={send} className="flex gap-2">
          <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder={open ? t("composerPh") : t("composerClosed")} disabled={!canSend || busy} maxLength={4096} />
          <button className="btn-primary px-3" disabled={!canSend || busy || !text.trim()} aria-label={t("send")}>
            <SendHorizontal size={16} />
          </button>
        </form>
        {canSend && <TranslateComposer text={text} onTranslated={setText} />}
        {open && conversation.windowOpenUntil && (
          <p className="mt-1.5 flex items-center gap-1 text-[10px] text-muted">
            <Clock size={11} /> {t("windowUntil", { at: dateTime(conversation.windowOpenUntil, locale) })}
          </p>
        )}
        {error && <p className="mt-2 text-xs text-red-300">{error}</p>}
      </div>
    </div>
  );
}

function Bubble({ m, locale }: { m: ConversationMessage; locale: Parameters<typeof dateTime>[1] }) {
  const t = useTranslations("inbox");
  const out = m.direction === "out";
  const optOut = !out && looksLikeOptOut(m.text);
  return (
    <div className={cn("flex", out ? "justify-end" : "justify-start")}>
      <div className={cn("max-w-[80%] rounded-2xl px-3 py-2 text-sm", out ? "rounded-br-sm bg-[#005c4b] text-white" : "rounded-bl-sm bg-panel2")}>
        {/* texto do jogador sempre como texto (nunca HTML) */}
        <p className="whitespace-pre-line break-words">{m.text}</p>
        {!out && m.text.trim().length > 1 && <TranslateIncoming text={m.text} />}
        <div className={cn("mt-1 flex items-center justify-end gap-1 text-[10px]", out ? "text-white/60" : "text-muted")}>
          {m.auto && (
            <span className="inline-flex items-center gap-0.5">
              <Bot size={10} /> {t("auto")} ·
            </span>
          )}
          {m.author && <span>{m.author} ·</span>}
          {dateTime(m.at, locale)}
          {out && m.status && <StatusIcon s={m.status} />}
        </div>
        {optOut && (
          <div className="mt-1 inline-flex items-center gap-1 rounded-full border border-red-500/40 bg-red-500/10 px-2 py-0.5 text-[10px] text-red-200">
            <LogOut size={10} /> {t("optOut")}
          </div>
        )}
      </div>
    </div>
  );
}

function StatusIcon({ s }: { s: NonNullable<ConversationMessage["status"]> }) {
  if (s === "read") return <CheckCheck size={12} className="text-sky-300" />;
  if (s === "delivered") return <CheckCheck size={12} />;
  if (s === "sent") return <Check size={12} />;
  if (s === "failed") return <span className="text-red-300">!</span>;
  return <Clock size={11} />;
}
