"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Locale } from "@crm/shared/browser";
import { NextIntlClientProvider, useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { LOCALE_OPTIONS, isLocale } from "@/i18n/config";
import { f3, type SharedInfluencerStatement } from "@/lib/data/fase3";
import { money, num } from "@/lib/format";

type Messages = typeof import("../../../messages/pt-BR.json")["statementLink"];

export function SharedStatement({ messages }: { messages: Record<Locale, Messages> }) {
  const initial = useLocale() as Locale;
  const [locale, setLocale] = useState(initial);

  useEffect(() => {
    const chosen = new URLSearchParams(window.location.search).get("lang");
    if (chosen && isLocale(chosen)) setLocale(chosen);
  }, []);

  function changeLocale(value: string) {
    if (!isLocale(value)) return;
    setLocale(value);
    const url = new URL(window.location.href);
    url.searchParams.set("lang", value);
    window.history.replaceState(null, "", url);
  }

  return (
    <NextIntlClientProvider locale={locale} messages={{ statementLink: messages[locale] }}>
      <StatementContent locale={locale} onLocale={changeLocale} />
    </NextIntlClientProvider>
  );
}

function shiftPeriod(period: string, months: number) {
  const date = new Date(`${period}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + months);
  return date.toISOString().slice(0, 7);
}

function StatementContent({ locale, onLocale }: { locale: Locale; onLocale: (value: string) => void }) {
  const t = useTranslations("statementLink");
  const [selection, setSelection] = useState({ period: undefined as string | undefined, offset: 0 });
  const [data, setData] = useState<SharedInfluencerStatement | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "invalid" | "limited" | "error">("loading");
  const [comment, setComment] = useState("");
  const [contestError, setContestError] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  async function submitContest() {
    if (!data?.commission || comment.trim().length < 3 || submitting) return;
    setSubmitting(true);
    setContestError(false);
    try {
      const token = window.location.hash.slice(1);
      await f3.contestSharedStatement(token, data.period, comment.trim());
      setData({ ...data, commission: { ...data.commission, status: "contested" } });
      setComment("");
    } catch {
      setContestError(true);
    } finally {
      setSubmitting(false);
    }
  }

  useEffect(() => {
    const cancel = new AbortController();
    const token = window.location.hash.slice(1);
    if (!token) {
      setStatus("invalid");
      return;
    }
    setStatus("loading");
    setData(null);
    fetch("/api/v1/shared/influencer-statement", {
      method: "POST",
      credentials: "omit",
      headers: { "Content-Type": "application/json", "X-CRM-Request": "1" },
      body: JSON.stringify({ token, ...selection }),
      signal: cancel.signal,
      cache: "no-store",
    }).then(async (response) => {
      if (cancel.signal.aborted) return;
      if (response.ok) {
        const statement: SharedInfluencerStatement = await response.json();
        if (!cancel.signal.aborted) {
          setData(statement);
          setStatus("ready");
        }
      } else {
        setStatus(response.status === 404 ? "invalid" : response.status === 429 ? "limited" : "error");
      }
    }).catch(() => {
      if (!cancel.signal.aborted) setStatus("error");
    });
    return () => cancel.abort();
  }, [selection]);

  return (
    <main className="mx-auto max-w-3xl space-y-6 px-5 py-10 sm:py-16" lang={locale}>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-4xl text-accent">{t("publicTitle")}</h1>
          {data && <p className="mt-1 text-lg">{data.brandName}</p>}
        </div>
        <select className="input w-auto" value={locale} onChange={(e) => onLocale(e.target.value)} aria-label={t("language")}>
          {LOCALE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </header>

      {status !== "ready" && <p role={status === "loading" ? "status" : "alert"}>{t(status)}</p>}
      {data && (
        <>
          <div className="flex flex-wrap items-center gap-2 text-sm" role="group" aria-label={t("period")}>
            <button type="button" className="btn-ghost p-2" aria-label={t("previousPeriod")} disabled={data.period === "1000-01"}
              onClick={() => setSelection({ period: shiftPeriod(data.period, -1), offset: 0 })}><ChevronLeft size={16} /></button>
            <time dateTime={data.period} className="min-w-28 text-center">
              {new Intl.DateTimeFormat(locale, { year: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${data.period}-01T00:00:00Z`))}
            </time>
            <button type="button" className="btn-ghost p-2" aria-label={t("nextPeriod")} disabled={data.period === data.latestPeriod}
              onClick={() => setSelection({ period: shiftPeriod(data.period, 1), offset: 0 })}><ChevronRight size={16} /></button>
          </div>
          <dl className="grid gap-3 sm:grid-cols-3">
            <div className="card p-4">
              <dt className="text-sm text-muted">{t("players")}</dt>
              <dd className="text-2xl">{num(data.players, locale)}</dd>
            </div>
            <div className="card p-4">
              <dt className="text-sm text-muted">{t("depositors")}</dt>
              <dd className="text-2xl">{num(data.depositors, locale)}</dd>
            </div>
            <div className="card p-4">
              <dt className="text-sm text-muted">{t("commission")}</dt>
              {data.commission ? (
                <dd>
                  <p className="text-2xl">{money(data.commission.amount, data.commission.currency, locale)}</p>
                  <p className="text-sm text-accent">{t(`commissionStatus.${data.commission.status}`)}</p>
                </dd>
              ) : <dd>{t("noCommission")}</dd>}
            </div>
          </dl>
          {data.commission && (data.commission.status === "pending" || data.commission.status === "approved") && (
            <section className="card space-y-3 p-4" aria-labelledby="contest-title">
              <h2 id="contest-title" className="font-display text-2xl">{t("contestTitle")}</h2>
              <p className="text-sm text-muted">{t("contestHelp")}</p>
              <label className="block space-y-1 text-sm" htmlFor="contest-reason">
                <span>{t("contestReason")}</span>
                <textarea id="contest-reason" className="input min-h-24 w-full" maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)} />
              </label>
              {contestError && <p role="alert" className="text-sm text-red-300">{t("contestError")}</p>}
              <button className="btn-primary" disabled={submitting || comment.trim().length < 3} onClick={submitContest}>
                {submitting ? t("contestSending") : t("contestSubmit")}
              </button>
            </section>
          )}
          <section className="card space-y-3 p-4">
            <h2 className="font-display text-2xl">{t("codes")}</h2>
            {data.playerCodes.length === 0 ? <p className="text-sm text-muted">{t("noPlayers")}</p> : (
              <ul className="grid gap-2 sm:grid-cols-2">
                {data.playerCodes.map((code) => <li className="font-mono text-sm" key={code}>{code}</li>)}
              </ul>
            )}
            {(selection.offset > 0 || selection.offset + data.pageSize < data.players) && (
              <div className="flex gap-3">
                <button className="btn-ghost" disabled={!selection.offset} onClick={() => setSelection({ period: data.period, offset: Math.max(0, selection.offset - data.pageSize) })}>{t("previous")}</button>
                <button className="btn-ghost" disabled={selection.offset + data.pageSize >= data.players} onClick={() => setSelection({ period: data.period, offset: selection.offset + data.pageSize })}>{t("next")}</button>
              </div>
            )}
          </section>
        </>
      )}
    </main>
  );
}
