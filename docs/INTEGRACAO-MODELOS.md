# Modelos de integração e assistente de conexão

Em **Integrações → Assistente**, escolha o método, selecione um modelo existente para preencher o mapeamento ou configure a conexão, e execute **Validar minha integração** depois do primeiro envio. O modelo armazena plataforma, método, moedas, campos e nomes de parâmetros; tokens, senhas, URLs privadas e segredos nunca são incluídos.

Para guardar um padrão da casa atual, informe o nome da plataforma e as moedas. O mapeamento atual do webhook é salvo como modelo. Use Exportar para baixar JSON e Importar para compartilhar com outra instalação. Revise o modelo importado e preencha as credenciais exclusivas da casa nova.

O assistente encaminha as credenciais para as telas existentes de webhook, postback, banco ou planilha. Ele não altera o contrato v1 nem o fluxo das integrações existentes. Após receber o primeiro evento, valide moeda, campos obrigatórios, atrasos e duplicatas.

Exemplos prontos para PHP, Java, Node.js, Python e Go: [docs/integracao/exemplos](integracao/exemplos/README.md).
