# Instalação — passo a passo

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

## Passo 3 — Criar o Tunnel na Cloudflare

1. Entre em **dash.cloudflare.com** → **Zero Trust** → **Networks** → **Tunnels** → **Create a tunnel**.
2. Escolha **Cloudflared**, dê um nome (ex.: `crm`) e avance.
3. Na tela de instalação, **copie só o token** (o texto longo depois de `--token`). Não precisa rodar o comando que a Cloudflare mostra.
4. Em **Public Hostname**, adicione:
   - **Subdomain**: `crm` · **Domain**: `suacasa.com`
   - **Service**: `HTTP` · **URL**: `proxy:80`
5. Salve.

## Passo 4 — Instalar

```bash
./infra/install.sh --tunnel COLE_O_TOKEN_AQUI
```

O instalador:
1. Pergunta o endereço público (ex.: `https://crm.suacasa.com`) e a moeda base do painel.
2. Gera o arquivo `.env` com todas as senhas e chaves **aleatórias** (guarde uma cópia em local seguro, fora do servidor).
3. Constrói e sobe tudo: banco, filas, API, painel, proxy e Tunnel.
4. Roda as migrações do banco.
5. Mostra o endereço do painel.

Para criar também uma conta e casas de **demonstração**:

```bash
./infra/install.sh --seed-demo
```

## Passo 5 — Primeiro acesso

1. Abra `https://crm.suacasa.com`.
2. Entre com o usuário administrador mostrado no final da instalação e **troque a senha**.
3. Crie a sua casa em **Configurações → Casas** (nome, moeda, fuso, idioma).
4. Em **Integrações → Chaves de API**, gere a chave e entregue ao desenvolvedor da plataforma junto com o guia [`CONTRATO-DE-EVENTOS-V1.md`](CONTRATO-DE-EVENTOS-V1.md).

---

## Backup automático no Cloudflare R2 (recomendado)

1. Na Cloudflare: **R2** → **Create bucket** (ex.: `crm-backups`).
2. **R2** → **Manage R2 API Tokens** → crie um token com permissão de **Object Read & Write** só nesse bucket. Anote o **Access Key ID**, o **Secret Access Key** e o **endpoint** (`https://<id-da-conta>.r2.cloudflarestorage.com`).
3. Edite o `.env` e preencha:

```
R2_BUCKET=crm-backups
R2_ENDPOINT=https://<id-da-conta>.r2.cloudflarestorage.com
R2_ACCESS_KEY_ID=...
R2_SECRET_ACCESS_KEY=...
```

4. Rode `./infra/install.sh` de novo (ele liga o backup sozinho quando vê o R2 preenchido).

O backup roda todo dia às 3h (UTC), sai do servidor **já criptografado** com a frase `BACKUP_PASSPHRASE` do `.env` e apaga cópias com mais de 30 dias. **Guarde a `BACKUP_PASSPHRASE` fora do servidor: sem ela não há como restaurar.**

Fazer um backup agora:

```bash
docker compose -f infra/docker-compose.yml --env-file .env --profile backup run --rm backup once
```

Restaurar (substitui os dados atuais):

```bash
docker compose -f infra/docker-compose.yml --env-file .env --profile backup run --rm backup restore crm/2026-11-18T030000Z.dump.enc
```

---

## Comandos do dia a dia

```bash
# Ver se está tudo de pé
docker compose -f infra/docker-compose.yml --env-file .env ps

# Ver os registros da API
docker compose -f infra/docker-compose.yml --env-file .env logs -f api

# Atualizar para uma versão nova do código
git pull && ./infra/install.sh

# Parar tudo (os dados ficam guardados)
docker compose -f infra/docker-compose.yml --env-file .env down
```

## Sem Cloudflare (só para teste)

Sem o Tunnel, o painel fica em `http://<ip-do-servidor>:8080`, **sem HTTPS**. Use só para testar. Para restringir ao próprio servidor, defina `HTTP_BIND=127.0.0.1` no `.env`.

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

- Postgres e Redis **não ficam expostos** na internet (rede interna sem saída).
- A API roda com um usuário de banco **sem permissão de dono** e sujeito ao isolamento entre casas (Row-Level Security).
- Todas as senhas e chaves são geradas aleatoriamente pelo instalador; o `.env` fica com permissão só para o dono do arquivo.
- Contêineres rodam sem `root`.
- Backup sai criptografado do servidor.
