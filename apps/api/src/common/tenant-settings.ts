import { sql } from "drizzle-orm";
import { one, type Tx } from "../db/db.service.js";

/** Configuracoes do dono (valem para todas as casas dele). Guardadas em tenants.settings. */
export interface TenantSettings {
  messaging: {
    /** Limite de mensagens automaticas/campanha por pessoa (mesmo celular) em 24h, somando todas as casas. */
    dailyLimitPerPerson: number;
  };
  security: {
    /** Celulares completos revelados por usuario. */
    phoneRevealPerHour: number;
    phoneRevealPerDay: number;
    /** Numeros-isca controlados pela casa (E.164). Vazio = numeros ficticios gerados. */
    decoyPhones: string[];
    /** Dominio de e-mail-isca (ex.: "minhacasa.com"): gera isca+<codigo>@dominio. */
    decoyEmailDomain?: string;
    /** Politica: dono e admin so usam o painel com 2FA (TOTP) ligado. */
    require2faForAdmins: boolean;
  };
}

export const DEFAULT_TENANT_SETTINGS: TenantSettings = {
  messaging: { dailyLimitPerPerson: 2 },
  security: { phoneRevealPerHour: 30, phoneRevealPerDay: 150, decoyPhones: [], require2faForAdmins: false },
};

export function mergeTenantSettings(raw: any): TenantSettings {
  return {
    messaging: { ...DEFAULT_TENANT_SETTINGS.messaging, ...(raw?.messaging ?? {}) },
    security: { ...DEFAULT_TENANT_SETTINGS.security, ...(raw?.security ?? {}) },
  };
}

export async function tenantSettings(tx: Tx, tenantId: string): Promise<TenantSettings> {
  const r = await one(tx, sql`select settings from tenants where id = ${tenantId}`);
  return mergeTenantSettings(r?.settings);
}
