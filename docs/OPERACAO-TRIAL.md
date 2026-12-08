# Operação do TESTE GRÁTIS de 2 dias (instância hospedada pelo vendedor)

> Para o **vendedor** (você). O cliente que compra recebe o código e instala no servidor dele (docs/INSTALACAO.md). Esta instância é só para o interessado **experimentar por 2 dias** antes de comprar.

## 1. Como funciona

| Etapa | O que acontece |
|---|---|
| Cadastro | O interessado abre `https://teste.SEUDOMINIO.com/teste-gratis`, informa nome, e-mail, empresa, país e idioma (pt/en/中文). |
| Verificação | Recebe por e-mail um **código de 6 dígitos** (vale 15 min, 5 tentativas). Sem SMTP configurado ninguém consegue entrar. |
| Conta de teste | Ganha um **tenant próprio** (isolado por RLS, como qualquer cliente) com 1 casa já criada e a opção **"Carregar dados de exemplo"** (ligada por padrão). |
| Dados de exemplo | O serviço `trial-feeder` coloca ~30 dias de histórico (cadastros, depósitos, saques, influenciadores) na moeda e no fuso do país escolhido e mantém um **fluxo ao vivo**: o Kanban mexe sozinho durante o teste. |
| WhatsApp | **Só simulado.** Com `TRIAL_MODE=1` o gateway não carrega a Cloud API nem plugins: a sua instância nunca dispara mensagem de verdade. |
| Conectar a casa real (opcional) | Permitido, com aceite do termo de teste (dados apagados no fim; o vendedor vira operador de dados durante o teste). Ver seção 7. |
| Até 24 h e até 3 h antes da expiração | Um e-mail por janela, com o link para falar com você. O janitor verifica o prazo de hora em hora. |
| Fim de `TRIAL_DAYS` | **Expira**: o login mostra só a tela "seu teste terminou — fale conosco"; chaves de API e alimentador param; nenhum dado novo entra. |
| Fim de `TRIAL_DAYS` + `TRIAL_RETENTION_DAYS` (padrão 7) | **Exclusão definitiva** do tenant (jogadores, eventos, usuários, chaves, conversas). Fica só um registro mínimo do cadastro (e-mail, empresa, datas) para o seu funil de vendas. |
| Virou cliente | Botão "Exportar configuração" (regras de temperatura, modelos, réguas, mapeamento de campos, bônus) para importar na instalação dele. Os dados de jogadores **não** migram. |

## 2. Arquitetura

A mesma stack do produto (`infra/docker-compose.yml`) + o perfil `saas-trial`:

| Serviço | Papel |
|---|---|
| `api`, `web`, `whatsapp-gateway`, `proxy`, `postgres`, `redis` | iguais ao produto; a API liga as rotas de cadastro com `TRIAL_MODE=1` |
| `trial-janitor` | roda ao subir e a cada virada de hora UTC para enviar lembretes, expirar testes e apagar os dados após a carência |
| `trial-feeder` | dados de exemplo e fluxo ao vivo para cada casa de teste |
| `cloudflared` | Cloudflare Tunnel: HTTPS, proteção DDoS e nenhuma porta aberta no servidor |
| `backup` (opcional) | backup diário criptografado no Cloudflare R2 |

As rotas `/api/v1/internal/*` (usadas pelo alimentador) **nunca** saem pela internet: o proxy responde 404 para elas; só a rede interna do Docker as alcança.

## 3. Subir a instância (passo a passo)

1. **Servidor**: um VPS Linux (Ubuntu 24.04) com Docker (`curl -fsSL https://get.docker.com | sh`). Tamanho na seção 6.
2. **Cloudflare**: domínio na Cloudflare → *Zero Trust › Networks › Tunnels › Create tunnel* → copie o **token** → em *Public hostname* aponte `teste.SEUDOMINIO.com` para `http://proxy:80`.
3. **E-mail (obrigatório)**: crie uma conta num serviço de envio (Amazon SES, Brevo, Resend, Mailgun ou Zoho) e configure **SPF, DKIM e DMARC** do domínio (senão o código cai no spam). Anote host, porta, usuário, senha e remetente.
4. **Código**: `git clone` do repositório no servidor.
5. **Instalar**:
   ```bash
   ./infra/install.sh --tunnel TOKEN_DO_TUNEL --host teste.SEUDOMINIO.com --trial
   ```
   Na primeira vez ele cria o `.env`. Preencha `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` e rode o mesmo comando de novo.
6. **Conferir**: abra `https://teste.SEUDOMINIO.com/teste-gratis`, faça um cadastro com o seu e-mail, confirme o código e veja o Kanban se movendo em até 2 minutos.
7. **Backup (recomendado)**: preencha `R2_*` e gere a chave do backup (`docker compose -f infra/docker-compose.yml --env-file .env --profile backup run --rm backup keygen`); rode o instalador de novo.

> Use **um servidor só para o teste grátis**. Nunca misture com a instalação de um cliente nem com a sua demo de vendas.

## 4. Variáveis do teste (`.env`)

| Variável | Padrão | Uso |
|---|---|---|
| `TRIAL_MODE` | 0 | `1` liga cadastro público, limites de teste e WhatsApp só simulado |
| `TRIAL_DAYS` | 2 | duração dos novos testes. Se o `.env` de uma instalação existente definir `TRIAL_DAYS=7`, altere para `2` para adotar o novo prazo. Os testes em andamento conservam a data de expiração gravada. |
| `TRIAL_RETENTION_DAYS` | 7 | dias depois de expirar até apagar tudo |
| `TRIAL_MAX_SIGNUPS_PER_DAY` | 50 | teto de cadastros novos por dia (anti-abuso) |
| `TRIAL_FEEDER_TOKEN` | gerado | segredo entre API e alimentador (rede interna) |
| `TRIAL_SAMPLE_PLAYERS` / `TRIAL_SAMPLE_DAYS` | 150 / 30 | tamanho do histórico de exemplo |
| `TRIAL_LIVE_PLAYERS` / `TRIAL_FEEDER_INTERVAL` | 60 / 60 s | ritmo do fluxo ao vivo |
| `SMTP_*` | — | envio do código e dos lembretes |

Limites por tenant de teste (a API aplica; valores sugeridos): 3 casas, 5 usuários, 20 mil jogadores, 200 mil eventos por dia, exportação de jogadores só dos dados de exemplo.

## 5. Operação do dia a dia

| Tarefa | Como |
|---|---|
| Ver quem se cadastrou | painel do dono da instância (tenant do vendedor) › Testes grátis, ou `docker compose … logs api | grep trial` |
| Estender um teste | painel › Testes grátis › "+7 dias" (registra na auditoria) |
| Apagar já (pedido do interessado / LGPD) | painel › Testes grátis › "Apagar agora" |
| Saúde | `docker compose -f infra/docker-compose.yml --env-file .env ps` e `… logs -f trial-feeder trial-janitor` |
| Atualizar | `git pull && ./infra/install.sh --trial` (migrações rodam sozinhas) |
| Espaço em disco | alerta acima de 80%: `df -h`; os testes expirados liberam espaço no dia da exclusão |
| Backups | diários no R2; restauração testada 1×/mês. Backups seguem a regra de ciclo de vida do R2 (≤30 dias): um tenant apagado some dos backups no máximo 30 dias depois — informe isso no termo do teste |


## 5.1 Central privada do proprietário do produto

O painel do proprietário roda em um hostname separado, por exemplo `https://owner.caiyuan.fun`, com login e navegação próprios. Defina `PRODUCT_OWNER_ADMIN_EMAIL` no `.env` da instalação que hospeda o produto com o e-mail exato da conta CAIYUAN cujo papel é `owner` e `OWNER_CONSOLE_HOST=owner.caiyuan.fun`. Em Cloudflare Tunnel, adicione esse Public Hostname no tunnel existente apontando para `http://proxy:80`. Em instalações HTTPS diretas, Caddy atende o segundo hostname. O servidor valida papel e e-mail em cada chamada; instalações distribuídas mantêm essas variáveis vazias.

O painel registra números comerciais do período e fuso selecionados. Na central do proprietário, em **Testes hospedados**, o proprietário pode estender um teste em 1–60 dias, incluindo uma duração personalizada; a alteração é auditada. Cadastros e testes só ficam disponíveis no modo `hosted_trial` com `TRIAL_VENDOR_TENANT_ID`. A conversão usa apenas testes verificados com janela completa de 30 dias e venda vinculada. País é o país comercial informado no cadastro, nunca localização dos jogadores. A receita aparece por moeda, sem conversão ou soma entre moedas.

Compras não são recebidas automaticamente: o proprietário registra uma referência curta de confirmação, o valor e a moeda; em seguida marca emissão, entrega e instalação. O painel não processa pagamentos e não gera o arquivo `.lic`; siga o processo de licença já existente antes de registrar essas etapas. Não cole comprovantes bancários, dados de cartão, segredos ou credenciais. As tabelas novas são isoladas por tenant com RLS forçada e cada alteração entra na auditoria.

## 6. Tamanho do servidor e custos (estimativa — confira os preços atuais do provedor)

| Testes ativos ao mesmo tempo | VPS sugerido | Faixa de preço (USD/mês) |
|---|---|---|
| até 10 | 2 vCPU · 4 GB RAM · 80 GB SSD | ~6 a 25 |
| até 40 | 4 vCPU · 8 GB RAM · 160 GB SSD | ~12 a 50 |
| até 120 | 8 vCPU · 16 GB RAM · 240 GB SSD | ~25 a 100 |

Cada teste com dados de exemplo ocupa algo como 50–150 MB no Postgres durante a vida dele. Outros custos:

| Item | Custo aproximado |
|---|---|
| Cloudflare Tunnel + DNS + proteção DDoS | gratuito no plano Free |
| Cloudflare R2 (backup) | ~US$ 0,015 por GB/mês (há uma faixa gratuita) |
| E-mail transacional | Amazon SES ~US$ 0,10 por 1.000 e-mails; outros têm plano gratuito pequeno |
| Domínio | ~US$ 10–15/ano |

## 7. Segurança e privacidade

- WhatsApp **só simulado** e plugin de QR **sempre desligado** nesta instância (o instalador força).
- Cada interessado é um tenant isolado (RLS); o painel nunca mostra dados de outro.
- Cadastro: código por e-mail, limite diário, limite por IP, 1 teste por e-mail; recomendado ligar o **Cloudflare Turnstile** ou regras de rate limit da Cloudflare no caminho `/teste-gratis`.
- Conectar a casa real durante o teste: só com aceite do **termo de teste** (o que é coletado, por quanto tempo, exclusão no fim). Recomenda-se um acordo de tratamento de dados simples — revise com advogado.
- Rotas internas bloqueadas no proxy; segredos só no `.env` do servidor (permissão 600).

## 8. O que a API precisa ter (pedido ao B1)

| Item | Detalhe |
|---|---|
| `POST /api/v1/trial/signup` | `{ name, email, company, country, locale, acceptTerms }` → envia código (6 dígitos, hash no banco, 15 min, 5 tentativas). Respeita `TRIAL_MAX_SIGNUPS_PER_DAY`, limite por IP e 1 teste por e-mail. Resposta igual exista ou não o e-mail. |
| `POST /api/v1/trial/verify` | `{ email, code }` → cria tenant + casa (moeda/fuso do país) + usuário owner com troca de senha no primeiro acesso; se "dados de exemplo", cria uma **chave de ingestão dedicada** (nome "dados de exemplo") e marca a casa `sample_data=true`. Inicia sessão. |
| Marca de teste no tenant | `trial_expires_at`, `trial_status` (`active`/`expired`/`deleted`), limites da seção 4. Tenant expirado: login só mostra a tela de fim de teste; ingestão responde 403. |
| `GET /api/v1/internal/trial/brands` | `Authorization: Bearer TRIAL_FEEDER_TOKEN` (comparação em tempo constante). Lista **só** casas de teste ativas com `sample_data=true`: `{ brands: [{ brandId, tenantId, country, currency, timezone, seeded, expiresAt, ingest: { publicKey, secret } }] }`. Contrato exato em `apps/simulator/src/trial-feeder.ts`. |
| `POST /api/v1/internal/trial/brands/:id/seeded` | marca `seeded=true`. |
| `dist/src/scripts/trial-janitor.js` | idempotente: lembretes nas janelas de 24 h e 3 h antes da expiração (uma vez cada), expira no fim de `TRIAL_DAYS` (revoga chaves, para régua), apaga em definitivo depois de `TRIAL_RETENTION_DAYS` (com registro mínimo do lead), escreve resumo no log. Sai com código ≠ 0 se falhar. |
| Painel do vendedor | lista de testes (status, dias restantes, casa real conectada?), "+7 dias", "Apagar agora", exportar leads (CSV). |
| E-mail | módulo SMTP (`SMTP_*`) com modelos nos 4 idiomas: código, lembretes de 24 h e 3 h, fim do teste. |
| WhatsApp no teste | só contas `simulated` para tenants de teste. |
