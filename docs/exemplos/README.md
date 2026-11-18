# Exemplos de integração

Código pronto para **assinar e enviar eventos** ao CRM, sem dependências externas.
Todos leem as mesmas variáveis de ambiente:

| Variável | Exemplo |
|---|---|
| `CRM_URL` | `https://crm.suacasa.com` |
| `CRM_BRAND_KEY` | `brk_live_...` |
| `CRM_SECRET` | segredo mostrado ao criar a chave |

| Linguagem | Arquivo | Como rodar |
|---|---|---|
| Node.js 18+ | `node/enviar-eventos.mjs` | `node enviar-eventos.mjs` |
| Python 3.8+ | `python/enviar_eventos.py` | `python3 enviar_eventos.py` |
| PHP 7.4+ | `php/enviar-eventos.php` | `php enviar-eventos.php` |
| Java 11+ | `java/EnviarEventos.java` | `java EnviarEventos.java` |
| Go 1.20+ | `go/main.go` | `go run main.go` |

Cada exemplo manda um `cadastro` e um `deposito` e imprime a resposta do CRM.

**Testar sem o CRM no ar**: `node scripts/verificador-assinatura.mjs` sobe um servidor local na porta 4100 que confere a assinatura exatamente como o CRM. Rode o exemplo com `CRM_URL=http://localhost:4100 CRM_BRAND_KEY=brk_teste CRM_SECRET=segredo-teste`.

Regras que todos seguem (veja o [contrato](../CONTRATO-DE-EVENTOS-V1.md)):
1. Assinar **exatamente** o corpo enviado: `sha256=` + HMAC-SHA256(segredo, `timestamp + "." + corpo`).
2. `X-Timestamp` em segundos, relógio sincronizado (tolerância de 5 minutos).
3. Dinheiro como texto decimal (`"50.00"`), data com fuso.
4. Reenviar só em `5xx`, `429` ou erro de rede, com espera crescente.
