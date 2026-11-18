"use client";
import { useTranslations } from "next-intl";
import { useApp } from "./providers";
import { cn } from "@/lib/cn";

/** Paginas por casa (Integracoes, Configuracoes): usa a casa do topo; se "Todas", escolhe aqui. */
export function useBrandForPage(): [string | null, (id: string) => void] {
  const { brandId, brands, setBrandId } = useApp();
  return [brandId || brands[0]?.id || null, setBrandId];
}

export function BrandTabs() {
  const t = useTranslations("common");
  const { brands, brandId } = useApp();
  const [current, set] = useBrandForPage();
  if (brandId) return null;
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <span className="text-xs text-muted">{t("pickBrand")}</span>
      {brands.map((b) => (
        <button key={b.id} onClick={() => set(b.id)} className={cn("chip", current === b.id && "border-accent text-white")}>
          {b.name}
        </button>
      ))}
    </div>
  );
}
