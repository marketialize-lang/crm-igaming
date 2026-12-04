# Conectar uma casa sem programador

O webhook assinado continua sendo a integração mais completa. Em **Integrações**, a casa também pode enviar planilhas ou usar o pixel CAIYUAN; essas fontes complementam o webhook e passam pelo normalizador de eventos v1 quando geram cadastro ou transação.

## Planilhas e termômetro

Importe arquivos CSV ou Excel de jogadores, depósitos, saques, apostas/GGR por jogo, bônus ou transações de pagamento (incluindo método, taxa e status). Cada relatório é separado e tem mapeamento próprio. Cabeçalhos em português, inglês, espanhol e chinês recebem sugestões; o assistente pode usar os tokens de IA configurados para a casa. Só os cabeçalhos são enviados para sugerir o mapeamento. Sem IA, revise as sugestões manuais.

A prévia oculta telefone e e-mail. Confira casa, tipo do relatório, moeda, fuso e colunas antes de confirmar. IDs externos estáveis permitem ignorar itens que já chegaram por outra fonte. O relatório final mostra linhas aceitas, duplicadas ou recusadas. A URL agendada precisa ser HTTPS pública; o sistema não segue redirecionamentos e valida o endereço resolvido antes de baixar. A URL é armazenada cifrada.

O termômetro de Integrações mostra cada um dos seis relatórios como recebido ou ausente e explica o que fica limitado. Sem depósitos confirmados, lucro real e automações financeiras ficam incompletos; sem saques, o radar de saque fica incompleto; sem apostas/GGR, o resultado por jogo fica incompleto; sem bônus, o custo de bônus fica incompleto; sem transações de pagamento, taxas e prazos reais ficam incompletos.

## Pixel CAIYUAN

Configure as origens HTTPS permitidas e copie a linha de script para o site da casa. Ele mede visitas e pode enviar cadastro/login quando o site marca explicitamente os elementos com `data-caiyuan-event` e os atributos de ID correspondentes. Depósitos observados no navegador são gravados apenas em `pixel_visits` como **não confirmados**. Não entram no lucro real, nas automações de dinheiro nem no radar de saque até uma planilha, postback ou conector confiável confirmar a mesma transação.

O modo gravar dura no máximo 60 minutos. Ele registra apenas tag do formulário, marcador e nomes de campos permitidos; nunca valores digitados. Campos de senha e nomes que indiquem senha, contato, token, cartão ou documento são descartados. Evite gravar páginas com dados reais. Uma visita do pixel não é evento v1. Cadastros/login marcados e fontes financeiras confirmadas usam o processamento v1 e as chaves externas aditivas para deduplicação entre fontes; o webhook existente não muda.

## Assistente por captura de tela

O dono ou administrador pode enviar uma captura da tela do painel da plataforma ao assistente de configuração para localizar exportação de relatório ou configuração de postback. A imagem é processada sem ser armazenada pelo CAIYUAN. Não envie telas com senhas, segredos ou dados pessoais; o assistente não precisa dessas informações.
