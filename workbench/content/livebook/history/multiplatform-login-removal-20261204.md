# 移除多平台登录验收记录

日期：2026-12-04；Issue #261；PR #262；基线 main `146fbe3`。

## 变更与边界

删除后台 social/xcx 登录策略、第三方绑定/回调/解绑与关系查询 API、模型和 JustAuth 模块/配置/依赖；删除前端平台按钮、回调路由与白名单、个人中心第三方绑定页及 API。普通密码登录、短信/邮箱策略和 LiveBook 前台独立账号保留。

`sql/livebook_schema.sql` 更新最终形态，`sql/livebook_migration.sql` 追加 v32：移除客户端 social/xcx 授权、精确删除授权和设备字典项，`DROP TABLE IF EXISTS sys_social` 删除绑定表和所有绑定记录；不使用 CASCADE。已交付迁移与 `sql/postgres/` 不变。

## 构建与单元测试

| 实际命令 | 结果 |
|---|---|
| `cd livebook-backend && ./mvnw.cmd -DskipTests compile` | 33 模块 BUILD SUCCESS |
| `cd livebook-backend && ./mvnw.cmd -pl livebook-modules/livebook-core -am -DskipTests compile` | 模块及依赖 BUILD SUCCESS |
| `cd livebook-backend && ./mvnw.cmd -DskipTests=false test` | 全反应器 BUILD SUCCESS，无失败和错误 |
| `cd livebook-backend && ./mvnw.cmd -DskipTests clean package` | 33 模块 BUILD SUCCESS，生成新 jar；此命令跳过测试，测试结果以单独 test 命令为准 |
| `cd plus-ui && pnpm install --frozen-lockfile` | 退出 0，锁文件未改动 |
| `pnpm lint` / `pnpm build:prod` | 退出 0；构建有原有 CSS `:deep` 警告 |
| `pnpm test` | 39 文件、421 项通过 |
| `git diff --check`、UTF-8/BOM/LF 与乱码检查 | 通过 |

## SQL 新建、升级与重入

仅在独立库 `livebook_verify_261` 执行，使用 `docker exec -i -e PGPASSWORD livebook-postgres psql -X -v ON_ERROR_STOP=1 -U <环境配置用户> -d livebook_verify_261`；凭据从主工作区 `env/.env` 读取，不输出。

1. 两个当前框架脚本 `postgres_ry_vue.sql`、`postgres_ry_ai.sql` 初始化后，本分支 schema 连续执行两次、migration 连续执行两次，全部退出 0。
2. 检查 `to_regclass('public.sys_social') IS NULL` 为 true；两个授权字典项和 xcx 设备字典项剩余数为 0。
3. 重建独立库，用变更前 schema 初始化并插入一条不含真实令牌的模拟绑定；执行本分支 v32，再双跑 migration，表与绑定记录均删除，授权项清理结果相同。
4. 删除语句无 CASCADE；未在共享库执行 DDL 或业务写入。

全表注释查询发现既有框架基线有 4 张表、109 个字段缺注释，已由独立 Bug #263 追踪，本次未修改这些表。

## 独立镜像和真实环境

- `docker build -t livebook/verify-261-server:6.0.0 livebook-admin/` 成功，使用本分支新 jar。镜像 ID `sha256:586db8ddd06d6f69bac67325766e30b16f7ec1dca79d3622829d11e833a053c7`。
- 核对 jar 内两个环境配置与源码：差异仅为 POM 定义的 Maven `@...@` 资源过滤和文件尾空白；按 POM 过滤后内容完全一致。jar 内 JustAuth、common-social、SysSocial 条目均为 0。
- 使用 `.ai-tmp/compose-261.json` 启动独立 app、web、Redis；后端 `127.0.0.1:18091`、前端 `127.0.0.1:18092`；连接独立验证库，Redis 为独立容器，无业务写入共享 Redis/MinIO。
- 最初空库页面发现消息盒子缺 `sys_message_read`。只读查询确认已部署库有该表，版本库脚本缺失。为验证升级场景，用 `pg_dump --schema-only --table=public.sys_message_read --no-owner --no-privileges` 只读提取已部署结构并导入验证库；没有复制任何消息或用户业务数据。新库初始化缺口单独由 #263 追踪。
- `E2E_BASE_URL=http://localhost:18092 pnpm test:e2e`：14 项通过；4 个专用 PDF 样书用例因缺少专用 fixture 跳过。这 4 项不属于本次登录移除验收范围。

## 真实 HTTP 定向验收

以下请求均指向 `http://localhost:18091`，后台登录使用与前端相同的 RSA/AES 请求加密；仅记录状态和业务码，不记录凭据或 token。

| 请求 / 场景 | HTTP 状态 / 关键结果 |
|---|---|
| `POST /auth/login`，password | 200 / code 200，签发后台 token |
| `GET /auth/binding/github` | 200 / code 404，无对应路由 |
| `POST /auth/social/callback` | 200 / code 404，无对应路由 |
| `DELETE /auth/unlock/261` | 200 / code 404，无对应路由 |
| `GET /system/social/list` | 200 / code 404，无对应路由 |
| `POST /auth/login`，social / xcx | 200 / code 500，均拒绝签发 token（沿用现有业务错误响应约定） |
| `POST /livebook/front/auth/register`、`/login` | 200 / code 200，前台账号正常注册及登录 |
| `GET /livebook/front/auth/me`，前台 token | 200 / code 200 |
| 后台账号登录前台 / 前台账号登录后台 | 200 / code 500，均拒绝 |
| 前台 token 访问 `GET /system/user/getInfo` | 200 / code 403 |
| 前台/后台各自 logout 后使用旧 token | 200 / code 401 |

使用临时 Node/Playwright 验收脚本 `node .ai-tmp/auth-acceptance.cjs`：20 项检查通过，脚本在会话结束前清理；详细无秘密结果与截图保留在主工作区 `.ai-out/261-auth-validation/`，不入库。

## 浏览器主路径、异常态与空态

- 登录页无第三方按钮，密码登录可到后台首页。
- 错误密码显示错误且保持登录页。
- 个人中心无“第三方应用”页签，仍有基本资料、修改密码、在线设备；升级验证环境下无未知异常提示。
- 无书目的前台书柜空态可渲染，无未捕获浏览器异常。
- 截图：`261-login.png`、`261-login-invalid.png`、`261-profile.png`、`261-library-empty.png`。

## 已验证 / 未验证 / 阻塞

- 已验证：上述本次范围的构建、测试、SQL、镜像、真实 HTTP 和浏览器路径。
- 未验证：本次范围无；PDF 专用样书用例属于其它专题，未配置 fixture；短信/邮件第三方服务不在本次改动内，未做外部供应商发送实测。
- 阻塞：本次范围无。全新框架库缺表和注释问题属于既有部署基线，由 #263 独立追踪，不把升级验证结果表述为全新安装完整性通过。

## 收尾与回滚

独立 app/web/Redis 使用 Compose down（不带 -v）停止；验证数据库在停止连接后删除；临时脚本和 Compose 文件清理，截图留在主工作区输出目录。共享 `livebook` 中的 `sys_social` 未删除。

代码可通过回退本次 Squash 提交恢复。实际环境执行 v32 前须先备份绑定表和相关客户端/字典配置；执行后只有恢复数据库备份才能找回绑定记录，回退代码不能恢复数据。
