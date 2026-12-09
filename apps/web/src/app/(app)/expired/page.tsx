"use client";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { ArrowRight, Download, Eye, Lock, MessageCircle, ShieldCheck, ShoppingCart } from "lucide-react";
import { ds } from "@/lib/data";
import { useApp } from "@/components/providers";
import { salesHref } from "@/components/trial-banner";
import { dateTime } from "@/lib/format";
import { WhatsAppIcon } from "@/components/whatsapp-icon";

/** Teste expirado: somente leitura + exportar meus dados + comprar. */
export default function ExpiredPage() {
  const t = useTranslations("expired");
  const { license, user, brandId, locale } = useApp();
  const [exporting, setExporting] = useState(false);
  const contact = salesHref(license?.sales);
  const canExport = user.permissions.includes("players.export");
  const expired = license?.plan === "expired";

  async function exportData() {
    setExporting(true);
    try {
      await ds.exportPlayers(brandId ? { brandId } : {});
    } finally {
      setTimeout(() => setExporting(false), 1200);
    }
  }

  return (
    <div className="mx-auto max-w-3xl py-4">
      <div className="card relative overflow-hidden p-6 md:p-10">
        <div className="pointer-events-none absolute -right-24 -top-24 h-64 w-64 rounded-full bg-accent/20 blur-3xl" />
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-red-500/15 text-red-300">
          <Lock size={26} />
        </div>
        <h1 className="mt-5 font-display text-5xl leading-[0.95] md:text-6xl">
          {expired ? t("titleA") : t("notExpiredTitle")} {expired && <span className="text-accent">{t("titleB")}</span>}
        </h1>
        <p className="mt-3 max-w-xl text-muted">{expired ? t("text") : t("notExpiredText")}</p>
        {expired && license?.purgeAt && <p className="mt-3 max-w-xl rounded-xl border border-yellow-500/30 bg-yellow-500/10 px-3 py-2 text-sm text-yellow-100">{t("purgeAt", { date: dateTime(license.purgeAt, locale) })}</p>}

        <div className="mt-7 grid gap-3 sm:grid-cols-3">
          <Option icon={Eye} title={t("o1Title")} text={t("o1Text")} />
          <Option icon={Download} title={t("o2Title")} text={t("o2Text")} />
          <Option icon={ShieldCheck} title={t("o3Title")} text={t("o3Text")} />
        </div>

        <div className="mt-8 flex flex-wrap gap-2">
          <Link href="/settings?tab=license" className="btn-primary px-5 py-2.5">
            <ShoppingCart size={16} /> {t("buy")}
          </Link>
          {contact && (
            <a href={contact} target="_blank" rel="noopener noreferrer" className="btn-ghost px-5 py-2.5">
              {license?.sales.whatsapp ? <WhatsAppIcon size={16} /> : <MessageCircle size={16} />} {t("talkToSales")}
            </a>
          )}
          <button className="btn-ghost px-5 py-2.5" onClick={exportData} disabled={!canExport || exporting}>
            <Download size={16} /> {exporting ? "…" : t("export")}
          </button>
          <Link href="/" className="btn-ghost px-5 py-2.5">
            {t("continueReadOnly")} <ArrowRight size={16} />
          </Link>
        </div>
        {!canExport && <p className="mt-3 text-xs text-muted">{t("exportOwnerOnly")}</p>}
      </div>
    </div>
  );
}

function Option({ icon: Icon, title, text }: { icon: typeof Eye; title: string; text: string }) {
  return (
    <div className="rounded-2xl border border-line bg-panel2/50 p-4">
      <Icon size={18} className="text-accent" />
      <div className="mt-2 text-sm font-semibold">{title}</div>
      <div className="mt-1 text-xs text-muted">{text}</div>
    </div>
  );
}
