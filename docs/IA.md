# Agente de IA (chave própria)

> O sistema roda no **seu servidor**. A IA usa a **sua chave** (BYOK): você paga direto ao provedor.

Menu: **Configurações > IA**.

## Configurar
1. Provedor: Anthropic, OpenAI ou compatível com OpenAI (informe a URL base). Modelo em texto livre, com sugestões.
2. Cole a chave. Ela fica criptografada; só os 4 últimos caracteres são exibidos.
3. Limite mensal estimado: ao atingir, a IA para até o mês seguinte.
4. Autonomia: `sugerir` (nada é enviado), `aprovar` (padrão: você aprova cada envio) ou `piloto` (envia sozinho até o limite diário).
5. Clique em **Testar**.

## Funções
- **Gerente do dia**: resumo e até 5 ações, no seu idioma (início do painel).
- **Pergunte aos dados**: a IA só escolhe entre consultas seguras de uma lista fechada, com parâmetros validados. Nunca gera SQL.
- **Escrever com IA**: textos em vários idiomas no editor de mensagens.
- **Traduzir**: botão nas conversas.

## Garantias
- Jogo responsável sempre: sem urgência falsa, sem promessa de ganho, sem foco em jogadores perdendo.
- Nenhum telefone ou e-mail vai ao provedor; só códigos anônimos.
- Toda saída é validada e registrada na auditoria; uso e custo estimado ficam na tabela de consumo.
- Sem chave aparece "Quero comprar créditos de IA" (abre o contato de suporte do vendedor).

## Suporte do vendedor
Definido na instalação (`SUPPORT_WHATSAPP`, `SUPPORT_TELEGRAM`, `SUPPORT_EMAIL` ou `install.sh --support-whatsapp ...`) e editável pelo administrador. Aparece como "Falar com o suporte" no menu.

## Segurança (V1.5)
- **Destino e chave:** trocar a base URL / provedor com a chave guardada exige **dono ou admin** e reenviar a chave (ou apagá-la). A troca fica na auditoria (`ai.settings`, `destinationChanged`). Vale também para SMS (apiBase/URL/cabeçalhos), SMTP próprio e o token do serviço de voz.
- **Rede de saída:** o nome é resolvido uma vez, o IP é validado e a conexão usa esse IP (sem janela de rebinding de DNS); portas 443/8443; redirects nunca são seguidos.
- **Dados enviados ao provedor:** a IA recebe jogadores como pseudônimos (`J-xxxxxx`). Em texto livre (pergunta, tradução, redator) são removidos e-mail, telefone, CPF/CNPJ, cartão, IBAN e UUID (chave PIX aleatória). **Nome, endereço e chave PIX em texto livre não são detectados**: oriente a equipe a não colá-los.
- **Rótulos externos** (origem/UTM, nome de campanha) são tratados como dado não confiável; se algo suspeito é removido, nenhuma ação do gerente do dia sai sem aprovação, mesmo no piloto. Texto escrito pela IA nunca leva link, e-mail ou telefone. O gerente do dia exige quem escreve para jogadores (`players.write`); há teto por usuário/hora (`AI_USER_HOURLY_CALLS`, padrão 120).

## Saldo e consumo de tokens

Dono e administrador podem informar em Configurações > IA o crédito disponível no provedor, incluindo o bônus de compra quando aplicável. O CRM identifica o saldo como estimativa e subtrai os tokens contabilizados após essa configuração. Quando o provedor omite a medição, o CRM calcula uma estimativa de uso. As faixas iniciais são 20%, 10% e esgotado. Cada alerta é registrado uma vez por crédito informado.

O CRM reserva tokens ao iniciar uma chamada e concilia a reserva ao registrar o resultado. O teto mensal em moeda continua independente do saldo. Uma recusa de saldo pelo provedor suspende novas chamadas. Use **Recarregar tokens** para abrir o contato de suporte. Após recarregar com o vendedor, informe o novo total disponível no painel.

O instalador pode disponibilizar **Tokens do vendedor** configurando `VENDOR_AI_BASE_URL` no ambiente. É uma predefinição de URL compatível com OpenAI. O modelo e a chave são informados pelo administrador. A configuração padrão não inclui URL nem integração de saldo real. O relatório mensal detalha as funções, os modelos e os registros por casa e dia em UTC.

## Agentes por casa e atendimento

Em Configurações > IA > Agentes de IA, quem tem permissão de configurações pode instalar nove agentes prontos por casa ou criar agentes próprios, escolher idiomas, função, modelo e tetos de tokens. Cada alteração gera uma versão consultável e um registro de auditoria. Os nove agentes são Suporte, Copiloto, Analista do dono, Analista de influenciadores, Configuração, Campanhas, Imagens, Operação e Gamificação. Todos começam com aprovação humana.

### Manuais, regras da casa e Saúde dos agentes

Cada agente tem manual com objetivo, permissões, proibições, encaminhamento humano e formato de saída, além de seis exemplos localizados em pt-BR, en, zh-CN e es. O agente de Gamificação prepara somente rascunhos: lê as missões pela API de leitura do serviço, não altera missões e calcula custo máximo (`pessoas elegíveis × custo unitário`) contra o orçamento informado. Depósitos, apostas, perdas, perseguição de perdas, autoexclusão e risco de dano não podem ser critérios ou recompensas. O plano requer revisão humana.

Em **Regras da casa**, informe tom, marca, horário de atendimento e políticas confirmadas de saque e bônus. Não coloque credenciais nem dados de jogadores nesses campos. As regras ficam isoladas por casa e são incluídas na configuração dos agentes.

Ao instalar os agentes, a base recebe respostas-modelo ampliadas do Suporte e trechos dos guias oficiais de instalação, contrato de eventos, canais e tutorial de agentes, nos quatro idiomas. Todo conteúdo novo entra **para revisar** e só é usado pelo Suporte depois de aprovação explícita. Revise os artigos importados antes de aprová-los.

**Saúde dos agentes** executa casos locais com provedor simulado: verifica seis respostas esperadas por agente e seis saídas proibidas (ganho prometido, pedido de senha/cartão, incentivo para recuperar perdas, urgência promocional e número não fornecido). Não envia chamadas ao provedor nem consome tokens. A tela apresenta aprovação e horário da última verificação por agente.

Na caixa de entrada do WhatsApp, o copiloto apresenta resumo, assunto e resposta sugerida. O suporte seleciona um artigo aprovado da base de conhecimento da casa e exibe a resposta e a fonte. Quando a pergunta requer investigação ou não há conteúdo aprovado, a conversa volta à fila humana. Em **Aprovação humana**, o atendente transfere o rascunho para o campo de resposta, revisa e envia pelo fluxo normal do canal. **Somente sugerir** exibe o rascunho sem preencher a caixa de resposta.

O provedor recebe trechos recentes com remoção de identificadores reconhecidos e do nome cadastrado do jogador. CPF, telefone e e-mail são filtrados quando reconhecidos. Evite incluir dados pessoais livres, documentos e segredos nas instruções e nos artigos do agente.

## Análises com fontes

O analista do dono compara depósitos confirmados em dois períodos completos de mesma duração, no fuso da casa. O analista de influenciadores usa os indicadores e o extrato do mês na ficha do parceiro, incluindo estado da comissão, integridade do extrato e ajustes quando registrados. O assistente de configuração vincula a resposta ao guia, ao contrato de eventos ou à documentação de canais da versão instalada. Esses fluxos retornam sugestões para revisão e registram o consumo por agente e casa.

## Campanhas, imagens e operação

O editor de campanha gera variantes por canal e idioma usando o agente habilitado para a casa. Revise e aprove o rascunho que deseja vincular. O CRM exige as variantes e o canal aprovados ao criar, editar ou disparar a campanha. A fila normal de mensagens continua aplicando as regras de consentimento, disponibilidade de canal, jogo responsável e grupo de controle.

Em **Biblioteca de imagens**, o dono configura cores e pode carregar um logotipo PNG. A geração usa o modelo do agente em um provedor compatível com a API de imagens da OpenAI. A revisão usa o modelo de chat configurado na mesma chave, com suporte multimodal. A saída passa por revisão antes de entrar na biblioteca. O consumo de geração e revisão entra no saldo. Se o provedor omitir o uso da imagem, o CRM estima a parte visual a partir das dimensões, usando um token estimado por 1.024 pixels. A biblioteca permite baixar PNG para bônus, campanhas, pop-ups e posts. No editor de campanha, o vínculo direto funciona para e-mail e pop-up. A casa precisa atualizar o SDK do site para exibir a imagem no pop-up.

Na **Fila do dia**, o agente de operação revisa, sob demanda, os itens abertos, os depósitos e saques em espera há mais de uma hora e os eventos pendentes ou com falha há mais de quinze minutos. Em aprovação humana, a revisão cria uma tarefa por condição observada, casa e dia UTC. A tarefa registra a contagem e aguarda conferência. Nenhum fluxo do agente executa pagamentos.
