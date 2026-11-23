-- 0016_onboarding — assistente de primeira configuracao: o dono (via API, so owner/admin) ajusta nome da empresa e moeda base.
-- A 0003 deixou so "settings" editavel; o progresso do assistente tambem vive em tenants.settings.onboarding (sem tabela nova).
GRANT UPDATE (name, base_currency) ON tenants TO crm_app;
