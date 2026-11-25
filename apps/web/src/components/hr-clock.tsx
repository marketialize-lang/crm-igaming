"use client";
import { useEffect, useState } from "react";

/** Relogio com horario do SERVIDOR (o do aparelho so anima os segundos a partir da diferenca medida). */
export function ServerClock({ serverTime, tz }: { serverTime?: string; tz: string }) {
  const [drift, setDrift] = useState(0);
  const [, tick] = useState(0);
  useEffect(() => { if (serverTime) setDrift(new Date(serverTime).getTime() - Date.now()); }, [serverTime]);
  useEffect(() => { const i = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(i); }, []);
  const d = new Date(Date.now() + drift);
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).format(d);
  return <div className="font-display text-7xl tabular-nums leading-none sm:text-8xl" aria-live="off">{time}</div>;
}
