# Plugin de WhatsApp por QR Code (opcional)

Leia **[NOTICE.md](NOTICE.md)** antes de qualquer coisa: riscos, licença (GPL-3.0-or-later) e o que o plugin não faz.

## Ligar (só se o operador aceitar o risco)

1. No `.env` da instalação:
   ```
   WA_PLUGINS=qr
   WA_PLUGIN_QR_URL=http://whatsapp-qr:4200
   WA_PLUGIN_QR_SECRET=<openssl rand -base64 48>
   PLUGIN_ENABLED=1
   PLUGIN_SESSION_KEY=<openssl rand -base64 32>
   ```
2. Subir com o perfil: `docker compose --profile whatsapp-qr up -d`
3. No painel: **WhatsApp › Contas › Adicionar › QR Code**, ler o aviso, registrar o aceite e escanear o QR com o celular do número.

## Variáveis

| Variável | Padrão | Uso |
|---|---|---|
| `PLUGIN_ENABLED` | — | precisa ser `1`, senão o processo encerra |
| `PLUGIN_SECRET` | — | igual a `WA_PLUGIN_QR_SECRET` do gateway (mín. 32 caracteres) |
| `GATEWAY_URL` | — | `http://whatsapp-gateway:4100` |
| `PLUGIN_SESSION_KEY` | — | 32 bytes em base64; chave própria das sessões |
| `PLUGIN_SESSION_DIR` | `/data/sessions` | volume das sessões criptografadas |
| `PLUGIN_MAX_PER_DAY` | `250` | teto diário por número (máximo 1.000) |
| `PORT` | `4200` | só na rede interna |

## Testes

`npm test` (não precisa do Baileys instalado: os testes usam um conector falso).
