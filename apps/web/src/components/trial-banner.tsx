"use client";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Clock, Lock, MessageCircle, ShoppingCart } from "lucide-react";
import { useApp } from "./providers";
import { cn } from "@/lib/cn";
import { WhatsAppIcon } from "./whatsapp-icon";

/** Link de contato com vendas: WhatsApp > e-mail > pagina. */
export function salesHref(sales: { email?: string; whatsapp?: string; url?: string } | undefined): string | null {
  if (!sales) return null;
  if (sales.whatsapp) return `https://wa.me/${sales.whatsapp.replace(/[^\d]/g, "")}`;
  if (sales.email) return `mailto:${sales.email}`;
  return sales.url ?? null;
}

/** Faixa no topo: contagem regressiva da avaliação ou aviso de acesso encerrado (somente leitura). */
export function TrialBanner() {
  const t = useTranslations("trial");
  const { license } = useApp();
  if (!license || license.plan === "licensed") return null;
  const contact = salesHref(license.sales);
  const expired = license.plan === "expired";
  const demo = license.plan === "demo";
  const days = license.daysLeft ?? 0;
  const urgent = !expired && days <= 2;

  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-2.5 text-sm md:px-6",
        expired ? "border-red-500/30 bg-red-500/10" : urgent ? "border-accent/40 bg-accent/15" : "border-accent/25 bg-accent/[0.07]",
      )}
      role="status"
    >
      <div className="flex min-w-0 items-center gap-2">
        {expired ? <Lock size={16} className="shrink-0 text-red-300" /> : <Clock size={16} className="shrink-0 text-accent" />}
        {expired ? (
          <span className="text-red-200">
            <b>{t("expiredTitle")}</b> · {t("expiredText")}
          </span>
        ) : demo ? (
          <span>
            <b className="text-accent">{t("demoTitle")}</b> · <span className="text-muted">{t("demoText")}</span>
          </span>
        ) : (
          <span>
            <b className="font-display text-lg leading-none tracking-wide text-accent">{t("daysLeft", { days })}</b> <span className="text-muted">{t("trialText")}</span>
          </span>
        )}
      </div>
      {!expired && !demo && (
        <div className="hidden h-1.5 w-32 overflow-hidden rounded-full bg-white/10 sm:block" aria-hidden>
          <div className="h-full rounded-full bg-accent" style={{ width: `${Math.max(6, Math.min(100, (days / 7) * 100))}%` }} />
        </div>
      )}
      <div className="ml-auto flex items-center gap-2">
        {expired && (
          <Link href="/expired" className="btn-ghost px-3 py-1.5 text-xs">
            {t("seeOptions")}
          </Link>
        )}
        {contact && (
          <a href={contact} target="_blank" rel="noopener noreferrer" className="btn-ghost px-3 py-1.5 text-xs">
            {license.sales.whatsapp ? <WhatsAppIcon size={14} /> : <MessageCircle size={14} />} {t("talkToSales")}
          </a>
        )}
        <Link href="/settings?tab=license" className="btn-primary px-3 py-1.5 text-xs">
          <ShoppingCart size={14} /> {t("buy")}
        </Link>
      </div>
    </div>
  );
}
