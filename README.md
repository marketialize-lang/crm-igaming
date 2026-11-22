# CRM para operadores de iGaming — v1.0

CRM **self-hosted, white-label e vitalício** para donos de casas de apostas: Kanban de jogadores por temperatura que se move sozinho, disparos automáticos de WhatsApp, influenciadores com comissão, Pixel da Meta e uma camada de dinheiro (receita em risco, fila do dia, saúde do bônus, pagamentos, cohort, relatório diário). Interface em **português, English e 中文**.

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

## Começar

- Instalação em servidor: `docs/INSTALACAO.md` (en: `docs/en/`, 中文: `docs/zh/`)
- Conectar a casa (para o programador da plataforma): `docs/CONTRATO-DE-EVENTOS-V1.md`
- Checklist de produção: `docs/CHECKLIST-PRODUCAO.md`
- Desenvolvimento local: README de cada app

## Qualidade (v1.0)

268+ testes automatizados (API 123, gateway 46, comissão 55, meta-capi 25, simulador 15, shared 13), QA de ponta a ponta com 110 mil eventos, 3 auditorias de segurança. Relatórios em `docs/avaliacao/`.

## Licença

Código proprietário, licenciado por contrato. Licença de uso validada offline (Ed25519). O plugin `whatsapp-qr` tem licença própria.
