# Regras de ouro do CAIYUAN 财源

Estas regras registram decisões do dono do produto e evidências atuais do repositório. Leia antes de qualquer tarefa. Uma regra sobre intenção comercial não prova que a função está implementada ou que a oferta foi vendida. Quando uma fonte entrar em conflito, registre o conflito no PR/BACKLOG e não invente um desempate.

## 1. Preservar o produto e os dados

- Preserve o comportamento que já funciona. Prefira mudanças aditivas; não altere o contrato v1 de eventos, webhook, gateway de WhatsApp, automações ou telas fora do escopo autorizado.
- Fontes de entrada que representem eventos de operação usam o pipeline v1, normalização, idempotência e deduplicação definidos em `docs/CONTRATO-DE-EVENTOS-V1.md`. Confirme o contrato e o comportamento da fonte específica antes de integrar.
- Segredos permanecem cifrados e fora de logs. Dados de jogadores ficam isolados por tenant e casa. Não use dados reais de cliente em demonstrações, testes públicos ou materiais de venda.
- Valores ilustrativos têm o rótulo “exemplo”. Estimativas mostram premissas, período, fuso, moeda e origem; lacunas aparecem como indisponíveis, não como zero.

## 2. Fontes e confirmações de eventos

- Visitas e sinais capturados pelo Pixel ficam em `pixel_visits`, separados do evento financeiro v1. Não conte visita como aposta nem como depósito.
- Depósito originado somente do Pixel é não confirmado e não entra em lucro real, automação de dinheiro ou radar de saque até ser confirmado por fonte habilitada no contrato.
- Fontes externas devem consultar a tabela de chaves externas e preservar a idempotência antes de enviar ao normalizador. Verifique `external_event_keys` e testes da integração antes de declarar deduplicação entre fontes.
- CAIYUAN não fica no caminho de pagamento da casa: sem proxy ou repasse de callbacks de pagamento.
- A conexão deve orientar o operador com exemplos e testes locais. Não prometa compatibilidade universal sem validar o fluxo; APIs incompatíveis podem usar o webhook assinado documentado.

## 3. WhatsApp e canais

- Disparos em massa, campanhas e automações para jogadores usam a API oficial da Meta.
- A conexão por QR, quando habilitada, serve para conversas iniciadas pelo jogador. Não use o número QR como remetente de campanhas ou automações em massa; explique a limitação e oriente a conexão da BM nos quatro idiomas.
- Não altere o envio pela API oficial para contornar bloqueios ou limites. Não implemente rotação de números, aquecimento de chips, variações para driblar filtros, domínios espelho ou avisos de endereço novo.

## 4. Segurança, consentimento e jogo responsável

- Nunca implemente mecanismos para escapar de banimentos ou restrições de canal.
- Não dispare ofertas por perda grande, saldo zerado ou vulnerabilidade. Regras de jogo responsável, autoexclusão, supressão de menores, opt-out, limites, horários de silêncio e aprovação humana continuam obrigatórias.
- Segredos, dados pessoais, permissões de canal, auditoria, rate limits e isolamento por tenant precisam ser tratados no servidor, não apenas escondidos na interface.
- Nunca incentive perseguir perdas nem segmente jogadores por perdas, salário ou sinais de vulnerabilidade.

## 5. IA

- O site de venda anuncia agentes, supervisor e 100 milhões de tokens de bônus. Isso é uma declaração comercial; confira o estado real de cada agente, saldo, limites, provedor e tela antes de descrever funcionamento técnico.
- Clientes podem configurar provedores/chaves próprios conforme os caminhos implementados no painel. O bônus anunciado não significa uso ilimitado nem elimina custos de serviços externos que não estejam incluídos na licença.
- A IA não altera mecânicas nem envia ações a jogadores sem as aprovações e controles de jogo responsável existentes.
- O conteúdo precisa ser ajustável pelo dono da casa quando essa opção existir no produto. Não afirme que toda função é ajustável sem comprovar.

## 6. Oferta, avaliação e suporte

- A oferta vigente documentada no site e em `docs/venda/pagina-de-vendas.md` é licença vitalícia de US$ 2.997, pagamento único por Pix ou USDT, casas ilimitadas, código-fonte, suporte vitalício ao produto e atualizações futuras grátis. Não há garantia comercial de resultado financeiro.
- As atualizações futuras grátis são a decisão comercial atual do dono e a redação atual da página de vendas. O contrato e o documento de preços também precisam permanecer alinhados; nenhuma minuta substitui revisão de advogado.
- A avaliação é concedida por convite individual. O proprietário escolhe o modo de início (dados de exemplo ou conexão da operação) e configura a duração de 1 a 60 dias. Não existe prazo universal fixo de dois dias para todos os convites.
- O convidado define a própria senha pelo link individual. Não envie dados de acesso, segredos ou dados de jogadores ao vendedor.
- Suporte vitalício cobre dúvidas de uso, erros do sistema e ajuda por mensagem ao técnico durante a instalação, nos limites de `docs/venda/SUPORTE-VITALICIO.md`. Não inclui desenvolvimento sob medida, operar a casa nem administrar servidor/contas de terceiros.
- A minuta permite copiar e modificar o código para uso nas casas operadas pelo comprador. Titularidade e direitos de uso das modificações ainda devem ser definidos por escrito após revisão jurídica; não prometa revenda, sublicença ou propriedade irrestrita sobre modificações.
- O documento interno `docs/venda/precos-e-pacotes.md` tinha referências divergentes de prazo de atualizações e número de agentes. O prazo está alinhado à oferta atual nesta tarefa; a quantidade/entrega dos agentes continua registrada no BACKLOG até a integração e comprovação da Gamificação.

## 7. Mercados regulados

- A MP nº 1.394/2026 está publicada em fonte oficial e trata de oferta/publicidade de apostas de quota fixa no Brasil: [texto oficial no Planalto](https://www.planalto.gov.br/ccivil_03/_ato2023-2026/2026/mpv/mpv1394.htm). A aplicação dessa norma à publicidade da licença de um CRM é uma questão jurídica separada; não dê parecer nem extrapole o texto.
- Política comercial registrada a partir do pacote do dono: não direcionar campanhas de venda do CAIYUAN ao público brasileiro até orientação jurídica. É uma diretriz conservadora de negócio, não uma conclusão de que a MP rege a venda do CRM. Isso não significa que a página tenha bloqueio geográfico: não foi encontrado bloqueio técnico por país no site.
- Não prometa que o produto autoriza operação de apostas em qualquer país. O comprador é responsável por licenças e leis locais.

## 8. Idiomas e acessibilidade

- Interface, textos de produto e tutoriais contemplam `pt-BR`, `en`, `zh-CN` e `es` quando fizerem parte da entrega.
- Chinês usa o glossário oficial em `docs/GLOSSARIO.md`. Termo ausente deve ser marcado “a validar com nativo”; não improvise tradução técnica.
- Para alteração de interface, preserve o design system, verifique responsividade e acessibilidade. Para mudança visual, apresente mockup e obtenha a aprovação do dono antes de implementar.

## 9. Fontes e alegações

- Para fatos do produto, use código, testes, contratos, guias e estado publicado. Para oferta, use o material comercial vigente, conferindo divergências documentadas.
- Nunca transforme roteiro, mock, tarefa planejada ou linha de marketing em prova de função entregue.
- Registre links, arquivos e limitações no PR. Quando algo depender de decisão do dono ou revisão jurídica, mantenha como pendência; não o apresente como resolvido.
