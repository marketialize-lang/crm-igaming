# 更新 — 自身安全,自动回滚

> 本指南:[pt-BR](../ATUALIZACAO.md) · [English](../en/UPDATING.md) · **中文**

本系统以**源代码**形式出售,运行在**您自己的服务器**上。卖方提供技术支持(WhatsApp 和 Telegram),但更新流程被设计为不依赖任何人也足够安全:`infra/update.sh` 脚本会自动备份、应用新版本、迁移数据库、重启、检查健康状态,**任何一步失败都会自动回滚到之前的版本,数据保持更新前的状态**。

预计用时:5 到 15 分钟(更新期间系统会暂时中断)。

## 您需要准备

- 通过 SSH 登录服务器,进入系统的安装目录(含 `.env` 文件的那个目录)。
- 从卖方收到的**新版本更新包**(`crm-X.Y.Z.tar.gz`),或代码的 git 仓库。
- 足够的磁盘空间:至少是数据库大小的两倍(备份保存在 `backups/` 中)。

## 操作步骤

1. **查看当前版本**:在面板中打开 *设置 > 授权与更新*。
2. **把更新包复制到服务器**(例如 `scp crm-1.2.0.tar.gz user@server:~/`)。
3. **先检查更新包,不做任何更改**(推荐):
   ```bash
   ./infra/update.sh ~/crm-1.2.0.tar.gz --dry-run
   ```
4. **执行更新**:
   ```bash
   ./infra/update.sh ~/crm-1.2.0.tar.gz
   ```
   如果卖方提供了更新包的哈希值,请一并校验:`--sha256 <hash>`(或在更新包旁放一个 `crm-1.2.0.tar.gz.sha256` 文件)。
   通过 git 更新:`./infra/update.sh --git`(指定版本用 `--git v1.2.0`)。
5. 脚本询问时输入 `y` **确认**(加 `--yes` 可跳过询问)。
6. 结束时会显示 `更新完成:vA -> vB`。打开面板,在 *设置 > 授权与更新* 中确认版本。

## 脚本做了什么

| 步骤 | 内容 |
|---|---|
| 1. 检查 | 文件是有效的 `.tar.gz`,不含危险路径或链接,哈希正确,并且**不比您的数据库旧**(旧版本会被拒绝)。 |
| 2. 备份 | 把数据库保存到 `backups/db-<日期>-v<版本>.dump`,把当前代码保存到 `backups/code-<日期>-v<版本>.tar.gz`。备份失败则**不做任何更改**。 |
| 3. 应用 | 用新代码覆盖旧代码。您的密钥(`.env`)和备份密钥(`infra/backup/keys`)**绝不会被改动**。 |
| 4. 构建与迁移 | 构建镜像并执行迁移。迁移会**校验已应用迁移的校验和**:如果有人改过旧的迁移文件,会拒绝执行。 |
| 5. 重启 | 启动新服务。 |
| 6. 健康检查 | 等待 `/api/v1/health` 返回 `ok`(最长 3 分钟)。 |
| 7. 自动回滚 | 以上任何一步失败:恢复第 2 步的数据库和代码,启动旧版本并再次检查健康状态。 |

只保留最近 5 份备份(可用 `--keep N` 调整)。

## 更新后撤销

如果更新成功但您想退回(例如使用中才发现问题):

```bash
./infra/update.sh --rollback
```

这会恢复**最近一次备份**:更新之后产生的数据将丢失。脚本会先询问确认。

## 本地修改

由于您拥有源代码,可能修改过文件。通过更新包升级会用新版本**覆盖**各应用的 `src` 目录;您的版本保存在 `backups/code-*.tar.gz` 中。通过 git 更新时,如果存在未提交的更改(`git status`),脚本会拒绝运行。

## 出现问题时

- **自动回滚成功**:脚本以退出码 1 结束,并提示「已回滚到之前的版本」。请在日志中查找原因:`docker compose -f infra/docker-compose.yml --env-file .env logs --tail=200 api migrate`。
- **回滚也失败**(退出码 3):备份仍在 `backups/` 中,见下文。
- **「已有更新正在进行」**:确认没有其他更新在运行后,删除 `backups/.update.lock`。

## 手动恢复

先停止系统(`docker compose -f infra/docker-compose.yml --env-file .env down`),只启动数据库并恢复:

```bash
docker compose -f infra/docker-compose.yml --env-file .env up -d --wait postgres redis
docker compose -f infra/docker-compose.yml --env-file .env exec -T -e PGPASSWORD="$(grep ^OWNER_DB_PASSWORD= .env | cut -d= -f2-)" postgres \
  psql -U crm_owner -d crm -c "drop schema public cascade; create schema public;"
docker compose -f infra/docker-compose.yml --env-file .env exec -T -e PGPASSWORD="$(grep ^OWNER_DB_PASSWORD= .env | cut -d= -f2-)" postgres \
  pg_restore -U crm_owner -d crm --no-owner < backups/db-YYYYMMDD-HHMMSS-vX.Y.Z.dump
tar -xzf backups/code-YYYYMMDD-HHMMSS-vX.Y.Z.tar.gz        # 恢复之前的代码
./infra/install.sh                                           # 重新构建并启动
```

恢复 R2 加密备份时，请使用一次性恢复服务。日常备份服务仍使用只读角色 `crm_backup`；`crm_owner` 密码仅在本次临时容器运行期间提供：

```bash
docker compose -f infra/docker-compose.yml --env-file .env up -d --wait postgres redis
docker compose -f infra/docker-compose.yml --env-file .env --profile backup-restore run --build --rm backup-restore restore crm/YYYY-MM-DDTHHMMSSZ.dump.age
```

此操作会替换数据库中对应的对象。执行前请保持应用停止，并确认备份文件名无误。

## 最佳实践

- 把 `backups/` 文件夹复制到**服务器之外**(或使用 Cloudflare R2 每日备份,见 `INSTALLATION.md`)。只存在同一台服务器上的备份,无法在服务器丢失时保护您。
- 选择业务低谷时段更新。请让站点平台重发系统中断期间发送失败的事件:重发是安全的,相同的 `event_id` 不会重复入库(见事件契约)。
- 拿不准时,先加 `--dry-run` 运行。

产品未来更新永久免费。终身支持包括使用问题、系统错误，以及通过消息帮助客户的技术人员。支持范围和可配置的工作日首次回复时限请见 `docs/zh/venda/LIFETIME-SUPPORT.md`。
