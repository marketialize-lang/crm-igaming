# Canais grátis: e-mail, notificação web (Web Push) e pop-up

> Este sistema roda no **seu próprio servidor**, com suporte direto do vendedor. O script do site é instalado pelo seu programador (veja [SDK-DO-SITE.md](SDK-DO-SITE.md)).
> Versões: [en](en/FREE-CHANNELS.md) · [中文](zh/FREE-CHANNELS.md).

E-mail, notificação no navegador (Web Push) e pop-up no site **não têm custo por mensagem**. Servem para o que não precisa de WhatsApp e como alternativa quando uma janela paga não vale a pena.

Menu: **Canais**. Escolha a casa e configure cada canal.

## Passo a passo
1. **E-mail**: use o SMTP da instalação ou informe o SMTP próprio da casa, preencha o remetente e salve. Envie um teste.
2. **Notificação**: ligue o canal; o sistema gera as chaves VAPID da instalação. O jogador precisa aceitar a notificação no site.
3. **Pop-up**: ligue o canal e defina por quantas horas a mensagem fica disponível.
4. **SDK do site** (pop-up e notificação): siga as instruções em Canais e em [SDK-DO-SITE.md](SDK-DO-SITE.md) e peça ao programador para colocá-lo nas páginas da casa.
5. Nas réguas e campanhas, escolha a ordem dos canais. Marque **somente grátis** para nunca gastar com WhatsApp (inclua ao menos e-mail, notificação web ou pop-up, com o texto).

## Dicas
- O pop-up só aparece quando o jogador volta ao site; a notificação exige que ele tenha aceitado antes.
- Escreva o assunto e o texto do e-mail nos idiomas dos seus jogadores.
- Use um domínio de e-mail com SPF, DKIM e DMARC configurados para não cair no spam.
- "Entregue" no e-mail significa aceito pelo servidor SMTP; "aberto" depende de imagens e pode ser inflado por proteções de privacidade.
