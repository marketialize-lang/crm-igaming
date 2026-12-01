"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { aiWorkflowsApi, type AiCampaignDraft, type AiMediaAsset, type AiMediaChannel, type CampaignAiChannel, type ImagePurpose, type ImageRatio, type WorkflowKind } from "@/lib/data";
import { useAiError } from "./ai";
import { Field } from "./p2";
import { useApp } from "./providers";

function useWorkflow(brandId: string, kind: WorkflowKind) {
  const { locale, can, readOnly } = useApp();
  const [selected, select] = useState("");
  const choices = useQuery({
    queryKey: ["ai-workflow", brandId, kind], queryFn: () => aiWorkflowsApi.choices(brandId, kind),
    enabled: !!brandId && can("settings.manage"), retry: false,
  });
  const agent = choices.data?.find((item) => item.id === selected) ?? choices.data?.[0];
  const language = agent?.languages.includes(locale) ? locale : agent?.languages[0];
  return { agent, language, agents: choices.data ?? [], select, readOnly };
}

const channels: CampaignAiChannel[] = ["email", "webpush", "popup", "whatsapp"];
const channelName = { email: "E-mail", webpush: "Web Push", popup: "Pop-up", whatsapp: "WhatsApp" };
const ratios: ImageRatio[] = ["1:1", "4:5", "9:16", "16:9"];
const purposes: ImagePurpose[] = ["bonus", "campaign", "popup", "post"];

export function AiCampaignComposer({ brandId, applied, onApply }: { brandId: string; applied: AiCampaignDraft | null; onApply: (draft: AiCampaignDraft | null) => void }) {
  const t = useTranslations("ai.workflows");
  const error = useAiError();
  const { agent, language, agents, select, readOnly } = useWorkflow(brandId, "campaign");
  const [selectedChannel, setChannel] = useState<CampaignAiChannel>("email");
  const supported = channels.filter((value) => agent?.channels?.includes(value));
  const channel = supported.includes(selectedChannel) ? selectedChannel : supported[0];
  const [goal, setGoal] = useState("");
  const qc = useQueryClient();
  const approved = useQuery({ queryKey: ["ai-campaign-approved", brandId], queryFn: () => aiWorkflowsApi.approvedDrafts(brandId), enabled: !!agent });

  const generated = useMutation({ mutationFn: () => aiWorkflowsApi.draft(agent!.id, { brandId, language: language!, channel: channel!, goal, languages: agent!.languages }) });
  const decision = useMutation({
    mutationFn: (approve: boolean) => aiWorkflowsApi.approveDraft(generated.data!.id, approve),
    onSuccess: (draft) => {
      if (draft.status === "approved") { onApply(draft); qc.invalidateQueries({ queryKey: ["ai-campaign-approved", brandId] }); }
      generated.reset();
    },
  });
  if (!agent || !language || !channel) return null;
  return (
    <details className="rounded-lg border border-line p-3" data-tour="ai-campaign-composer">
      <summary className="cursor-pointer text-sm">{t("campaignAssistant")}</summary>
      <div className="mt-3 space-y-3">
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label={t("agent")}>
            <select className="input" value={agent.id} onChange={(event) => { select(event.target.value); generated.reset(); }}>
              {agents.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </Field>
          <Field label={t("channel")}>
            <select className="input" value={channel} onChange={(event) => { setChannel(event.target.value as CampaignAiChannel); generated.reset(); }}>
              {supported.map((item) => <option key={item} value={item}>{channelName[item]}</option>)}
            </select>
          </Field>
        </div>
        <Field label={t("brief")} hint={t("briefHint")}>
          <textarea className="input" maxLength={800} value={goal} onChange={(event) => setGoal(event.target.value)} />
        </Field>
        <button type="button" className="btn-ghost" disabled={readOnly || generated.isPending || goal.trim().length < 3} onClick={() => generated.mutate()}>
          {t("draft")}
        </button>
        {generated.data && <>
          {Object.entries(generated.data.variants).map(([locale, variant]) => (
            <p className="rounded border border-line p-2 text-sm" key={locale}><strong>{locale}</strong> {variant.subject && <strong>· {variant.subject}</strong>}<br />{variant.text}</p>
          ))}
          {generated.data.autonomy === "aprovar" && <button type="button" className="btn-primary" disabled={decision.isPending || readOnly} onClick={() => decision.mutate(true)}>{t("approveDraft")}</button>}
          <button type="button" className="btn-ghost" disabled={decision.isPending || readOnly} onClick={() => decision.mutate(false)}>{t("reject")}</button>
        </>}
        {!!approved.data?.length && <Field label={t("previousDraft")}>
          <select className="input" value={applied?.id ?? ""} onChange={(event) => {
            onApply(approved.data?.find((item) => item.id === event.target.value) ?? null);
          }}>
            <option value="">{t("none")}</option>
            {approved.data.map((item) => <option key={item.id} value={item.id}>{channelName[item.channel]} · {Object.values(item.variants)[0]?.text.slice(0, 60)}</option>)}
          </select>
        </Field>}
        {applied && <div className="flex items-center gap-2 text-sm">
          <span>{t("approvedDraft", { channel: channelName[applied.channel] })}</span>
          <button type="button" className="btn-ghost" onClick={() => onApply(null)}>{t("remove")}</button>
        </div>}
        {(generated.error || decision.error) && <p role="alert" className="text-sm text-red-300">{error(generated.error ?? decision.error)}</p>}
      </div>
    </details>
  );
}

export function AiMediaPicker({ brandId, value, onChange, channels }: { brandId: string; value: string; onChange: (id: string) => void; channels: AiMediaChannel[] }) {
  const t = useTranslations("ai.workflows");
  const { can } = useApp();
  const q = useQuery({ queryKey: ["ai-media-approved", brandId, channels], queryFn: () => aiWorkflowsApi.library(brandId, channels), enabled: !!brandId && channels.length > 0 && can("settings.manage"), retry: false });
  useEffect(() => { if (value && q.data && !q.data.some((item) => item.id === value)) onChange(""); }, [onChange, q.data, value]);
  if (!q.data?.length) return q.isSuccess ? <p className="text-xs text-muted">{t("noApprovedImages")}</p> : null;
  return (
    <div data-tour="creative-approved-picker"><Field label={t("attachImage")}>
      <select className="input" value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">{t("noImage")}</option>
        {q.data.map((item) => <option key={item.id} value={item.id}>{t(item.purpose)} · v{item.version} · {item.ratio} · {item.createdAt.slice(0, 10)}</option>)}
      </select>
    </Field>
      {value && q.data.find((item) => item.id === value) && (() => {
        const selected = q.data.find((item) => item.id === value)!;
        return <div className="mt-2 flex items-center gap-3 rounded-lg border border-line p-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={aiWorkflowsApi.imageUrl(selected.id)} alt="" className="h-14 w-14 rounded object-cover" />
          <span className="text-xs text-muted">{t("approvedVersion", { version: selected.version })} · {t(selected.purpose)} · {selected.ratio}</span>
        </div>;
      })()}
    </div>
  );
}

function AiMediaHistory({ asset, onRestore }: { asset: AiMediaAsset; onRestore: (id: string) => void }) {
  const t = useTranslations("ai.workflows");
  const [open, setOpen] = useState(false);
  const history = useQuery({ queryKey: ["ai-media-versions", asset.id], queryFn: () => aiWorkflowsApi.versions(asset.id), enabled: open });
  return <details className="mt-2" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer underline">{t("versionHistory")}</summary>
    {history.data?.map((version) => <p key={version.id} className="mt-1">
      v{version.version} · {t(`mediaStatus.${version.status}`)}{version.approvedAt ? ` · ${version.approvedByName ?? "—"} · ${new Date(version.approvedAt).toLocaleString()}` : ""}
      {version.id !== asset.id && <button type="button" className="ml-2 underline" onClick={() => onRestore(version.id)}>{t("restoreVersion")}</button>}
    </p>)}
  </details>;
}

export function AiMediaStudio({ brandId }: { brandId: string }) {
  const t = useTranslations("ai.workflows");
  const error = useAiError();
  const qc = useQueryClient();
  const { user, can, readOnly, locale } = useApp();
  const { agent, language, agents, select } = useWorkflow(brandId, "image");
  const [ratio, setRatio] = useState<ImageRatio>("1:1");
  const [purpose, setPurpose] = useState<ImagePurpose>("campaign");
  const [prompt, setPrompt] = useState("");
  const [mediaChannels, setMediaChannels] = useState<AiMediaChannel[]>(["email", "popup"]);
  const [checklists, setChecklists] = useState<Record<string, { brandIdentity: boolean; prohibitedText: boolean; adultSafe: boolean }>>({});
  const [promptPreset, setPromptPreset] = useState("");
  const [colors, setColors] = useState<string | null>(null);
  const [logo, setLogo] = useState<string | null | undefined>(undefined);
  const [invalidLogo, setInvalidLogo] = useState(false);
  const visuals = useQuery({ queryKey: ["ai-visuals", brandId], queryFn: () => aiWorkflowsApi.visuals(brandId), enabled: !!brandId && can("settings.manage") });
  const library = useQuery({ queryKey: ["ai-media", brandId], queryFn: () => aiWorkflowsApi.library(brandId), enabled: !!brandId && can("settings.manage") });
  const identity = useMutation({
    mutationFn: () => aiWorkflowsApi.saveVisuals(brandId, { colors: (colors ?? visuals.data?.colors.join(",") ?? "").split(",").map((item) => item.trim()).filter(Boolean), logo }),
    onSuccess: (value) => { qc.setQueryData(["ai-visuals", brandId], value); setColors(null); setLogo(undefined); },
  });
  const generate = useMutation({
    mutationFn: () => aiWorkflowsApi.generate(agent!.id, { brandId, language: language!, ratio, purpose, prompt, channels: mediaChannels }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["ai-media", brandId] }),
  });
  const decideMedia = useMutation({
    mutationFn: ({ id, approve }: { id: string; approve: boolean }) => aiWorkflowsApi.decideMedia(id, approve, approve ? checklists[id] : undefined),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["ai-media", brandId] });
      qc.invalidateQueries({ queryKey: ["ai-media-approved", brandId] });
    },
  });
  const restoreMedia = useMutation({ mutationFn: (id: string) => aiWorkflowsApi.restoreMedia(id), onSuccess: () => {
    qc.invalidateQueries({ queryKey: ["ai-media", brandId] });
    qc.invalidateQueries({ queryKey: ["ai-media-approved", brandId] });
  } });
  if (!can("settings.manage")) return null;
  const gallery = (asset: AiMediaAsset) => (
    <figure key={asset.id} className="rounded border border-line p-2">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="aspect-square w-full rounded object-contain" alt="" src={aiWorkflowsApi.imageUrl(asset.id)} />
      <figcaption className="mt-2 space-y-2 text-xs">
        <p>{t(asset.purpose)} · {asset.ratio} · v{asset.version} · {asset.language} · {t(`mediaStatus.${asset.status}`)}</p>
        <p>{asset.creativeId.slice(0, 8)} · {asset.channels.map((channel) => t(`mediaChannel.${channel}`)).join(", ")} · {asset.model ?? "—"} · {new Intl.NumberFormat(locale, { style: "currency", currency: "USD", maximumFractionDigits: 6 }).format(asset.generationCostUsd)}</p>
        {asset.rejectedAt && <p>{t("rejectedBy", { name: asset.rejectedByName ?? asset.rejectedBy ?? "—", date: new Date(asset.rejectedAt).toLocaleString() })}</p>}
        {asset.approvedAt && <p>{t("approvedBy", { name: asset.approvedByName ?? asset.approvedBy ?? "—", date: new Date(asset.approvedAt).toLocaleString() })}</p>}
        <AiMediaHistory asset={asset} onRestore={(id) => restoreMedia.mutate(id)} />
        <div className="flex flex-wrap gap-2">
          <a className="underline" href={aiWorkflowsApi.imageUrl(asset.id)} download="caiyuan.png">{t("download")}</a>
          {asset.status === "pending" && <>
            {(["brandIdentity", "prohibitedText", "adultSafe"] as const).map((key) => <label key={key} className="flex items-center gap-1">
              <input type="checkbox" checked={checklists[asset.id]?.[key] ?? false} onChange={(event) => setChecklists((all) => {
                const current = all[asset.id] ?? { brandIdentity: false, prohibitedText: false, adultSafe: false };
                return { ...all, [asset.id]: { ...current, [key]: event.target.checked } };
              })} />
              {t(`mediaChecks.${key}`)}
            </label>)}
            <button type="button" className="btn-ghost" disabled={readOnly || decideMedia.isPending || !Object.values(checklists[asset.id] ?? {}).every(Boolean)} onClick={() => decideMedia.mutate({ id: asset.id, approve: true })}>{t("approveMedia")}</button>
            <button type="button" className="btn-ghost" disabled={readOnly || decideMedia.isPending} onClick={() => decideMedia.mutate({ id: asset.id, approve: false })}>{t("reject")}</button>
          </>}
          {asset.status !== "pending" && <button type="button" className="btn-ghost" disabled={readOnly || restoreMedia.isPending} onClick={() => restoreMedia.mutate(asset.id)}>{t("restoreVersion")}</button>}
        </div>
      </figcaption>
    </figure>
  );
  return (
    <div className="space-y-4">
      {user.role === "owner" && <section className="card space-y-3 p-4" data-tour="ai-brand-visuals">
        <h2 className="font-display text-xl">{t("visualIdentity")}</h2>
        <Field label={t("colors")} hint={t("colorHint")}>
          <input className="input" value={colors ?? visuals.data?.colors.join(", ") ?? ""} onChange={(event) => setColors(event.target.value)} />
        </Field>
        <Field label={t("logo")} hint={visuals.data?.hasLogo ? t("hasLogo") : t("logoHint")}>
          <input type="file" accept="image/png" onChange={(event) => {
            const file = event.target.files?.[0];
            setInvalidLogo(false);
            if (!file) return setLogo(undefined);
            if (file.type !== "image/png" || file.size > 120_000) { setInvalidLogo(true); return setLogo(undefined); }
            const reader = new FileReader();
            reader.onload = () => setLogo(String(reader.result).split(",")[1]);
            reader.onerror = () => setInvalidLogo(true);
            reader.readAsDataURL(file);
          }} />
        </Field>
        {invalidLogo && <p role="alert" className="text-sm text-red-300">{t("logoHint")}</p>}
        {visuals.data?.hasLogo && <button type="button" className="btn-ghost" onClick={() => setLogo(null)}>{t("removeLogo")}</button>}
        <button type="button" className="btn-primary" disabled={readOnly || invalidLogo || identity.isPending} onClick={() => identity.mutate()}>{t("save")}</button>
        {identity.error && <p role="alert" className="text-sm text-red-300">{error(identity.error)}</p>}
      </section>}
      <section className="card space-y-3 p-4" data-tour="ai-media-studio">
        <h2 className="font-display text-xl">{t("mediaLibrary")}</h2>
        {agent ? <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={t("agent")}><select className="input" value={agent.id} onChange={(event) => select(event.target.value)}>{agents.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field>
            <Field label={t("ratio")}><select className="input" value={ratio} onChange={(event) => setRatio(event.target.value as ImageRatio)}>{ratios.map((item) => <option key={item}>{item}</option>)}</select></Field>
            <Field label={t("purpose")}><select className="input" value={purpose} onChange={(event) => setPurpose(event.target.value as ImagePurpose)}>{purposes.map((item) => <option key={item} value={item}>{t(item)}</option>)}</select></Field>
          </div>
          <Field label={t("mediaChannels")}>
            <div className="flex flex-wrap gap-4">{(["email", "popup", "whatsapp", "bm"] as const).map((channel) => <label key={channel} className="flex items-center gap-2">
              <input type="checkbox" checked={mediaChannels.includes(channel)} onChange={(event) => setMediaChannels((items) => event.target.checked ? [...items, channel] : items.filter((item) => item !== channel))} />
              {t(`mediaChannel.${channel}`)}
            </label>)}</div>
          </Field>
        <Field label={t("promptPreset")}>
          <select className="input" value={promptPreset} onChange={(event) => {
            const value = event.target.value;
            setPromptPreset(value);
            if (value) setPrompt(t(`imagePrompts.${value}`));
          }}>
            <option value="">{t("customPrompt")}</option>
            {(["welcome", "reload", "freeSpins", "reactivation"] as const).map((key) => <option key={key} value={key}>{t(`imagePromptNames.${key}`)}</option>)}
          </select>
        </Field>
        <Field label={t("brief")} hint={t("imageHint")}><textarea className="input" maxLength={600} value={prompt} onChange={(event) => { setPromptPreset(""); setPrompt(event.target.value); }} /></Field>
        <button type="button" className="btn-primary" disabled={readOnly || prompt.trim().length < 4 || mediaChannels.length === 0 || generate.isPending} onClick={() => generate.mutate()}>{t("generate")}</button>
        {decideMedia.error && <p role="alert" className="text-sm text-red-300">{error(decideMedia.error)}</p>}
        {restoreMedia.error && <p role="alert" className="text-sm text-red-300">{error(restoreMedia.error)}</p>}
          {generate.error && <p role="alert" className="text-sm text-red-300">{error(generate.error)}</p>}
        </> : <p className="text-sm text-muted">{t("noImageAgent")}</p>}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">{library.data?.map(gallery)}</div>
      </section>
    </div>
  );
}

export function AiOperationsPanel({ brandId }: { brandId: string }) {
  const t = useTranslations("ai.workflows");
  const error = useAiError();
  const { agent, agents, select, language, readOnly } = useWorkflow(brandId, "operation");
  const qc = useQueryClient();
  const tasks = useQuery({ queryKey: ["ai-operation-tasks", brandId], queryFn: () => aiWorkflowsApi.tasks(brandId), enabled: !!agent });
  const review = useMutation({
    mutationFn: () => aiWorkflowsApi.operation(agent!.id, { brandId, language: language! }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["ai-operation-tasks", brandId] }),
  });
  if (!agent || !language) return null;
  return (
    <section className="card space-y-3 p-4" data-tour="ai-operations">
      <h2 className="font-display text-xl">{t("operations")}</h2>
      <div className="flex flex-wrap gap-2">
        <select className="input w-auto" aria-label={t("agent")} value={agent.id} onChange={(event) => { select(event.target.value); review.reset(); }}>
          {agents.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        <button type="button" className="btn-primary" disabled={readOnly || review.isPending} onClick={() => review.mutate()}>{t("review")}</button>
      </div>
      {review.error && <p role="alert" className="text-sm text-red-300">{error(review.error)}</p>}
      {review.data && <div className="space-y-2 text-sm">
        <p>{review.data.summary}</p>
        <dl className="grid gap-2 sm:grid-cols-2">{Object.entries(review.data.facts).map(([kind, count]) => <div key={kind} className="flex justify-between rounded border border-line p-2"><dt>{t(kind)}</dt><dd>{count}</dd></div>)}</dl>

      </div>}
      {!!tasks.data?.length && <ul className="list-disc pl-5 text-sm">
        {tasks.data.map((task) => <li key={task.id}>{task.day} · {t(task.kind)} · {task.evidence} · {t(task.status)}</li>)}
      </ul>}
    </section>
  );
}
