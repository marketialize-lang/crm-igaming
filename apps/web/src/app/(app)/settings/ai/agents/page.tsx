"use client";

import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { AI_LOCALES, useAiError } from "@/components/ai";
import { useApp } from "@/components/providers";
import { Field, QueryError } from "@/components/p2";
import { PageTitle, Skeleton } from "@/components/ui";
import { AGENT_TOOLS, aiAgentsApi, aiApi, type CampaignAiChannel, type CustomAgent, type CustomAgentInput, type KnowledgeEntry, type KnowledgeInput } from "@/lib/data";

export default function AgentsPage() {
  const t = useTranslations("ai.agents");
  const { can } = useApp();
  const mayManage = can("settings.manage");
  const list = useQuery({ queryKey: ["ai-agents"], queryFn: aiAgentsApi.list, enabled: mayManage });
  const [selected, select] = useState<CustomAgent | null>(null);
  return (
    <div className="space-y-5">
      <PageTitle title={t("title")} subtitle={t("subtitle")} actions={<div className="flex gap-2"><Link className="btn-ghost" href="/settings/ai/supervisor">{t("supervisorLink")}</Link><Link className="btn-ghost" href="/settings/ai">{t("back")}</Link></div>} />
      {!mayManage ? <p className="text-muted">{t("permission")}</p> : (
        <div className="grid gap-5 xl:grid-cols-2">
          <div className="space-y-4">
            <FactoryAgents />
            <section className="card space-y-3 p-5" data-tour="ai-agent-list">
              <h2 className="font-display text-xl">{t("existing")}</h2>
              {list.isLoading && <Skeleton className="h-16" />}
              {list.error && <QueryError error={list.error} />}
              <div className="flex flex-wrap gap-2">
                <button className="btn-primary" onClick={() => select(null)}>{t("create")}</button>
                {list.data?.map((agent) => (
                  <button key={agent.id} className="btn-ghost" onClick={() => select(agent)}>{agent.name} · v{agent.version}</button>
                ))}
              </div>
            </section>
            <AgentEditor key={selected ? selected.id + selected.version : "new"} agent={selected} onSaved={select} />
          </div>
          <KnowledgeEditor />
        </div>
      )}
    </div>
  );
}

function AgentEditor({ agent, onSaved }: { agent: CustomAgent | null; onSaved: (agent: CustomAgent) => void }) {
  const t = useTranslations("ai.agents");
  const error = useAiError();
  const { brands, brand, readOnly, locale } = useApp();
  const queryClient = useQueryClient();
  const settings = useQuery({ queryKey: ["ai-settings"], queryFn: aiApi.settings });
  const history = useQuery({ queryKey: ["ai-agent-history", agent?.id], queryFn: () => aiAgentsApi.versions(agent!.id), enabled: !!agent });
  const [form, setForm] = useState<CustomAgentInput>(agent ?? {
    name: "", kind: "copilot", model: null, instructions: "", tools: ["conversation"], channels: ["whatsapp"],
    languages: [locale], autonomy: "aprovar", dailyTokens: 20_000, monthlyTokens: 200_000, enabled: true, brandIds: brand ? [brand.id] : [],
  });
  const edit = (value: Partial<CustomAgentInput>) => setForm((old) => ({ ...old, ...value }));
  const save = useMutation({
    mutationFn: () => aiAgentsApi.save(form, agent?.id),
    onSuccess: async (saved) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["ai-agents"] }),
        queryClient.invalidateQueries({ queryKey: ["ai-agent-choices"] }),
        queryClient.invalidateQueries({ queryKey: ["ai-agent-history", saved.id] }),
      ]);
      onSaved(saved);
    },
  });
  const models = settings.data ? settings.data.suggestions[settings.data.provider] : [];
  return (
    <form className="card space-y-4 p-5" data-tour="ai-agent-editor" onSubmit={(event) => { event.preventDefault(); save.mutate(); }}>
      <h2 className="font-display text-xl">{agent ? t("edit") : t("create")}</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("name")}><input className="input" value={form.name} maxLength={100} required onChange={(e) => edit({ name: e.target.value })} /></Field>
        <Field label={t("kind")}>
          <select className="input" value={form.kind} onChange={(e) => {
            const kind = e.target.value as CustomAgentInput["kind"];
            edit({ kind, tools: AGENT_TOOLS[kind], channels: [kind === "copilot" || kind === "support" || kind === "campaign" ? "whatsapp" : "panel"] });
          }}>
            {(Object.keys(AGENT_TOOLS) as CustomAgentInput["kind"][]).map((kind) => <option key={kind} value={kind}>{t(kind)}</option>)}
          </select>
        </Field>
        <Field label={t("model")} hint={t("modelHint")}>
          <input className="input" list="agent-models" maxLength={100} value={form.model ?? ""} onChange={(e) => edit({ model: e.target.value || null })} />
          <datalist id="agent-models">{models.map((model) => <option key={model} value={model} />)}</datalist>
        </Field>
        <Field label={t("autonomy")}>
          <select className="input" value={form.autonomy} onChange={(e) => edit({ autonomy: e.target.value as CustomAgentInput["autonomy"] })}>
            <option value="sugerir">{t("suggest")}</option><option value="aprovar">{t("approve")}</option>
          </select>
        </Field>
        <Field label={t("daily")}><input className="input" type="number" min={1} max={1_000_000_000} step={1} required value={form.dailyTokens} onChange={(e) => edit({ dailyTokens: Number(e.target.value) })} /></Field>
        <Field label={t("monthly")}><input className="input" type="number" min={form.dailyTokens} max={1_000_000_000} step={1} required value={form.monthlyTokens} onChange={(e) => edit({ monthlyTokens: Number(e.target.value) })} /></Field>
      </div>
      <Field label={t("instructions")}><textarea className="input min-h-20" value={form.instructions} maxLength={2000} onChange={(e) => edit({ instructions: e.target.value })} /></Field>
      <p className="text-sm text-muted">{t("tools")} · {form.tools.map((tool) => t(tool)).join(" · ")}</p>
      {form.kind === "campaign" ? (
        <fieldset className="flex flex-wrap gap-3">
          <legend className="label">{t("channels")}</legend>
          {(["whatsapp", "email", "webpush", "popup"] as CampaignAiChannel[]).map((channel) => (
            <label key={channel} className="flex gap-1 text-sm">
              <input type="checkbox" checked={form.channels.includes(channel)} onChange={(e) => edit({
                channels: e.target.checked ? [...form.channels, channel] : form.channels.filter((item) => item !== channel),
              })} />
              {channel === "whatsapp" ? "WhatsApp" : channel === "webpush" ? "Web Push" : channel === "popup" ? "Pop-up" : "E-mail"}
            </label>
          ))}
        </fieldset>
      ) : <p className="text-sm text-muted">{t("channels")} · {form.channels[0] === "panel" ? t("panel") : "WhatsApp"}</p>}
      <fieldset className="flex flex-wrap gap-3">
        <legend className="label">{t("languages")}</legend>
        {AI_LOCALES.map((language) => (
          <label key={language} className="flex gap-1 text-sm">
            <input type="checkbox" checked={form.languages.includes(language)} onChange={(e) => edit({ languages: e.target.checked ? [...form.languages, language] : form.languages.filter((l) => l !== language) })} />
            {language}
          </label>
        ))}
      </fieldset>
      <fieldset className="flex flex-wrap gap-3">
        <legend className="label">{t("brands")}</legend>
        {brands.map((house) => (
          <label key={house.id} className="flex gap-1 text-sm">
            <input type="checkbox" checked={form.brandIds.includes(house.id)} onChange={(e) => edit({ brandIds: e.target.checked ? [...form.brandIds, house.id] : form.brandIds.filter((id) => id !== house.id) })} />
            {house.name}
          </label>
        ))}
      </fieldset>
      <label className="flex gap-2 text-sm"><input type="checkbox" checked={form.enabled} onChange={(e) => edit({ enabled: e.target.checked })} />{t("enabled")}</label>
      <button type="submit" className="btn-primary" disabled={readOnly || save.isPending || !form.brandIds.length || !form.languages.length || !form.channels.length}>{t("save")}</button>
      {save.error && <p role="alert" className="text-sm text-red-300">{error(save.error)}</p>}
      {history.data && (
        <details data-tour="ai-agent-history">
          <summary className="cursor-pointer text-sm">{t("history")}</summary>
          {history.data.map((version) => (
            <div className="mt-2 rounded border border-line p-2 text-sm" key={version.version}>
              <strong>v{version.version} · {version.name}</strong>
              <p>{t(version.kind)} · {version.model ?? t("modelHint")} · {version.autonomy === "aprovar" ? t("approve") : t("suggest")}</p>
              {version.instructions && <p className="whitespace-pre-wrap">{version.instructions}</p>}
            </div>
          ))}
        </details>
      )}
    </form>
  );
}

function KnowledgeEditor() {
  const t = useTranslations("ai.agents");
  const { brands, brand, locale } = useApp();
  const [selectedBrand, setBrand] = useState("");
  const [selected, select] = useState<KnowledgeEntry | null>(null);
  const brandId = selectedBrand || brand?.id || brands[0]?.id || "";
  const list = useQuery({ queryKey: ["ai-knowledge", brandId], queryFn: () => aiAgentsApi.knowledge(brandId), enabled: !!brandId });
  return (
    <section className="card h-fit space-y-4 p-5" data-tour="ai-knowledge">
      <h2 className="font-display text-xl">{t("knowledge")}</h2>
      <Field label={t("brands")}>
        <select className="input" value={brandId} onChange={(e) => { setBrand(e.target.value); select(null); }}>
          {brands.map((house) => <option key={house.id} value={house.id}>{house.name}</option>)}
        </select>
      </Field>
      {list.error && <QueryError error={list.error} />}
      <div className="flex flex-wrap gap-2">
        <button className="btn-ghost" onClick={() => select(null)}>{t("newArticle")}</button>
        {list.data?.map((article) => <button className="btn-ghost" key={article.id} onClick={() => select(article)}>{article.title} · {article.language}</button>)}
      </div>
      {brandId && <KnowledgeForm key={brandId + (selected?.id ?? "new")} article={selected} initial={{ brandId, language: locale, title: "", answer: "", approved: false }} onSaved={select} />}
    </section>
  );
}

function KnowledgeForm({ article, initial, onSaved }: { article: KnowledgeEntry | null; initial: KnowledgeInput; onSaved: (article: KnowledgeEntry) => void }) {
  const t = useTranslations("ai.agents");
  const { readOnly } = useApp();
  const error = useAiError();
  const qc = useQueryClient();
  const [form, edit] = useState<KnowledgeInput>(article ?? initial);
  const mutate = useMutation({
    mutationFn: () => aiAgentsApi.saveKnowledge(form, article?.id),
    onSuccess: (saved) => { qc.invalidateQueries({ queryKey: ["ai-knowledge", saved.brandId] }); onSaved(saved); },
  });
  return (
    <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); mutate.mutate(); }}>
      <Field label={t("articleTitle")}><input className="input" value={form.title} maxLength={150} required onChange={(e) => edit({ ...form, title: e.target.value, approved: false })} /></Field>
      <Field label={t("languages")}>
        <select className="input" value={form.language} onChange={(e) => edit({ ...form, language: e.target.value as KnowledgeInput["language"], approved: false })}>
          {AI_LOCALES.map((language) => <option key={language}>{language}</option>)}
        </select>
      </Field>
      <Field label={t("answer")}><textarea className="input min-h-20" value={form.answer} maxLength={2000} required onChange={(e) => edit({ ...form, answer: e.target.value, approved: false })} /></Field>
      <label className="flex gap-2 text-sm"><input type="checkbox" checked={form.approved} onChange={(e) => edit({ ...form, approved: e.target.checked })} />{t("articleApproved")}</label>
      <button className="btn-primary" disabled={readOnly || mutate.isPending}>{t("save")}</button>
      {mutate.error && <p role="alert" className="text-sm text-red-300">{error(mutate.error)}</p>}
      {mutate.isSuccess && <p role="status" className="text-sm text-up">{t("saved")}</p>}
    </form>
  );
}

/** Agentes prontos de fábrica: cria os 8 agentes e as respostas-modelo do Suporte para a casa escolhida (não duplica). */
function FactoryAgents() {
  const t = useTranslations("ai.agents");
  const { brand, brands } = useApp();
  const [brandId, setBrandId] = useState(brand?.id || brands[0]?.id || "");
  const qc = useQueryClient();
  const install = useMutation({
    mutationFn: () => aiAgentsApi.factory(brandId),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["ai-agents"] }); qc.invalidateQueries({ queryKey: ["ai-knowledge", brandId] }); },
  });
  const error = useAiError();
  return (
    <section className="card space-y-3 p-5" data-tour="ai-agent-factory">
      <h2 className="font-display text-xl">{t("factoryTitle")}</h2>
      <p className="text-sm text-muted">{t("factoryText")}</p>
      <div className="flex flex-wrap items-center gap-2">
        <select className="input max-w-xs" value={brandId} onChange={(e) => setBrandId(e.target.value)} aria-label={t("factoryBrand")}>
          {brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
        <button className="btn-primary" disabled={!brandId || install.isPending} onClick={() => install.mutate()}>{t("factoryButton")}</button>
      </div>
      {install.data && <p role="status" className="text-sm text-up">{t("factoryDone", { agents: install.data.created.length, articles: install.data.knowledgeTemplates })}</p>}
      {install.error && <p role="alert" className="text-sm text-red-300">{error(install.error)}</p>}
    </section>
  );
}
