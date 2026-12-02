import type { Row } from "../db/db.service.js";

export type PlayerResponsibleBlock = "self_excluded" | "responsible_gaming";

/** Current server-side suppression state shared by recommendations and player-facing offers. */
export function playerResponsibleBlock(p: Partial<Row>, now = new Date()): PlayerResponsibleBlock | null {
  if (p.self_excluded || (p.self_excluded_until && new Date(p.self_excluded_until).getTime() > now.getTime())) return "self_excluded";
  if (Number(p.rg_level ?? 0) >= 2 || (p.rg_hold_until && new Date(p.rg_hold_until).getTime() > now.getTime()) ||
      Number(p.risk_score ?? 0) > 50 || p.responsible_pause_active ||
      (p.responsible_pause_until && new Date(p.responsible_pause_until).getTime() > now.getTime()) || p.deposit_limit_active) {
    return "responsible_gaming";
  }
  return null;
}
