"use client";
import { Suspense, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { hr, hhmm, type ClockState, type PunchKind } from "@/lib/hr";
import { ApiRequestError } from "@/lib/data";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { ServerClock } from "@/components/hr-clock";
import { cn } from "@/lib/cn";

const KINDS: PunchKind[] = ["in", "break_start", "break_end", "out"];
const TONE: Record<PunchKind, string> = { in: "bg-emerald-600", break_start: "bg-amber-600", break_end: "bg-sky-600", out: "bg-red-600" };

/** Ponto simples com matricula + PIN, para quem nao tem login. A chave da empresa vem no fragmento do link (#k=): o fragmento nao vai ao servidor, a logs nem ao Referer (V15-12). ?k= antigo ainda e aceito e e movido para o fragmento. */
function Inner() {
  const t = useTranslations("hr");
  const [key, setKey] = useState("");
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const k = new URLSearchParams(window.location.hash.replace(/^#/, "")).get("k") ?? q.get("k") ?? "";
    if (q.has("k")) window.history.replaceState(null, "", `${window.location.pathname}#k=${encodeURIComponent(k)}`);
    setKey(k);
  }, []);
  const [code, setCode] = useState("");
  const [pin, setPin] = useState("");
  const [state, setState] = useState<ClockState | null>(null);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const call = async (kind?: PunchKind) => {
    setBusy(true); setMsg("");
    try {
      const r = await hr.publicClock({ key, code, pin, kind });
      setState(r);
      if (kind) setMsg(t("punchPage.done"));
    } catch (e) {
      setState(null);
      setMsg(e instanceof ApiRequestError && e.code === "pin_locked" ? t("punchPage.locked") : e instanceof ApiRequestError && e.code === "invalid_credentials" ? t("punchPage.invalid") : e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  };
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col items-center justify-center gap-5 p-6 text-center">
      <div className="absolute right-4 top-4"><LocaleSwitcher /></div>
      <h1 className="font-display text-4xl">{t("punchPage.title")}</h1>
      {!key && <p className="text-red-300">{t("punchPage.noKey")}</p>}
      {!state ? (
        <form className="card w-full space-y-3 p-5 text-left" onSubmit={(e) => { e.preventDefault(); call(); }}>
          <label className="block"><span className="label">{t("emp.code")}</span><input className="input text-lg" autoComplete="off" required value={code} onChange={(e) => setCode(e.target.value)} /></label>
          <label className="block"><span className="label">PIN</span><input className="input text-lg" type="password" inputMode="numeric" pattern="\d{4,8}" autoComplete="off" required value={pin} onChange={(e) => setPin(e.target.value)} /></label>
          <button className="btn-primary w-full py-3 text-lg" disabled={busy || !key}>{t("punchPage.enter")}</button>
        </form>
      ) : (
        <div className="card w-full space-y-4 p-5">
          <p className="text-muted">{state.employee?.name}</p>
          <ServerClock serverTime={state.serverTime} tz={state.employee!.timezone} />
          <div className="grid grid-cols-2 gap-3">
            {KINDS.map((k) => <button key={k} disabled={busy || !state.allowed?.includes(k)} onClick={() => call(k)} className={cn("min-h-[84px] rounded-2xl text-lg font-semibold text-white disabled:opacity-30", TONE[k])}>{t(`kind.${k}`)}</button>)}
          </div>
          <ul className="divide-y divide-line/40 text-left text-sm">{state.todayPunches?.map((p) => <li key={p.id} className="flex justify-between py-1.5"><span>{t(`kind.${p.kind}`)}</span><span className="tabular-nums">{hhmm(p.at, state.employee!.timezone)}</span></li>)}</ul>
          <button className="btn-ghost w-full" onClick={() => { setState(null); setPin(""); setMsg(""); }}>{t("punchPage.exit")}</button>
        </div>
      )}
      {msg && <p className="text-sm text-muted" role="status">{msg}</p>}
      <p className="text-xs text-muted">{t("disclaimer")}</p>
    </main>
  );
}

export default function PunchPage() {
  return <Suspense><Inner /></Suspense>;
}
