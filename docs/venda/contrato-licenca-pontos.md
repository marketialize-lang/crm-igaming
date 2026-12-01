# Pontos que o contrato de licença precisa ter

> **Não é parecer jurídico.** É a lista de pontos para levar a um advogado antes da 1ª venda. Revisão jurídica recomendada também sobre a exposição do vendedor em mercados onde apostas online são proibidas (ex.: Brasil — MP 1.394/2026; Índia — Online Gaming Act 2025).

## 1. Partes e identificação (KYB)
- Contrato só com **pessoa jurídica identificada**: razão social, país de registro, número de registro, endereço, beneficiário final (quem controla a empresa), representante com poderes.
- Cópia dos documentos de constituição e, quando houver, da **licença de jogo** de cada marca.
- Direito do licenciante de **recusar ou encerrar** a venda se a identificação não for completa ou verdadeira.

## 2. Objeto e escopo da licença
- Licença **perpétua, não exclusiva e intransferível** de uso do software e do código-fonte.
- **Por marca/casa** (conforme o plano): lista das marcas cobertas em anexo; marca nova = aditivo ou plano maior.
- Permitido: modificar o código para uso próprio, hospedar em servidor próprio ou contratado.
- **Proibido**: revender, sublicenciar, distribuir ou publicar o código ou derivados; remover avisos de copyright e de licenças de terceiros; usar para criar produto concorrente.
- Licenças de componentes de terceiros listadas em anexo (inventário). **Módulos de terceiros com licença própria** (ex.: plugin QR) regidos pelas licenças deles.

## 3. Uso permitido e proibições
- Uso **somente em operação legal** onde o cliente opera, com as licenças e autorizações exigidas pela lei local de cada país e de cada mercado-alvo.
- **Proibido o uso para golpe, fraude, lavagem de dinheiro, financiamento ilícito, exploração de pessoas, ou qualquer atividade ilegal**, e proibido oferecer o serviço a menores ou a pessoas autoexcluídas.
- Proibido usar o sistema para contornar bloqueios de autoridades, sanções, KYC/AML ou regras de plataformas (Meta/WhatsApp e outras).
- Declaração do cliente de que **não opera em mercado onde a atividade é proibida** (ou que assume integralmente esse risco), e de que não está sujeito a sanções.

## 4. Revogação
- **Rescisão imediata e revogação da licença** em caso de: uso proibido (item 3), informação falsa no KYB, revenda ou vazamento do código, falta de pagamento.
- Na revogação: fim do suporte e das atualizações, obrigação de cessar o uso e destruir as cópias, sem reembolso.
- Chave de licença offline (opcional) pode ser invalidada em novas versões.

## 5. Responsabilidades do cliente (operador)
- **Licenças de jogo**, tributos e conformidade em cada país.
- **Base legal e consentimento** dos jogadores para tratamento de dados e para receber mensagens (WhatsApp, e-mail, SMS); respeito a opt-out.
- Respeito a **jogo responsável**: não desativar a supressão de autoexcluídos, menores e opt-out; manter a trava de risco conforme a lei local.
- Regras das plataformas (Meta, WhatsApp, provedores de pagamento): **aprovações e consequências** (inclusive banimento de números e contas) são do cliente.
- Segurança da própria instalação: servidor, acessos, backups, senhas, chaves.

## 6. Dados e privacidade
- O cliente é o **controlador** dos dados; o licenciante **não acessa** os dados de produção (o sistema roda no servidor do cliente).
- Se houver suporte com acesso, é só com autorização escrita, pelo tempo necessário e com registro; aplicar um acordo de tratamento de dados (DPA) quando a lei exigir (LGPD, GDPR e equivalentes).

## 7. Suporte, atualizações e limites
- Suporte vitalício ao produto pelos canais configurados pelo vendedor. Escopo, exclusões e prazo de primeira resposta configurável em dias úteis constam em `SUPORTE-VITALICIO.md`.
- Atualizações futuras do produto são gratuitas. O cliente aplica cada versão pelo `infra/update.sh`, que faz backup e tenta restaurar a versão anterior em caso de falha.
- Não há garantia de resultado financeiro. Não há garantia de devolução.
- Limitação de responsabilidade ao **valor pago** pela licença; exclusão de lucros cessantes e danos indiretos.
- Nenhuma responsabilidade por mudanças de lei, bloqueios, banimentos de plataformas ou ações de terceiros.

## 8. Módulo de WhatsApp por QR Code (opcional)
- Entregue como **plugin separado**, desligado por padrão.
- O cliente assina um **aceite de risco específico**: uso não oficial que pode violar os termos do WhatsApp e causar **banimento de números**; envio só para quem deu opt-in; o licenciante não oferece recurso para evitar banimento.
- Licença do plugin e das bibliotecas dele (incluindo componentes GPL) informadas por escrito.

## 9. Suporte, atualizações e entrega
- Escopo da licença (versão, todos os módulos e casas ilimitadas); a instalação cabe ao técnico do cliente. O vendedor presta suporte vitalício conforme `SUPORTE-VITALICIO.md`.
- Suporte e atualizações conforme pacote contratado (prazo, canal, idioma, horário).

## 10. Pagamento
- Valores, moeda, parcelas e marcos (assinatura / entrega).
- Pagamento só a partir de conta da **empresa identificada** no KYB.

## 11. Lei aplicável e foro
- Definir lei aplicável e foro ou arbitragem internacional (ex.: Singapura ou Hong Kong para clientes asiáticos), com idioma do contrato (EN + versão em 中文 de cortesia; prevalece o inglês).

## 12. Confidencialidade e propriedade intelectual
- O código, a documentação e o know-how são confidenciais e de propriedade do licenciante; o cliente só tem a licença de uso.
- Customizações pagas pelo cliente: definir de quem é a propriedade.
