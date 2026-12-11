# Updating — safe on its own, automatic rollback

> This guide: [pt-BR](../ATUALIZACAO.md) · **English** · [中文](../zh/UPDATING.md)

The system is sold as **source code** and runs on **your own server**. The seller provides support (WhatsApp and Telegram), but updating is designed to be safe without depending on anyone: the `infra/update.sh` script backs up, applies the new version, migrates the database, restarts, checks health and, **if any step fails, rolls itself back to the previous version with your data as it was**.

Estimated time: 5 to 15 minutes (the system is offline while updating).

## What you need

- SSH access to the server, in the folder where the system was installed (the one with the `.env` file).
- The **new version package** (`crm-X.Y.Z.tar.gz`) you received from the vendor, or the code's git repository.
- Free disk space: at least twice the database size (the backup goes to `backups/`).

## Step by step

1. **Check the installed version**: in the panel, *Settings > License and updates*.
2. **Copy the package to the server** (for example `scp crm-1.2.0.tar.gz user@server:~/`).
3. **Check the package without changing anything** (recommended):
   ```bash
   ./infra/update.sh ~/crm-1.2.0.tar.gz --dry-run
   ```
4. **Update**:
   ```bash
   ./infra/update.sh ~/crm-1.2.0.tar.gz
   ```
   If the vendor gave you the package hash, verify it too: `--sha256 <hash>` (or leave a `crm-1.2.0.tar.gz.sha256` file next to it).
   To update from git: `./infra/update.sh --git` (or `--git v1.2.0` for a specific version).
5. **Confirm** with `y` when the script asks (or pass `--yes` to skip the question).
6. At the end you will see `Updated: vA -> vB`. Open the panel and check the version in *Settings > License and updates*.

## What the script does

| Step | What happens |
|---|---|
| 1. Checks | The file is a valid `.tar.gz`, with no dangerous paths or links, the right hash, and it is **not older than your database** (an older version is refused). |
| 2. Backup | Saves the database to `backups/db-<date>-v<version>.dump` and a copy of the current code to `backups/code-<date>-v<version>.tar.gz`. If the backup fails, **nothing is changed**. |
| 3. Apply | Copies the new code over the old. Your secrets (`.env`) and backup keys (`infra/backup/keys`) are **never touched**. |
| 4. Build and migrate | Builds the images and runs the migrations. The migrate step **validates the checksum** of already-applied migrations: if an old migration was edited, it refuses. |
| 5. Restart | Starts the new services. |
| 6. Health | Waits for `/api/v1/health` to answer `ok` (up to 3 minutes). |
| 7. Rolls back by itself | If any step above fails: restores the database and code from step 2, starts the previous version and checks health again. |

Only the 5 most recent backups are kept (`--keep N` changes that).

## Undo after updating

If the update went through but you want to go back (for example, a problem only visible in use):

```bash
./infra/update.sh --rollback
```

This restores the **latest backup**: data created after the update will be lost. The script asks first.

## Local modifications

Since you have the source code, you may have changed files. A package update **overwrites** the applications' `src` folders with the new version; your version is kept in `backups/code-*.tar.gz`. For git updates, the script refuses to run when there are uncommitted changes (`git status`).

## If something goes wrong

- **The automatic rollback worked**: the script exits with code 1 and the message "Rolled back to the previous version". Find the cause in the logs: `docker compose -f infra/docker-compose.yml --env-file .env logs --tail=200 api migrate`.
- **The rollback failed too** (code 3): the backups are still in `backups/`. See below.
- **"Another update is running"**: if you are sure nothing else is running, delete `backups/.update.lock`.

## Manual restore

With the system stopped (`docker compose -f infra/docker-compose.yml --env-file .env down`), start only the database and restore:

```bash
docker compose -f infra/docker-compose.yml --env-file .env up -d --wait postgres redis
docker compose -f infra/docker-compose.yml --env-file .env exec -T -e PGPASSWORD="$(grep ^OWNER_DB_PASSWORD= .env | cut -d= -f2-)" postgres \
  psql -U crm_owner -d crm -c "drop schema public cascade; create schema public;"
docker compose -f infra/docker-compose.yml --env-file .env exec -T -e PGPASSWORD="$(grep ^OWNER_DB_PASSWORD= .env | cut -d= -f2-)" postgres \
  pg_restore -U crm_owner -d crm --no-owner < backups/db-YYYYMMDD-HHMMSS-vX.Y.Z.dump
tar -xzf backups/code-YYYYMMDD-HHMMSS-vX.Y.Z.tar.gz        # puts the previous code back
./infra/install.sh                                           # rebuilds and starts
```

To restore an encrypted R2 backup, use the one-shot recovery service. The scheduled backup service keeps using the read-only `crm_backup` role; the `crm_owner` password is supplied only to this command's temporary container:

```bash
docker compose -f infra/docker-compose.yml --env-file .env up -d --wait postgres redis
docker compose -f infra/docker-compose.yml --env-file .env --profile backup-restore run --build --rm backup-restore restore crm/YYYY-MM-DDTHHMMSSZ.dump.age
```

This replaces matching database objects. Keep the application stopped and verify the object name before running it.

## Good practice

- Copy the `backups/` folder **off the server** (or use the daily Cloudflare R2 backup, see `INSTALLATION.md`). A backup on the same server does not protect you if you lose the server.
- Update at a quiet time. Ask the brand platform to resend any events that failed while the system was offline: resending is safe, the same `event_id` never duplicates (see the event contract).
- When in doubt, run with `--dry-run` first.

All future product updates are free, forever. Lifetime support covers usage questions, system errors and message-based help for the customer’s technician. See `docs/en/venda/LIFETIME-SUPPORT.md` for its scope and the configurable first-response target in business days.
