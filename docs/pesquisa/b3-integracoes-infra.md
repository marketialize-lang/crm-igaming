# B3 — Pesquisa: Infraestrutura (Cloudflare), WhatsApp, Meta CAPI e Influenciadores/Agentes

> Agente B3 · 18/11/2026 · Dados coletados na web nesta data. Valores e regras mudam; revalidar antes de publicar material de venda.

---

## A) Cloudflare — o que existe hoje e quanto custa

| Produto | Situação / limites relevantes | Preço |
|---|---|---|
| **Workers (plano Paid)** | 10 mi requisições/mês e 30 mi ms de CPU incluídos; CPU máx. 5 min por invocação (padrão 30 s); sem cobrança de duração nem de egress | US$ 5/mês por conta; US$ 0,30/mi req extra; US$ 0,02/mi ms CPU extra |
| **Next.js no Workers** | Adaptador OpenNext suporta App Router, RSC, SSR, ISR, Server Actions, Middleware. **Middleware com Node.js ainda não suportado.** A Cloudflare agora recomenda **vinext** para apps Next.js novos; OpenNext fica para manutenção | Incluído no Workers |
| **D1** (SQLite gerenciado) | Paid: **10 GB por banco**, 1 TB por conta; consulta máx. 30 s; banco é **single-threaded**; resultado máx. 50 MB (desde 04/11/2026). Free: 500 MB/banco | Incluído / uso |
| **Hyperdrive** (conecta Workers a Postgres externo) | Free: 100 mil queries/dia; Paid: ilimitado; pooling e cache incluídos; sem cobrança de egress. Não é banco: o Postgres continua fora | Incluído no Paid |
| **Queues** | Disponível no Free desde 04/02/2026 (10 mil operações/dia, retenção 24 h). Paid: 1 mi operações/mês incluídas; ~3 operações por mensagem; retenção até 14 dias | US$ 0,40/mi operações extra |
| **Durable Objects** | Bom para **WebSocket em tempo real** (Kanban): com a Hibernation API, objeto ocioso não paga duração; mensagens recebidas contam 20:1 | 1 mi req + 400 mil GB-s incluídos; US$ 0,15/mi req; US$ 12,50/mi GB-s |
| **Cron Triggers** | Até 15 min de CPU por execução; cobrado como invocação Workers | Uso |
| **R2** | 10 GB grátis; **egress grátis** | US$ 0,015/GB-mês |
| **Containers** | **GA em 13/04/2026**, só no Workers Paid. Cobrança por 10 ms ativo. Tipos de lite (1/16 vCPU, 256 MiB) a standard-4 (4 vCPU, 12 GiB). **Disco efêmero**; reinícios de host em horário irregular (SIGTERM, até 15 min, depois SIGKILL); "a Cloudflare não garante que uma instância rode por um período definido" | Incluído: 25 GiB-h memória, 375 vCPU-min, 200 GB-h disco/mês; depois por segundo |
| **Plano Free (rede)** | DDoS **ilimitado**, WAF com regras gerenciadas gratuitas, SSL universal | Grátis |
| **Tunnel (cloudflared)** | Expõe um servidor sem abrir portas nem IP público; roda como container Docker | Grátis (amplamente documentado) |

### Dá para rodar o sistema inteiro na Cloudflare?

| Peça | 100% Cloudflare? | Observação |
|---|---|---|
| Painel Next.js | Sim, com ressalvas | Via OpenNext/vinext; middleware Node não suportado |
| API | Sim, mas reescrita | NestJS não roda nativo em Workers; teria que virar Hono/Workers |
| Banco | Parcial | D1 é SQLite (10 GB/banco, single-thread) — fraco para milhões de eventos de várias casas. Postgres continua externo (Hyperdrive só conecta) |
| Filas de disparo | Sim | Queues + Cron |
| WebSocket do Kanban | Sim | Durable Objects com hibernação — ótimo encaixe |
| **WhatsApp por QR Code** | **Não recomendado** | Precisa de processo sempre ligado com socket persistente e estado de sessão. Containers têm disco efêmero, reinícios sem aviso e nenhuma garantia de tempo de vida → sessões caindo e reconexões constantes |

### Comparação das 3 arquiteturas

| Critério | (1) 100% Cloudflare | (2) Híbrida: Cloudflare na frente + VPS/Docker | (3) Só VPS |
|---|---|---|---|
| Instalação pelo cliente | Difícil: conta paga, wrangler, D1/Queues/DO/Containers criados um a um, Postgres externo | **Fácil: `docker compose up` + colar token do Tunnel** | Fácil |
| WhatsApp QR | Ruim | **Bom** | Bom |
| Postgres + volume de eventos | Externo de qualquer jeito | **Nativo** | Nativo |
| Segurança (DDoS/WAF, IP oculto) | Excelente | **Excelente (via Tunnel + plano Free)** | Fraca (IP exposto; casas de aposta são alvo frequente de DDoS) |
| Dependência de fornecedor | Alta (código preso ao runtime Workers) | Baixa | Nenhuma |
| Mantém a stack planejada (NestJS, Postgres, Redis/BullMQ) | Não | **Sim** | Sim |
| Custo típico | US$ 5 + uso + Postgres externo | VPS (~US$ 10–40/mês) + Cloudflare Free | VPS |

### Recomendação

- **Produto (o que o cliente instala): Arquitetura 2 — híbrida.**
  - Docker Compose com: Postgres, Redis, API (NestJS), worker de filas, **gateway WhatsApp** (processo sempre ligado), painel Next.js.
  - Serviço `cloudflared` **já incluso no compose**: o cliente cola o token do Tunnel e ganha domínio HTTPS, DDoS ilimitado e WAF gratuito, sem abrir portas.
  - **R2 opcional** para backups automáticos e mídia das mensagens (egress grátis).
  - Código **não fica preso** à Cloudflare: quem quiser pode rodar sem ela.
- **Demo online (nossa): mesma arquitetura 2** num VPS pequeno atrás do Cloudflare Tunnel, com o simulador gerando dados e reset diário. Assim a demo prova o próprio instalador. WhatsApp na demo em **modo simulado** (sem número real).
- Mensagem para o usuário: a Cloudflare entra como **camada de proteção, domínio e armazenamento**, não como servidor único — é o que dá a instalação de 1 comando e o WhatsApp estável.

Fontes:
- https://developers.cloudflare.com/workers/platform/pricing/index.md
- https://developers.cloudflare.com/containers/pricing/
- https://developers.cloudflare.com/changelog/2026-04-13-containers-sandbox-ga
- https://developers.cloudflare.com/containers/faq/
- https://developers.cloudflare.com/d1/platform/limits
- https://developers.cloudflare.com/hyperdrive/platform/pricing/index.md
- https://developers.cloudflare.com/changelog/2026-02-04-queues-free-plan/
- https://developers.cloudflare.com/workers/framework-guides/web-apps/opennext/
- https://costbench.com/software/cdn-edge/cloudflare/free-plan/
- https://dev.to/recca0120/cloudflare-tunnel-in-2026-expose-localhost-without-opening-ports-or-buying-an-ip-32l5

---

## B) WhatsApp multicontas

### API oficial (WhatsApp Business Platform / Cloud API)
- **Cobrança por mensagem entregue desde 01/07/2025** (modelo por conversa foi descontinuado). Preço depende da **categoria** (marketing, utilidade, autenticação, serviço) e do **país do destinatário**. Mensagens do usuário são grátis.
- **Janela grátis de 7 dias (FEP)** quando o usuário chega por **anúncio Click-to-WhatsApp**: marketing, utilidade, autenticação e serviço grátis nesse período.
- **1.000 mensagens de serviço grátis por número/mês**; desde **01/10/2026** o excedente é cobrado e utilidade dentro da janela de 24 h deixou de ser grátis.
- Brasil passou a ser cobrado em BRL (migração obrigatória até 30/06/2027); Índia em INR até 31/12/2026. Preços só mudam no 1º dia de cada trimestre.
- **Limites de envio (desde 07/10/2025) são por portfólio de negócio**, compartilhados por todos os números: começa em 250/dia → 2.000 → 10.000 → 100.000 → ilimitado; subidas em até 6 h; critério: qualidade média/alta e uso de ≥ metade do limite nos últimos 7 dias. O estado "flagged" foi removido.
- **Apostas**: "permitido com condições" — **aprovação por escrito da Meta e só em países limitados**; fora desses países não pode, mesmo se for legal localmente.

### Conexão por QR Code (bibliotecas não oficiais)
- **Baileys (WhiskeySockets)**: v7.0.0-rc10 chamada de "release candidate final", maior release do fork; correções de vazamento de memória, ambiente de testes ponta a ponta (Bartender), branch `develop`, SECURITY.md; plano de patches semanais após a v7. Licença: verificar no repositório (não constou na página consultada).
- **Evolution API**: API REST open-source (Node 20, TypeScript) que oferece **Baileys e Cloud API** num só lugar; mantida pela Evolution Foundation. **Licença Apache 2.0 com condições extras de marca: preservar logo/copyright e notificar uso**; "Evolution" é marca registrada. ⚠️ **Conflita com produto white-label vendido como código** — precisa de análise da LICENSE/TRADEMARKS ou contato (suporte@evofoundation.com.br) antes de embutir.
- **WPPConnect / whatsapp-web.js**: não verificados nesta rodada (whatsapp-web.js depende de navegador headless, mais pesado).
- Todas as conexões por QR violam os termos do WhatsApp; o risco de banimento é do operador. Não pesquisamos nem propomos formas de evitar banimento.

**Recomendação técnica**: gateway próprio (módulo do nosso código) com **duas implementações atrás da mesma interface**: `CloudApiProvider` (oficial) e `WebSessionProvider` (Baileys, licença a confirmar). Sessões salvas no Postgres (criptografadas) para sobreviver a reinícios.

Fontes:
- https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing
- https://developers.facebook.com/documentation/business-messaging/whatsapp/upcoming-messaging-limits-changes/
- https://respond.io/help/whatsapp/check-whatsapp-business-eligibility-and-policy-rules
- https://raw.githubusercontent.com/evolution-foundation/evolution-api/main/README.md
- https://newreleases.io/project/github/WhiskeySockets/Baileys/release/v7.0.0-rc10

---

## C) Meta Conversions API

- **Deduplicação**: recomendada por `event_id` + `event_name` iguais no Pixel (navegador) e na CAPI (servidor); janela de **48 h**; alternativa por `fbp`/`external_id` (mais fraca). Só é necessária se a mesma conversão for enviada pelos dois caminhos.
- No nosso caso o depósito acontece na plataforma da casa → o CRM envia pelo servidor. **O contrato de eventos deve aceitar `event_id`** vindo da casa, para deduplicar caso a casa também dispare o Pixel no navegador.
- Enviar `Purchase` com `value` e `currency` (moeda da casa), dados de usuário com hash (celular, e-mail), `fbp`/`fbc`, `client_ip_address`, `client_user_agent`, `external_id` (ID do jogador).
- **Anúncios de apostas**: proibidos por padrão; exceção só com **permissão por escrito, por anunciante e por mercado**, com público com trava de idade e mensagem de jogo responsável; permissão revogável a qualquer momento. Posts orgânicos com oferta de depósito, código de bônus ou link de cadastro caem na categoria proibida/restrita.

Fontes:
- https://developers.facebook.com/docs/marketing-api/conversions-api/deduplicate-pixel-and-server-events
- https://track360.io/blog/meta-tiktok-gambling-ad-policy-compliance-operator-guide-2026

---

## D) Influenciadores, afiliados e agentes

### Modelos de pagamento (mercado brasileiro, referência 2026)
- **CPA**: valor fixo por FTD — faixa típica **R$ 80 a R$ 250**.
- **RevShare**: **20% a 40% do NGR** dos jogadores indicados, recorrente.
- **Híbrido**: CPA + 10–20% de NGR (ex.: R$ 100 + 15%).
- **Sub-afiliado**: 5% a 10% da comissão do afiliado recrutado.
- **Baseline** (termo de mercado): critério mínimo para o CPA valer — ex.: 1º depósito ≥ X e/ou volume apostado ≥ Y dentro de N dias. A fonte consultada não detalha; é prática comum de programas de afiliados.

### Sistema de agentes asiático (代理)
- Hierarquia de **até 7 níveis** de subagentes, em vários países.
- Comissão por nível baseada em **GGR ou turnover (volume apostado)**, configurável **por jogo**.
- Permissões personalizadas por nível e relatórios em tempo real.

### Fraudes comuns
- Auto-indicação (contas falsas para gerar FTD), cookie stuffing, tráfego incentivado não declarado, abuso de bônus (deposita e saca logo), compra de anúncios com o nome da marca.
- Sinais: vários cadastros no mesmo dispositivo, depósito mínimo seguido de saque imediato, tráfego em horários atípicos.

### O que um painel de influenciadores precisa ter
- Rastreio **S2S/postback** sem depender de cookie; links e códigos por influenciador.
- **Portal do influenciador** com links, materiais, relatórios e pagamentos.
- Relatórios em tempo real; gestão de comissão CPA/RevShare/híbrido/sub-afiliado.
- Fluxo de cadastro → aprovação → onboarding; **tiers** (níveis) com condições diferentes.
- Pagamentos registrados/automatizados; **detecção de fraude integrada**.

Fontes:
- https://track360.io/pt-br/blog/afiliado-casa-de-aposta-2026
- https://iqsoftllc.com/solution/agent-system

---

## E) Novas funcionalidades sugeridas pelo B3

1. **Regras de qualificação de CPA (baseline)** por influenciador: depósito mínimo, volume apostado, prazo; **período de carência** antes de aprovar a comissão; **saldo negativo acumulado** (negative carryover) no RevShare.
2. **Fila de aprovação de comissões** com selo de fraude ao lado de cada influenciador e exportação do lote de pagamento.
3. **Sub-influenciadores / rede de agentes** (opcional por casa): N níveis, comissão por NGR, GGR ou turnover, configurável por tipo de jogo.
4. **Postback S2S de saída** para influenciadores/redes que usam rastreadores próprios.
5. **Calculadora de custo do disparo** (API oficial): estimativa por país e categoria antes de enviar.
6. **Medidor de limite e qualidade do portfólio** do WhatsApp oficial (250 / 2K / 10K / 100K / ilimitado) no painel de saúde dos números.
7. **Integração com anúncios Click-to-WhatsApp**: jogador que chega pelo anúncio entra no CRM com origem marcada e a régua aproveita a **janela grátis de 7 dias**.
8. **Monitor de qualidade do Pixel**: eventos enviados, erros, deduplicação e eventos personalizados extras (`FTD`, `SegundoDeposito`) para otimizar campanhas por jogador que volta.
9. **Instalador com Cloudflare Tunnel embutido** (colar token → domínio HTTPS protegido) e **backup automático diário no R2**.
10. **Campo informativo por casa**: países com licença e se tem permissão da Meta para anúncios/WhatsApp — sem bloquear nada, só exibido como lembrete nas telas de campanha.
