# Central separada do proprietário

A central administrativa do CAIYUAN fica em um hostname próprio. A tela `/owner` usa um layout e uma entrada de login separados do CRM de cada cliente; a autorização continua exigindo papel `owner` e correspondência exata com `PRODUCT_OWNER_ADMIN_EMAIL` na API.

## Ativar em instalação própria

1. Defina `PRODUCT_OWNER_ADMIN_EMAIL` com o e-mail da conta proprietária autorizada.
2. Defina `OWNER_CONSOLE_HOST` apenas com o hostname, por exemplo `owner.caiyuan.fun` (sem `https://` e sem caminho).
3. Em `CRM_PROXY_MODE=tunnel`, no painel do Cloudflare Zero Trust, adicione um Public Hostname `owner.caiyuan.fun` no mesmo tunnel e aponte o serviço para `http://proxy:80`.
4. Em `CRM_PROXY_MODE=https`, o proxy cria um site HTTPS separado para `OWNER_CONSOLE_HOST`; o DNS desse hostname precisa apontar para o servidor.
5. Rode o atualizador normal do projeto para reconstruir a API e o web e reiniciar os serviços. Abra `https://owner.caiyuan.fun`; em desenvolvimento local, use `http://localhost:8080/owner`.

Instalações distribuídas mantêm `PRODUCT_OWNER_ADMIN_EMAIL` e `OWNER_CONSOLE_HOST` vazios por padrão. Quando definido, `OWNER_CONSOLE_HOST` também libera somente a origem HTTPS desse host na proteção CSRF da API. O subdomínio não substitui a autorização da API. O cookie de sessão é host-only: entrar no CRM e entrar na central são sessões independentes no navegador.

## Escopo atual

A central reúne métricas, globo por país, registro auditável de vendas e marcos da licença e acesso aos testes hospedados. O globo só exibe atividade disponível nas fontes atuais; ele não inventa eventos nem substitui uma conexão de pagamento. Dados de jogadores e credenciais do lead não entram na central.

Datas e fusos inválidos agora são informados separadamente. Se a API não puder carregar as métricas, a cartografia continua visível com o estado indisponível, sem apresentar atividade fictícia.
