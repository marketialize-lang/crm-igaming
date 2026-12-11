# Actualización — segura por sí sola, con reversión automática

> Esta guía: [pt-BR](../ATUALIZACAO.md) · [English](../en/UPDATING.md) · [中文](../zh/UPDATING.md) · **español**

El sistema se vende como **código fuente** y corre en **su propio servidor**. El vendedor da soporte (WhatsApp y Telegram), pero la actualización se diseñó para ser segura sin depender de nadie: el script `infra/update.sh` hace respaldo, aplica la versión nueva, migra la base de datos, reinicia, verifica la salud y, **si cualquier paso falla, vuelve solo a la versión anterior con los datos de antes**.

Tiempo estimado: 5 a 15 minutos (el sistema queda fuera de línea durante la actualización).

## Qué necesita

- Acceso al servidor por SSH, en la carpeta donde se instaló el sistema (la que tiene el archivo `.env`).
- El **paquete de la nueva versión** (`crm-X.Y.Z.tar.gz`) que recibió del vendedor, o el repositorio git del código.
- Espacio libre en disco: al menos el doble del tamaño de la base de datos (el respaldo queda en `backups/`).

## Paso a paso

1. **Vea la versión instalada**: en el panel, *Configuración > Licencia y actualizaciones*.
2. **Copie el paquete al servidor** (por ejemplo con `scp crm-1.2.0.tar.gz usuario@servidor:~/`).
3. **Revise el paquete sin cambiar nada** (recomendado):
   ```bash
   ./infra/update.sh ~/crm-1.2.0.tar.gz --dry-run
   ```
4. **Actualice**:
   ```bash
   ./infra/update.sh ~/crm-1.2.0.tar.gz
   ```
   Si el vendedor informó el hash del paquete, verifíquelo: `--sha256 <hash>` (o deje un archivo `crm-1.2.0.tar.gz.sha256` al lado).
   Para actualizar desde git: `./infra/update.sh --git` (o `--git v1.2.0` para una versión específica).
5. **Confirme** con `s` cuando el script pregunte (o use `--yes` para no preguntar).
6. Al final aparece `Atualizado: vA -> vB`. Abra el panel y verifique la versión en *Configuración > Licencia y actualizaciones*.

## Qué hace el script

| Etapa | Qué ocurre |
|---|---|
| 1. Verifica | El archivo es un `.tar.gz` válido, sin rutas peligrosas ni enlaces, con el hash correcto y **no es más antiguo que su base de datos** (una versión antigua se rechaza). |
| 2. Respaldo | Guarda la base en `backups/db-<fecha>-v<versión>.dump` y una copia del código actual en `backups/code-<fecha>-v<versión>.tar.gz`. Si el respaldo falla, **no se cambia nada**. |
| 3. Aplica | Copia el código nuevo encima. Sus secretos (`.env`) y las claves de respaldo (`infra/backup/keys`) **nunca se tocan**. |
| 4. Construye y migra | Construye las imágenes y ejecuta las migraciones. El migrate **valida el checksum** de las migraciones ya aplicadas: si alguien alteró una migración antigua, se rechaza. |
| 5. Reinicia | Levanta los servicios nuevos. |
| 6. Salud | Espera que `/api/v1/health` responda `ok` (hasta 3 minutos). |
| 7. Vuelve solo | Si cualquier paso anterior falla: restaura la base y el código del paso 2, levanta la versión anterior y vuelve a verificar la salud. |

Solo se conservan los 5 respaldos más recientes (`--keep N` lo cambia).

## Deshacer después de actualizar

Si la actualización pasó pero quiere volver atrás (por ejemplo, un problema que solo se ve en el uso):

```bash
./infra/update.sh --rollback
```

Esto restaura el **último respaldo**: los datos creados después de la actualización se perderán. El script pregunta antes.

## Modificaciones locales

Como tiene el código fuente, puede haber modificado archivos. La actualización por paquete **sobrescribe** las carpetas `src` de las aplicaciones con la versión nueva; su versión queda guardada en `backups/code-*.tar.gz`. En la actualización por git, el script se niega a ejecutarse si hay cambios sin guardar (`git status`).

## Si algo sale mal

- **La reversión automática funcionó**: el script termina con código 1 y el mensaje "Voltamos para a versão anterior". Vea el motivo en los registros: `docker compose -f infra/docker-compose.yml --env-file .env logs --tail=200 api migrate`.
- **La reversión también falló** (código 3): los respaldos siguen en `backups/`. Vea abajo.
- **"Já existe uma atualização em andamento"**: si está seguro de que no hay otra corriendo, borre `backups/.update.lock`.

## Restaurar manualmente

Con el sistema detenido (`docker compose -f infra/docker-compose.yml --env-file .env down`), levante solo la base y restaure:

```bash
docker compose -f infra/docker-compose.yml --env-file .env up -d --wait postgres redis
docker compose -f infra/docker-compose.yml --env-file .env exec -T -e PGPASSWORD="$(grep ^OWNER_DB_PASSWORD= .env | cut -d= -f2-)" postgres \
  psql -U crm_owner -d crm -c "drop schema public cascade; create schema public;"
docker compose -f infra/docker-compose.yml --env-file .env exec -T -e PGPASSWORD="$(grep ^OWNER_DB_PASSWORD= .env | cut -d= -f2-)" postgres \
  pg_restore -U crm_owner -d crm --no-owner < backups/db-AAAAMMDD-HHMMSS-vX.Y.Z.dump
tar -xzf backups/code-AAAAMMDD-HHMMSS-vX.Y.Z.tar.gz        # devuelve el código anterior
./infra/install.sh                                           # reconstruye y levanta
```

Para restaurar una copia cifrada de R2, use el servicio de recuperación de una sola ejecución. El servicio diario conserva el rol de solo lectura `crm_backup`; la contraseña de `crm_owner` solo se entrega al contenedor temporal durante este comando:

```bash
docker compose -f infra/docker-compose.yml --env-file .env up -d --wait postgres redis
docker compose -f infra/docker-compose.yml --env-file .env --profile backup-restore run --build --rm backup-restore restore crm/AAAA-MM-DDTHHMMSSZ.dump.age
```

La restauración sustituye los objetos correspondientes de la base de datos. Mantenga detenida la aplicación y confirme el nombre del archivo antes de ejecutarla.

## Buenas prácticas

- Copie la carpeta `backups/` **fuera del servidor** (o use el respaldo diario en Cloudflare R2, vea `INSTALACION.md`). Un respaldo solo en el mismo servidor no protege contra la pérdida del servidor.
- Actualice en un horario de poco movimiento. Pida a la plataforma de la casa que reenvíe los eventos que fallaron mientras el sistema estuvo fuera de línea: reenviar es seguro, el mismo `event_id` nunca se duplica (vea el contrato de eventos).
- Ante la duda, ejecute antes con `--dry-run`.

Todas las futuras actualizaciones del producto son gratis, para siempre. El soporte de por vida cubre dudas de uso, errores del sistema y ayuda por mensaje al técnico del cliente. Consulte `docs/es/venda/SOPORTE-VITALICIO.md` para conocer el alcance y el plazo configurable de primera respuesta en días hábiles.
