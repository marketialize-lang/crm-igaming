<p align="center"><img src="apps/web/public/brand/logo-horizontal-escuro.jpg" width="720" alt="CAIYUAN 财源"></p>

# CAIYUAN 财源 — CRM de jogadores para operadores de iGaming (v1.3)

> 财源 = "fonte de riqueza" (财源广进). Marca: `apps/web/public/brand/`.

CRM **self-hosted, white-label e vitalício** para donos de casas de apostas, vendido como **código-fonte**: cada dono **instala no próprio servidor** (os dados nunca saem dele) com **suporte do vendedor**, e o sistema se explica sozinho para reduzir chamados, em pt-BR, English, 中文 e Español: assistente de primeira configuração, tutoriais em vídeo e texto, ajuda "?" em cada página e atualização com backup e volta automática. Recursos: Kanban de jogadores por temperatura que se move sozinho, disparos automáticos de WhatsApp, influenciadores com comissão, Pixel da Meta e uma camada de dinheiro (receita em risco, fila do dia, saúde do bônus, pagamentos, cohort, relatório diário). Interface em **português, English e 中文**.

## Componentes

| Pasta | O que é |
|---|---|
| `apps/api` | API NestJS + PostgreSQL (RLS por tenant) + Redis/BullMQ + WebSocket |
| `apps/web` | Painel Next.js (pt-BR / en / zh-CN) |
| `apps/whatsapp-gateway` | Envio e recebimento de WhatsApp (Cloud API oficial + simulado) |
| `apps/meta-capi` | Envio de cadastros e depósitos para a Meta Conversions API |
| `apps/simulator` | Casa de apostas simulada para testes e demonstração |
| `packages/shared` | Contrato de eventos, tipos e utilitários comuns |
| `packages/commission` | Motor de comissão (influenciadores e equipe), aritmética exata |
| `plugins/whatsapp-qr` | Conector opcional por QR Code (licença separada, GPL — ver NOTICE) |
| `infra/` | Docker Compose, Cloudflare Tunnel, backup, instalador |
| `docs/` | Instalação, contrato de eventos, contratos internos, specs, segurança, venda |

## Como usar (modelo de venda)

- **Instalação no servidor do próprio cliente** (VPS + Docker, ~30 min): `./infra/install.sh`. É o modelo principal.
- **Teste de 2 dias** = uma **licença de teste instalada no servidor do cliente**; a licença definitiva é carregada depois em *Configurações > Licença e atualizações*, sem reinstalar.
- **Teste grátis hospedado** (`install.sh --trial`, `docs/OPERACAO-TRIAL.md`) é **opcional e não é o modelo principal**: serve só ao vendedor que queira uma demonstração na própria infraestrutura.
- **Atualizações seguras sozinhas**: `./infra/update.sh pacote.tar.gz` (backup, migração, verificação de saúde e volta automática). Guia: `docs/ATUALIZACAO.md` (en: `docs/en/UPDATING.md`, 中文: `docs/zh/UPDATING.md`).

## Começar

- Instalação em servidor: `docs/INSTALACAO.md` (en: `docs/en/`, 中文: `docs/zh/`)
- Central separada do proprietário: `docs/PAINEL-PROPRIETARIO.md`
- Atualização: `docs/ATUALIZACAO.md`
- Conectar a casa (para o programador da plataforma): `docs/CONTRATO-DE-EVENTOS-V1.md`
- Checklist de produção: `docs/CHECKLIST-PRODUCAO.md`
- BM de disparo (WhatsApp oficial): `docs/BM-DISPARO.md` (en: `docs/en/BM-BROADCAST.md`, 中文: `docs/zh/BM-BROADCAST.md`)
- Canais grátis (e-mail, notificação, pop-up): `docs/CANAIS-GRATIS.md` (en/中文: `FREE-CHANNELS.md`)
- Agente de IA com chave própria: `docs/IA.md` (en/中文: `AI.md`)
- Chefe no bolso (Telegram/WhatsApp do dono, aprovar por código, voz): `docs/CHEFE-NO-BOLSO.md` (en/中文: `POCKET-BOSS.md`)
- SMS com o seu provedor: `docs/SMS.md` (en/中文: `SMS.md`)
- Código do site (SDK e token do jogador): `docs/SDK-DO-SITE.md` (en/中文: `SITE-SDK.md`)
- Tutoriais em vídeo (pt/en/中文) dentro do painel, em **Tutoriais**; para regravar: `scripts/tutorials/build-all.sh`
- Desenvolvimento local: README de cada app

## Qualidade (v1.0)

370 testes automatizados (API 199, gateway 56, comissão 55, meta-capi 25, simulador 15, shared 13, site-sdk 7), QA de ponta a ponta com 110 mil eventos, 3 auditorias de segurança. Relatórios em `docs/avaliacao/`.

## Licença

Código proprietário, licenciado por contrato. Licença de uso validada offline (Ed25519). O plugin `whatsapp-qr` tem licença própria.
