# SMS com o seu provedor

> O sistema roda no **seu servidor**. O SMS sai pela sua conta no provedor; o custo é seu.

Menu: **Canais**, aba **SMS**.

## Passo a passo
1. Escolha Twilio, Vonage/Nexmo ou HTTP próprio e preencha as credenciais (criptografadas).
2. HTTP próprio: URL, método, cabeçalhos, corpo com `{to}` e `{text}` e o caminho do campo de sucesso.
3. Preencha a tabela de custo por país (moeda e preço por segmento).
4. Cadastre no provedor o webhook assinado de recibos de entrega (JSON; HMAC com `x-timestamp` e `x-signature`).
5. Em campanhas e réguas inclua SMS. Campanhas pagas exigem a estimativa e a sua confirmação.

## Regras
- Segmentos: GSM-7 160/153 caracteres; UCS-2 (acentos fora do GSM, emojis) 70/67.
- PARAR, STOP e similares inserem o número na lista de bloqueio. Você também pode bloquear à mão.
- Horário silencioso e limite diário valem para SMS e somam com os outros canais.
- Limitação: o webhook aceita apenas JSON. Para provedores que enviam formulário (Twilio), use um intermediário ou o modo HTTP.
- Segurança (V1.5): trocar a apiBase/URL do provedor com segredo guardado exige dono/admin e reenviar o segredo. O SMS de teste tem teto por hora (`SMS_TEST_PER_HOUR`, padrão 10 por casa). Remover um bloqueio (opt-out) é só dono/admin e fica na auditoria. Recibos assinados repetidos na janela de tolerância são ignorados.
