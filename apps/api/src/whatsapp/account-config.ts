import { accountConfigSchema, type AccountConfig } from "@crm/shared";
import type { Row } from "../db/db.service.js";

/** Linha de wa_accounts -> AccountConfig do contrato (credenciais continuam criptografadas). */
export function accountConfigFromRow(r: Row): AccountConfig {
  const cfg: Record<string, unknown> = {
    id: r.id, tenantId: r.tenant_id, brandId: r.brand_id, provider: r.provider, label: r.label, phoneNumber: r.phone_number,
    enabled: r.enabled && !r.removed_at, dailyLimit: r.daily_limit, agentIds: r.agent_ids ?? [],
  };
  if (r.cloud) cfg.cloud = { phoneNumberId: r.cloud.phoneNumberId, wabaId: r.cloud.wabaId, accessTokenEnc: r.cloud.accessTokenEnc, ...(r.cloud.appSecretEnc ? { appSecretEnc: r.cloud.appSecretEnc } : {}), apiVersion: r.cloud.apiVersion ?? "v23.0" };
  if (r.simulated) cfg.simulated = r.simulated;
  if (r.risk_acceptance) cfg.riskAcceptance = r.risk_acceptance;
  return accountConfigSchema.parse(cfg);
}
