# Instalação — passo a passo

> **Como o sistema funciona:** você recebe o **código-fonte** e instala no **seu próprio servidor**. Seus dados ficam com você e o **suporte é direto com o vendedor** (WhatsApp e Telegram, configurados no painel). Para você depender pouco dele, o painel traz um assistente de primeira configuração, tutoriais em vídeo e texto (menu *Tutoriais*) e um script de atualização com volta automática (`infra/update.sh`, ver [`ATUALIZACAO.md`](ATUALIZACAO.md)).
>
> **Avaliações de acesso** são liberadas pelo proprietário na Central do Proprietário, por convite individual. O convidado define a própria senha e recebe um prazo personalizado; não existe cadastro público com duração fixa. A avaliação hospedada pode começar com dados sintéticos ou receber uma conexão real. Nesse modo, os dados ficam no servidor da avaliação, em um tenant isolado; para produção, instale o CAIYUAN no servidor da sua empresa conforme este guia. Consulte [`OPERACAO-TRIAL.md`](OPERACAO-TRIAL.md).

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
./infra/install.sh --tunnel --host crm.suacasa.com
# O instalador pede o token sem exibi-lo na tela. Sem terminal, forneça TUNNEL_TOKEN pelo ambiente.
```

Para deixar o token fora do histórico do terminal, também é possível digitá-lo sem eco e exportar somente o nome da variável:

```bash
read -r -s -p "Token do Cloudflare Tunnel: " TUNNEL_TOKEN; printf '\n'
export TUNNEL_TOKEN
./infra/install.sh --tunnel --host crm.suacasa.com
unset TUNNEL_TOKEN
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

Outros comandos: `once` (backup agora) e `list` (lista os backups). A restauração usa um serviço descartável com o papel `crm_owner`, separado do serviço diário de leitura:

```bash
docker compose -f infra/docker-compose.yml --env-file .env --profile backup-restore run --build --rm backup-restore restore crm/AAAA-MM-DDTHHMMSSZ.dump.age
```

Ela substitui os objetos correspondentes no banco e exige a chave privada em `infra/backup/keys/age.key`. Mantenha a aplicação parada e confira o nome do arquivo antes de executar.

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
| `DEPLOYMENT_MODE` | api | `self_hosted` (instalação do cliente) ou `hosted_trial` (infra de avaliação hospedada, com integrações reais desativadas) |
| `TRIAL_VENDOR_TENANT_ID` | api | Tenant reservado ao modo `hosted_trial` legado. Convites e prazos são geridos na Central do Proprietário |
| `PRODUCT_OWNER_ADMIN_EMAIL` | api | E-mail exato da conta `owner` autorizada a abrir a central privada do produto; vazio desativa a autorização |
| `OWNER_CONSOLE_HOST` | api, web, proxy | Hostname da central separada (ex.: `owner.exemplo.com`, sem protocolo). A API inclui essa origem na proteção CSRF. No Tunnel, também requer Public Hostname apontando para `http://proxy:80` |
| `TRIAL_RETENTION_DAYS`, `TRIAL_MAX_USERS`, `TRIAL_MAX_PLAYERS`, `TRIAL_MAX_EVENTS_PER_DAY` | api | Carência antes da exclusão e limites de uso; o proprietário define a duração de cada convite |
| `TRIAL_FEEDER_TOKEN` | api, trial-feeder | Token interno do alimentador de dados de exemplo (gerado pelo instalador) |
| `TRIAL_SAMPLE_*`, `TRIAL_LIVE_PLAYERS`, `TRIAL_FEEDER_INTERVAL` | trial-feeder | Tamanho do histórico e do fluxo ao vivo dos dados de exemplo |
| `SMTP_URL`, `MAIL_FROM` | api | Envio de convites e avisos de avaliação. Ex.: `smtp://usuario:senha@host:587?requireTLS=true` |
| `LICENSE_KEY` | api | Licença da instalação (alternativa ao envio pelo painel) |
| `RUN_WORKERS` | api | `0` quando o processador de filas roda separado (`--scale`) |
| `DEMO_MODE`, `DEMO_CLOCK_SPEED` | api, gateway, meta-capi | Só demonstração: relógio acelerado e provedores simulados |
| `TRIAL_MODE` | whatsapp-gateway, meta-capi | `1` = só provedor simulado (nada sai para WhatsApp/Meta na instância do vendedor) |
| `META_APP_ID` | whatsapp-gateway | ID público do app da Meta; opcional, usado no upload de amostra de imagem para modelos BM. Sem ele, esse upload falha fechado; envio normal continua disponível |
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
| `BACKUP_DB_PASSWORD` | postgres, backup | Senha aleatória do papel exclusivo de backup (somente leitura, bypass RLS); só é criada quando o R2 é configurado |

---

## Instalação guiada por sistema operacional

O `infra/install.sh` pergunta modo de acesso (Cloudflare Tunnel, HTTPS direto ou local para teste), domínio/hostname, idioma e e-mail do administrador. Ele verifica CPU, memória, espaço em disco, Docker, Compose v2, OpenSSL e conflito de portas antes de iniciar. Requer 2 vCPU, 4 GB RAM e 40 GB livres. A primeira execução cria o administrador; a senha inicial aparece uma única vez no terminal e deve ser trocada no primeiro acesso. Reexecutar preserva os segredos e contas existentes.

Use o pacote de código entregue ao cliente (ou o endereço Git autorizado para a instalação). Execute o instalador na raiz do pacote. Para uma sessão sem interação, passe as opções explicitamente, por exemplo `./infra/install.sh --local --lang pt-BR --admin-email admin@empresa.com` (local é apenas teste); para produção escolha `./infra/install.sh --tunnel --host crm.empresa.com` (forneça `TUNNEL_TOKEN` pelo ambiente) ou `--domain crm.empresa.com --email ti@empresa.com`. Nunca passe o token como argumento de linha de comando.

### Ubuntu Server 22.04/24.04 e Debian 12

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl git openssl
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER"
# saia e entre novamente por SSH; extraia o pacote e acesse sua pasta
cd crm
./infra/install.sh --lang pt-BR --admin-email admin@empresa.com
```

Escolha Tunnel para não abrir portas, ou HTTPS direto após apontar o DNS e liberar TCP 80/443. Saída esperada: `Preflight: 2 vCPU · 4 GB RAM · 40 GB livres`, `✔ Docker, Compose v2 e OpenSSL encontrados`, `✔ Sistema no ar`, `✔ Pronto!`, URL, e-mail admin e senha inicial. Erros comuns: `permission denied ... /var/run/docker.sock` → encerre e abra o SSH novamente após `usermod`; `docker: 'compose' is not a docker command` → instale/atualize Docker Engine e o plugin Compose v2; `A porta 80/443 já está em uso` → escolha Tunnel ou pare o serviço que ocupa a porta; `Failed: at least 4 GB RAM` → aumente a memória da VPS.

### Rocky Linux 9 e AlmaLinux 9

```bash
sudo dnf install -y dnf-plugins-core curl git openssl
sudo dnf config-manager --add-repo https://download.docker.com/linux/rhel/docker-ce.repo
sudo dnf install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
sudo usermod -aG docker "$USER"
# reconecte por SSH, extraia o pacote e entre nele
cd crm
./infra/install.sh --lang pt-BR --admin-email admin@empresa.com
```

No firewall do provedor/servidor, permita SSH e, apenas para HTTPS direto, TCP 80/443. Saída esperada é o mesmo `Preflight` e `Pronto!` de Ubuntu. Erros: `No match for argument: docker-ce` → confira que o repositório RHEL foi adicionado e tente `sudo dnf makecache`; `Unit docker.service not found` → instale `docker-ce` e `containerd.io`; `permission denied` → reconecte após `usermod` ou execute com um usuário do grupo Docker.

### Amazon Linux 2023

```bash
sudo dnf update -y
sudo dnf install -y docker git openssl
sudo systemctl enable --now docker
sudo usermod -aG docker "$USER"
# reconecte por SSH, extraia o pacote e entre nele
cd crm
./infra/install.sh --lang pt-BR --admin-email admin@empresa.com
```

Use Security Group com SSH restrito ao IP do técnico. Para HTTPS direto, acrescente TCP 80/443; com Tunnel não é preciso publicar portas. Saída esperada: Docker ativo, `Preflight` aprovado e URL final. Erros: `docker: command not found` → `sudo dnf install -y docker`; `permission denied` → reconecte ao SSH depois de `usermod`; falta de `docker compose` → atualize o pacote Docker do Amazon Linux 2023 e confira `docker compose version`.

### 宝塔面板 (aaPanel / BT Panel)

O caminho recomendado mantém Nginx do aaPanel intacto e usa Tunnel, evitando conflito em 80/443. No painel, abra **App Store → Docker Manager**, instale/ative Docker Engine e confirme `docker compose version` no terminal SSH como root. Extraia o pacote em `/opt/crm` e rode:

```bash
cd /opt/crm
chmod +x infra/install.sh scripts/doctor.sh
./infra/install.sh --lang zh-CN --admin-email admin@example.com
```

Escolha Cloudflare Tunnel, crie o hostname público e encaminhe-o para `HTTP proxy:80` no serviço `cloudflared` do Compose. Não crie uma regra de proxy reverso para as portas 80/443 do CRM e não pare o Nginx do painel. Saída esperada: `aaPanel detected`/sistema detectado, preflight aprovado e URL `https://crm.seudominio.com`. `address already in use` → selecione Tunnel; `Docker Compose v2 unavailable` → atualize Docker Manager e verifique `docker compose version`; painel mostra 502 → confira Tunnel saudável e destino `proxy:80`.

### Windows 11 com WSL2 e Docker Desktop

No PowerShell como administrador:

```powershell
wsl --install -d Ubuntu-24.04
```

Reinicie se solicitado, conclua a criação do usuário Ubuntu e instale Docker Desktop. Em **Settings → Resources → WSL Integration**, ative Ubuntu-24.04. Abra o Ubuntu (WSL), coloque/extraia o pacote no filesystem Linux (por exemplo `~/crm`) e execute no terminal Linux, não no PowerShell:

```bash
cd ~/crm
./infra/install.sh --local --lang pt-BR --admin-email admin@empresa.com
./scripts/doctor.sh
```

Abra `http://localhost:8080` no Windows. Esse modo é para teste; não use dados reais nessa configuração. Saída esperada: `Docker, Compose v2 e OpenSSL encontrados` e `Pronto!`. `docker: command not found` → habilite a integração WSL no Docker Desktop e reinicie-o; `Cannot connect to the Docker daemon` → abra Docker Desktop e aguarde ficar pronto; `wsl --install` falha → atualize o Windows e habilite o recurso Plataforma de Máquina Virtual.

### Windows Server 2022 com WSL2

Docker Desktop não é suportado oficialmente no Windows Server. Use uma distribuição Ubuntu no WSL2 e instale Docker Engine **dentro da distribuição**. Em PowerShell elevado, habilite WSL2 conforme a política da empresa e instale a distribuição. No Ubuntu WSL:

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl openssl
curl -fsSL https://get.docker.com | sudo sh
sudo service docker start
sudo usermod -aG docker "$USER"
# feche e reabra Ubuntu WSL; extraia o pacote em ~/crm
cd ~/crm
./infra/install.sh --local --lang pt-BR --admin-email admin@empresa.com
./scripts/doctor.sh
```

Abra `http://localhost:8080` no navegador do Windows; é ambiente de teste. `wsl --status` sem versão 2 → defina WSL2 como padrão e converta a distribuição; `Cannot connect to Docker daemon` → no WSL, rode `sudo service docker start`; `docker compose` ausente → atualize Docker Engine pelo script oficial. Para produção, prefira Linux Server suportado.

### macOS (somente teste)

Instale e abra Docker Desktop para Mac, aguarde o estado **Engine running** e extraia o pacote numa pasta local. No Terminal:

```bash
cd crm
./infra/install.sh --local --lang pt-BR --admin-email admin@empresa.com
./scripts/doctor.sh
```

Acesse `http://localhost:8080`. macOS serve para avaliação local, não como servidor de produção. `Cannot connect to the Docker daemon` → abra Docker Desktop; `no space left on device` → libere pelo menos 40 GB e limpe imagens sem uso; `port is already allocated` → feche o processo que usa 8080 e tente novamente.

### Diagnóstico pós-instalação

Em Linux, macOS e WSL2 execute `./scripts/doctor.sh`; no PowerShell, use `./scripts/doctor.ps1` dentro da pasta do pacote. Exemplo de tela:

```text
PASS  PostgreSQL aceita conexões
PASS  Redis responde PONG
PASS  API e proxy respondem ao health check
PASS  Endpoint de eventos recebeu o probe de teste e validou a requisição
PASS  HTTPS válido e serviço público acessível
Resumo: 6 PASS, 0 AVISO, 0 FALHA
Relatório sem segredos: /tmp/crm-doctor-....txt
```

O probe de evento sem assinatura deve ser recusado (401/403); isso confirma que o endpoint foi alcançado e está validando a proteção. Para confirmar um evento real de teste, siga [`CONTRATO-DE-EVENTOS-V1.md`](CONTRATO-DE-EVENTOS-V1.md) e use Integrações → validar integração. O relatório não contém `.env`, senhas, tokens nem chaves; envie somente o relatório ao suporte. Se PostgreSQL ou Redis falhar, confira `docker compose -f infra/docker-compose.yml --env-file .env ps` e os logs do serviço afetado. Se o HTTPS falhar, confira DNS, Tunnel/certificado e firewall. Se a licença aparecer sem validade, carregue a licença em **Configurações → Licença**.

Tutoriais: `install-ubuntu`, `install-baota`, `install-windows`, `install-cloud`, `connect-platform` e `update-and-backup` no menu **Tutoriais** (vídeos e legendas são publicados separadamente; os roteiros já estão disponíveis).
