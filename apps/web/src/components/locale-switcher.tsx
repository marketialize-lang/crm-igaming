"use client";
import { useLocale } from "next-intl";
import { useRouter } from "next/navigation";
import type { Locale } from "@crm/shared/browser";
import { LOCALE_OPTIONS } from "@/i18n/config";
import { setLocaleCookie } from "./providers";
import { cn } from "@/lib/cn";

/** Troca de idioma (funciona tambem fora do AppProvider, ex.: no login). */
export function LocaleSwitcher({ onChange }: { onChange?: (l: Locale) => void }) {
  const locale = useLocale();
  const router = useRouter();
  return (
    <div className="flex rounded-xl border border-line bg-panel p-0.5" role="group" aria-label="Idioma / Language / 语言 / Español">
      {LOCALE_OPTIONS.map((o) => (
        <button
          key={o.value}
          type="button"
          title={o.label}
          onClick={() => {
            if (onChange) onChange(o.value);
            else {
              setLocaleCookie(o.value);
              router.refresh();
            }
          }}
          className={cn("min-w-9 rounded-lg px-2 py-1 text-xs font-semibold transition", locale === o.value ? "bg-accent text-black" : "text-muted hover:text-white")}
        >
          {o.short}
        </button>
      ))}
    </div>
  );
}
