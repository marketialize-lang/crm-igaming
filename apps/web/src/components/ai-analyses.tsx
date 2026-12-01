"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { aiAnalysesApi, type AiLocale, type AnalysisKind } from "@/lib/data";
import { Field } from "./p2";
import { useAiError } from "./ai";
import { useApp } from "./providers";

type AnalysisProps = { brandId: string } & (
  | { kind: "owner_analysis" }
  | { kind: "partner_analysis"; partnerId: string; period: string; onStatement: () => void }
  | { kind: "setup_assistance"; initialTopic?: "install" | "connection" | "channels" }
);

export function AiAnalysisCard(props: AnalysisProps) {
  const { kind, brandId } = props;
  const { locale, can, user, readOnly } = useApp();
  const t = useTranslations("ai.analyses");
  const agents = useTranslations("ai.agents");
  const error = useAiError();
  const [selected, select] = useState("");
  const [language, setLanguage] = useState<AiLocale>(locale);
  const [days, setDays] = useState<7 | 14 | 30>(7);
  const [topic, setTopic] = useState<"install" | "connection" | "channels">(kind === "setup_assistance" ? props.initialTopic ?? "install" : "install");
  const [question, setQuestion] = useState("");
  const allowed: Record<AnalysisKind, boolean> = {
    owner_analysis: can("dashboard.read"),
    partner_analysis: can("influencers.read"),
    setup_assistance: user.role === "owner" || user.role === "admin",
  };
  const choices = useQuery({
    queryKey: ["ai-analysis-choices", brandId, kind],
    queryFn: () => aiAnalysesApi.choices(brandId, kind), enabled: !!brandId && allowed[kind], retry: false,
  });
  const agent = choices.data?.find((item) => item.id === selected) ?? choices.data?.[0];
  const target = agent?.languages.includes(language) ? language : agent?.languages[0];
  const run = useMutation({
    mutationFn: () => {
      const scope = { brandId, language: target! };
      if (kind === "owner_analysis") return aiAnalysesApi.owner(agent!.id, { ...scope, days });
      if (kind === "partner_analysis") return aiAnalysesApi.partner(agent!.id, { ...scope, partnerId: props.partnerId, period: props.period });
      return aiAnalysesApi.setup(agent!.id, { ...scope, topic, question });
    },
  });
  if (!allowed[kind] || !agent || !target) return null;

  const result = run.data;
  return (
    <section className="card space-y-3 p-4" data-tour={`ai-${kind}`}>
      <h2 className="font-display text-xl">{agents(kind)}</h2>
      <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => { event.preventDefault(); run.mutate(); }}>
        <Field label={agents("title")}>
          <select className="input w-auto" value={agent.id} onChange={(e) => { run.reset(); select(e.target.value); }}>
            {choices.data?.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </Field>
        <Field label={agents("languages")}>
          <select className="input w-auto" value={target} onChange={(e) => { run.reset(); setLanguage(e.target.value as AiLocale); }}>
            {agent.languages.map((lang) => <option key={lang}>{lang}</option>)}
          </select>
        </Field>
        {kind === "owner_analysis" && <Field label={t("period")}>
          <select className="input w-auto" value={days} onChange={(e) => { run.reset(); setDays(Number(e.target.value) as typeof days); }}>
            {[7, 14, 30].map((n) => <option key={n} value={n}>{t("days", { n })}</option>)}
          </select>
        </Field>}
        {kind === "setup_assistance" && <>
          <Field label={t("topic")}>
            <select className="input" value={topic} onChange={(e) => { run.reset(); setTopic(e.target.value as typeof topic); }}>
              <option value="install">{t("installation")}</option>
              <option value="connection">{t("event-contract")}</option>
              <option value="channels">{t("free-channels")}</option>
            </select>
          </Field>
          <Field label={t("question")} hint={t("privacy")} className="min-w-56 flex-1">
            <input className="input" minLength={3} maxLength={500} required value={question} onChange={(e) => setQuestion(e.target.value)} />
          </Field>
        </>}
        <button className="btn-primary" type="submit" disabled={readOnly || run.isPending}>{t("analyze")}</button>
      </form>
      {run.error && <p role="alert" className="text-sm text-red-300">{error(run.error)}</p>}
      {result && (
        <div className="space-y-3 text-sm" aria-live="polite">
          {result.check && (result.check.verified
            ? <p className="text-xs text-emerald-400">✓ {t("verified")}</p>
            : <p role="status" className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">{t("unverified", { list: result.check.unverified.join(", ") })}</p>)}
          <p className="whitespace-pre-wrap">{result.summary}</p>
          {result.nextSteps.length > 0 && <ul className="list-disc pl-5">{result.nextSteps.map((item, index) => <li key={index}>{item}</li>)}</ul>}
          <div className="space-x-3 text-xs text-muted">
            {result.period && <span>{t("period")} · {result.period}</span>}
            {result.comparison && <span>{t("comparison")} · {result.comparison}</span>}
            <a className="underline" href={result.source.href}>{t("viewInPanel")} · {t(result.source.id)}</a>
            {result.source.query && <span>{t("query")} · <code className="font-mono">{result.source.query}</code></span>}
            {result.run && <span>{t("cost", { tokens: result.run.tokens.toLocaleString(locale) })}</span>}
          </div>
          <dl className="grid gap-2 sm:grid-cols-2">
            {Object.entries(result.facts).map(([key, value]) => (
              <div key={key} className="flex justify-between gap-2 rounded border border-line p-2">
                <dt>{t(`metrics.${key}`)}</dt>
                <dd className="font-mono">{typeof value === "boolean" ? t(value ? "yes" : "no") : value ?? "—"}</dd>
              </div>
            ))}
          </dl>
          {result.exportPath && kind === "partner_analysis" && <button className="btn-ghost" onClick={props.onStatement}>{t("statement")}</button>}
        </div>
      )}
    </section>
  );
}
