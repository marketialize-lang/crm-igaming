# Segurança — visão geral

> Para donos e sócios de casas de apostas que vão avaliar o CRM. Idiomas: **Português** · [English](SEGURANCA-VISAO-GERAL.en.md) · [中文](SEGURANCA-VISAO-GERAL.zh-CN.md)
> Legenda: ✅ disponível hoje · 🗓️ previsto (próximas versões)

## Em uma frase

**A sua base de jogadores fica no seu servidor, criptografada, separada por casa, e nem nós (o fornecedor) temos acesso a ela.**

---

## 1. Os dados ficam com você ✅

- O CRM é instalado **no seu servidor** (o seu VPS ou a sua nuvem). Não é um serviço hospedado por nós.
- Você recebe o **código-fonte completo**: o seu time técnico pode conferir cada linha.
- O sistema **não envia dados para o fornecedor**: não há telemetria, rastreamento nem "ligação para casa". O painel roda com a telemetria do Next.js desligada.
- **Sem acesso do fornecedor:** não existe usuário escondido, senha-mestra nem porta dos fundos. Só entra quem você cadastrar.

## 2. Criptografia ✅

- **Celular e e-mail** dos jogadores são guardados **criptografados** (AES-256-GCM, padrão usado por bancos). Mesmo quem copiar o banco de dados não lê esses campos sem a chave do seu servidor.
- **Segredos de integração** (chaves de API da sua plataforma, tokens do WhatsApp e da Meta) também ficam criptografados e nunca aparecem em log.
- **Senhas** dos usuários: argon2id (resistente a ataques de força bruta com placa de vídeo).
- **Busca sem expor:** para localizar um jogador pelo celular o sistema usa uma impressão digital (HMAC), não o número em claro.
- A chave de criptografia é **gerada no seu servidor** na instalação — nós nunca a vemos.

## 3. Cada casa e cada dono isolados ✅

- O isolamento é feito **duas vezes**: pela aplicação e **dentro do próprio banco de dados** (Row-Level Security do PostgreSQL). Se um dia houver um erro de programação, o banco ainda recusa entregar dados de outro dono.
- Usuários podem ser limitados a **casas específicas**: o gerente da Casa A não vê a Casa B.
- Testes automáticos verificam esse isolamento a cada versão.

## 4. O atendente não leva a sua base ✅

- O atendente vê o celular **mascarado** (ex.: `+55 ••••••8888`) e conversa pelo próprio CRM.
- Ver o número completo exige permissão específica e **fica registrado** (quem, quando, qual jogador).
- **Exportar a lista** só para Dono/Admin. Cada arquivo sai com marca d'água (quem exportou e quando) e o dono recebe um **alerta na hora**.
- **Contatos-isca:** cada exportação leva jogadores falsos únicos, registrados no sistema. Se a sua lista aparecer à venda, você descobre **qual arquivo vazou e quem exportou**. Você pode usar números-isca seus (que você monitora) para ser avisado quando alguém ligar ou mandar mensagem para eles.
- **Limite de celulares visualizados** por usuário (padrão: 30 por hora, 150 por dia, ajustável). Ao atingir o limite, o acesso é bloqueado e o dono é avisado.
- **Desligamento de funcionário em 1 clique:** desativar o usuário encerra na hora todas as sessões e conexões dele.

## 5. Auditoria que ninguém apaga ✅

- Login, criação e revogação de chaves, exportação, visualização de celular, mudança de regras, movimentação manual de card, criação de usuário e clonagem de casa ficam registrados.
- O próprio sistema **não consegue alterar nem apagar** esse registro (permissão bloqueada no banco de dados).

## 6. Conexão com a sua plataforma ✅

- Você gera as **chaves de API no painel**; o segredo aparece **uma única vez**.
- Cada envio da sua plataforma é **assinado** (HMAC-SHA256) e tem validade de 5 minutos: um invasor não consegue forjar nem reaproveitar um envio antigo.
- Você pode **restringir a chave aos IPs** dos seus servidores e **revogar** uma chave a qualquer momento.

## 7. Cloudflare na frente ✅

- A instalação já vem preparada para o **Cloudflare Tunnel**: domínio com HTTPS, proteção contra ataque DDoS e firewall da Cloudflare, **sem abrir nenhuma porta** no seu servidor.
- O banco de dados e a fila ficam numa rede interna **sem acesso à internet**.

## 8. Backups criptografados ✅

- Backup diário opcional no **Cloudflare R2**, criptografado (`age`, criptografia autenticada) **antes** de sair do servidor.
- O servidor guarda só a **chave pública**: consegue gravar o backup, mas **não consegue lê-lo**. A chave privada fica com você, fora do servidor — um invasor que tome o servidor não abre os backups.
- O guia de instalação orienta criar o token do R2 **sem permissão de apagar** (e recomenda ligar o bloqueio de objetos do bucket): um invasor não consegue destruir os backups. Retenção configurável (padrão: 30 dias) e comando de **verificação** do backup sem mexer nos dados.

## 9. Jogo responsável também é proteção ✅

- Autoexcluídos, menores e quem pediu para sair **nunca recebem mensagem automática** — isso reduz denúncias, reclamações e chargeback, que são o que derruba números de WhatsApp e contas de anúncio.

## 10. Contas e acessos ✅

- **Bloqueio contra força bruta** no login (por conta e por IP) e **troca obrigatória de senha** no primeiro acesso.
- **Alerta de login de IP novo** e **alerta de chave de API usada de IP novo**, direto para o dono.
- Mutações do painel protegidas contra ataques de outros sites (CSRF) e cabeçalhos de segurança no navegador (CSP, HSTS).

## 11. Próximos reforços 🗓️

- **Verificação em duas etapas (2FA)** obrigatória para Dono e Admin.
- **Lista de IPs permitidos** para entrar no painel.
- Sessão presa ao aparelho e alerta de país/aparelho novo.
- Rotação da chave mestra de criptografia sem parar o sistema.

---

**Transparência:** este documento lista só o que o sistema faz. O que ainda está em desenvolvimento aparece marcado com 🗓️. Seu time técnico pode verificar tudo no código-fonte e no [Guia de Endurecimento](GUIA-DE-ENDURECIMENTO.md).
