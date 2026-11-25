import catalogJson from "../../../public/tutorials/catalog.json";
import { GUIDES, type Guide, type GuideLocale } from "./guides";

export type { Guide, GuideLocale };
type L<T> = Record<GuideLocale, T>;
export interface TutorialEntry {
  id: string;
  icon: string;
  routes: string[];
  title: L<string>;
  summary: L<string>;
  video: L<string>;
  captions: L<string>;
}

export const LOCALES: GuideLocale[] = ["pt-BR", "en", "zh-CN", "es"];
export const TUTORIALS = (catalogJson as { tutorials: TutorialEntry[] }).tutorials;

export const tutorialById = (id: string | null | undefined) => TUTORIALS.find((t) => t.id === id);
/** Tutorial da pagina atual (ajuda contextual "?"): casa o caminho sem querystring. */
export const tutorialForPath = (pathname: string) => TUTORIALS.find((t) => t.routes.some((r) => r.split("?")[0] === pathname && !r.includes("?")));
export const guideFor = (id: string, locale: GuideLocale): Guide | undefined => GUIDES[id]?.[locale] ?? GUIDES[id]?.en;
