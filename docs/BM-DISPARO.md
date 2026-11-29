# Disparo pela sua própria BM (WhatsApp oficial) com estimativa de custo

> Este sistema roda no **seu próprio servidor**. A conta Meta, os números, os modelos e o gasto são seus; o vendedor dá suporte na configuração. Este guia e os tutoriais do painel são o manual completo.
> Versões: [en](en/BM-BROADCAST.md) · [中文](zh/BM-BROADCAST.md).

## O que é
Para disparar em volume pelo WhatsApp oficial, você usa o **Business Manager (BM)** da sua própria WhatsApp Business Account, com números e modelos aprovados pela Meta. O CRM só orquestra. O token de acesso fica criptografado no servidor e nunca é exibido de novo.

Menu: **WhatsApp > BMs de disparo** (Contas, Modelos e BMs).

## Passo a passo
1. No Meta Business, crie ou use um BM com uma WhatsApp Business Account verificada.
2. Conecte o BM: escolha a casa, dê um nome ao BM, informe o ID da WABA (só dígitos; está em Business Manager > Contas do WhatsApp) e o **token de acesso do usuário do sistema**. A opção "BM de demonstração" é simulada: nenhuma mensagem real é enviada e não precisa de token.
3. Confira os números: qualidade (verde, amarela, vermelha), tier, enviados hoje / limite. Só números **saudáveis** (conectados, qualidade verde ou amarela) entram em campanha.
4. Modelos: crie na aba **Modelos** (nome só com minúsculas, números e `_`, até 120; categoria Marketing ou Utilidade; idioma português (BR), inglês ou chinês (simplificado)). Use variáveis do CRM entre chaves, ex.: `{nome}`; a Meta recebe como `{{1}}`, `{{2}}`… e exige um exemplo para cada variável. O modelo fica "Em análise" até a Meta aprovar ou recusar (o motivo aparece na lista). Use "Sincronizar status" para atualizar.
5. **Tabela de preços** (obrigatória): preço por mensagem, por categoria (Marketing, Utilidade) e país ("*" vale para os países sem preço próprio), e a moeda (3 letras). A tabela padrão da Meta (1/10/2026, em USD) é preenchida automaticamente: confira com a tabela oficial da Meta, ajuste e salve. Sem preços, o disparo é bloqueado. Salvar a tabela invalida as estimativas das campanhas em rascunho.
6. **Nova campanha pela BM**: nome, BM, números saudáveis, modelo aprovado, velocidade máxima (1 a 80 msg/s, somando todos os números), público (colunas do Kanban, origem opcional), bônus e link opcionais, e **grupo de controle** opcional.
7. Clique em **Estimar custo**. A estimativa mostra público, controle, mensagens cobradas, capacidade hoje, dias necessários e minutos na velocidade máxima. É um **valor máximo**: mensagens suprimidas na hora do envio não são cobradas. **Disparar** só libera depois da estimativa, e qualquer mudança exige estimar de novo.
8. Acompanhe o andamento: na fila, enviadas, entregues, lidas, falhas, expiradas, suprimidas e o término previsto. Dá para pausar e retomar; a campanha pausada mostra o motivo.

## Dicas
- Números com qualidade baixa perdem limite de envio; envie só para quem aceitou receber.
- Cadastre o token de verificação e o segredo do app da Meta no arquivo `.env` do servidor.
- Esta etapa é opcional: sem WhatsApp, use os [canais grátis](CANAIS-GRATIS.md).
- Na visão de Economia, "Custo" compara o custo estimado, esperado e real (Meta) e mostra a economia por janelas grátis e por mensagens não enviadas por falta de retorno esperado.
