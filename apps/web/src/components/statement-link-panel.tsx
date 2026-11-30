"use client";

import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { dateTime } from "@/lib/format";
import { f3 } from "@/lib/data/fase3";
import { useApp } from "./providers";
import { CopyButton } from "./ui";

export function StatementLinkPanel({ id }: { id: string }) {
  const t = useTranslations("statementLink");
  const { locale, readOnly } = useApp();
  const [days, setDays] = useState("90");
  const [url, setUrl] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const status = useQuery({ queryKey: ["statement-link", id], queryFn: () => f3.statementLink(id) });
  const expiresAt = status.data?.expiresAt;
  const validDays = Number.isInteger(Number(days)) && Number(days) >= 1 && Number(days) <= 365;

  async function change(revoke: boolean) {
    if ((revoke || expiresAt) && !window.confirm(t(revoke ? "confirmRevoke" : "confirmReplace"))) return;
    setPending(true);
    setFailed(false);
    try {
      if (revoke) {
        await f3.revokeStatementLink(id);
        setUrl(null);
      } else {
        const link = await f3.createStatementLink(id, Number(days));
        setUrl(`${window.location.origin}/influencer-statement?lang=${locale}#${link.token}`);
      }
      await status.refetch();
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="card space-y-3 p-5">
      <h2 className="font-display text-2xl">{t("manageTitle")}</h2>
      <p className="text-sm text-muted">{t("manageHelp")}</p>
      {expiresAt && <p className="text-sm">{t("expires", { date: dateTime(expiresAt, locale) })}</p>}
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-sm">
          {t("days")}
          <input className="input w-24" type="number" min={1} max={365} value={days} onChange={(e) => setDays(e.target.value)} />
        </label>
        <button className="btn-primary" disabled={readOnly || pending || !validDays || !status.isSuccess} onClick={() => void change(false)}>
          {t(expiresAt ? "replace" : "create")}
        </button>
        {expiresAt && (
          <button className="btn-ghost" disabled={readOnly || pending} onClick={() => void change(true)}>{t("revoke")}</button>
        )}
      </div>
      {url && (
        <div className="flex items-center gap-2">
          <input className="input min-w-0 flex-1" readOnly value={url} aria-label={t("sharedUrl")} />
          <CopyButton text={url} label={t("copy")} />
        </div>
      )}
      {(failed || status.isError) && <p role="alert" className="text-sm text-red-300">{t("error")}</p>}
    </section>
  );
}
