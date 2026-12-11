# Backlog — coisas a implementar

Registro de achados ainda não concluídos. Rafael define prioridades; Codex e Claude podem registrar itens e detalhar tarefas em `TAREFAS.md`, conforme o trabalho autorizado no momento.

Formato: `- [ ] (gravidade) o que é · onde · por que importa · origem`

## Aberto

- [x] (média/segurança) Removido o suporte legado a `--tunnel TOKEN`, que expunha o segredo em histórico e lista de processos. Os exemplos, roteiros e os vídeos existentes de instalação e instalação em nuvem foram corrigidos nos quatro idiomas; o instalador pede o token sem eco. Regressão confirma que argumentos são recusados sem eco do valor · `infra/install.sh`, `apps/api/test/install-script.test.ts`, `scripts/tutorials/**`, `apps/web/public/tutorials/{installation,install-cloud}/**`, `site/**` · T76, 11/12/2026
- [x] (alta/instalação) Corrigidos builds Docker limpos: os Dockerfiles não copiavam `patches/`, apesar de o workspace e o lockfile exigirem esses arquivos no `pnpm install`. Instalações com cache quente mascaravam a falha; a build local sem cache reproduziu o erro ENOENT. Todos os Dockerfiles agora copiam os patches, e a CI constrói as imagens do Compose · `infra/docker/*.Dockerfile`, `.github/workflows/ci.yml` · T76, 11/12/2026
- [x] (baixa) Atualizar GitHub Actions com suporte explícito a Node.js 24 e SHAs imutáveis: checkout v7.0.1, setup-node v7.2.0 e pnpm/action-setup v6.1.1; CI #455 havia avisado que actions v4 executavam com Node.js 24 · `.github/workflows/ci.yml` · validar compatibilidade na CI após esta alteração · T76, 11/12/2026
- [ ] (média) Planejar a substituição de dependências sem suporte/manutenção ou com versões antigas: ESLint 9.39.5, Recharts 2.15.4, `cron-parser` 4.9.0, `lodash.isequal` 4.5.0 e `node-abort-controller` 3.1.1. Verificar cadeias e guias antes de atualizar, sem trocar majors às cegas · `apps/web/package.json`, lockfile e dependências transitivas · audit sem advisory ativo; acompanhar suporte e compatibilidade · T76, 11/12/2026

- [ ] (alta) Resolver a divergência de oferta dos agentes de IA: a página atual anuncia 9 agentes e supervisor, `docs/venda/precos-e-pacotes.md` era 8 agentes, e a integração do agente de Gamificação continua pendente; inventariar cada agente entregue e alinhar página, VSL, contrato e materiais antes de novas vendas · `site/index.html`, `docs/venda/`, `apps/api/src/ai/ai-workflows.ts` · evitar alegar como entregue uma função ainda não integrada · auditoria do pacote de workflow CAIYUAN, 10/12/2026

- [ ] (decisão jurídica) Revisar com advogado a política de publicidade da licença de CRM em mercados de apostas, inclusive Brasil; não tratar a MP 1.394/2026 como parecer sobre a venda do CRM nem afirmar que o site tem bloqueio geográfico · `site/`, `docs/venda/CONTRATO-LICENCA.md` · alcance jurídico da promoção do software e implementação de restrição por país não foram confirmados · auditoria do pacote de workflow CAIYUAN, 10/12/2026

- [x] (média) Falha histórica da suíte em `fase2.test.ts`: reforçada a regressão para garantir que o bônus seja persistido na jornada e na oferta; o caso passa na suíte completa de 557 testes · `apps/api/test/fase2.test.ts` · T76, 11/12/2026

- [ ] (baixa) Adicionar regressões diretas de concorrência para listas Finance, Games overview e seleção NBA; o teste atual cobre `recommendFor`, embora os demais caminhos também tenham sido serializados para compartilhar uma única conexão pg · `apps/api/src/finance/finance.service.ts`, `apps/api/src/games/games.service.ts`, `apps/api/src/next-best-action/next-best-action.service.ts` e testes correspondentes · lacuna de cobertura, sem defeito reproduzido na revisão T76
- [ ] (média) Definir a semântica de data da visão gerencial da fila quando gerente e atendentes usam fusos diferentes: o dia padrão é calculado no fuso do gerente, mas `queue_items.day` é gerado no fuso de cada atendente; perto da virada, o mesmo `day` pode não corresponder ao “hoje” da fila do atendente · `apps/api/src/money/daily-queue.service.ts` · explicitar o fuso e decidir entre data do gerente ou dia local por atendente, com regressão São Paulo/Nova York · auditoria T76, CI #450 em 11/12/2026

- [x] (alta) Backup R2 usava o papel sujeito a FORCE RLS e podia falhar ou omitir linhas; criado papel `crm_backup` separado, com bypass RLS somente para dump e privilégios SELECT, sem credenciais do superusuário no contêiner · `infra/backup/backup.sh`, `infra/postgres/init/02-backup-role.sh`, `infra/docker-compose.yml` · helper validado em Postgres temporário com dump/restore list e testes de propagação de erro · T76
- [x] (alta) Advisories de produção e desenvolvimento corrigidos: `glob@14.0.6` + `minimatch@11.0.12` no ExcelJS, patches de compatibilidade para `archiver-utils@2.1.0` e `3.0.4`, `cross-spawn@7.1.2` para ESLint e override de `minimatch` no TypeScript-ESLint · `pnpm-workspace.yaml`, `patches/`, `pnpm-lock.yaml` · audit completo e de produção sem vulnerabilidades conhecidas; testes XLSX 6/6, smoke de `file.expand` e CI #460 no commit `d7a37e0` passaram · T76
- [x] (média) Consultas Drizzle paralelas na mesma transação enfileiravam chamadas em um único `pg Client` e geravam aviso de remoção no pg 9; leituras em recomendação de jogos, lista financeira, políticas por casa e seleção de canal agora são sequenciais · `apps/api/src/games/games.service.ts`, `apps/api/src/finance/finance.service.ts`, `apps/api/src/next-best-action/next-best-action.service.ts` · regressão de serialização 1/1 e testes dirigidos de API 83/83 sem aviso · T76
- [x] (média) Teste `next-best-action` importava módulos da API antes de definir os URLs de `crm_test`, fazendo a aplicação de teste mirar o banco `crm`; helper agora fecha conexões HTTP loopback para evitar `ECONNRESET` por socket keep-alive obsoleto · `apps/api/test/next-best-action.test.ts`, `apps/api/test/helpers.ts` · teste direcionado 84/84, prova de lucro 33/33 e bateria de segurança/simulador 88/88 · T76

- [ ] (média) Conectar o agente de Gamificação aos endpoints públicos de leitura de torneios, níveis e catálogo quando a API da T35 estiver no `main`; hoje o rascunho só consulta missões pela API existente e não publica nem altera mecânicas · `apps/api/src/ai/ai-workflows.ts` · completar o contexto de sugestões sem acesso direto às tabelas de gamificação · T36/T35; também afeta a alegação de 9 agentes da página, ver pendência alta acima

- [ ] (média) Automatizar a ingestão de conciliações por API/webhook dos provedores de pagamento · `apps/api/src/finance/finance-recon.service.ts` · a T33 processa arquivos CSV enviados pelo usuário e não conecta contas externas nem agenda sincronizações · T33

- [ ] (baixa) Completar torneios multimarca, regras próprias de inscrição e prevenção de abuso além do ranking/inscrição básica da T35 · `apps/api/src/missions/gamification.service.ts` + painel · a primeira entrega limita o torneio a uma casa e à apuração explícita do ranking · T35
- [ ] (média) Completar desafios de sequência real e progresso diário com reinício por dia/janela · `apps/api/src/missions/gamification.service.ts` · os tipos consecutivos e metas têm progresso por eventos, mas ainda não quebram sequência após ausência nem reiniciam meta diária · T35

- [ ] (baixa) Implementar torneios com regras próprias de inscrição, classificação, prêmio e prevenção de abuso · `apps/api` + `apps/web` · a T34 entrega missões individuais gratuitas; torneios exigem ranking e mecânica de competição fora desse escopo · T34

- [x] (média) Ligar qualquer ação de oferta iniciada pela fila VIP ao fluxo auditado de aprovação, com nova conferência de consentimento, jogo responsável e limites imediatamente antes do envio · `apps/api/src/money-queue/vip-service-queue.service.ts`, despachantes de canal e fila VIP · proposta exige aprovação humana e os controles são revalidados na aprovação e no envio · T41
- [ ] (baixa) Gerar os arquivos visuais do tutorial da fila VIP · `apps/web/public/tutorials/vip-service-queue/**` · pasta reservada para Claude; catálogo e roteiro fonte foram entregues em `apps/web/public/tutorials/catalog.json` e `scripts/tutorials/scripts/vip-service-queue.json` · T41

- [ ] (baixa) Reavaliar referências de primeiro e segundo depósito quando houver coortes públicas com amostra e janela explícitas · `docs/pesquisa/REFERENCIAS-DIAGNOSTICO.md` · permite contextualizar as taxas por mercado · T21

- [ ] (decisão) Validar contrato de saldo, autenticação, unidade, medição e códigos de erro do provedor de tokens do vendedor · `apps/api/src/ai/ai-http.ts` · habilita saldo real e reconciliação de consumo externo · T14

- [ ] (baixa) Confirmar com produto se a fila aceitar ouro/diamante e o alerta exigir o ranking é intencional · `daily-queue.service.ts` × `money.service.ts` · REVISAO-2026-11-30
- [ ] (decisão) Contraste do laranja da marca (#ff6a00) com texto branco/fundo claro abaixo do WCAG · `site/index.html` · aguarda decisão do Rafael
- [ ] (média) Validar os fluxos de exceções de pagamento e fechamento de parceiros com operadores · `docs/pesquisa/CONCORRENTES-2026-11.md` · medir tempo de triagem e divergências rastreáveis para confirmar a prioridade de produto · T19
- [ ] (decisão) `hreflang` com URL absoluta · `site/` · falta o domínio definitivo da página

- [ ] (média) Definir como a integração identifica afiliados sem misturá-los com influenciadores · `apps/api/src/influencers/linking.ts` e contrato v1 · o painel separa as origens armazenadas, mas o vínculo atual por `ref_id` classifica a indicação como influenciador · T11

## Feito

- [x] (baixa) Substituir o comando depreciado `next lint --dir src` pelo ESLint CLI direto, preservando o mesmo escopo de análise · `apps/web/package.json` · `pnpm -r lint` passa sem avisos de depreciação · T76, 11/12/2026

- [x] (alta) Impedir corrida entre lançamento financeiro e fechamento de período com bloqueio transacional/advisory lock e gatilhos de integridade; serializar bloqueios de recorrência e impedir conciliações duplicadas concorrentes · `apps/api/src/finance/`, `apps/api/drizzle/0058_finance_concurrency_guards.sql` · regressões concorrentes incluídas; suíte API completa 557/557 · T76
- [x] (alta/segurança) Fail closed na identidade reservada do proprietário: login invalida sessão quando encontra identidade duplicada/ambígua, e outros tenants não podem criar usuário com o e-mail global reservado · `apps/api/src/auth/auth.service.ts`, `apps/api/src/users/users.controller.ts` · regressões de login e criação entre tenants · T76
- [x] (alta/operação) Corrigir seleção de túnel/R2 em instalação e atualização: modo local encerra Cloudflared, configuração R2 parcial não inicia backup incompleto, erro ao verificar migrações interrompe a atualização e rollback remove migrações adicionadas após o snapshot · `infra/install.sh`, `infra/update.sh` · regressões de scripts e lint Bash · T76
- [x] (alta/operação) Separar credencial de backup R2 somente leitura da credencial de restauração; restaurar por serviço one-shot com `crm_owner` e abortar em erro de `pg_restore` · `infra/docker-compose.yml`, `infra/backup/backup.sh` e guias em quatro idiomas · configuração Compose validada e regressão do helper aprovada · T76
- [x] (alta/testes) Isolar a suíte API em `crm_test` antes de importar módulos e iniciar filas; corrigir a inicialização de `pixel-connect` que antes podia abrir o banco `crm` e executar workers durante testes · `apps/api/package.json`, `apps/api/test/helpers.ts`, `apps/api/test/pixel-connect.test.ts` · suíte completa 557/557 com Postgres descartável · T76

- [x] (média) Caixa de mensagens do jogador no site com token assinado, consentimento e gates RG; inbox gratuito em jornadas, custo zero e Prova de lucro · `apps/api/src/channels`, `apps/site-sdk` · T43 (#41) · tutorial `player-inbox` nos quatro idiomas; testes e CI verdes

- [x] (baixa) Integrar imagens versionadas da biblioteca aos cabeçalhos dos modelos WhatsApp/BM · API e gateway WhatsApp · valida casa, aprovação e canal; usa URL HMAC curta no WhatsApp e upload resumível da Meta na BM; referências ficam nos modelos e campanhas BM herdam o template · T44

- [x] (média) Recomendar a próxima ação por jogador com controle, lucro incremental, custo e bloqueios de jogo responsável; enviar somente para aprovação humana · T42 · prova segmentada, público validado, custos multicanal e FX conhecidos, consentimento/contato revalidados por canal e aprovação auditada; tutorial em 4 idiomas

- [x] (média) Automatizar a ingestão de conciliações por API/webhook dos provedores de pagamento · `apps/api/src/finance/finance-recon.service.ts` · T40 · feito: webhook HMAC raw body com idempotência, adaptador JSON e exemplo dedicado, polling periódico com credenciais cifradas e SSRF básico, divergências fora de ordem na tela da T33

- [x] (média) Teste `influencers › fechamento automatico no dia D+N` falha nas horas da virada do mês entre a meia-noite de São Paulo e a de Nova York (o teste calcula os meses no fuso de NY e a Casa Brasil já virou o mês) · `apps/api/test/influencers.test.ts` · congelar o relógio do teste em meio de mês ou calcular os meses no fuso de cada casa · Claude 01/12 · corrigido: o teste confere os meses até P0

- [x] (média) Medir o custo da prévia pública de comissão em casas grandes · `apps/api/src/influencers/commission.service.ts` · períodos em aberto reutilizam o cálculo por casa por causa dos acordos em árvore, a cada consulta do extrato compartilhado · T12 · feito: prévia pública guardada 60 s por casa+período e cálculo compartilhado (T32, Claude)

- [x] (baixa) Conferir a entrega do PDF do extrato de influenciadores · `StatementModal` em `apps/web/src/components/influencers.tsx` · a tarefa T12 cita PDF, e o painel atual oferece CSV · T13 · feito: botão PDF no extrato (impressão do navegador, mesmo modelo do holerite) (T32, Claude)

- [x] (média) Ampliar a detecção de dados pessoais em texto livre antes da análise de conversas · `apps/api/src/ai/rg-guard.ts` · endereços e nomes de terceiros digitados na conversa podem escapar dos filtros atuais · T15 · feito: nomes após apresentação, endereços pt/en/es/zh, CEP, documento chinês e PAN; teste `pii-texto-livre.test.ts` (T32, Claude)

- [x] (baixa) Traduzir o guia de canais gratuitos para espanhol · `docs/CANAIS-GRATIS.md` · o assistente responde em espanhol e cita o guia em português até existir tradução versionada · T16 · feito: `docs/es/CANALES-GRATIS.md` (T32, Claude)

- [x] (média) Evitar consultas simultâneas do ranking de uma casa grande logo após o cache vencer · `apps/api/src/money/common.ts` · pico de conexões no banco · REVISAO-2026-11-30 · feito (#23/#24)

- [x] (média) Recalcular o alerta "baleia esfriando" quando só o ranking muda, sem evento do jogador · `apps/api/src/money/money.service.ts` · hoje pode ficar sem alerta até outra mudança · REVISAO-2026-11-30 · feito (#23/#24)

- [x] Teste intermitente de fase2 (holdout global) e marco <main> na página · Claude

- [x] Redirecionamento de idioma: só a página em português redireciona; testado em 16 combinações · Claude

- [x] Tutorial de instalação regravado com teste de dois dias · Claude

- [x] Tutoriais: WAV em FLOAT, pontuação chinesa ？！, arredondamento do WebVTT · Claude
- [x] VSL v2 anuncia teste de 2 dias; roteiro atualizado em docs/venda/VSL-ROTEIRO.md · Claude
- [x] Ticker de legenda da VSL desligado no modo incorporado (o player já atualiza via seek) · Claude

- [x] Cache de baleias limitado e fila consultando só as casas dos candidatos · PR #2
