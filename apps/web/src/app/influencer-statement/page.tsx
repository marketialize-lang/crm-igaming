import type { Metadata } from "next";
import { SharedStatement } from "./shared-statement";

export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };
export const dynamic = "force-dynamic";

export default async function PublicStatementPage() {
  const [pt, en, zh, es] = await Promise.all([
    import("../../../messages/pt-BR.json"),
    import("../../../messages/en.json"),
    import("../../../messages/zh-CN.json"),
    import("../../../messages/es.json"),
  ]);
  return <SharedStatement messages={{
    "pt-BR": pt.default.statementLink, en: en.default.statementLink,
    "zh-CN": zh.default.statementLink, es: es.default.statementLink,
  }} />;
}
