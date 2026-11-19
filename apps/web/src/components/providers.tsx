"use client";
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale } from "next-intl";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Brand, Locale, SessionUser, WsServerMessage } from "@crm/shared/browser";
import { ds, ApiRequestError } from "@/lib/data";
import { LOCALE_COOKIE } from "@/i18n/config";

export function QueryProvider({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 15_000,
            refetchOnWindowFocus: false,
            retry: (count, err) => !(err instanceof ApiRequestError && [401, 403, 404, 422].includes(err.status)) && count < 2,
          },
        },
      }),
  );
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

interface AppState {
  user: SessionUser;
  brands: Brand[];
  brandId: string; // "" = todas as casas
  setBrandId: (id: string) => void;
  brand: Brand | null;
  locale: Locale;
  setLocale: (l: Locale) => void;
  /** Modo metricas chinesas: termos do setor, 万, vermelho = alta. Automatico no 中文 ou por casa. */
  chinese: boolean;
  baseCurrency: string;
  can: (perm: SessionUser["permissions"][number]) => boolean;
  liveFeed: LiveItem[];
}

export interface LiveItem {
  id: number;
  at: number;
  msg: WsServerMessage;
}

const Ctx = createContext<AppState | null>(null);
export function useApp() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useApp fora do AppProvider");
  return v;
}

export function setLocaleCookie(l: Locale) {
  document.cookie = `${LOCALE_COOKIE}=${l}; path=/; max-age=31536000; samesite=lax`;
}

export function AppProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const qc = useQueryClient();
  const locale = useLocale() as Locale;
  const meQ = useQuery({ queryKey: ["me"], queryFn: () => ds.me(), retry: false });
  const brandsQ = useQuery({ queryKey: ["brands"], queryFn: () => ds.listBrands(), enabled: !!meQ.data });
  const [brandId, setBrandIdState] = useState("");
  const [liveFeed, setLiveFeed] = useState<LiveItem[]>([]);
  const seq = useRef(0);

  useEffect(() => {
    const saved = localStorage.getItem("crm_brand") ?? "";
    setBrandIdState(saved);
  }, []);
  useEffect(() => {
    if (meQ.error instanceof ApiRequestError && meQ.error.status === 401) router.replace("/login");
  }, [meQ.error, router]);

  const setBrandId = useCallback((id: string) => {
    setBrandIdState(id);
    localStorage.setItem("crm_brand", id);
  }, []);

  const setLocale = useCallback(
    (l: Locale) => {
      setLocaleCookie(l);
      ds.updateMe({ locale: l }).catch(() => undefined);
      router.refresh();
    },
    [router],
  );

  // Tempo real: atualiza caches e alimenta o feed "ao vivo".
  useEffect(() => {
    if (!meQ.data) return;
    let dashTimer: ReturnType<typeof setTimeout> | null = null;
    const unsub = ds.subscribe((msg) => {
      if (msg.type === "player.updated" || msg.type === "player.created") {
        qc.setQueryData(["player", msg.card.id], undefined);
        window.dispatchEvent(new CustomEvent("crm:player", { detail: msg }));
        setLiveFeed((f) => [{ id: ++seq.current, at: Date.now(), msg }, ...f].slice(0, 30));
      }
      if (msg.type === "metrics.updated" || msg.type === "player.updated" || msg.type === "player.created") {
        if (!dashTimer)
          dashTimer = setTimeout(() => {
            dashTimer = null;
            qc.invalidateQueries({ queryKey: ["dashboard"] });
          }, 4000);
      }
      if (msg.type === "event.ingested") qc.invalidateQueries({ queryKey: ["events", msg.brandId] });
    });
    return () => {
      unsub();
      if (dashTimer) clearTimeout(dashTimer);
    };
  }, [meQ.data, qc]);

  const brands = useMemo(() => brandsQ.data ?? [], [brandsQ.data]);
  const brand = brands.find((b) => b.id === brandId) ?? null;
  const chinese = locale === "zh-CN" || !!brand?.settings.chineseMetricsMode;

  // Cores: vermelho = alta no padrao chines; destaque do white-label da casa selecionada.
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--up-color", chinese ? "#EF4444" : "#22C55E");
    root.style.setProperty("--down-color", chinese ? "#22C55E" : "#EF4444");
    root.style.setProperty("--accent", brand?.settings.whiteLabel.accentColor ?? "#FF6A00");
    root.lang = locale;
  }, [chinese, brand, locale]);

  if (!meQ.data) {
    return (
      <div className="flex h-screen items-center justify-center bg-bg">
        <div className="h-10 w-10 animate-spin rounded-full border-2 border-line border-t-accent" />
      </div>
    );
  }
  const user = meQ.data;
  const value: AppState = {
    user,
    brands,
    brandId,
    setBrandId,
    brand,
    locale,
    setLocale,
    chinese,
    baseCurrency: user.baseCurrency ?? "USD",
    can: (p) => user.permissions.includes(p),
    liveFeed,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
