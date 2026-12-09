"use client";
/** Suporte do vendedor (por instalacao): botao "Falar com o suporte" (abre wa.me / t.me / e-mail) e o mesmo contato no botao de creditos de IA. */
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { LifeBuoy, Mail, Send } from "lucide-react";
import { supportApi, type SupportInfo } from "@/lib/data";
import { Modal } from "@/components/ui";
import { cn } from "@/lib/cn";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import type { ComponentType } from "react";

export function useSupport() {
  return useQuery({ queryKey: ["support"], queryFn: supportApi.get, staleTime: 5 * 60_000, retry: false });
}

const options = (s: SupportInfo) =>
  [
    s.whatsappUrl && { k: "whatsapp", url: s.whatsappUrl, Icon: WhatsAppIcon },
    s.telegramUrl && { k: "telegram", url: s.telegramUrl, Icon: Send },
    s.emailUrl && { k: "email", url: s.emailUrl, Icon: Mail },
  ].filter(Boolean) as { k: "whatsapp" | "telegram" | "email"; url: string; Icon: ComponentType<{ size?: number; className?: string }> }[];

/** Modal com os canais de contato; so o configurado aparece. */
export function SupportModal({ open, onClose, subject }: { open: boolean; onClose: () => void; subject?: string }) {
  const t = useTranslations("support");
  const q = useSupport();
  const s = q.data;
  const opts = s ? options(s) : [];
  const withText = (o: { k: string; url: string }) => {
    if (!subject) return o.url;
    if (o.k === "whatsapp") return `${o.url}?text=${encodeURIComponent(subject)}`;
    if (o.k === "email") return `${o.url}?subject=${encodeURIComponent(subject)}`;
    return o.url;
  };
  return (
    <Modal open={open} onClose={onClose} title={t("title")}>
      {q.isLoading ? (
        <p className="text-sm text-muted">…</p>
      ) : opts.length === 0 ? (
        <div className="space-y-3 text-sm text-muted">
          <p>{t("notConfigured")}</p>
          {s?.canEdit && (
            <Link href="/settings/ai" onClick={onClose} className="btn-primary inline-flex">
              {t("configure")}
            </Link>
          )}
        </div>
      ) : (
        <div className="space-y-2" data-tour="support-options">
          <p className="mb-2 text-sm text-muted">{t("intro")}</p>
          {opts.map(({ k, url, Icon }) => (
            <a key={k} href={withText({ k, url })} target="_blank" rel="noopener noreferrer" className="flex items-center gap-3 rounded-xl border border-line bg-panel2 px-3 py-2.5 text-sm hover:border-accent">
              <Icon size={16} className="text-accent" /> {t(k)}
              <span className="ml-auto truncate text-xs text-muted">{k === "email" ? s?.email : k === "telegram" ? `@${s?.telegram}` : `+${s?.whatsapp}`}</span>
            </a>
          ))}
        </div>
      )}
    </Modal>
  );
}

/** Botao "Falar com o suporte" (menu lateral: so o icone; `label` mostra o texto). */
export function SupportButton({ className, label }: { className?: string; label?: boolean }) {
  const t = useTranslations("support");
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" data-tour="support-button" title={t("button")} aria-label={t("button")} onClick={() => setOpen(true)} className={cn("flex items-center justify-center gap-2 text-muted hover:text-white", className)}>
        <LifeBuoy size={20} />
        {label && <span className="text-sm">{t("button")}</span>}
      </button>
      <SupportModal open={open} onClose={() => setOpen(false)} />
    </>
  );
}
