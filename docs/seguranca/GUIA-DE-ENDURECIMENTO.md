# Guia de endurecimento da instalação

> Para o técnico que instala e mantém o CRM. Idiomas: **Português** · [中文](GUIA-DE-ENDURECIMENTO.zh-CN.md)
> Marque cada item ao instalar e revise a lista **uma vez por mês**. Itens com 🗓️ dependem de recursos das próximas versões.

## 1. Servidor

- [ ] VPS dedicado ao CRM (não divida com o site da casa nem com outros sistemas).
- [ ] Sistema operacional com atualizações automáticas de segurança ligadas (`unattended-upgrades` no Ubuntu/Debian).
- [ ] Acesso SSH **só por chave** (`PasswordAuthentication no`), sem login direto de `root`, porta SSH restrita por firewall aos IPs da sua equipe técnica.
- [ ] Firewall do servidor (`ufw` ou do provedor) **fechando tudo** que não for SSH. Com Cloudflare Tunnel, **nenhuma porta** de entrada além do SSH precisa ficar aberta.
- [ ] Disco do servidor criptografado, se o provedor oferecer.
- [ ] Relógio sincronizado (NTP). As assinaturas da integração têm validade de 5 minutos.

## 2. Modo de acesso (escolha um)

- [ ] **Recomendado:** `./infra/install.sh --tunnel --host crm.suacasa.com`. O instalador solicita o token sem exibi-lo; não o passe como argumento. O painel só sai pela Cloudflare (HTTPS, proteção DDoS e firewall); o proxy local fica preso em `127.0.0.1`.
- [ ] Alternativa: `--domain crm.suacasa.com --email voce@suacasa.com` (HTTPS direto, abre 80/443). Nunca publique o painel em HTTP.
- [ ] `--local` e `--demo` são **só para teste**: nunca use com dados reais. O modo demonstração acelera o relógio do sistema.
- [ ] Na Cloudflare: ative **WAF**, **Bot Fight Mode** e, se possível, **Cloudflare Access** (login extra antes do painel) para a equipe interna.

## 3. Segredos

- [ ] O instalador gera os segredos no `.env` (`APP_ENCRYPTION_KEY`, `SESSION_SECRET`, senhas do banco e do Redis). **Não reaproveite** segredos de outra instalação.
- [ ] `.env` com permissão `600`, dono `root`. Nunca envie o `.env` por WhatsApp, Telegram ou e-mail.
- [ ] Guarde uma cópia do `.env` **fora do servidor**, num cofre de senhas. Sem a `APP_ENCRYPTION_KEY` os celulares e e-mails criptografados **não podem ser recuperados**.
- [ ] A API e o processador de filas usam só o usuário restrito do banco (`crm_app`). O usuário dono do banco serve apenas para a migração — não use em scripts do dia a dia.

## 4. Usuários e permissões

- [ ] Troque a senha temporária no primeiro acesso (o sistema obriga).
- [ ] Senhas longas e únicas (12+ caracteres); use um gerenciador de senhas.
- [ ] Cada pessoa com **o seu próprio usuário**. Nada de login compartilhado.
- [ ] **Menor privilégio:** atendente como Atendente; acesso só às casas em que trabalha. Exportar e ver celular completo só para quem precisa.
- [ ] Ajuste o **limite de celulares visualizados** (Configurações → Segurança) ao tamanho da equipe.
- [ ] Funcionário saiu: **desative o usuário no mesmo dia** (encerra sessões e conexões na hora).
- [ ] Revise a lista de usuários e papéis **todo mês**.
- [ ] 🗓️ Ligue 2FA para Dono e Admin assim que estiver disponível; 🗓️ lista de IPs permitidos para o painel.

## 5. Integração com a plataforma da casa

- [ ] Uma **chave de API por sistema** (produção, homologação), com nome claro.
- [ ] **Restrinja a chave aos IPs** dos servidores da plataforma.
- [ ] Guarde o segredo só no servidor da plataforma (variável de ambiente ou cofre). Nunca no código-fonte nem no aplicativo do jogador.
- [ ] **Rotação:** crie a chave nova, troque na plataforma, confirme o tráfego e revogue a antiga. Faça a cada 6 meses e sempre que alguém com acesso sair.
- [ ] Alerta "chave usada de IP novo" recebido sem explicação = **revogue a chave na hora**.

## 6. Proteção da base de jogadores

- [ ] Configure **números-isca próprios** (Configurações → Segurança): chips que você controla e monitora. Se alguém mandar mensagem para eles, a base vazou — o sistema mostra qual exportação continha aquele número.
- [ ] Exporte só o necessário (filtros) e apague os arquivos exportados do computador depois do uso.
- [ ] Trate todo alerta de exportação, de login de IP novo e de limite de celulares como incidente até explicar.
- [ ] Consulte a **auditoria** semanalmente (exportações, celulares revelados, chaves criadas, usuários criados).

## 7. Backup e restauração

- [ ] Ative o backup (`--profile backup`) para o **Cloudflare R2**.
- [ ] Gere o par de chaves `age`: no servidor fica **só a chave pública** (`BACKUP_AGE_RECIPIENT`); a **chave privada** vai para fora do servidor (cofre + cópia offline).
- [ ] Token do R2 **sem permissão de apagar**; ative o **bloqueio de objetos** do bucket com prazo igual à retenção.
- [ ] Rode a **verificação** do backup todo mês (`backup.sh verify`) e uma **restauração completa** num servidor de teste a cada 3 meses.
- [ ] Anote quanto tempo a restauração levou — esse é o seu tempo real de volta ao ar.

## 8. Atualizações

- [ ] Acompanhe as versões do CRM e aplique correções de segurança em até 7 dias.
- [ ] Antes de atualizar: backup verificado. Depois: confira login, Kanban e entrada de eventos.
- [ ] Rode `pnpm audit` (ou o relatório de dependências) a cada atualização.

## 9. Monitoramento

- [ ] Monitore `/api/v1/health` (e o do processador de filas) a cada minuto, com alerta no celular do responsável técnico.
- [ ] Alerta de disco acima de 80% (eventos e backups crescem).
- [ ] Guarde os logs dos contêineres por pelo menos 30 dias, **sem** dados pessoais (o sistema já não registra celular, e-mail nem segredos em log).
- [ ] Monitore o painel "saúde da integração": se a plataforma parar de mandar eventos, o Kanban congela.

## 10. WhatsApp

- [ ] Prefira a **API oficial** da Meta. Guarde os tokens só no painel do CRM (ficam criptografados).
- [ ] O conector por QR Code é um **plugin opcional, desligado por padrão**, com aceite de risco registrado: o número pode ser banido pelo WhatsApp e o risco é do operador.
- [ ] Não desative opt-out, horário de silêncio nem os bloqueios de jogo responsável — eles protegem os seus números e as suas contas.

## 11. Se houver um incidente

1. **Contenha:** desative o usuário suspeito, revogue chaves de API expostas, troque a senha do Dono.
2. **Preserve:** exporte a auditoria do período e os logs antes de qualquer limpeza.
3. **Investigue:** confira exportações (contatos-isca), celulares revelados e logins de IP novo.
4. **Recupere:** se precisar, restaure do backup verificado e troque **todos** os segredos do `.env` que possam ter vazado (a troca da `APP_ENCRYPTION_KEY` exige procedimento de recriptografia — 🗓️ rotação sem parada nas próximas versões).
5. **Avise:** cumpra as leis de proteção de dados dos países onde a casa opera (ex.: LGPD, GDPR) quanto a notificação de vazamento.
