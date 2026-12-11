# Atualização — segura sozinha, com volta automática

> Este guia: **pt-BR** · [English](en/UPDATING.md) · [中文](zh/UPDATING.md)

O sistema é vendido como **código-fonte** e roda no **seu próprio servidor**. O vendedor dá suporte (WhatsApp e Telegram), mas a atualização foi feita para ser segura sem depender de ninguém: o script `infra/update.sh` faz backup, aplica a versão nova, migra o banco, reinicia, confere a saúde e, **se qualquer passo falhar, volta sozinho para a versão anterior com os dados de antes**.

Tempo estimado: 5 a 15 minutos (o sistema fica fora do ar durante a atualização).

## O que você precisa

- Acesso ao servidor por SSH, na pasta onde o sistema foi instalado (a que tem o arquivo `.env`).
- O **pacote da nova versão** (`crm-X.Y.Z.tar.gz`) que você recebeu do vendedor, ou o repositório git do código.
- Espaço livre em disco: pelo menos o dobro do tamanho do banco (o backup fica em `backups/`).

## Passo a passo

1. **Veja a versão instalada**: no painel, *Configurações > Licença e atualizações*.
2. **Copie o pacote para o servidor** (por exemplo com `scp crm-1.2.0.tar.gz usuario@servidor:~/`).
3. **Confira o pacote sem alterar nada** (recomendado):
   ```bash
   ./infra/update.sh ~/crm-1.2.0.tar.gz --dry-run
   ```
4. **Atualize**:
   ```bash
   ./infra/update.sh ~/crm-1.2.0.tar.gz
   ```
   Se o vendedor informou o hash do pacote, confira junto: `--sha256 <hash>` (ou deixe um arquivo `crm-1.2.0.tar.gz.sha256` ao lado).
   Para atualizar a partir do git: `./infra/update.sh --git` (ou `--git v1.2.0` para uma versão específica).
5. **Confirme** com `s` quando o script perguntar (ou use `--yes` para não perguntar).
6. Ao final aparece `Atualizado: vA -> vB`. Abra o painel e confira a versão em *Configurações > Licença e atualizações*.

## O que o script faz

| Etapa | O que acontece |
|---|---|
| 1. Confere | O arquivo é um `.tar.gz` válido, sem caminhos perigosos nem links, com o hash certo e **não é mais antigo que o seu banco** (versão antiga é recusada). |
| 2. Backup | Salva o banco em `backups/db-<data>-v<versão>.dump` e uma cópia do código atual em `backups/code-<data>-v<versão>.tar.gz`. Se o backup falhar, **nada é alterado**. |
| 3. Aplica | Copia o código novo por cima. Seus segredos (`.env`) e as chaves de backup (`infra/backup/keys`) **nunca são tocados**. |
| 4. Constrói e migra | Constrói as imagens e roda as migrações. O migrate **valida o checksum** das migrações já aplicadas: se alguém alterou uma migração antiga, ele recusa. |
| 5. Reinicia | Sobe os serviços novos. |
| 6. Saúde | Espera `/api/v1/health` responder `ok` (até 3 minutos). |
| 7. Volta sozinho | Se qualquer passo acima falhar: restaura o banco e o código do passo 2, sobe a versão anterior e confere a saúde de novo. |

Só os 5 backups mais recentes são mantidos (`--keep N` muda isso).

## Desfazer depois de atualizar

Se a atualização passou mas você quer voltar (por exemplo, um problema só visível no uso):

```bash
./infra/update.sh --rollback
```

Isso restaura o **último backup**: os dados criados depois da atualização serão perdidos. O script pergunta antes.

## Modificações locais

Como você tem o código-fonte, pode ter alterado arquivos. A atualização por pacote **sobrescreve** as pastas `src` dos aplicativos com a versão nova; a sua versão fica guardada em `backups/code-*.tar.gz`. Na atualização por git, o script recusa rodar se houver alterações não salvas (`git status`).

## Se algo der errado

- **A volta automática funcionou**: o script termina com código 1 e a mensagem "Voltamos para a versão anterior". Veja o motivo nos registros: `docker compose -f infra/docker-compose.yml --env-file .env logs --tail=200 api migrate`.
- **A volta também falhou** (código 3): os backups continuam em `backups/`. Veja abaixo.
- **"Já existe uma atualização em andamento"**: se tem certeza de que não há outra rodando, apague `backups/.update.lock`.

## Restaurar manualmente

Com o sistema parado (`docker compose -f infra/docker-compose.yml --env-file .env down`), suba só o banco e restaure:

```bash
docker compose -f infra/docker-compose.yml --env-file .env up -d --wait postgres redis
docker compose -f infra/docker-compose.yml --env-file .env exec -T -e PGPASSWORD="$(grep ^OWNER_DB_PASSWORD= .env | cut -d= -f2-)" postgres \
  psql -U crm_owner -d crm -c "drop schema public cascade; create schema public;"
docker compose -f infra/docker-compose.yml --env-file .env exec -T -e PGPASSWORD="$(grep ^OWNER_DB_PASSWORD= .env | cut -d= -f2-)" postgres \
  pg_restore -U crm_owner -d crm --no-owner < backups/db-AAAAMMDD-HHMMSS-vX.Y.Z.dump
tar -xzf backups/code-AAAAMMDD-HHMMSS-vX.Y.Z.tar.gz        # devolve o código anterior
./infra/install.sh                                           # reconstrói e sobe
```

Para restaurar um backup criptografado do R2, use o serviço descartável de recuperação. O serviço diário continua usando o papel somente leitura `crm_backup`; a senha de `crm_owner` só é fornecida ao container durante esta execução:

```bash
docker compose -f infra/docker-compose.yml --env-file .env up -d --wait postgres redis
docker compose -f infra/docker-compose.yml --env-file .env --profile backup-restore run --build --rm backup-restore restore crm/AAAA-MM-DDTHHMMSSZ.dump.age
```

O restore substitui os objetos correspondentes no banco. Mantenha a aplicação parada e confirme o arquivo antes de executar.

## Boas práticas

- Copie a pasta `backups/` para **fora do servidor** (ou use o backup diário no Cloudflare R2, ver `INSTALACAO.md`). Backup só no mesmo servidor não protege contra perda do servidor.
- Atualize em um horário de pouco movimento. Peça à plataforma da casa para reenviar eventos que falharem enquanto o sistema esteve fora do ar: reenviar é seguro, o mesmo `event_id` nunca duplica (veja o contrato de eventos).
- Em caso de dúvida, rode antes com `--dry-run`.

As atualizações futuras do produto são grátis, para sempre. O suporte vitalício cobre dúvidas de uso, erros do sistema e ajuda por mensagem ao técnico do cliente. Consulte `docs/venda/SUPORTE-VITALICIO.md` para o escopo e o prazo configurável da primeira resposta em dias úteis.
