# Exemplos de envio do contrato de eventos v1

Os exemplos enviam um cadastro assinado para `/api/v1/events`. Use `x-brand-key`, `x-timestamp` (Unix em segundos) e `x-signature: sha256=<hex HMAC-SHA256(secret, timestamp + "." + corpo HTTP bruto)>`. Mantenha o segredo fora do código-fonte e gere um `event_id` único por fato.

- `node.js`, `python.py`, `php.php`, `java.java` e `go.go`.

Os modelos exportados pelo painel são JSON sem chaves nem segredos. Importe-os em outra instalação e revise moedas, parâmetros e mapeamentos antes de usar.
