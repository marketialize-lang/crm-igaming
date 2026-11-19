-- 0011_fase4 — conversa transferida entre numeros (W-5) e Fase 4 (camada de dinheiro).

-- ---------------------------------------------------------------- WhatsApp: conversation.transferred (W-5)
-- A janela de 24h e por numero: window_inbound_at = ultima mensagem do jogador recebida NO numero atual da conversa.
-- Na transferencia a conversa passa para o numero novo e a janela recomeca (so abre quando a pessoa escrever para ele).
ALTER TABLE wa_conversations
  ADD COLUMN window_inbound_at           timestamptz,
  ADD COLUMN transferred_at              timestamptz,
  ADD COLUMN transferred_from_account_id uuid,
  ADD COLUMN transfer_reason             text CHECK (transfer_reason IN ('disabled','removed'));
UPDATE wa_conversations SET window_inbound_at = last_inbound_at WHERE window_inbound_at IS NULL;
