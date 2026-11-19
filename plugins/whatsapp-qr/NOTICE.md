# AVISO — leia antes de ligar o plugin de QR Code

## O que é

Conecta um número comum de WhatsApp ao CRM lendo um QR Code, como o WhatsApp Web. **Não é a API oficial da Meta.**

## Riscos (o operador assume)

- **Viola os Termos de Serviço do WhatsApp.** O número pode ser **restringido ou banido a qualquer momento**, sem aviso e sem recurso.
- Para mensagens de apostas, a Meta só permite a **API oficial**, com aprovação por escrito e apenas em países liberados. Usar QR Code para isso não tem essa aprovação.
- A conexão é instável (atualizações do WhatsApp quebram a biblioteca de tempos em tempos).
- Por isso o plugin vem **desligado** (`PLUGIN_ENABLED` diferente de `1`) e cada conta só conecta com **aceite de risco registrado no painel** (quem aceitou, quando, versão do termo).

## O que o plugin NÃO faz (de propósito)

Não há rodízio de números para fugir de limites, troca automática de número banido, "aquecimento" de chip, variação de texto para driblar filtros, atrasos aleatórios, nem envio para grupos ou listas. Banido = parado até um humano decidir. O teto diário por número é baixo (padrão 250, máximo 1.000), além das regras do gateway (opt-in, opt-out, horário de silêncio, limite por pessoa, autoexclusão).

## Licenças de terceiros

| Componente | Licença | Observação |
|---|---|---|
| `@whiskeysockets/baileys` | MIT | biblioteca do WhatsApp Web |
| `libsignal` (dependência do Baileys) | **GPL-3.0** | por isso este plugin é **GPL-3.0-or-later** e fica fora do núcleo |
| `pino` | MIT | log (desligado) |

O núcleo do CRM **não importa** este plugin nem o Baileys/libsignal: conversa com ele só por HTTP assinado na rede interna. Confira com `pnpm why libsignal` na raiz (deve vir vazio). **Recomenda-se revisão jurídica antes da primeira venda.**

## Segurança

- Sessão do WhatsApp gravada **criptografada** (AES-256-GCM) com chave própria (`PLUGIN_SESSION_KEY`), diferente da chave do CRM; `logout` apaga a sessão.
- Comunicação com o gateway: HMAC com carimbo de tempo (±5 min), só na rede interna do Docker, **sem porta publicada**.
- O QR Code nunca vai para log; expira em 60 s; o painel só o mostra para quem tem a permissão `settings.manage`.
