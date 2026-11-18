# A1 — Avaliação de Segurança, Privacidade, Risco Legal e Abuso

> Agente A1 (avaliador) · 18/11/2026 · Base: plano v4 + relatórios B1, B2, B3
> Vereditos: **APROVAR** · **AJUSTE** (aprovar com ajuste obrigatório) · **CORTAR**
> Regra geral aplicada: nada que burle bloqueio governamental, KYC/AML ou banimento de WhatsApp/Meta; nada que pressione jogador vulnerável. Jogo responsável entra como recurso de valor e **ligado por padrão**.

---

## 1. Vereditos por funcionalidade

### 1.1 Plano v4

| Funcionalidade | Veredito | Motivo / ajuste |
|---|---|---|
| Chaves de API geradas pelo cliente + webhook | **AJUSTE** | Só com os requisitos da seção 2 (hash da chave, escopos, HMAC, anti-replay). |
| Mapeamento visual de campos | APROVAR | Sem risco; validar tipos para evitar injeção em campos livres. |
| Busca automática na API da casa (pull) | **AJUSTE** | Credenciais da casa criptografadas; bloquear URLs internas (SSRF: 127.0.0.1, 169.254.x, rede privada) nas chamadas de saída. |
| Script de rastreio no site da casa | **AJUSTE** | Respeitar o consentimento de cookies do site; não fazer fingerprinting próprio; coletar só UTM, `fbclid/fbp/fbc`, `ref_id`. |
| Kanban por temperatura | APROVAR | — |
| Arrastar card dispara régua | **AJUSTE** | Confirmação explícita antes de disparar (como o B2 sugeriu) e registro no log. |
| Métricas de tempo / ritmo pessoal / "jogador atrasado" | **AJUSTE** | Lembrete de "atrasado" nunca para quem tem trava de risco; respeitar horário de silêncio. |
| Ficha do jogador | APROVAR | Com mascaramento por papel. |
| Catálogo de bônus | APROVAR | O crédito continua na casa (CRM não mexe em saldo). |
| WhatsApp — API oficial | APROVAR | Caminho recomendado; avisar que apostas exige aprovação escrita da Meta por país. |
| WhatsApp — QR Code (sessão web) | **AJUSTE** | **Desligado por padrão**; ativação exige aceite registrado do aviso de risco (termos do WhatsApp); só envia para jogadores com opt-in; limite global por destinatário. Ver também licenças (seção 2.12). |
| "Distribuição dos envios entre as contas" | **AJUSTE** | Pode distribuir por **capacidade e atendente**, mas **CORTAR** qualquer lógica de "trocar automaticamente de número quando um cair/for banido", rodízio para fugir de limite por número ou "aquecimento" de chip. Teto de mensagens por **pessoa** (não por número). |
| Painel de saúde dos números | APROVAR | Informativo (conectado/caiu/qualidade). |
| Templates com variáveis e mídia | **AJUSTE** | Bloquear/avisar textos com "lucro fácil", "recupere o que perdeu", "investimento"; rodapé opcional de jogo responsável por casa. |
| Link rastreável | **AJUSTE** | Token opaco no link (nunca celular ou nome na URL). |
| Caixa de entrada multiatendente | APROVAR | Com mascaramento do celular para atendente. |
| Opt-out automático | **AJUSTE** | Palavras de saída em pt/en/es/zh/hi/tl ("SAIR", "STOP", "退订"…) e opt-out vale para **todas as casas do mesmo dono**. |
| Régua: depósito iniciado e não pago | **AJUSTE** | Máximo **1** mensagem por tentativa, tom de suporte ("precisa de ajuda?"), nunca para quem tem trava de risco ou opt-out; sem bônus atrelado. |
| Régua: cadastro sem depósito, 2º depósito, Morno/Frio/Congelado | **AJUSTE** | Limite de frequência por pessoa/semana; supressão automática de autoexcluídos, menores, opt-out e trava de risco. |
| Régua: saque pago | APROVAR | Mensagem de serviço, aumenta confiança. |
| Horário inteligente | **AJUSTE** | Nunca dentro do horário de silêncio (padrão 22h–8h no fuso do jogador), mesmo que ele "costume depositar de madrugada" — madrugada é sinal de risco, não oportunidade. |
| Mensagem por perfil de jogo | APROVAR | — |
| Pixel da Meta / Conversions API | **AJUSTE** | Hash SHA-256 normalizado (celular E.164, e-mail minúsculo); só enviar se houver base de consentimento registrada; nunca enviar menores/autoexcluídos; aceitar `event_id` para deduplicar. |
| Ranking de campanhas, gerador de links | APROVAR | — |
| Influenciadores (vínculo por `ref_id`, painel, ranking, ROI) | APROVAR | — |
| Comissão (fixa, CPA, RevShare, híbrido) | APROVAR | Ver regras de qualificação (B1/B3) — reduzem fraude. |
| Portal do influenciador | **AJUSTE** | Só números agregados e jogadores pseudonimizados (ID curto, sem nome nem celular); login próprio com 2FA. |
| Multimarca, clonar casa | **AJUSTE** | Clonar copia configurações e textos, **nunca** jogadores nem segredos (tokens de WhatsApp/Meta/API). |
| Visão consolidada do dono | APROVAR | Respeitando papéis. |
| Multimoeda | APROVAR | — |
| Celular mascarado para atendentes | APROVAR | Prioritário. |
| Exportação com 1 clique | **AJUSTE** | Só papéis autorizados (Admin por padrão), arquivo com marca d'água de quem exportou, log, alerta ao dono, limite de linhas/dia configurável. |
| Antifraude (multicontas, abuso de bônus, fraude de influenciador) | **AJUSTE** | Documento e aparelho só como **hash com sal da instalação** (HMAC); o CRM alerta, a decisão é da casa. |
| Dashboard | APROVAR | — |
| Relatório diário por WhatsApp para o dono | **AJUSTE** | Só números agregados, sem dados de jogador. |
| Jogo responsável (autoexclusão, consentimento, apagar dados) | APROVAR | **Ligado por padrão e não desligável por atendente.** |
| Campo de licença/países por casa | **AJUSTE** | Além de informativo, oferecer opção (do operador) de **suprimir disparos para códigos de país marcados** como sem licença — ferramenta de compliance, não limite do produto. |
| Chave de licença offline + contrato por marca | APROVAR | — |

### 1.2 Novas do B1

| # | Funcionalidade | Veredito | Motivo / ajuste |
|---|---|---|---|
| 1 | Painel do 2º depósito | APROVAR | Métrica; sem risco. |
| 2 | Biblioteca de réguas prontas | **AJUSTE** | Réguas prontas já vêm com supressões, limite de frequência e horário de silêncio ativos. |
| 3 | Score de risco de saída | APROVAR | Uso para contato/serviço; não usar "saque do saldo total" como gatilho de oferta imediata. |
| 4 | Reclamação aberta pausa a régua | APROVAR | Reduz denúncia e reclamação pública. |
| 5 | Monitor de pagamentos | APROVAR | — |
| 6 | Recusado × abandonado | **AJUSTE** | Mensagem de "método alternativo" só informativa; nunca sugerir meios para contornar recusa de banco/bloqueio de pagamento (ex.: carteiras desligadas por ordem do banco central, cartões de categoria bloqueada). |
| 7 | SLA de saque | APROVAR | Pró-jogador. |
| 8 | Chargeback | APROVAR | Bloqueia ofertas para o jogador. |
| 9 | Termômetro de custo de bônus | APROVAR | — |
| 10 | Fila de revisão de saque | **AJUSTE** | Só alerta e justificativa; nunca retenção automática de saque pelo CRM; registrar quem decidiu. |
| 11 | Etiqueta "caçador de bônus" | APROVAR | Interna. |
| 12 | Placar do influenciador + boas-vindas por influenciador | **AJUSTE** | Boas-vindas não pode repetir promessa de ganho do conteúdo do influenciador (regras de publicidade). |
| 13 | Motor de comissão (NGR, carryover) | APROVAR | — |
| 14 | FTD qualificado, carência, estorno | APROVAR | Reduz fraude de CPA. |
| 15 | Atribuição link + cupom + "como nos conheceu" | APROVAR | Reatribuição manual com log. |
| 16 | Hierarquia de influenciadores | **AJUSTE** | Comissão só sobre jogo real (NGR/GGR), **nunca por recrutar** subinfluenciadores (evita estrutura de pirâmide); nº de níveis configurável. |
| 17 | Concentração de receita + baleia esfriando | **AJUSTE** | Alerta vira contato de serviço; se a baleia tem trava de risco, o alerta vai para o responsável de jogo responsável, não para o comercial. |
| 18 | Carteira do gerente VIP + SLA | APROVAR | — |
| 19 | Grupo de controle | APROVAR | — |
| 20 | Unificação de dados | APROVAR | — |
| 21 | Identidade entre casas | **AJUSTE** | Só entre casas do **mesmo dono** (mesmo tenant), por hash; **desligado por padrão**; usado para limitar mensagens/bônus e propagar opt-out e autoexclusão — não para cruzar perfis entre donos. |
| 22 | Trava de risco | APROVAR | **Ligada por padrão.** Prioridade sobre qualquer régua. |

### 1.3 Novas do B2

| # | Funcionalidade | Veredito | Motivo / ajuste |
|---|---|---|---|
| 1 | Receita em risco | APROVAR | — |
| 2 | Fila do dia | **AJUSTE** | Excluir jogadores com trava de risco da lista comercial; mostrá-los numa lista separada de cuidado. |
| 3 | Raio-X de sinais de esfriamento | APROVAR | — |
| 4 | Detector de conflito de campanha | APROVAR | Também protege jogadores e números. |
| 5 | Pausar tudo + versões da régua | APROVAR | Funciona como "botão de emergência" de segurança. |
| 6 | Campanha → dinheiro | APROVAR | — |
| 7 | Modo métricas chinesas | APROVAR | — |
| 8 | Extrato do influenciador | APROVAR | PDF sem dados pessoais de jogador. |
| 9 | Índice de dependência de bônus | APROVAR | — |
| 10 | Cohort por casa/influenciador | APROVAR | — |
| 11 | Busca global (Ctrl+K) | **AJUSTE** | Respeitar escopo do papel (atendente não acha jogador de outro atendente se a casa restringir); busca por celular registra log. |
| 12 | Ações em massa no Kanban | **AJUSTE** | Disparo em massa exige confirmação com contagem e prévia; papel com permissão de envio em massa. |
| 13 | Tempo na coluna | APROVAR | — |
| 14 | Linha do tempo animada | APROVAR | — |
| 15 | Alertas de comportamento de risco | APROVAR | Deve **pausar ofertas** automaticamente (não só alertar). |
| — | Lista de IPs permitidos para login, log de operações | APROVAR | Esperado pelo público chinês; entra na Fase 1. |

### 1.4 Novas do B3

| # | Funcionalidade | Veredito | Motivo / ajuste |
|---|---|---|---|
| 1 | Regras de qualificação de CPA (baseline) | APROVAR | — |
| 2 | Fila de aprovação de comissões | APROVAR | — |
| 3 | Rede de agentes N níveis | **AJUSTE** | Mesmo ajuste do B1 #16 (sem comissão por recrutamento). |
| 4 | Postback S2S de saída | **AJUSTE** | Só IDs e valores, sem dados pessoais; assinado com HMAC; URL de destino validada (anti-SSRF). |
| 5 | Calculadora de custo do disparo | APROVAR | — |
| 6 | Medidor de limite/qualidade (API oficial) | APROVAR | Informativo; não sugerir como "furar" o limite. |
| 7 | Click-to-WhatsApp + janela grátis de 7 dias | APROVAR | Fluxo oficial da Meta. |
| 8 | Monitor de qualidade do Pixel + eventos extras | APROVAR | — |
| 9 | Instalador com Tunnel + backup no R2 | **AJUSTE** | Backup **criptografado antes do envio** (chave fica no servidor do cliente). |
| 10 | Campo de licença e permissão Meta por casa | APROVAR | Ver ajuste do v4 (supressão opcional por país). |
| — | **Embutir a Evolution API** | **CORTAR** | Licença Apache 2.0 com condições extras: uso comercial como backend pode exigir licença comercial do produtor, obrigação de avisar o uso no sistema e de manter logo/copyright na interface — incompatível com white-label vendido como código. |

### 1.5 Itens a cortar de vez (para qualquer agente que proponha)
- Troca automática de número após banimento, rodízio de números para fugir de limite, "aquecimento" de chips, spintax/variação de texto para driblar filtro de spam.
- Domínios espelho / aviso de "novo endereço" quando o site da casa for bloqueado por ordem judicial ou de órgão regulador.
- Sugestão de meios de pagamento para contornar bloqueio bancário/regulatório.
- Ofertas disparadas por perda grande, por "saldo zerado" ou por depósitos em sequência.
- Qualquer ajuda para pular KYC, verificação de idade ou autoexclusão.

---

## 2. Requisitos de segurança obrigatórios — Fase 1

### 2.1 Chaves de API (integração da casa)
- Formato: prefixo legível + segredo aleatório de ≥ 32 bytes (`ggc_live_<id>_<segredo>`); o prefixo identifica a chave nos logs.
- Mostrar o segredo **uma única vez**; guardar só o **hash** (argon2id ou HMAC-SHA-256 com pepper do servidor); nunca o segredo em texto.
- **Escopos**: `events:write`, `players:read`, `bonus:read`, `export:read`… mínimo necessário por chave; chave sempre presa a **uma casa** (tenant).
- Rotação sem queda: até 2 chaves ativas por integração, expiração opcional, revogação imediata, "último uso" (data, IP).
- Lista de IPs permitidos opcional por chave.
- Comparação em tempo constante.

### 2.2 Webhook de entrada (eventos da casa)
- Assinatura **HMAC-SHA-256** sobre `timestamp + "." + corpo bruto`, cabeçalhos `X-Signature` e `X-Timestamp`.
- **Anti-replay**: rejeitar timestamp fora de ±5 min; `event_id` obrigatório e único por casa (tabela de idempotência, retenção ≥ 7 dias) — o mesmo evento nunca é processado duas vezes.
- Limite de tamanho do corpo (ex.: 256 KB), validação de esquema estrita (rejeitar campos desconhecidos em áreas sensíveis), resposta 2xx rápida e processamento na fila.
- Webhooks de **saída** (postback, CAPI): assinados; destino validado contra SSRF (bloquear IPs privados/link-local/metadata); timeout e retentativas com backoff.

### 2.3 Isolamento entre casas (multi-tenant)
- Hierarquia: **Organização (dono)** → **Casa (marca)** → dados. Toda tabela de dados tem `org_id` e `casa_id` com índice.
- **Row-Level Security do Postgres** como segunda barreira (política por `org_id` definido na sessão de cada requisição) além do filtro na aplicação.
- Testes automatizados de isolamento: usuário da casa A nunca lê/escreve dado da casa B (A2 deve incluir no QA).
- Chaves de criptografia e segredos por organização.
- IDs públicos não sequenciais (UUIDv7/ULID) para evitar enumeração.

### 2.4 Papéis e permissões (RBAC)
- Papéis base: Admin da organização, Gerente, Atendente, Gestor de influenciadores, Influenciador (portal), Analista/Somente leitura, Responsável por jogo responsável.
- Permissões granulares e atribuíveis por casa (`players.view_phone_full`, `export.run`, `campaign.send_bulk`, `whatsapp.connect`, `apikeys.manage`, `settings.security`…).
- Princípio do menor privilégio: Atendente sem exportação, sem celular completo, sem chaves.
- Ações sensíveis exigem **reautenticação/2FA** no momento (exportar, gerar chave, conectar WhatsApp, mudar permissões).

### 2.5 Mascaramento de celular e dados pessoais
- Celular armazenado em **E.164**, criptografado em coluna (AES-256-GCM via envelope) + **hash HMAC** separado para busca e deduplicação.
- Exibição mascarada por padrão (`+55 11 9•••• •432`); revelar exige permissão e gera log.
- O envio de WhatsApp acontece pelo servidor: o atendente conversa sem ver o número.
- Documento e device_id: **somente hash** (HMAC com sal da instalação), nunca o valor bruto.

### 2.6 Criptografia de segredos
- Tokens do WhatsApp (Cloud API), sessões QR, token da Meta CAPI, credenciais da API da casa, token do Tunnel: **criptografia em envelope** — chave mestra fora do banco (variável de ambiente/arquivo de segredo do Docker; opcional KMS), chave de dados por organização.
- Segredos nunca em log, nunca devolvidos pela API depois de salvos (só "••••1234").
- TLS em todo tráfego externo (Tunnel) e senhas do Postgres/Redis geradas no instalador.

### 2.7 Rate limit e proteção contra abuso
- Por chave de API, por IP e por usuário (login, webhook, exportação, busca).
- Login: bloqueio progressivo após falhas, CAPTCHA opcional, alerta de login de IP/país novo.
- Limites de envio de mensagem por destinatário/dia **somando todas as casas** (configurável, com teto padrão conservador).

### 2.8 Log de auditoria
- Registro **imutável (append-only)** de: login/logout/falhas, mudança de permissões, criação/revogação de chaves, conexão/desconexão de WhatsApp, exportações (quem, quantas linhas, filtros), revelação de celular, disparos em massa, alterações de régua, pausar tudo, mudança de comissão/pagamento, exclusão de dados.
- Campos: quem, quando, IP, user-agent, casa, ação, alvo, antes/depois (sem dados sensíveis em claro).
- Retenção configurável (padrão ≥ 1 ano); tela de consulta para Admin; exportável.

### 2.9 Autenticação e 2FA
- Senha com argon2id, mínimo de força, verificação contra senhas vazadas (lista local).
- **2FA TOTP obrigatório** para Admin, Gerente e Gestor de influenciadores; opcional para os demais; códigos de recuperação.
- Sessões com cookie `HttpOnly`/`Secure`/`SameSite`, expiração por inatividade, lista de sessões ativas com revogação.
- **Lista de IPs permitidos para login** por organização (esperado pelo público chinês).
- Proteção CSRF, cabeçalhos de segurança (CSP, HSTS), validação de entrada em toda a API.

### 2.10 LGPD / GDPR e dados do jogador
- Base legal e consentimento por canal (WhatsApp, e-mail, Meta) registrados com data e origem.
- Exportar dados de um jogador (JSON/PDF) e **apagar/anonimizar** (mantendo agregados financeiros sem identificação), com log.
- Retenção configurável por casa; minimização (não coletar o que não usa).
- Autoexclusão e menores de 18: supressão total de mensagens e de envio à Meta; flag propaga para todas as casas do mesmo dono (se identidade entre casas ligada).
- Documento modelo de "papel de cada parte": o **operador é o controlador**; o vendedor do código não acessa dados.

### 2.11 Backups
- Backup diário automático do Postgres, **criptografado** antes de sair do servidor; destino local + R2 opcional; retenção (7 diários, 4 semanais, 3 mensais).
- Teste de restauração documentado (A2 executa na Fase 1).
- Segredos fora do backup do banco (ou cifrados com chave separada).

### 2.12 Licenciamento do código (dependências)
- **Evolution API**: Apache 2.0 com condições adicionais (licença comercial em certos usos, aviso obrigatório de uso, logo/copyright na interface) → **não embutir**.
- **Baileys (WhiskeySockets)**: licença **MIT** — ok em si, **mas depende de `libsignal` (libsignal-node), licenciada em GPL-3.0** (copyleft forte). Distribuir o produto com essa dependência pode obrigar a licenciar o conjunto (ou ao menos o módulo combinado) sob GPL-3.0 e dar ao cliente o direito de redistribuir — conflita com o contrato de licença por marca.
  - Mitigação: isolar a conexão por QR num **serviço separado** (container próprio, comunicação só por HTTP/fila), tratado como componente independente com licença própria compatível com GPL, **ou** entregar o modo QR como **plugin opcional** que o próprio cliente instala; o núcleo do CRM fica sem dependências GPL. **Revisão jurídica obrigatória** antes da primeira venda.
- Gerar inventário de licenças (SBOM) em todo build e bloquear dependências GPL/AGPL/SSPL no núcleo via CI.
- Fontes (Bebas Neue, Anton, Inter, Noto Sans SC): todas OFL — ok para embutir.

### 2.13 Outros obrigatórios da Fase 1
- Dependências com verificação automática de vulnerabilidades no CI; imagens Docker mínimas, não-root.
- Variáveis de ambiente validadas na inicialização; modo demo isolado (sem envios reais, dados fictícios).
- Simulador nunca gera números de telefone reais (usar faixas reservadas/fictícias).

---

## 3. Os 5 maiores riscos do produto

| # | Risco | Mitigação |
|---|---|---|
| 1 | **Exposição legal do vendedor e dos influenciadores** em mercados onde a aposta online está proibida (Brasil: MP 1.394/2026; Índia: Online Gaming Act 2025, com alcance a offshore) e responsabilidade solidária de divulgadores. | Vender como software genérico licenciado ao operador; contrato com declaração do cliente de que opera só onde tem licença e isenção do vendedor; não fazer marketing do produto voltado a mercados proibidos; não operar/hospedar a instância de clientes; campo de licença + supressão opcional por país; **parecer jurídico antes da primeira venda**. |
| 2 | **Vazamento de dados de jogadores** (celular, depósitos) — entre casas, por atendente ou por invasão; base de apostas é alvo valioso. | RLS + filtro de tenant, criptografia de colunas, mascaramento, exportação controlada com marca d'água, 2FA, IP allowlist, auditoria, backups cifrados, Tunnel (sem porta aberta), pentest antes da v1. |
| 3 | **Banimento de números de WhatsApp e contas de anúncio** (QR viola termos; apostas exige aprovação escrita da Meta). | API oficial como padrão; QR desligado por padrão com aceite de risco; opt-in obrigatório, teto por pessoa, opt-out multilíngue, horário de silêncio; sem nenhum recurso de evasão de banimento; avisos de política nas telas. |
| 4 | **Dano a jogadores vulneráveis** e reputacional/regulatório (réguas agressivas, VIP em risco). | Trava de risco e supressão de autoexcluídos/menores **ligadas por padrão** e com prioridade sobre réguas; limite de frequência; bloqueio de textos proibidos; papel de "Responsável por jogo responsável"; relatórios de risco. |
| 5 | **Licenças e propriedade intelectual** (GPL do `libsignal` via Baileys, condições da Evolution API) e **pirataria** do código vendido. | Núcleo sem GPL (SBOM + bloqueio no CI); modo QR isolado ou plugin do cliente; não usar Evolution API; contrato por marca + chave de licença offline + marca d'água no código; revisão jurídica. |

Fontes desta avaliação (além dos relatórios B1–B3):
- [awesome.ecosyste.ms — WhiskeySockets/Baileys (licença MIT)](https://awesome.ecosyste.ms/projects/github.com%2FWhiskeySockets%2FBaileys)
- [depscope.dev — libsignal (GPL-3.0)](https://depscope.dev/pkg/npm/libsignal)
- [GitHub issue — Baileys depende de libsignal via git](https://github.com/WhiskeySockets/Baileys/issues/2319)
- [LICENSE da Evolution API (cópia de fork)](https://backiee.wasmer.app/https_github_com/roberto0arruda/evolution-api/blob/develop/LICENSE) — confirmar no repositório oficial antes de decidir
