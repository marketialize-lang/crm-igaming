"use client";
import { useTranslations } from "next-intl";
import { X, ArrowUpRight, ArrowDownRight, Copy, Check } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { TEMPERATURE_COLORS, TEMPERATURE_ICONS, type Temperature } from "@crm/shared/browser";
import { cn } from "@/lib/cn";
import { HelpButton } from "./help-button";

export function TempBadge({ t, size = "sm" }: { t: Temperature; size?: "sm" | "md" }) {
  const tr = useTranslations("temp");
  const color = TEMPERATURE_COLORS[t];
  return (
    <span
      className={cn("pill whitespace-nowrap", size === "md" && "px-2.5 py-1 text-xs")}
      style={{ background: `${color}22`, color: t === "congelado" ? "#93B4FF" : color, border: `1px solid ${color}55` }}
    >
      <span aria-hidden>{TEMPERATURE_ICONS[t]}</span>
      {tr(t)}
    </span>
  );
}

/** Variacao percentual. Cores seguem o modo (chines: vermelho = alta). */
export function Delta({ value, suffix = "%", invert = false }: { value: number | null | undefined; suffix?: string; invert?: boolean }) {
  if (value === null || value === undefined || !Number.isFinite(value)) return <span className="pill bg-white/5 text-muted">—</span>;
  const up = value >= 0;
  const good = invert ? !up : up;
  return (
    <span className={cn("pill", good ? "bg-up/15 text-up" : "bg-down/15 text-down")}>
      {up ? <ArrowUpRight size={12} /> : <ArrowDownRight size={12} />}
      {up ? "+" : ""}
      {Number.isInteger(value) ? value : value.toFixed(1)}
      {suffix}
    </span>
  );
}

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/60 p-0 backdrop-blur-sm sm:items-center sm:p-4" onClick={onClose}>
      <div className={cn("card max-h-[90vh] w-full overflow-auto p-5 animate-fadein", wide ? "sm:max-w-2xl" : "sm:max-w-md")} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal>
        <div className="mb-4 flex items-start justify-between gap-4">
          <h3 className="font-display text-2xl leading-none">{title}</h3>
          <button onClick={onClose} className="rounded-lg p-1 text-muted hover:bg-panel2 hover:text-white" aria-label="close">
            <X size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** `help`: id do tutorial do "?" (padrao: o da pagina atual); false esconde o botao. */
export function PageTitle({ title, accent, subtitle, actions, help }: { title: string; accent?: string; subtitle?: string; actions?: ReactNode; help?: string | false }) {
  return (
    <div className="page-title mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="page-title-h font-display text-4xl leading-none md:text-5xl">
          {title} {accent && <span className="text-accent">{accent}</span>}
        </h1>
        {subtitle && <p className="page-title-sub mt-1.5 text-sm text-muted">{subtitle}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {actions}
        {help !== false && <HelpButton tutorial={help || undefined} />}
      </div>
    </div>
  );
}

export function CopyButton({ text, label }: { text: string; label?: string }) {
  const t = useTranslations("common");
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="btn-ghost px-2.5 py-1.5 text-xs"
      onClick={async () => {
        await navigator.clipboard.writeText(text).catch(() => undefined);
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
    >
      {done ? <Check size={14} className="text-up" /> : <Copy size={14} />}
      {label ?? (done ? t("copied") : t("copy"))}
    </button>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-2xl border border-dashed border-line px-4 py-8 text-center text-sm text-muted">{children}</div>;
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("animate-pulse rounded-xl bg-panel2", className)} />;
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-3 text-sm" onClick={() => onChange(!checked)}>
      <span
        role="switch"
        aria-checked={checked}
        tabIndex={0}
        onKeyDown={(e) => (e.key === " " || e.key === "Enter") && (e.preventDefault(), onChange(!checked))}
        className={cn("relative h-6 w-11 rounded-full transition", checked ? "bg-accent" : "bg-line")}
      >
        <span className={cn("absolute top-0.5 h-5 w-5 rounded-full bg-white transition", checked ? "left-[22px]" : "left-0.5")} />
      </span>
      {label}
    </label>
  );
}
