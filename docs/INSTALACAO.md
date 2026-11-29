# Instalação — passo a passo

> **Como o sistema funciona:** você recebe o **código-fonte** e instala no **seu próprio servidor**. Seus dados ficam com você e o **suporte é direto com o vendedor** (WhatsApp e Telegram, configurados no painel). Para você depender pouco dele, o painel traz um assistente de primeira configuração, tutoriais em vídeo e texto (menu *Tutoriais*) e um script de atualização com volta automática (`infra/update.sh`, ver [`ATUALIZACAO.md`](ATUALIZACAO.md)).
>
> **Teste de 7 dias** = uma **licença de teste instalada no seu servidor**, com o mesmo passo a passo abaixo; ao receber a licença definitiva você a carrega em *Configurações > Licença e atualizações*, sem reinstalar. O modo "teste grátis hospedado" (`install.sh --trial`, ver [`OPERACAO-TRIAL.md`](OPERACAO-TRIAL.md)) é **opcional e não é o modelo principal**: serve só ao vendedor que quer oferecer uma demonstração na própria infraestrutura. Quem compra não precisa dele.

Tempo estimado: **30 minutos**. Você vai precisar de:

- Um **servidor Linux** (VPS) com 2 vCPU, 4 GB de RAM e 40 GB de disco (Ubuntu 22.04 ou 24.04). Qualquer provedor serve (Hetzner, DigitalOcean, Vultr, AWS Lightsail…). Para muitas casas e muito volume: 4 vCPU e 8 GB.
- Uma **conta gratuita na Cloudflare** com o seu domínio (ex.: `suacasa.com`).
- Acesso ao servidor pelo terminal (SSH).

O sistema fica assim:

```
Jogador → plataforma da casa ──eventos──┐
                                         ▼
Internet → Cloudflare (HTTPS, proteção) → Tunnel → servidor: proxy → painel + API → Postgres / Redis
```

O **Cloudflare Tunnel** liga o seu servidor à Cloudflare **sem abrir nenhuma porta**. Você ganha domínio com HTTPS e proteção contra ataques, de graça.

---

## Passo 1 — Instalar o Docker no servidor

Entre no servidor por SSH e rode:

```bash
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER
```

Saia e entre de novo no SSH para valer a permissão.

## Passo 2 — Copiar o sistema para o servidor

```bash
git clone <endereço-do-seu-repositório> crm
cd crm
```

(Ou envie a pasta do código por SFTP.)

## Passo 3 — Escolher como o painel será acessado

O painel **nunca** fica em HTTP aberto na internet. Escolha um modo:

| Modo | Quando usar | O que fica aberto no servidor |
|---|---|---|
| **Cloudflare Tunnel** (recomendado) | Quase sempre | **Nada.** O servidor só fala com a Cloudflare; HTTPS, proteção DDoS e firewall vêm de graça |
| **HTTPS direto** | Sem Cloudflare | Portas 80 e 443. Certificado automático (Let's Encrypt); a porta 80 só redireciona para HTTPS |
| **Local** | Só testes | Nada na internet: o painel fica em `127.0.0.1:8080` e você acessa por túnel SSH |

### Opção A — Cloudflare Tunnel (recomendado)

1. Entre em **dash.cloudflare.com** → **Zero Trust** → **Networks** → **Tunnels** → **Create a tunnel**.
2. Escolha **Cloudflared**, dê um nome (ex.: `crm`) e avance.
3. Na tela de instalação, **copie só o token** (o texto longo depois de `--token`). Não precisa rodar o comando que a Cloudflare mostra.
4. Em **Public Hostname**, adicione:
   - **Subdomain**: `crm` · **Domain**: `suacasa.com`
   - **Service**: `HTTP` · **URL**: `proxy:80`
5. Salve e instale:

```bash
./infra/install.sh --tunnel COLE_O_TOKEN_AQUI --host crm.suacasa.com
```

### Opção B — HTTPS direto no seu domínio

1. No seu provedor de DNS, aponte `crm.suacasa.com` (registro A) para o IP do servidor.
2. Libere as portas 80 e 443 no firewall do servidor.
3. Instale:

```bash
./infra/install.sh --domain crm.suacasa.com --email voce@suacasa.com
```

### Opção C — Local (só para testar)

```bash
./infra/install.sh --local
# no seu computador:
ssh -L 8080:127.0.0.1:8080 usuario@ip-do-servidor
# e abra http://localhost:8080
```

## Passo 4 — O que o instalador faz

1. Gera o arquivo `.env` com todas as senhas e chaves **aleatórias** (guarde uma cópia em local seguro, fora do servidor).
2. Grava o modo de acesso e prende as portas em `127.0.0.1`, exceto no modo HTTPS direto.
3. Constrói e sobe tudo: banco, filas, API, painel, proxy (e o Tunnel, se for o caso).
4. Roda as migrações do banco.
5. Mostra o endereço do painel.

Para uma instalação **só de demonstração** (relógio acelerado e dados de exemplo — nunca com dados reais):

```bash
./infra/install.sh --local --demo
```

## Passo 5 — Primeiro acesso

1. Abra `https://crm.suacasa.com`.
2. Entre com o usuário administrador mostrado no final da instalação e **troque a senha**.
3. O **assistente de primeira configuração** abre sozinho e guia o resto: idioma, empresa e moeda base, primeira casa (país, moeda, fuso), licença (carregar o arquivo ou seguir em modo demonstração), chave de API com a URL do webhook e o link do contrato, teste de conexão ao vivo, WhatsApp/BM e canais grátis (opcionais) e convite da equipe. Você pode fechar e retomar depois: o progresso fica salvo.
4. Entregue ao desenvolvedor da plataforma a chave, o segredo, a URL do webhook e o guia [`CONTRATO-DE-EVENTOS-V1.md`](CONTRATO-DE-EVENTOS-V1.md).
5. Dúvidas sobre qualquer tela: botão **?** no topo da página ou menu **Tutoriais**.

---

## Backup automático no Cloudflare R2 (recomendado)

O backup sai do servidor **criptografado com `age`** (criptografia autenticada). O servidor guarda só a **chave pública**: consegue cifrar, mas não consegue ler os backups. A **chave privada** fica com você, fora do servidor.

1. Na Cloudflare: **R2** → **Create bucket** (ex.: `crm-backups`).
2. Em **Settings** do bucket, crie uma **regra de ciclo de vida** para apagar objetos com mais de 30 dias (e, se disponível, ligue o **bloqueio de objetos**). Assim nem um invasor consegue apagar os backups.
3. **R2** → **Manage R2 API Tokens** → crie um token **só de escrita e leitura** nesse bucket (sem permissão de apagar). Anote o **Access Key ID**, o **Secret Access Key** e o **endpoint** (`https://<id-da-conta>.r2.cloudflarestorage.com`).
4. Gere o par de chaves do backup:

```bash
docker compose -f infra/docker-compose.yml --env-file .env --profile backup run --rm backup keygen
```

   Guarde as 3 linhas que aparecem (inclusive `AGE-SECRET-KEY-...`) num cofre de senhas, **fora do servidor**. Sem elas não há restauração.

5. Edite o `.env`:

```
R2_BUCKET=crm-backups
R2_ENDPOINT=https://<id-da-conta>.r2.cloudflarestorage.com
R2_ACCESS_KEY_ID=...
R2_SECRET_ACCESS_KEY=...
BACKUP_AGE_RECIPIENT=age1...   (a chave PUBLICA)
```

6. Rode `./infra/install.sh` de novo: ele liga o backup sozinho (todo dia às 3h UTC).

**Teste a restauração uma vez por mês** (sem mexer nos dados):

```bash
# coloque a chave PRIVADA em infra/backup/keys/age.key, rode e APAGUE o arquivo em seguida
docker compose -f infra/docker-compose.yml --env-file .env --profile backup run --rm backup verify
rm infra/backup/keys/age.key
```

Outros comandos: `once` (backup agora), `list` (lista os backups), `restore crm/2026-11-18T030000Z.dump.age` (substitui os dados atuais; também exige a chave privada em `infra/backup/keys/age.key`).

---

## Comandos do dia a dia

```bash
# Ver se está tudo de pé
docker compose -f infra/docker-compose.yml --env-file .env ps

# Ver os registros da API
docker compose -f infra/docker-compose.yml --env-file .env logs -f api

# Atualizar para uma versão nova (backup automático, migração, verificação e volta sozinha se falhar)
./infra/update.sh pacote.tar.gz        # ou: ./infra/update.sh --git   (guia: docs/ATUALIZACAO.md)

# Parar tudo (os dados ficam guardados)
docker compose -f infra/docker-compose.yml --env-file .env down
```

## Muito volume

Para separar o processamento das filas da API (um contêiner `worker` dedicado):

```bash
./infra/install.sh --scale
```

Isso grava `SCALE=1` e `RUN_WORKERS=0` no `.env` (a API passa a só atender o painel e os webhooks) e sobe o perfil `scale`.

## Demonstração com o simulador

**Só para demonstração, nunca com dados reais.** O modo demonstração acelera o relógio do sistema (padrão: 1 dia por minuto), para os cards esfriarem ao vivo na frente do cliente.

```bash
./infra/install.sh --demo
```

Isso grava `DEMO_MODE=1` e `DEMO_CLOCK_SPEED=1440` no `.env`, cria a conta de demonstração e liga o perfil `demo`. Crie uma chave de API para uma casa de teste, coloque `SIM_BRAND_KEY` e `SIM_SECRET` no `.env` e rode:

```bash
# 300 jogadores com 60 dias de histórico
docker compose -f infra/docker-compose.yml --env-file .env --profile demo run --rm simulator --players 300 --seed-days 60

# Ao vivo: novos cadastros e depósitos chegando, seguindo o relógio acelerado, por 30 minutos
docker compose -f infra/docker-compose.yml --env-file .env --profile demo run --rm simulator --live --players 120 --duration 1800
```

O simulador lê o "agora" do sistema em `/api/v1/clock`, então as datas dos eventos acompanham o relógio acelerado.

Para voltar ao normal: `DEMO_MODE=0` no `.env` e `./infra/install.sh`.

## Segurança — o que já vem configurado

- O painel e o webhook **nunca** ficam em HTTP aberto na internet: com Tunnel nada é publicado; com HTTPS direto, a porta 80 só redireciona.
- Cabeçalhos de segurança no proxy (HSTS, `frame-ancestors 'none'`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`).
- Postgres e Redis **não ficam expostos** (rede interna sem saída para a internet).
- Três papéis no banco: o **superusuário** só é usado pelo próprio Postgres na criação; o **dono das tabelas** (`crm_owner`, sem superpoderes) só é usado pela migração; a **API e o worker** usam `crm_app`, sujeito ao isolamento entre casas (Row-Level Security). A API nunca recebe a senha do dono nem a do superusuário.
- Todas as senhas e chaves são geradas aleatoriamente; o `.env` fica com permissão só para o dono do arquivo.
- Contêineres rodam sem `root`.
- Backup cifrado com chave pública; a chave privada fica fora do servidor.

**Instalações feitas antes desta versão**: o banco criado antes tem `crm_owner` como superusuário. Para separar: faça um backup, pare tudo, renomeie o volume do Postgres, rode `./infra/install.sh` (cria o banco do jeito novo) e restaure o backup.

## Anexo — variáveis de ambiente (variável → serviço → para que serve)

Cada serviço recebe só o que o código dele lê. Depois de mudar o compose, o `.env.example` ou o código, rode `node scripts/check-env.mjs` (falha se algo ficar desalinhado).

| Variável | Serviço | Para que serve |
|---|---|---|
| `DATABASE_URL`, `REDIS_URL` | api, worker | Banco (papel `crm_app`, sujeito a RLS) e filas; o compose monta a partir das senhas do `.env` |
| `DATABASE_OWNER_URL` | migrate | Migrações como dono das tabelas (só este serviço recebe) |
| `APP_ENCRYPTION_KEY` | api, whatsapp-gateway, meta-capi | Chave que cifra credenciais guardadas (tokens da Meta, WhatsApp) |
| `SESSION_SECRET` | api | Assina as sessões do painel |
| `PUBLIC_BASE_URL`, `BASE_CURRENCY` | api | Endereço público (links e e-mails) e moeda base |
| `DEPLOYMENT_MODE` | api | `self_hosted` (cliente) ou `hosted_trial` (teste grátis; `install.sh --trial` grava) |
| `TRIAL_VENDOR_TENANT_ID` | api | UUID do tenant do vendedor: único que vê "Testes grátis". Vazio ou inexistente = painel do vendedor desligado. `install.sh --trial [--vendor-tenant UUID]` grava |
| `TRIAL_DAYS`, `TRIAL_RETENTION_DAYS`, `TRIAL_MAX_*`, `SIGNUP_PER_*` | api | Duração, retenção e limites anti-abuso do teste grátis |
| `TRIAL_FEEDER_TOKEN` | api, trial-feeder | Token interno do alimentador de dados de exemplo (gerado pelo instalador) |
| `TRIAL_JANITOR_HOUR` | trial-janitor | Hora (UTC) da limpeza diária dos testes expirados |
| `TRIAL_SAMPLE_*`, `TRIAL_LIVE_PLAYERS`, `TRIAL_FEEDER_INTERVAL` | trial-feeder | Tamanho do histórico e do fluxo ao vivo dos dados de exemplo |
| `SMTP_URL`, `MAIL_FROM` | api | Envio de e-mail (código de verificação do teste). Ex.: `smtp://usuario:senha@host:587?requireTLS=true` |
| `LICENSE_KEY` | api | Licença da instalação (alternativa ao envio pelo painel) |
| `RUN_WORKERS` | api | `0` quando o processador de filas roda separado (`--scale`) |
| `DEMO_MODE`, `DEMO_CLOCK_SPEED` | api, gateway, meta-capi | Só demonstração: relógio acelerado e provedores simulados |
| `TRIAL_MODE` | whatsapp-gateway, meta-capi | `1` = só provedor simulado (nada sai para WhatsApp/Meta na instância do vendedor) |
| `META_APP_SECRET`, `META_VERIFY_TOKEN` | whatsapp-gateway | Assinatura e verificação do webhook da Meta |
| `GATEWAY_INTERNAL_TOKEN` | whatsapp-gateway | Autentica a chamada interna da API ao gateway |
| `WA_ENABLE_SIMULATED`, `WA_PLUGINS`, `WA_PLUGIN_QR_SECRET` | whatsapp-gateway | Provedor simulado e plugin opcional de QR Code |
| `CAPI_INTERNAL_TOKEN`, `META_GRAPH_VERSION`, `CAPI_BATCH_MAX`, `CAPI_BATCH_LINGER_MS`, `CAPI_ENABLE_SIMULATED` | meta-capi | Pixel da Meta (Conversions API): autenticação interna, versão da Graph API, lote de envio, simulado |
| `NEXT_PUBLIC_SALES_WHATSAPP`, `_EMAIL`, `_URL` | web (build) | Contato de vendas mostrado no fim do teste e na tela de licença |
| `SIM_BRAND_KEY`, `SIM_SECRET` | simulator (`--demo`) | Credenciais da casa de demonstração |
| `CRM_PROXY_MODE`, `CRM_DOMAIN`, `ACME_EMAIL`, `HTTP(S)_BIND/PORT`, `LINK_ALLOWED_DOMAINS` | proxy | Modo de acesso, domínio, portas e destinos permitidos dos links `/r/*` |
| `TUNNEL_TOKEN` | cloudflared | Token do Cloudflare Tunnel |
| `R2_*`, `BACKUP_*` | backup | Backup diário cifrado no Cloudflare R2 |
| `POSTGRES_SUPERUSER_PASSWORD`, `OWNER_DB_PASSWORD`, `APP_DB_PASSWORD`, `REDIS_PASSWORD` | postgres, redis | Senhas geradas pelo instalador |
