"use client";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { CloudOff } from "lucide-react";
import { ApiRequestError } from "@/lib/data";
import { useApp } from "./providers";
import { cn } from "@/lib/cn";

/** Casa selecionada no topo (undefined = todas). */
export function useBrandFilter(): string | undefined {
  const { brandId } = useApp();
  return brandId || undefined;
}

/** Estado de erro das telas: 404/501 = recurso ainda nao disponivel no servidor (sem jargao para o cliente). */
export function QueryError({ error }: { error: unknown }) {
  const t = useTranslations("p2");
  const missing = error instanceof ApiRequestError && [404, 405, 501].includes(error.status);
  return (
    <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-line px-4 py-10 text-center text-sm text-muted">
      <CloudOff size={22} />
      {missing ? t("unavailable") : error instanceof Error ? error.message : String(error)}
    </div>
  );
}

export function Stat({ label, value, sub, accent, className }: { label: string; value: ReactNode; sub?: ReactNode; accent?: boolean; className?: string }) {
  return (
    <div className={cn("card p-4", className)}>
      <div className="text-[11px] uppercase tracking-wide text-muted">{label}</div>
      <div className={cn("mt-1 font-display text-3xl leading-none", accent && "text-accent")}>{value}</div>
      {sub && <div className="mt-1 text-xs text-muted">{sub}</div>}
    </div>
  );
}

const TONES = {
  green: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  yellow: "border-yellow-500/30 bg-yellow-500/10 text-yellow-200",
  red: "border-red-500/30 bg-red-500/10 text-red-300",
  orange: "border-accent/40 bg-accent/10 text-accent",
  blue: "border-sky-500/30 bg-sky-500/10 text-sky-300",
  gray: "border-line bg-white/5 text-muted",
} as const;
export type Tone = keyof typeof TONES;
export function Pill({ tone = "gray", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium", TONES[tone])}>{children}</span>;
}

/** Aviso de somente leitura (teste expirado) para as telas com acoes. */
export function ReadOnlyNote() {
  const t = useTranslations("p2");
  const { readOnly } = useApp();
  if (!readOnly) return null;
  return <p className="mb-4 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-200">{t("readOnly")}</p>;
}

export function Field({ label, children, hint, className }: { label: string; children: ReactNode; hint?: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <span className="label">{label}</span>
      {children}
      {hint && <p className="mt-1 text-[11px] text-muted">{hint}</p>}
    </div>
  );
}

/** Substitui {variaveis} por exemplos para a previa da mensagem. */
export function previewText(body: string, sample: Record<string, string>) {
  return body.replace(/\{([a-z_]+)\}/g, (m, k: string) => sample[k] ?? m);
}
