-- Relatório de validação consulta uma janela recente por casa.
CREATE INDEX events_raw_brand_received_idx ON events_raw (brand_id, received_at DESC);
