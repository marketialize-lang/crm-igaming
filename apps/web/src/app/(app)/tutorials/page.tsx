"use client";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { BookOpen, Film, Lightbulb, ListOrdered, Rocket, Target, Wand2 } from "lucide-react";
import { useApp } from "@/components/providers";
import { PageTitle } from "@/components/ui";
import { useOnboardingControl } from "@/components/onboarding-wizard";
import { LOCALES, TUTORIALS, guideFor, tutorialById, type TutorialEntry } from "@/lib/tutorials";
import { cn } from "@/lib/cn";

export default function TutorialsPage() {
  const t = useTranslations("tutorials");
  const { locale, user } = useApp();
  const wizard = useOnboardingControl();
  const [openId, setOpenId] = useState<string>(TUTORIALS[0]!.id);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("open");
    if (q && tutorialById(q)) setOpenId(q);
  }, []);
  function choose(id: string) {
    setOpenId(id);
    const url = new URL(window.location.href);
    url.searchParams.set("open", id);
    window.history.replaceState(null, "", url.toString());
  }
  const tut = tutorialById(openId)!;
  const canWizard = user.role === "owner" || user.role === "admin";

  return (
    <div className="space-y-5">
      <PageTitle
        title={t("titleA")}
        accent={t("titleB")}
        subtitle={t("subtitle")}
        help={false}
        actions={
          canWizard ? (
            <button className="btn-ghost" data-tour="open-wizard" onClick={() => wizard.open()}>
              <Wand2 size={15} /> {t("openWizard")}
            </button>
          ) : undefined
        }
      />
      <div className="grid gap-5 lg:grid-cols-[320px_1fr]">
        <nav data-tour="tutorials-list" aria-label={t("list")} className="card max-h-[75vh] space-y-1 overflow-auto p-2 lg:sticky lg:top-20">
          {TUTORIALS.map((x, i) => (
            <button key={x.id} onClick={() => choose(x.id)} aria-current={x.id === openId} className={cn("flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left transition", x.id === openId ? "bg-white text-black" : "hover:bg-panel2")}>
              <span className={cn("mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold", x.id === openId ? "bg-black/10" : "bg-panel2 text-muted")}>{i + 1}</span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold leading-snug">{x.title[locale]}</span>
                <span className={cn("block text-xs leading-snug", x.id === openId ? "text-black/70" : "text-muted")}>{x.summary[locale]}</span>
              </span>
            </button>
          ))}
        </nav>
        <TutorialDetail key={tut.id} tut={tut} />
      </div>
    </div>
  );
}

function TutorialDetail({ tut }: { tut: TutorialEntry }) {
  const t = useTranslations("tutorials");
  const { locale } = useApp();
  const guide = guideFor(tut.id, locale);
  return (
    <article className="space-y-5">
      <div>
        <h2 className="font-display text-3xl leading-none">{tut.title[locale]}</h2>
        <p className="mt-1.5 text-sm text-muted">{tut.summary[locale]}</p>
      </div>
      <TutorialVideo tut={tut} />
      {guide && (
        <div className="grid gap-4 xl:grid-cols-2">
          <section className="card space-y-2 p-5">
            <h3 className="flex items-center gap-2 font-semibold">
              <Target size={16} className="text-accent" /> {t("why")}
            </h3>
            <p className="text-sm leading-relaxed">{guide.why}</p>
          </section>
          <section className="card space-y-2 p-5">
            <h3 className="flex items-center gap-2 font-semibold">
              <Rocket size={16} className="text-accent" /> {t("how")}
            </h3>
            <p className="text-sm leading-relaxed">{guide.how}</p>
          </section>
          <section className="card space-y-3 p-5 xl:col-span-2">
            <h3 className="flex items-center gap-2 font-semibold">
              <ListOrdered size={16} className="text-accent" /> {t("steps")}
            </h3>
            <ol className="space-y-2.5">
              {guide.steps.map((s, i) => (
                <li key={i} className="flex gap-3 text-sm leading-relaxed">
                  <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent/15 text-xs font-semibold text-accent">{i + 1}</span>
                  <span>{s}</span>
                </li>
              ))}
            </ol>
          </section>
          <section className="card space-y-3 p-5 xl:col-span-2">
            <h3 className="flex items-center gap-2 font-semibold">
              <Lightbulb size={16} className="text-accent" /> {t("tips")}
            </h3>
            <ul className="space-y-2">
              {guide.tips.map((s, i) => (
                <li key={i} className="flex gap-2 text-sm leading-relaxed text-muted">
                  <BookOpen size={14} className="mt-1 shrink-0" /> <span>{s}</span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      )}
    </article>
  );
}

/** Player HTML5 com legendas WebVTT nos 3 idiomas. Enquanto o .mp4 nao existir, mostra "video em breve". */
function TutorialVideo({ tut }: { tut: TutorialEntry }) {
  const t = useTranslations("tutorials");
  const { locale } = useApp();
  const src = tut.video[locale];
  const [state, setState] = useState<"checking" | "ready" | "missing">("checking");
  useEffect(() => {
    let alive = true;
    setState("checking");
    fetch(src, { method: "HEAD" })
      .then((r) => alive && setState(r.ok && (r.headers.get("content-type") ?? "").startsWith("video/") ? "ready" : "missing"))
      .catch(() => alive && setState("missing"));
    return () => {
      alive = false;
    };
  }, [src]);

  if (state === "ready") {
    return (
      <video key={src} controls preload="metadata" playsInline poster={src.replace(/\.mp4$/, ".jpg")} className="aspect-video w-full rounded-2xl border border-line bg-black" onError={() => setState("missing")}>
        <source src={src} type="video/mp4" />
        {LOCALES.map((l) => (
          <track key={l} kind="subtitles" src={tut.captions[l]} srcLang={l} label={t(`captions.${l}`)} default={l === locale} />
        ))}
        {t("noVideoSupport")}
      </video>
    );
  }
  return (
    <div className="flex aspect-video w-full flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-line bg-panel/60 px-4 text-center">
      <Film size={34} className="text-muted" />
      <div className="font-display text-2xl leading-none">{state === "checking" ? "…" : t("videoSoon")}</div>
      {state === "missing" && <p className="max-w-md text-sm text-muted">{t("videoSoonText")}</p>}
    </div>
  );
}
