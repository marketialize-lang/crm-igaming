"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { Columns3, LayoutDashboard, LogOut, Plug, Search, Settings2, Users, ChevronDown, Check, Building2, MessageCircle, MessagesSquare, Gift, Workflow, Megaphone, UsersRound, FlaskConical, Star, Receipt, ListChecks, Banknote, FileBarChart, Coins, Radio, GraduationCap, Scale, ShieldCheck, Ban, Droplets, Gamepad2, BadgeDollarSign, UserCog, Landmark, LifeBuoy, RefreshCw, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { TrialBanner } from "./trial-banner";
import { OnboardingBanner, OnboardingHost } from "./onboarding-wizard";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useApp } from "./providers";
import { LocaleSwitcher } from "./locale-switcher";
import { Logo } from "./logo";
import { PlayerDrawer } from "./player-drawer";
import { CommandPalette } from "./command-palette";
import { SupportButton } from "./support";
import { ds, USE_MOCKS } from "@/lib/data";
import { cn } from "@/lib/cn";

const PlayerCtx = createContext<{ openPlayer: (id: string) => void }>({ openPlayer: () => undefined });
export const usePlayerDrawer = () => useContext(PlayerCtx);
const SIDEBAR_STORAGE_KEY = "crm_sidebar_expanded";

const NAV = [
  { href: "/", icon: LayoutDashboard, key: "dashboard" },
  { href: "/queue", icon: ListChecks, key: "queue" },
  { href: "/board", icon: Columns3, key: "board" },
  { href: "/inbox", icon: MessagesSquare, key: "inbox" },
  { href: "/journeys", icon: Workflow, key: "journeys" },
  { href: "/campaigns", icon: Megaphone, key: "campaigns" },
  { href: "/channels", icon: Radio, key: "channels" },
  { href: "/bonuses", icon: Gift, key: "bonuses" },
  { href: "/influencers", icon: Star, key: "influencers" },
  { href: "/commissions", icon: Receipt, key: "commissions" },
  { href: "/money", icon: Banknote, key: "money" },
  { href: "/profit", icon: Scale, key: "profit" },
  { href: "/profit-games", icon: Gamepad2, key: "profitGames" },
  { href: "/profit-proof", icon: ShieldCheck, key: "profitProof" },
  { href: "/free-missions", icon: Gift, key: "freeMissions" },
  { href: "/gamification", icon: Gift, key: "gamification" },
  { href: "/money-queue", icon: BadgeDollarSign, key: "moneyQueue" },
  { href: "/money/payment-exceptions", icon: ListChecks, key: "paymentExceptions" },
  { href: "/money/vip-service-queue", icon: Star, key: "vipServiceQueue" },
  { href: "/wasted-bonus", icon: Ban, key: "wastedBonus" },
  { href: "/withdrawal-radar", icon: Droplets, key: "payoutRadar" },
  { href: "/reports", icon: FileBarChart, key: "reports" },
  { href: "/reports/diagnostico", icon: FileBarChart, key: "operationDiagnosis" },
  { href: "/team-commission", icon: Coins, key: "teamCommission" },
  { href: "/whatsapp", icon: MessageCircle, key: "whatsapp" },
  { href: "/teams", icon: UsersRound, key: "teams" },
  { href: "/hr", icon: UserCog, key: "hr" },
  { href: "/finance", icon: Landmark, key: "finance" },
  { href: "/integrations", icon: Plug, key: "integrations" },
  { href: "/tutorials", icon: GraduationCap, key: "tutorials" },
  { href: "/support", icon: LifeBuoy, key: "support" },
  { href: "/updates", icon: RefreshCw, key: "updates" },
  { href: "/settings", icon: Settings2, key: "settings" },
  { href: "/users", icon: Users, key: "users" },
] as const;

export function Shell({ children }: { children: ReactNode }) {
  const t = useTranslations();
  const pathname = usePathname();
  const router = useRouter();
  const qc = useQueryClient();
  const { user, setLocale, license } = useApp();
  // "Testes gratis" so para o dono da instancia hospedada do vendedor: o menu aparece se a API liberar a rota.
  const vendorQ = useQuery({ queryKey: ["vendor-trials"], queryFn: () => ds.vendorTrials(), enabled: user.role === "owner" && !!license && license.hosted === true, retry: false, staleTime: 5 * 60_000 });
  const allNav = vendorQ.isSuccess ? [...NAV, { href: "/trials", icon: FlaskConical, key: "trials" } as const] : NAV;
  // "Lucro real" mostra custos e royalties: so para quem tem a permissao (dono, admin e gestor).
  const nav = allNav.filter((i) => i.key !== "finance" || (user.permissions as string[]).includes("finance.read")).filter((i) => (i.key !== "profit" && i.key !== "profitProof" && i.key !== "profitGames" && i.key !== "wastedBonus" && i.key !== "moneyQueue" && i.key !== "freeMissions" && i.key !== "gamification") || (user.permissions as string[]).includes("profit.read"));
  const activeNavHref = nav.filter((item) => item.href === "/" ? pathname === "/" : pathname.startsWith(item.href)).sort((a, b) => b.href.length - a.href.length)[0]?.href;
  const [playerId, setPlayerId] = useState<string | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [sidebarExpanded, setSidebarExpanded] = useState(false);
  const openPlayer = useCallback((id: string) => setPlayerId(id), []);

  useEffect(() => {
    try {
      setSidebarExpanded(localStorage.getItem(SIDEBAR_STORAGE_KEY) === "true");
    } catch {
      // O menu continua utilizavel quando o armazenamento do navegador esta bloqueado.
    }
  }, []);

  function toggleSidebar() {
    const expanded = !sidebarExpanded;
    setSidebarExpanded(expanded);
    try {
      localStorage.setItem(SIDEBAR_STORAGE_KEY, String(expanded));
    } catch {
      // A preferencia continua valendo ate a pagina ser recarregada.
    }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Teste expirado: leva uma vez por sessao para a tela de opcoes (o painel continua acessivel em somente leitura).
  useEffect(() => {
    if (license?.plan !== "expired" || pathname === "/expired") return;
    try {
      if (sessionStorage.getItem("crm_expired_seen")) return;
      sessionStorage.setItem("crm_expired_seen", "1");
    } catch {
      /* ignore */
    }
    router.push("/expired");
  }, [license?.plan, pathname, router]);

  async function logout() {
    await ds.logout().catch(() => undefined);
    qc.clear();
    router.replace("/login");
  }

  return (
    <PlayerCtx.Provider value={{ openPlayer }}>
     <OnboardingHost>
      <div className="flex min-h-screen bg-bg">
        {/* menu lateral (desktop) */}
        <aside data-tour="sidebar" className={cn("sticky top-0 hidden h-screen shrink-0 flex-col border-r border-line/60 py-3 transition-[width] duration-200 md:flex", sidebarExpanded ? "w-60" : "w-[72px]")}>
          <div className={cn("flex shrink-0 items-center pb-3", sidebarExpanded ? "justify-between gap-2 px-3" : "justify-center gap-1 px-1")}>
            <Link href="/" className="flex min-w-0 items-center gap-2" aria-label="CAIYUAN">
              <Logo size={32} />
              {sidebarExpanded && <span className="truncate text-sm font-bold text-white">CAIYUAN</span>}
            </Link>
            <button
              type="button"
              onClick={toggleSidebar}
              aria-label={t(sidebarExpanded ? "nav.collapseSidebar" : "nav.expandSidebar")}
              title={t(sidebarExpanded ? "nav.collapseSidebar" : "nav.expandSidebar")}
              aria-expanded={sidebarExpanded}
              aria-controls="desktop-sidebar-nav"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted transition hover:bg-panel2 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
            >
              {sidebarExpanded ? <PanelLeftClose size={17} /> : <PanelLeftOpen size={17} />}
            </button>
          </div>
          <nav id="desktop-sidebar-nav" aria-label={t("nav.navigation")} className={cn("flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto overscroll-contain", sidebarExpanded ? "px-2" : "items-center px-2")}>
            {nav.map(({ href, icon: Icon, key }) => {
              const active = href === activeNavHref;
              return (
                <Link
                  key={href}
                  href={href}
                  title={sidebarExpanded ? undefined : t(`nav.${key}`)}
                  aria-label={sidebarExpanded ? undefined : t(`nav.${key}`)}
                  aria-current={active ? "page" : undefined}
                  className={cn("flex min-h-10 shrink-0 items-center rounded-2xl transition", sidebarExpanded ? "w-full gap-3 px-3 py-2 text-left" : "h-10 w-10 justify-center", active ? "bg-white text-black" : "text-muted hover:bg-panel2 hover:text-white")}
                >
                  <Icon size={19} className="shrink-0" />
                  {sidebarExpanded && <span className="min-w-0 text-sm leading-tight break-words">{t(`nav.${key}`)}</span>}
                </Link>
              );
            })}
          </nav>
          <div className={cn("flex shrink-0 flex-col gap-1 border-t border-line/60 pt-2", sidebarExpanded ? "px-2" : "items-center px-2")}>
            <SupportButton label={sidebarExpanded} className={cn("min-h-11 rounded-2xl hover:bg-panel2", sidebarExpanded ? "w-full !justify-start px-3 text-left" : "w-11")} />
            <button onClick={logout} title={t("nav.logout")} aria-label={t("nav.logout")} className={cn("flex min-h-11 items-center rounded-2xl text-muted hover:bg-panel2 hover:text-white", sidebarExpanded ? "w-full gap-3 px-3 text-sm" : "w-11 justify-center")}>
              <LogOut size={19} className="shrink-0" />
              {sidebarExpanded && <span>{t("nav.logout")}</span>}
            </button>
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 flex items-center gap-2 md:gap-3 border-b border-line/60 bg-bg/85 px-4 py-3 backdrop-blur md:px-6">
            <div className="md:hidden">
              <Logo size={32} />
            </div>
            <button data-tour="search-button" onClick={() => setPaletteOpen(true)} aria-label={t("common.searchPlayers")} className="flex items-center gap-2 rounded-xl border border-line bg-panel px-3 py-2 text-left text-sm text-muted hover:border-[#3a3a44] md:min-w-0 md:max-w-sm md:flex-1">
              <Search size={16} className="shrink-0" />
              <span className="hidden truncate md:inline">{t("common.searchPlayers")}</span>
              <kbd className="ml-auto hidden rounded-md border border-line px-1.5 text-[10px] md:inline">Ctrl K</kbd>
            </button>
            <div className="ml-auto flex items-center gap-2">
              <BrandSelector />
              {USE_MOCKS && <span className="hidden rounded-full border border-yellow-500/30 bg-yellow-500/10 px-2 py-1 text-[10px] font-semibold text-yellow-300 lg:inline">{t("common.demoMode")}</span>}
              <LocaleSwitcher onChange={setLocale} />
              <div className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br sm:flex from-accent to-[#ff2d55] text-sm font-bold text-black" title={`${user.name} · ${user.email}`}>
                {user.name.slice(0, 1).toUpperCase()}
              </div>
            </div>
          </header>
          <TrialBanner />
          <OnboardingBanner />
          <main className="min-w-0 flex-1 px-4 pb-24 pt-5 md:px-6 md:pb-8">{children}</main>
        </div>

        {/* navegacao inferior (celular) */}
        <nav className="fixed inset-x-0 bottom-0 z-40 flex gap-1 overflow-x-auto border-t border-line bg-panel/95 px-1 py-2 backdrop-blur md:hidden">
          {nav.map(({ href, icon: Icon, key }) => {
            const active = href === activeNavHref;
            return (
              <Link key={href} href={href} className={cn("flex min-w-[64px] shrink-0 flex-col items-center gap-0.5 rounded-xl px-2 py-1 text-[10px]", active ? "text-accent" : "text-muted")}>
                <Icon size={20} />
                {t(`nav.${key}`)}
              </Link>
            );
          })}
          <SupportButton className="min-w-[64px] shrink-0 flex-col gap-0.5 rounded-xl px-2 py-1 text-[10px]" />
        </nav>
      </div>
      <PlayerDrawer playerId={playerId} onClose={() => setPlayerId(null)} />
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} onPick={(id) => setPlayerId(id)} />
     </OnboardingHost>
    </PlayerCtx.Provider>
  );
}

function BrandSelector() {
  const t = useTranslations("common");
  const { brands, brandId, setBrandId, brand } = useApp();
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button onClick={() => setOpen((o) => !o)} className="flex items-center gap-2 rounded-xl border border-line bg-panel px-3 py-2 text-sm hover:border-[#3a3a44]">
        <Building2 size={15} className="text-accent" />
        <span className="max-w-[6.5rem] truncate sm:max-w-[9rem]">{brand?.name ?? t("allBrands")}</span>
        <ChevronDown size={14} className="text-muted" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute right-0 z-50 mt-2 w-60 overflow-hidden rounded-2xl border border-line bg-panel2 p-1 shadow-2xl">
            {[{ id: "", name: t("allBrands"), cur: "" }, ...brands.map((b) => ({ id: b.id, name: b.name, cur: b.settings.currency }))].map((b) => (
              <button
                key={b.id || "all"}
                onClick={() => {
                  setBrandId(b.id);
                  setOpen(false);
                }}
                className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm hover:bg-panel"
              >
                <span className="flex-1 truncate">{b.name}</span>
                {b.cur && <span className="text-[10px] text-muted">{b.cur}</span>}
                {brandId === b.id && <Check size={14} className="text-accent" />}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
