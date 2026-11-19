# Modelo de ameaças

> Documento técnico interno (A1). Base para priorizar controles e para responder ao time técnico do cliente.
> Legenda: ✅ existe nesta versão · 🟡 parcial · 🗓️ previsto
> Estado conferido no código em 18/11/2026 (ramo `wip/fase-1`). Os testes automáticos da API estavam parcialmente falhando nesse momento; os controles marcados ✅ ainda passam pela reavaliação do A1 (ver `docs/avaliacao/fase1-a1-seguranca.md`).

## 1. O que protegemos (ativos)

| Ativo | Por que importa | Onde fica |
|---|---|---|
| **Base de jogadores** (nome, celular, e-mail, histórico de depósitos) | É o principal patrimônio da casa; vale dinheiro no mercado paralelo | Postgres do cliente (celular/e-mail criptografados) |
| **Segredos de integração** (chaves de API da casa, tokens WhatsApp/Meta) | Permitem forjar eventos, mandar mensagens em nome da casa ou mexer em anúncios | Postgres (criptografados), `.env` |
| **Chave mestra** (`APP_ENCRYPTION_KEY`) e `SESSION_SECRET` | Abrem todos os dados criptografados e permitem forjar sessões | `.env` do servidor |
| **Contas do painel** (dono, admin, atendentes) | Acesso a tudo que o papel permite | Postgres (senhas em argon2id) |
| **Números de WhatsApp e contas de anúncio** | Banimento derruba a operação de retenção | Meta / plugin QR |
| **Integridade dos números** (depósitos, comissões, auditoria) | Decisões e pagamentos de influenciadores dependem deles | Postgres |
| **Backups** | Última linha de defesa contra perda e sequestro de dados | Cloudflare R2 (criptografados com `age`) |
| **Código-fonte vendido** | Propriedade intelectual do fornecedor | Cliente e repositório do fornecedor |

## 2. Quem ataca

| Atacante | Motivação | Capacidade |
|---|---|---|
| **Funcionário da casa** (atendente, gerente) | Vender a base, levar jogadores para outra casa, inflar a própria comissão | Acesso legítimo ao painel no papel dele |
| **Ex-funcionário** | Mesmo acima, depois de sair | Senha antiga, arquivos exportados guardados |
| **Concorrente** | Roubar base, derrubar o sistema, sabotar números de WhatsApp | Externo; pode comprar insider |
| **Invasor externo** | Revender dados, extorsão (ransomware) | Força bruta, malware que rouba senhas, falhas conhecidas |
| **Influenciador / afiliado desonesto** | Receber comissão por jogadores falsos | Cria contas na casa com o link dele |
| **Fornecedor da plataforma da casa / terceiro com a chave de API** | Acesso indevido ou erro | Possui chave de API legítima |
| **O próprio fornecedor do CRM** | (Medo do cliente) acessar a base do cliente | Conhece o código |

## 3. Cenários e controles

### 3.1 Funcionário exporta e vende a base
- ✅ Exportação só para Dono/Admin; arquivo com marca d'água; alerta imediato ao dono; auditoria imutável.
- ✅ **Contatos-isca** únicos por exportação (registrados): identificam o arquivo vazado.
- ✅ Atendente vê celular mascarado; ver o completo exige permissão, fica na auditoria e tem **limite por hora/dia** com aviso ao dono.
- 🟡 Captura de tela do painel continua possível — mitigado pelo mascaramento e pelo limite de revelação.
- 🗓️ Marca d'água visual no painel com o nome do usuário.

### 3.2 Ex-funcionário volta a entrar
- ✅ Desativar o usuário encerra todas as sessões e conexões na hora.
- ✅ Alerta de login de IP novo.
- 🗓️ 2FA obrigatório para Dono/Admin; lista de IPs permitidos no painel; sessão presa ao aparelho.

### 3.3 Força bruta ou senha roubada por malware
- ✅ argon2id; limite de tentativas por IP e por conta; troca obrigatória da senha temporária.
- ✅ Cookie de sessão HttpOnly, sem acesso por JavaScript.
- 🗓️ 2FA (principal defesa contra senha roubada por malware); Cloudflare Access recomendado no guia.

### 3.4 Um usuário tenta ver outra casa ou outro dono
- ✅ Isolamento duplo: filtro na aplicação + Row-Level Security (FORCE) no Postgres com usuário restrito `crm_app`.
- ✅ Usuário restrito a casas específicas; correção da escalada de escopo (admin restrito não concede "todas as casas") — **em reavaliação**.
- ✅ Testes automáticos de isolamento (precisam voltar a passar na suíte atual).

### 3.5 Forjar ou repetir eventos da plataforma
- ✅ HMAC-SHA256 sobre `timestamp.corpo`, janela de ±5 min, deduplicação por `event_id`, chave restringível por IP, revogação.
- ✅ Alerta de chave usada de IP novo.
- ✅ Limite de tamanho do corpo; validação estrita do contrato.
- 🟡 Limite de requisições antes da verificação de assinatura permitia travar a ingestão de uma casa conhecendo só a `X-Brand-Key` — correção pedida, **em reavaliação**.

### 3.6 Injeção e falhas da aplicação
- ✅ Consultas parametrizadas (Drizzle/SQL com parâmetros); `drizzle-orm` atualizado (≥0.45) por causa da CVE-2026-39356.
- 🟡 Poluição de protótipo no mapeamento de campos (ALTO na Fase 1) — correção pedida, **em reavaliação**.
- ✅ CSV com proteção contra fórmulas do Excel.
- ✅ Painel sem HTML vindo de dados da casa (sem XSS encontrado); CSP/HSTS no proxy; proteção CSRF por JSON + cabeçalho próprio + checagem de Origin.
- 🗓️ Varredura automática de dependências no CI.

### 3.7 Vazamento por logs, payloads e segredos
- ✅ Celular, e-mail e segredos não vão para log; segredos de integração criptografados.
- 🟡 Payload bruto dos eventos guardava dados pessoais em claro e o log de eventos mostrava o celular — correção pedida (redação/criptografia na gravação), **em reavaliação**.
- ✅ Segredo da chave de API mostrado uma única vez.

### 3.8 Servidor invadido (root)
- 🟡 Com root o invasor lê o `.env` e, portanto, consegue descriptografar os dados em uso — limite de qualquer sistema self-hosted. Mitigação: endurecimento do servidor (guia), Tunnel sem portas abertas, SSH só por chave.
- ✅ Backups: o servidor só tem a chave **pública** do `age` — o invasor não lê nem (com token sem permissão de apagar + bloqueio de objetos) destrói os backups.
- 🗓️ Rotação da chave mestra sem parada; integração opcional com cofre de segredos.

### 3.9 Derrubar o sistema (DDoS)
- ✅ Cloudflare Tunnel/WAF na frente; Postgres e Redis em rede interna sem internet.
- ✅ Limites de requisição por IP e por chave.

### 3.10 Banimento de números de WhatsApp e contas de anúncio
- ✅ Gateway com opt-in obrigatório, opt-out automático, horário de silêncio, limite por pessoa/dia, supressão de autoexcluídos/menores/trava de risco; número restringido pausa o marketing em vez de migrar para outro número.
- ✅ Nenhum recurso de evasão de banimento (decisão de produto).
- 🟡 Ajustes pedidos: casa não pode desligar silêncio/opt-out; mensagens de atendimento respeitam autoexclusão e menores; opt-out persistido no Postgres — **em reavaliação** (Fase 2).
- ✅ Plugin QR separado e desligado por padrão, com aceite de risco.

### 3.11 Influenciador frauda comissão
- 🗓️ (Fase 3) Depositante qualificado, carência, estorno automático, selo de qualidade com sinais de mesmo aparelho/IP.

### 3.12 Medo do cliente: "o fornecedor acessa a minha base"
- ✅ Self-hosted, sem telemetria, sem usuário oculto, chave gerada no servidor do cliente, código-fonte entregue.
- ✅ Atualizações são aplicadas pelo próprio cliente.

### 3.13 Pirataria e uso indevido do código vendido
- 🟡 Contrato por marca, proibição de uso para golpe/fraude, identificação do comprador (ver `docs/venda/contrato-licenca-pontos.md`).
- 🗓️ Chave de licença offline opcional.

### 3.14 Contaminação de licença (GPL)
- ✅ Núcleo sem Baileys/libsignal; conector QR como plugin separado com aviso de licença.
- 🗓️ Inventário automático de licenças no build bloqueando GPL no núcleo.

## 4. Prioridades de reforço

1. Fechar e reavaliar os ALTO/MÉDIO da Fase 1 (prototype pollution, PII em payload, escopo de usuário, rate limit antes do HMAC).
2. 2FA para Dono/Admin e IPs permitidos no painel.
3. Varredura de dependências e inventário de licenças no CI.
4. Rotação da chave mestra.
5. Controles anti-fraude de influenciador (Fase 3).
