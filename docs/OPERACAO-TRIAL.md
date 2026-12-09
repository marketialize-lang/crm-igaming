# Avaliações por convite — operação

## Modelo

O cadastro aberto e o teste público com prazo fixo foram removidos. Só o proprietário autenticado na Central do Proprietário pode criar e acompanhar avaliações.

1. Em **Testes e convites**, crie o convite com e-mail, empresa, país, idioma, prazo de 1 a 60 dias e modo inicial.
2. O CAIYUAN envia um link individual por e-mail. Ele expira em 7 dias e só pode ser usado uma vez.
3. A pessoa abre o link, informa o nome e cria a própria senha. A senha nunca é enviada ao proprietário.
4. Em **Dados de exemplo**, a conta recebe eventos sintéticos para explorar o painel. Em **Conectar operação**, recebe uma chave de integração exibida uma única vez para ligar a própria plataforma.

## Dados e privacidade

Na avaliação hospedada, os dados ficam no servidor desta instalação e em um tenant isolado por RLS. A Central do Proprietário mostra o e-mail usado para o convite e somente status e contagens agregadas; não mostra jogadores, conversas, eventos ou credenciais da integração. O proprietário ainda administra a infraestrutura do servidor. Para produção, o cliente deve instalar o sistema no próprio servidor.

## Configuração

Configure `PRODUCT_OWNER_ADMIN_EMAIL`, `OWNER_CONSOLE_HOST`, `PUBLIC_BASE_URL`, `MAIL_TRANSPORT=smtp`, `SMTP_URL` e `MAIL_FROM` no `.env`. `PUBLIC_BASE_URL` deve ser o endereço HTTPS do painel onde o convidado ativará a conta. O SMTP precisa funcionar antes de enviar o primeiro convite; o link não é escrito em logs.

O `owner-trial-janitor` inicia junto com o Compose. Ele envia lembretes, bloqueia o tenant no fim do prazo e o apaga após o período de retenção configurado (`TRIAL_RETENTION_DAYS`, padrão de sete dias). Essa rotina filtra tenants criados por convite e não apaga avaliações de instalações de clientes. A rotina legada de limpeza do worker está restrita a contas antigas criadas pelo cadastro público.

## Acompanhar e estender

A lista da Central distingue convites pendentes, convites expirados, avaliações ativas e encerradas. O proprietário pode reenviar um convite pendente — o link anterior é invalidado — ou estender uma avaliação ativa/encerrada em 1 a 60 dias. A extensão é registrada na auditoria. Não há exportação CSV de leads nem botão de cadastro público.

Depois da ativação, a pessoa pode alterar a senha em **Configurações > Segurança**. A opção exige a senha atual; não substitui recuperação de conta quando a senha foi esquecida.

## Verificação operacional

```bash
docker compose -f infra/docker-compose.yml --env-file .env ps owner-trial-janitor api web
docker compose -f infra/docker-compose.yml --env-file .env logs --since 1h owner-trial-janitor
```

O serviço deve estar em execução e sem erros de migração. Nunca copie senha, link de convite ou segredo da chave de integração para o painel do proprietário.
