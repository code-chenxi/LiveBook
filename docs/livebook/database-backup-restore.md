# LiveBook 数据库与对象存储备份恢复手册

本手册对应 Issue #69，覆盖备份口径、下载接口、MinIO 备份脚本与恢复演练步骤。

## 1. 备份口径

| 存储 | 内容 | 备份方式 | 是否纳入 |
|---|---|---|---|
| PostgreSQL | 业务与框架全部数据（`livebook_*`、`sys_*` 等） | `pg_dump -Fc` 自定义格式全库转储 | 是 |
| MinIO | 封面、媒体、书籍 PDF 等对象字节 | 数据目录归档（`backup/minio_backup.sh` archive）或 `mc mirror` 在线镜像 | 是 |
| Redis | 登录会话、权限缓存等临时状态 | 不备份，可从库与登录重建 | 否 |

数据库 dump 与 MinIO 数据目录二者一起构成完整可恢复集，缺一不可（库内只存对象 key，对象字节在 MinIO）。

## 2. 数据库备份下载

接口：`GET /livebook/backup/dump`，权限点 `livebook:backup:download`（仅管理员）。

- 服务端以 `pg_dump --format=custom --compress=6` 生成全库转储，连接参数取自应用主数据源
  （`spring.datasource.dynamic.datasource.master.*`），密码经 `PGPASSWORD` 传给子进程，不出现在命令行。
- 响应为 `application/octet-stream` 附件，文件名 `livebook-db-<yyyyMMdd-HHmmss>.dump`，临时文件发送后即删。
- 可配置项（`livebook.backup.*`）：
  - `pg-dump-path`：`pg_dump` 可执行文件路径，默认 `pg_dump`（容器部署需镜像内置 postgresql-client）；
  - `timeout-seconds`：超时秒数，默认 600，超时终止子进程。

说明：通用响应包装器会缓冲 `application/json` 响应并按 UTF-8 重写；本接口通过
`LiveBookBinaryDownloadFilter` 强制二进制内容类型，保证流式直通、不发生字节损坏。

## 3. MinIO 备份

脚本：`backup/minio_backup.sh`（与 `backup/auto_backup.sh` 的数据库 dump 配套）。

```bash
# 数据目录归档（停机一致，推荐每日）
ENV_FILE=../env/.env ./minio_backup.sh

# 在线对象镜像（需 mc 客户端）
ENV_FILE=../env/.env MODE=mirror ./minio_backup.sh

# 自定义保留天数（archive 模式）
ENV_FILE=../env/.env RETAIN_DAYS=30 ./minio_backup.sh
```

- 凭据取自环境文件（默认 `../env/.env`，生产用 `docker/.env`），脚本不硬编码秘密。
- archive 模式：MinIO 官方镜像为 distroless（无 tar），脚本先用 `docker cp` 导出 `/data` 到临时目录，
  再在本机 `tar czf` 归档并生成 `sha256` 校验文件；产物落 `backup/auto/`（`.gitignore` 已忽略）。
- mirror 模式：按对象复制，可在线执行。
- crontab 示例：`45 3 * * * cd /path/to/LiveBook/backup && ./minio_backup.sh >> auto_backup.log 2>&1`

## 4. 恢复流程

### 4.1 数据库

1. 维护窗口内先做一次保险 dump（即便已有下载件）。
2. 恢复到临时库演练（不得直接覆盖共享库）：

```bash
docker exec livebook-postgres createdb livebook_restore_xx
PGPASSWORD="***" pg_restore -h 127.0.0.1 -p 5432 -U postgres \
  -d livebook_restore_xx --no-owner --no-privileges livebook-db-20261126-1307.dump
```

3. 抽查：关键表行数与源库一致、抽样业务字段哈希一致。
4. 确认无误后再切换正式库（停应用 → 恢复 → 启动），恢复完成删除临时库。

### 4.2 MinIO

- archive 产物恢复：停 MinIO → 清空/备份现有数据目录 → 解包 `minio-*.tar.gz` 回填数据目录 → 启动。
- mirror 产物恢复：`mc mirror backup/auto/minio-mirror/<stamp> <alias>/ruoyi`。
- 桶保持私有，不得 `mc anonymous set download`。

## 5. 2026-11-26 演练记录（验证库，非共享库）

- 下载：`GET /livebook/backup/dump` → 200，662,463 字节，与服务器端产物大小完全一致；`pg_restore -l` 列出 1,863 条 TOC。
- 恢复：`pg_restore` 进入临时库 `livebook_restore_69`，退出码 0。
- 抽查（源库 `livebook_verify_69` vs 临时库）：`livebook_book` 10/10、`sys_menu` 187/187、
  `sys_role_menu` 148/148、`sys_user` 3/3；`livebook_book` 内容哈希 `0d28bdb076feaf2b1f23871cb15e4ae3` 两侧一致。
- MinIO：archive 模式产出 1,557 KB tar（254 条目）且 `sha256sum -c` 通过；演练后临时库与产物均已清理。
- 说明：PDF/OCR 校对数据在演练库中尚无业务行（#50 文件表已建但未导入真实 PDF），对象字节与库内引用一致性
  抽查以现有媒体对象为准；生产演练应补录真实 PDF 后再复核哈希。

## 6. 注意事项

- 共享库 `livebook` 上禁止恢复、清表与 DDL 试验；演练一律使用 `livebook_restore_*` 临时库。
- Redis 不纳入备份，恢复后用户需重新登录。
- 备份产物含业务数据，禁止入库、复制进 `docs/` 或上传公共位置。
- 容器部署若镜像无 `pg_dump`，需在镜像中补充 postgresql-client（属部署侧改造，单独 Issue 跟踪）。
