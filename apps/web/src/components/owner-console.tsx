"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, createContext, useContext, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { ArrowUpRight, LayoutDashboard, LogOut, ShieldCheck, Users, Wallet } from "lucide-react";
import type { SessionUser } from "@crm/shared/browser";
import { ds, ApiRequestError } from "@/lib/data";
import { LocaleSwitcher } from "@/components/locale-switcher";

const OwnerContext = createContext<SessionUser | null>(null);
export function useOwnerSession() {
  const user = useContext(OwnerContext);
  if (!user) throw new Error("useOwnerSession fora do OwnerLayout");
  return user;
}

export function OwnerConsole({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const qc = useQueryClient();
  const t = useTranslations("ownerConsole");
  const loginPage = pathname === "/owner/login";
  const me = useQuery({ queryKey: ["me"], queryFn: () => ds.me(), retry: false });
  const access = useQuery({
    queryKey: ["product-owner-access"],
    queryFn: () => ds.productOwnerAccess(),
    enabled: !loginPage && me.data?.role === "owner",
    retry: false,
  });

  useEffect(() => {
    if (!loginPage && me.error instanceof ApiRequestError && me.error.status === 401) router.replace("/owner/login");
  }, [loginPage, me.error, router]);

  if (loginPage) return children;
  if (me.isLoading || access.isLoading || (me.error instanceof ApiRequestError && me.error.status === 401)) {
    return <div className="flex min-h-screen items-center justify-center bg-bg"><div className="h-9 w-9 animate-spin rounded-full border-2 border-line border-t-accent" /></div>;
  }
  if (!me.data || me.error || !access.isSuccess) {
    return <main className="flex min-h-screen items-center justify-center bg-bg px-4"><section className="card max-w-lg space-y-3 p-6 text-center"><ShieldCheck className="mx-auto text-accent" size={30} /><h1 className="font-display text-3xl">{t("restrictedTitle")}</h1><p className="text-sm text-muted">{t("restrictedBody")}</p><Link href="/owner/login" className="btn-primary mx-auto">{t("signIn")}</Link></section></main>;
  }

  async function logout() {
    try { await ds.logout(); } finally { qc.clear(); router.replace("/owner/login"); }
  }

  const links = [
    { href: "/owner", label: t("overview"), icon: LayoutDashboard, exact: true },
    { href: "/owner/trials", label: t("trials"), icon: Users, exact: false },
    { href: "/owner#sales", label: t("sales"), icon: Wallet, exact: false },
  ];
  return <OwnerContext.Provider value={me.data}>
    <div className="min-h-screen bg-bg text-white lg:flex">
      <aside className="hidden w-64 shrink-0 border-r border-line/70 bg-[#09090b] p-4 lg:flex lg:flex-col">
        <Link href="/owner" className="mb-8 flex items-center gap-3 px-2 pt-2"><span className="grid h-10 w-10 place-items-center rounded-xl border border-accent/30 bg-accent/10 text-accent"><ShieldCheck size={20} /></span><span><b className="block text-sm tracking-wide">CAIYUAN</b><span className="text-[10px] uppercase tracking-[.17em] text-muted">{t("brand")}</span></span></Link>
        <nav aria-label={t("navigation")} className="space-y-1">{links.map(({ href, label, icon: Icon, exact }) => {
          const active = exact ? pathname === href : pathname === href || pathname.startsWith(`${href.split("#")[0]}/`);
          return <Link key={href} href={href} aria-current={active ? "page" : undefined} className={`flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm transition ${active ? "bg-accent/15 text-accent" : "text-muted hover:bg-panel2 hover:text-white"}`}><Icon size={17} />{label}{active && <span className="ml-auto h-1.5 w-1.5 rounded-full bg-accent" />}</Link>;
        })}</nav>
        <div className="mt-auto rounded-xl border border-line bg-panel/70 p-3"><div className="text-[10px] uppercase tracking-wider text-muted">{t("signedInAs")}</div><div className="mt-1 truncate text-xs">{me.data.email}</div><div className="mt-2 flex items-center gap-1 text-[10px] text-up"><ShieldCheck size={12} />{t("privateAccess")}</div></div>
      </aside>
      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-20 border-b border-line/70 bg-bg/90 px-4 py-3 backdrop-blur sm:px-6">
          <div className="flex items-center justify-between gap-3"><Link href="/owner" className="lg:hidden"><b>CAIYUAN</b><span className="ml-2 text-[10px] uppercase tracking-widest text-accent">{t("brand")}</span></Link><div className="hidden items-center gap-2 text-xs text-muted lg:flex"><ShieldCheck size={14} className="text-accent" />{t("subtitle")}</div><div className="flex items-center gap-2"><span className="hidden max-w-48 truncate text-xs text-muted sm:inline">{me.data.name || me.data.email}</span><LocaleSwitcher /><button className="btn-ghost px-2.5 py-2" onClick={logout} title={t("signOut")} aria-label={t("signOut")}><LogOut size={15} /><span className="hidden sm:inline">{t("signOut")}</span></button></div></div>
          <nav aria-label={t("navigation")} className="mt-3 flex gap-1 overflow-x-auto lg:hidden">{links.map(({ href, label, icon: Icon, exact }) => <Link key={href} href={href} className={`flex shrink-0 items-center gap-2 rounded-xl px-3 py-2 text-xs ${exact ? pathname === href : pathname.startsWith(href.split("#")[0]) ? "bg-accent/15 text-accent" : "text-muted hover:bg-panel2"}`}><Icon size={14} />{label}</Link>)}</nav>
        </header>
        <main className="mx-auto w-full max-w-[1600px] p-4 sm:p-6 lg:p-8">{children}</main>
        <footer className="mx-auto flex max-w-[1600px] items-center justify-between gap-3 border-t border-line/60 px-4 py-4 text-[10px] text-muted sm:px-6 lg:px-8"><span>{t("footer")}</span><a className="inline-flex items-center gap-1 hover:text-white" href="https://crm.caiyuan.fun" rel="noreferrer">{t("customerCrm")}<ArrowUpRight size={11} /></a></footer>
      </div>
    </div>
  </OwnerContext.Provider>;
}
