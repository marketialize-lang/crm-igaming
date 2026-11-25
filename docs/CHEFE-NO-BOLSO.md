# Chefe no bolso

O dono opera o CAIYUAN 财源 pelo celular: recebe o 日报, alertas e as 3 melhores ações da fila de dinheiro no **Telegram** (bot do próprio dono) ou no **WhatsApp** (número recebendo pela BM dele), e responde com comandos curtos. Tudo é configurável em **Configurações > Chefe no bolso**.

## Como funciona

- **Só usuários vinculados.** No painel, o usuário gera um código de 6 dígitos (vale 10 min, uso único) e o envia ao bot/número. Quem não está vinculado não recebe resposta nenhuma. Vários donos e gestores podem vincular, cada um com seu papel: as permissões são lidas a cada mensagem (perdeu o papel, perdeu o acesso). O Chefe no bolso é para dono, admin e gestor.
- **Envios** (por usuário): 日报 do dia anterior no horário e idioma escolhidos (pt/en/zh), alertas (auto-pausa, liquidez de saque, baleia, queda de depósitos; opcionalmente pagamentos e saques) e as 3 melhores ações da fila de dinheiro com valor esperado. Queda de depósitos = últimas 6 h abaixo de X% (padrão 40%) da média das mesmas 6 h nos 7 dias anteriores.
- **Comandos fixos (sem IA):** `hoje`, `ontem`, `alertas`, `fila`, `saque`, `ajuda`, `voz` (também em inglês e chinês). Texto livre vai para o "pergunte aos dados" da IA (se configurada), que só usa consultas da lista fechada, nunca SQL.
- **Ações de dinheiro** exigem código: `fila` devolve até 3 ações; as executáveis vêm com um código de 5 caracteres (uso único, vale 15 min, só para o vínculo que pediu; uma nova `fila` invalida os códigos anteriores). `aprovar CODIGO` executa pela mesma regra do painel; `recusar CODIGO` descarta. Sem permissão (`profit.manage`) nada é executado nem o código é gasto. Ações que só abrem uma tela mostram "só no painel". A auditoria registra o usuário e o canal (`pocket.approve`, `pocket.reject`, `pocket.link`...).
- **Segurança:** webhook do Telegram com `secret_token`; webhook do WhatsApp com assinatura `X-Hub-Signature-256` (app secret); tokens cifrados e nunca devolvidos; limite de 20 mensagens/min por conversa e 5 tentativas de código/15 min; textos sem nome, telefone, e-mail ou ID de jogador.

## Telegram (bot do dono)

1. No Telegram, fale com @BotFather, crie um bot e copie o token.
2. Em Configurações > Chefe no bolso > Telegram, cole o token e salve. O painel registra o webhook sozinho (a API precisa estar em HTTPS público: `PUBLIC_API_URL`, ou `PUBLIC_BASE_URL` se a API estiver na mesma origem).
3. Clique em "Gerar código" e abra o link `t.me/<bot>?start=<código>` (ou envie os 6 dígitos ao bot).

## WhatsApp (BM do dono)

1. Na sua BM (Meta), tenha um número da Cloud API. Informe: Phone number ID, token de acesso permanente e App Secret.
2. No app da Meta, configure o webhook com a URL e o token de verificação mostrados no painel (campo `messages`).
3. Crie e aprove um **modelo de utilidade** com 1 variável no corpo (ex.: "Seu relatório do CAIYUAN: {{1}}") e informe nome e idioma. Ele abre a conversa quando a janela de 24 h está fechada.
4. **Janela de 24 h:** dentro dela o sistema envia texto livre. Fora dela envia só o modelo e guarda o texto; quando o dono responde qualquer mensagem, o texto guardado é entregue. Gere o código e envie os 6 dígitos ao número da BM.

## Voz (opcional)

Sem serviço de voz configurado, só texto. Provedores: **nenhum** e **HTTP genérico**: o CRM faz `POST` JSON `{"text": "...", "lang": "pt|en|zh", "locale": "pt-BR|en|zh-CN"}` (com `Authorization: Bearer` se houver token) e espera o áudio no corpo (`audio/*`) ou `{"audio_base64": "...", "mime": "audio/mpeg"}`. O áudio sai como nota de voz (OGG/Opus) quando o `ffmpeg` está instalado no servidor (`FFMPEG_PATH` opcional); sem ffmpeg vai como arquivo de áudio. O usuário liga a voz com o comando `voz` ou no painel. URL na rede local só é aceita para `localhost`/`127.0.0.1`.

### Kokoro offline como serviço local

Kokoro é um TTS aberto que roda sem internet (vozes em pt, en, zh, es). Exemplo com o servidor compatível com OpenAI `Kokoro-FastAPI`:

```bash
docker run -d --name kokoro --restart unless-stopped -p 127.0.0.1:8880:8880 ghcr.io/remsky/kokoro-fastapi-cpu:latest
```

Ele expõe `POST /v1/audio/speech`. Como o contrato do CRM é mais simples, ponha um adaptador mínimo na frente (exemplo em Node, `kokoro-adapter.mjs`):

```js
import { createServer } from "node:http";
const VOICE = { pt: "pf_dora", en: "af_heart", zh: "zf_xiaobei", es: "ef_dora" };
createServer(async (req, res) => {
  let b = ""; for await (const c of req) b += c;
  const { text, lang } = JSON.parse(b);
  const r = await fetch("http://127.0.0.1:8880/v1/audio/speech", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: "kokoro", input: text, voice: VOICE[lang] ?? "af_heart", response_format: "mp3" }),
  });
  res.writeHead(r.status, { "content-type": "audio/mpeg" });
  res.end(Buffer.from(await r.arrayBuffer()));
}).listen(8881, "127.0.0.1");
```

Rode `node kokoro-adapter.mjs` e configure o provedor HTTP com `http://127.0.0.1:8881/`. Instale o `ffmpeg` (`apt install ffmpeg`) para nota de voz. Confira os nomes das vozes na documentação da versão do Kokoro que você instalou.

## Operação

- O agendador (worker) roda a cada minuto; o 日报 sai uma vez por dia por usuário, depois do horário escolhido, no fuso dele.
- Desvincular: no painel (ícone de lixeira) ou removendo o canal.
- Migração: `0026_chefe_no_bolso.sql`. API: `/api/v1/pocket/*` (painel) e `/api/v1/public/pocket/{telegram|whatsapp}/<hook>` (webhooks).
- Segurança (V1.5): a voz em `localhost`/`127.x` só é aceita nas portas de `POCKET_TTS_LOOPBACK_PORTS` (padrão `8880`) e só se a resposta for áudio; trocar a URL da voz exige reenviar o token. Webhooks repetidos (mesmo `update_id`/`wamid`) são ignorados e os limites de vínculo/aprovação ficam no Redis (valem com vários processos). Perguntas livres exigem a mesma permissão do painel (`dashboard.read`).
