"use client";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { Search } from "lucide-react";
import { ds } from "@/lib/data";
import { useApp } from "./providers";
import { TempBadge } from "./ui";
import { money } from "@/lib/format";
import { cn } from "@/lib/cn";

/** Busca global (Ctrl+K): nome, ID da casa ou final do celular. */
export function CommandPalette({ open, onClose, onPick }: { open: boolean; onClose: () => void; onPick: (id: string) => void }) {
  const t = useTranslations("palette");
  const { brandId, brands, locale, chinese } = useApp();
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [idx, setIdx] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) {
      setText("");
      setQ("");
      setIdx(0);
      setTimeout(() => input.current?.focus(), 10);
    }
  }, [open]);
  useEffect(() => {
    const id = setTimeout(() => setQ(text.trim()), 200);
    return () => clearTimeout(id);
  }, [text]);
  const res = useQuery({ queryKey: ["palette", brandId, q], queryFn: () => ds.listPlayers({ brandId: brandId || undefined, q }, null, 8), enabled: open && q.length >= 2 });
  const items = res.data?.items ?? [];
  if (!open) return null;
  const choose = (id: string) => {
    onPick(id);
    onClose();
  };
  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center bg-black/60 px-4 pt-[12vh] backdrop-blur-sm" onClick={onClose}>
      <div className="card w-full max-w-xl overflow-hidden animate-fadein" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-line px-4">
          <Search size={17} className="text-muted" />
          <input
            ref={input}
            className="w-full bg-transparent py-4 text-sm outline-none placeholder:text-muted"
            placeholder={t("placeholder")}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") onClose();
              if (e.key === "ArrowDown") setIdx((i) => Math.min(i + 1, items.length - 1));
              if (e.key === "ArrowUp") setIdx((i) => Math.max(i - 1, 0));
              if (e.key === "Enter" && items[idx]) choose(items[idx]!.id);
            }}
          />
          <kbd className="rounded-md border border-line px-1.5 text-[10px] text-muted">Esc</kbd>
        </div>
        <ul className="max-h-[50vh] overflow-y-auto p-2">
          {q.length < 2 && <li className="px-3 py-6 text-center text-sm text-muted">{t("hint")}</li>}
          {q.length >= 2 && !res.isLoading && items.length === 0 && <li className="px-3 py-6 text-center text-sm text-muted">{t("noResults")}</li>}
          {items.map((c, i) => (
            <li key={c.id}>
              <button onMouseEnter={() => setIdx(i)} onClick={() => choose(c.id)} className={cn("flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left", i === idx && "bg-panel2")}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{c.name ?? c.externalId}</span>
                  <span className="block truncate text-[11px] text-muted">
                    {c.phoneMasked} · {c.externalId} · {brands.find((b) => b.id === c.brandId)?.name}
                  </span>
                </span>
                <span className="text-xs font-semibold">{money(c.totalDeposited.amount, c.totalDeposited.currency, locale, { chinese })}</span>
                <TempBadge t={c.temperature} />
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
