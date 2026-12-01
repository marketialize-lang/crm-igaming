-- T43: inbox do site como canal de régua. Conteúdo entregue pelo CRM sem provedor externo.
ALTER TABLE channel_messages DROP CONSTRAINT channel_messages_channel_check;
ALTER TABLE channel_messages ADD CONSTRAINT channel_messages_channel_check CHECK (channel IN ('email','webpush','popup','sms','inbox'));
ALTER TABLE channel_opt_outs DROP CONSTRAINT channel_opt_outs_channel_check;
ALTER TABLE channel_opt_outs ADD CONSTRAINT channel_opt_outs_channel_check CHECK (channel IN ('email','webpush','popup','sms','inbox'));
