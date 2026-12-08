"use client";
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale } from "next-intl";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Brand, Locale, SessionUser } from "@crm/shared/browser";
import { ds, ApiRequestError, type LicenseStatus } from "@/lib/data";
import { ForcePasswordChange } from "./force-password-change";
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
  realtimeStatus: "connecting" | "connected" | "reconnecting" | "disconnected" | "demo";
  /** Plano (teste gratis / licenca). null enquanto carrega ou se a API nao tiver o recurso. */
  license: LicenseStatus | null;
  /** Teste expirado: so leitura (botoes de alteracao desligados). */
  readOnly: boolean;
}

export interface LiveItem {
  id: number;
  at: number;
  type: "registration" | "deposit";
  brandId: string;
  amountBase?: number | string | null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX_RE = /^#[0-9a-f]{3,8}$/i;
/** Permissoes de escrita: desligadas quando o teste expira (somente leitura). Exportar continua (exportar meus dados). */
const WRITE_PERMS = new Set<string>(["players.write", "brands.manage", "apikeys.manage", "users.manage", "settings.manage"]);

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
  const mustChange = !!(meQ.data as (SessionUser & { mustChangePassword?: boolean }) | undefined)?.mustChangePassword;
  const brandsQ = useQuery({ queryKey: ["brands"], queryFn: () => ds.listBrands(), enabled: !!meQ.data && !mustChange });
  const licenseQ = useQuery({ queryKey: ["license"], queryFn: () => ds.license(), enabled: !!meQ.data && !mustChange, retry: false, refetchInterval: 10 * 60_000 });
  const [brandId, setBrandIdState] = useState("");
  const [liveFeed, setLiveFeed] = useState<LiveItem[]>([]);
  const [realtimeStatus, setRealtimeStatus] = useState<AppState["realtimeStatus"]>(ds.mode === "mock" ? "demo" : "connecting");
  const seq = useRef(0);

  // Casa salva no navegador: so aceita UUID bem formado (A1 W-BAIXO); depois confere contra as casas do usuario.
  useEffect(() => {
    let saved = "";
    try {
      saved = localStorage.getItem("crm_brand") ?? "";
    } catch {
      /* navegador sem storage */
    }
    setBrandIdState(UUID_RE.test(saved) ? saved : "");
  }, []);
  useEffect(() => {
    if (!brandsQ.data || !brandId) return;
    if (!brandsQ.data.some((b) => b.id === brandId)) {
      setBrandIdState("");
      try {
        localStorage.removeItem("crm_brand");
      } catch {
        /* ignore */
      }
    }
  }, [brandsQ.data, brandId]);
  useEffect(() => {
    if (meQ.error instanceof ApiRequestError && meQ.error.status === 401) router.replace("/login");
  }, [meQ.error, router]);
  // 403 2fa_setup_required (2FA obrigatorio pela politica do grupo): vai para Configuracoes > Seguranca.
  useEffect(() => {
    const go = () => {
      if (!window.location.pathname.startsWith("/settings") || !window.location.search.includes("tab=security")) router.push("/settings?tab=security&required=1");
    };
    window.addEventListener("crm:2fa-required", go);
    return () => window.removeEventListener("crm:2fa-required", go);
  }, [router]);

  const setBrandId = useCallback((id: string) => {
    const safe = UUID_RE.test(id) ? id : "";
    setBrandIdState(safe);
    try {
      localStorage.setItem("crm_brand", safe);
    } catch {
      /* ignore */
    }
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
    if (ds.mode === "mock") {
      setRealtimeStatus("demo");
      return;
    }
    const unsubscribeStatus = ds.subscribeRealtimeStatus?.(setRealtimeStatus);
    let dashTimer: ReturnType<typeof setTimeout> | null = null;
    const unsub = ds.subscribe((msg) => {
      if (msg.type === "player.updated" || msg.type === "player.created") {
        qc.setQueryData(["player", msg.card.id], undefined);
        window.dispatchEvent(new CustomEvent("crm:player", { detail: msg }));
        if (msg.type === "player.created") setLiveFeed((f) => [{ id: ++seq.current, at: Date.now(), type: "registration" as const, brandId: msg.card.brandId }, ...f].slice(0, 30));
      }
      if (msg.type === "deposit.confirmed") setLiveFeed((f) => [{ id: ++seq.current, at: Date.now(), type: "deposit" as const, brandId: msg.brandId, amountBase: msg.amountBase }, ...f].slice(0, 30));
      if (msg.type === "metrics.updated" || msg.type === "player.updated" || msg.type === "player.created" || msg.type === "deposit.confirmed") {
        if (!dashTimer)
          dashTimer = setTimeout(() => {
            dashTimer = null;
            qc.invalidateQueries({ queryKey: ["dashboard"] });
          }, 4000);
      }
      if (msg.type === "event.ingested") qc.invalidateQueries({ queryKey: ["events", msg.brandId] });
      // Fase 2: WhatsApp e "Pausar tudo" ao vivo
      switch (msg.type) {
        case "wa.inbound":
          qc.invalidateQueries({ queryKey: ["conversations"] });
          qc.invalidateQueries({ queryKey: ["messages", msg.conversationId] });
          qc.invalidateQueries({ queryKey: ["player-conversation"] });
          break;
        case "wa.message_status":
          qc.invalidateQueries({ queryKey: ["messages"] });
          break;
        case "wa.opt_out":
        case "wa.opt_in_request":
          qc.invalidateQueries({ queryKey: ["conversations"] });
          break;
        case "wa.account":
          qc.invalidateQueries({ queryKey: ["wa-accounts"] });
          break;
        case "wa.qr":
          // so chega para quem tem settings.manage (sala manage:*); fica so na memoria do navegador
          qc.setQueryData(["wa-qr", msg.accountId], { image: null, text: msg.qr, expiresAt: msg.expiresAt });
          break;
        case "automation.paused":
        case "automation.resumed":
          qc.invalidateQueries({ queryKey: ["automation"] });
          qc.invalidateQueries({ queryKey: ["brands"] });
          break;
      }
    });
    return () => {
      unsub();
      unsubscribeStatus?.();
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
    const accent = brand?.settings.whiteLabel.accentColor ?? "";
    root.style.setProperty("--accent", HEX_RE.test(accent) ? accent : "#FF6A00");
    root.lang = locale;
  }, [chinese, brand, locale]);

  if (meQ.data && mustChange) return <ForcePasswordChange onDone={() => qc.invalidateQueries({ queryKey: ["me"] })} />;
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
    can: (p) => user.permissions.includes(p) && !(licenseQ.data?.readOnly && WRITE_PERMS.has(p)),
    liveFeed,
    realtimeStatus,
    license: licenseQ.data ?? null,
    readOnly: !!licenseQ.data?.readOnly,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
