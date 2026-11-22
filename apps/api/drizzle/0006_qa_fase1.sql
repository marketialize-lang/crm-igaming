-- 0006_qa_fase1 — correcoes do QA (docs/avaliacao/fase1-a2-qa.md).

-- D1: autoexclusao e KYC pelo occurred_at mais recente (evento atrasado nunca sobrescreve um mais novo).
ALTER TABLE players
  ADD COLUMN self_excluded_true_at  timestamptz,  -- ultimo evento autoexclusao active=true
  ADD COLUMN self_excluded_false_at timestamptz,  -- ultimo evento autoexclusao active=false
  ADD COLUMN kyc_at                 timestamptz;
-- Dados ja gravados: quem esta excluido conta como "true" agora (na duvida, prevalece a exclusao).
UPDATE players SET self_excluded_true_at = now() WHERE self_excluded;

-- D3: chargeback nao muda o total depositado bruto; desconta do liquido e vira sinal de risco/fraude.
ALTER TABLE players
  ADD COLUMN chargeback_total_base numeric(20,8) NOT NULL DEFAULT 0,
  ADD COLUMN withdrawn_base        numeric(20,8) NOT NULL DEFAULT 0,
  ADD COLUMN net_deposited_base    numeric(20,8) NOT NULL DEFAULT 0;   -- depositos - saques pagos - chargebacks (moeda base)
UPDATE players SET net_deposited_base = total_deposited_base;
