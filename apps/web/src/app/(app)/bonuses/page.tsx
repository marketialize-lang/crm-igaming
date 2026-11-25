"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { CalendarClock, Gift, Pencil, Plus } from "lucide-react";
import { ds, type Bonus } from "@/lib/data";
import { useApp } from "@/components/providers";
import { CopyButton, Modal, PageTitle, Skeleton, Toggle } from "@/components/ui";
import { Field, Pill, QueryError, ReadOnlyNote, Stat, useBrandFilter } from "@/components/p2";
import { dateTime, money, num, percent } from "@/lib/format";
import { FreeRoundsFields } from "@/components/uplift";
import { cn } from "@/lib/cn";

const TYPES: Bonus["type"][] = ["deposit", "cashback", "free_spins", "free_bet", "other", "free_rounds"];

export default function BonusesPage() {
  const t = useTranslations("bonus");
  const { brands, locale, chinese, baseCurrency, can } = useApp();
  const brandId = useBrandFilter();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["bonuses", brandId], queryFn: () => ds.listBonuses(brandId) });
  const [editing, setEditing] = useState<Bonus | "new" | null>(null);
  const [showInactive, setShowInactive] = useState(true);
  const manage = can("settings.manage");
  const list = (q.data ?? []).filter((b) => showInactive || b.active);
  const offered = list.reduce((s, b) => s + b.stats.offered, 0);
  const deposited = list.reduce((s, b) => s + b.stats.depositedAfter, 0);
  const revenue = list.reduce((s, b) => s + Number(b.stats.revenueBase), 0);

  async function toggle(b: Bonus, active: boolean) {
    await ds.saveBonus({ ...b, active });
    qc.invalidateQueries({ queryKey: ["bonuses"] });
  }

  return (
    <div>
      <PageTitle
        title={t("titleA")}
        accent={t("titleB")}
        subtitle={t("subtitle")}
        actions={
          <button className="btn-primary" data-tour="bonus-new" onClick={() => setEditing("new")} disabled={!manage}>
            <Plus size={15} /> {t("new")}
          </button>
        }
      />
      <ReadOnlyNote />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={t("activeCount")} value={(q.data ?? []).filter((b) => b.active).length} />
        <Stat label={t("offered")} value={num(offered, locale, chinese)} sub={t("offeredSub")} />
        <Stat label={t("depositedAfter")} value={num(deposited, locale, chinese)} sub={percent(offered ? deposited / offered : null, locale)} />
        <Stat label={t("revenue")} value={money(revenue, baseCurrency, locale, { chinese, compact: true })} sub={t("revenueSub")} accent />
      </div>
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="max-w-2xl text-xs text-muted">{t("creditNote")}</p>
        <Toggle checked={showInactive} onChange={setShowInactive} label={<span className="text-xs text-muted">{t("showInactive")}</span>} />
      </div>
      {q.isLoading && <Skeleton className="h-48" />}
      {q.error && <QueryError error={q.error} />}
      <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
        {list.map((b) => {
          const conv = b.stats.offered ? b.stats.depositedAfter / b.stats.offered : null;
          return (
            <div key={b.id} className={cn("card flex flex-col gap-4 p-5", !b.active && "opacity-60")}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <Gift size={16} className="shrink-0 text-accent" />
                    <span className="truncate font-semibold">{b.name}</span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-muted">{brands.find((x) => x.id === b.brandId)?.name}</div>
                </div>
                <Pill tone={b.active ? "green" : "gray"}>{t(`type.${b.type}`)}</Pill>
              </div>
              <div className="flex items-end justify-between gap-3">
                <div className="font-display text-5xl leading-none text-accent">{b.value}</div>
                {b.code && (
                  <div className="flex items-center gap-1 rounded-xl border border-dashed border-accent/50 px-2 py-1">
                    <code className="font-mono text-xs">{b.code}</code>
                    <CopyButton text={b.code} label="" />
                  </div>
                )}
              </div>
              {b.rules && <p className="line-clamp-2 text-xs text-muted">{b.rules}</p>}
              <div className="grid grid-cols-3 gap-2 text-center">
                <Mini label={t("offered")} value={num(b.stats.offered, locale, chinese)} />
                <Mini label={t("conversion")} value={percent(conv, locale, 0)} />
                <Mini label={t("revenue")} value={money(b.stats.revenueBase, baseCurrency, locale, { chinese, compact: true })} />
              </div>
              <div className="mt-auto flex items-center justify-between gap-2 border-t border-line/60 pt-3 text-xs">
                <span className="flex items-center gap-1 text-muted">
                  <CalendarClock size={13} /> {b.validUntil ? dateTime(b.validUntil, locale) : t("noExpiry")}
                </span>
                <div className="flex items-center gap-2">
                  <Toggle checked={b.active} onChange={(v) => manage && toggle(b, v)} />
                  <button className="btn-ghost px-2 py-1 text-xs" onClick={() => setEditing(b)} disabled={!manage}>
                    <Pencil size={13} /> {t("edit")}
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
      {q.data && list.length === 0 && <div className="rounded-2xl border border-dashed border-line px-4 py-10 text-center text-sm text-muted">{t("empty")}</div>}
      {editing && <BonusEditor bonus={editing === "new" ? null : editing} defaultBrand={brandId ?? brands[0]?.id ?? ""} onClose={() => setEditing(null)} />}
    </div>
  );
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-panel2/60 px-2 py-2">
      <div className="font-display text-xl leading-none">{value}</div>
      <div className="mt-0.5 text-[10px] uppercase tracking-wide text-muted">{label}</div>
    </div>
  );
}

function BonusEditor({ bonus, defaultBrand, onClose }: { bonus: Bonus | null; defaultBrand: string; onClose: () => void }) {
  const t = useTranslations("bonus");
  const tc = useTranslations("common");
  const { brands } = useApp();
  const qc = useQueryClient();
  const [f, setF] = useState({
    brandId: bonus?.brandId ?? defaultBrand,
    name: bonus?.name ?? "",
    type: bonus?.type ?? ("deposit" as Bonus["type"]),
    value: bonus?.value ?? "",
    code: bonus?.code ?? "",
    validUntil: bonus?.validUntil ? bonus.validUntil.slice(0, 10) : "",
    rules: bonus?.rules ?? "",
    active: bonus?.active ?? true,
    fr: { gameId: bonus?.freeRounds?.gameId ?? "", rounds: String(bonus?.freeRounds?.rounds ?? 20), valuePerRound: bonus?.freeRounds?.valuePerRound ?? "0.5" },
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await ds.saveBonus({
        id: bonus?.id,
        brandId: f.brandId,
        name: f.name.trim(),
        type: f.type,
        value: f.type === "free_rounds" ? `${f.fr.rounds} x ${f.fr.valuePerRound}` : f.value.trim(),
        freeRounds: f.type === "free_rounds" ? { gameId: f.fr.gameId, rounds: Number(f.fr.rounds), valuePerRound: f.fr.valuePerRound } : null,
        code: f.code.trim().toUpperCase(),
        validUntil: f.validUntil ? new Date(`${f.validUntil}T23:59:59`).toISOString() : null,
        rules: f.rules.trim(),
        active: f.active,
      });
      qc.invalidateQueries({ queryKey: ["bonuses"] });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={bonus ? t("editTitle") : t("new")} wide>
      <form onSubmit={save} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("brand")}>
            <select className="input" value={f.brandId} onChange={(e) => setF({ ...f, brandId: e.target.value })} disabled={!!bonus}>
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("typeLabel")}>
            <select className="input" data-tour="bonus-type" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value as Bonus["type"] })}>
              {TYPES.map((k) => (
                <option key={k} value={k}>
                  {t(`type.${k}`)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("name")} className="sm:col-span-2">
            <input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required maxLength={120} placeholder={t("namePh")} />
          </Field>
          {f.type === "free_rounds" && <FreeRoundsFields value={f.fr} onChange={(fr) => setF({ ...f, fr })} />}
          {f.type !== "free_rounds" && <Field label={t("value")} hint={t("valueHint")}>
            <input className="input" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} required maxLength={200} placeholder="100%" />
          </Field>}
          <Field label={t("code")} hint={t("codeHint")}>
            <input className="input font-mono uppercase" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} maxLength={64} placeholder="BEMVINDO" />
          </Field>
          <Field label={t("validUntil")}>
            <input className="input" type="date" value={f.validUntil} onChange={(e) => setF({ ...f, validUntil: e.target.value })} />
          </Field>
          <div className="flex items-end pb-2">
            <Toggle checked={f.active} onChange={(v) => setF({ ...f, active: v })} label={t("active")} />
          </div>
          <Field label={t("rules")} className="sm:col-span-2">
            <textarea className="input min-h-[80px]" value={f.rules} onChange={(e) => setF({ ...f, rules: e.target.value })} maxLength={4000} placeholder={t("rulesPh")} />
          </Field>
        </div>
        {error && <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={onClose}>
            {tc("cancel")}
          </button>
          <button type="submit" className="btn-primary" disabled={busy}>
            {busy ? "…" : tc("save")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
