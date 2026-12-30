# Go 后台登录与会话认证实施记录（2026-12-05）

Issue #308，依赖 #307 运行时。目标是在不修改 Java 与 UI 的前提下，接通当前后台 UI 登录闭环实际调用的接口，并明确管理账号的跨 Java/Go 吊销模型。

## 1. 范围

本阶段交付以下端点，其余路径继续返回 404：

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/auth/code` | 图形验证码；`captchaEnabled=false` 时返回 `uuid:null`、`img:null` |
| POST | `/auth/login` | 验证码一次性消费、账号密码校验、签发 Go 后台会话 |
| POST | `/auth/logout` | 删除当前 Go 会话；无令牌也幂等成功 |
| GET | `/system/user/getInfo` | 当前账号资料、角色键、权限串 |
| GET | `/system/menu/getRouters` | 登录后 UI 路由守卫立即需要的菜单树 |

`/system/menu/getRouters` 不在 Issue 首段四条路径内，但 UI 登录成功后 `permission.ts` 会先 `getInfo` 再 `generateRoutes()`，缺少该端点无法进入后台，因此按“登录后 UI 立刻需要的必要端点”纳入。`/auth/register` 与后台业务接口未实现。

## 2. 线契约

- 统一包络 `{code,msg,data,page}`，普通响应 `page:null`；HTTP 状态与业务 code 分开。
- 未登录：HTTP 200、`code:401`、`msg:"登录状态异常，请重新登录"`，与 Java `SecurityConfig` 实测一致。
- 登录业务失败（验证码、账号、密码、客户端）：HTTP 200、`code:500`、Java 同文提示。
- 请求缺少 `encrypt-key`：HTTP 200、`code:403`、`msg:"没有访问权限，请联系管理员授权"`，与 Java `CryptoFilter` 实测一致。
- 登录响应字段与 Java `LoginVo` 一致：`access_token`、`refresh_token`、`expire_in`、`refresh_expire_in`、`client_id`、`scope`、`openid`；后四项为 `null`。
- `getInfo` 对齐 `UserInfoVo`：`user`（`SysUserVo` 字段）、`roles`、`permissions`；超管替换为 `superadmin` 与 `*:*:*`；`avatar` 经 `sys_oss` 转为 `avatarUrl`。
- `getRouters` 对齐 `RouterVo` 与 `MetaVo` 的 `NON_EMPTY` 规则；空菜单返回 `[]`，长整型按 `contract.Long` 输出字符串。
- 客户端校验复刻 Java `SecurityConfig`：`clientid` 头必须与 token 绑定值一致；admin 客户端 `access_path` 为空，`ip_whitelist` 为空。

## 3. 会话与隔离

- 令牌为 32 字节安全随机数的 base64url，Redis 只存 SHA-256 摘要；键前缀 `livebook:go:admin:session:`，与前台 `livebook:go:front:session:` 隔离。
- Redis 库序号沿用 Java 的 6；键名隔离，不读取 Java `satoken:*` 键，也不承诺 token 互认。
- 会话载荷含 userID、clientID、密码哈希指纹、持久化吊销版本、签发/绝对到期时间；不保存原始令牌、明文密码或 BCrypt 原文。
- 绝对有效期取 `sys_client.timeout`（admin 为 7 天）；`active_timeout` 为正时每次成功鉴权只把 TTL 收紧到空闲窗口（30 分钟）与剩余绝对期限的较小值，不延长绝对到期。
- 每次鉴权重新读取 `sys_user`、`livebook_admin_auth_state`、`sys_client` 的同一语句快照，逐次比较状态、密码指纹、客户端与吊销版本。
- 验证码答案写 `global:captcha_codes:<uuid>`（与 Java/UI e2e 同前缀），TTL 2 分钟，使用 `GETDEL` 原子一次性消费；登录失败计数写 `livebook:go:admin:login-fail:<hex(username)>`，与 Java 键分开，避免序列化格式互相破坏。

## 4. 跨 Java/Go 吊销模型（本 Issue 明确）

**结论：后台账号使用独立表 `livebook_admin_auth_state` + `sys_user` 数据库触发器，不复用前台 `livebook_front_auth_state`。**

- 触发器 `trg_sys_user_admin_auth_state`（`AFTER INSERT OR UPDATE OF status, password, del_flag, user_type ON sys_user`）在任意后端写入 `sys_user` 时推进版本；`INSERT` 建版本 0，`UPDATE` 仅在 `status`/`password`/`del_flag`/`user_type` 实际变化时递增。
- Java 侧停用、改密、重置、逻辑删除无需改 Java 代码即可推进版本；Go 会话每次鉴权比较版本，旧 token 永久失效。
- 仅比较当前状态无法覆盖“停用期间无请求，再启用后重放旧 token”；版本比较覆盖该场景。`login_date`/`login_ip` 更新不触发，避免 Java 登录误踢 Go 会话。
- `sys_user` 插入新后台账号时自动建版本行；升级框架脚本若重建 `sys_user`，必须重跑 v35 迁移恢复触发器。
- 版本行缺失时登录失败关闭（HTTP 503），不补零、不伪造成功。

选择的取舍与未选方案：

- 未使用 `sys_user.update_time` 作为吊销指纹：MyBatis-Plus 在登录信息更新时也会填充 `update_time`，会把正常 Java 登录误判为吊销。
- 未依赖 Go 侧惰性观测：停用期间无请求时观测不到版本变化，重放窗口无法关闭。
- 未修改 Java 代码：Issue 禁止改 `livebook-server-java/`；触发器是两套写入路径都能覆盖的最小改动。

## 5. 请求解密与验证码

- UI `.env.development` 的 `VITE_APP_ENCRYPT=true` 会对登录请求做 AES-256-ECB/PKCS7，请求头 `encrypt-key` 用 `VITE_APP_RSA_PUBLIC_KEY` 做 RSA PKCS#1 v1.5 加密 AES 密钥。
- Go 从环境变量 `LIVEBOOK_GO_API_DECRYPT_PRIVATE_KEY` 读取与上述公钥配对的 PKCS#8 Base64 私钥；与 Java `api-decrypt.privateKey` 是同一把。未配置且加密开启时拒绝启动。
- 验证码默认 math（与 Java 配置一致），也可 `CAPTCHA_TYPE=char`；图片为 160×60 PNG 的原始 Base64（UI 自行拼接 `data:image/gif;base64,`，与 Java 返回形态一致），不引入字体或图像第三方库。
- 登录失败锁定 5 次/10 分钟，与 Java `user.password.maxRetryCount`、`lockTime` 一致；锁定计数按用户名，Go 与 Java 各自维护。

## 6. SQL 双写

`sql/livebook_schema.sql` 与 `sql/livebook_migration.sql` 末尾追加 v35（2026-12-05）：

- 新表 `livebook_admin_auth_state`：主键、非负版本、创建/更新时间，全部 `COMMENT`。
- 首次回填所有非 `lb_front` 账号版本 0；重复执行只 `ON CONFLICT DO NOTHING`。
- 新函数 `livebook_admin_auth_version_bump()` 与触发器，`CREATE OR REPLACE` 可重复执行。

## 7. 验证记录

### 已验证

- 容器 `test` 阶段（`docker build --target test -t livebook/go-verify-308:6.0.0 .`）通过：`gofmt -l` 无输出、`go vet ./...`、`go test -count=1 ./...`、`CGO_ENABLED=1 go test -race -count=1 ./...` 全绿。
- 运行镜像 `docker build --target runtime -t livebook/server-go-verify-308:6.0.0 .` 构建通过。
- 独立验证库 `livebook_verify_308`：先执行 `sql/postgres/postgres_ry_vue.sql` 与 `postgres_ry_ai.sql`，`livebook_schema.sql` 连续两次 exit=0（第二次仅 NOTICE），`livebook_migration.sql` 连续两次 exit=0；`livebook%` 表与字段注释自查为空。
- 触发器实测：停用 → 版本 1；仅更新 `login_date` → 版本不变；同值密码更新 → 不变；改密 → 2；重新启用 → 3；仅改昵称 → 不变；前台账号更新 → 不产生状态行。
- 真实 HTTP（`http://127.0.0.1:18078`，容器连接 `livebook_verify_308`、Redis 库 8）38/38 通过，覆盖：验证码获取与 PNG 形态、Redis 答案、缺少 `encrypt-key` 的 403、错误验证码、验证码重复使用、畸形 uuid、正确登录、响应字段、`getInfo` 用户/角色/权限/长整数、`getRouters` 的 `/system` 与子菜单、无 token 401、`clientid` 不匹配 401、前台账号拒绝、未知客户端拒绝、登出与旧 token 401、登出幂等、未实现路径 404、Java 侧停用/重新启用/改密的 Go 会话吊销、重置密码后新密码登录、5 次失败锁定。明细 `.ai-out/go-admin-http-308.json`（忽略，不提交）。
- 浏览器：Vite 开发服务器（`VITE_API_TARGET=http://127.0.0.1:18078`）加载真实 UI，`admin` 用验证码登录后落到 `/index`，侧边菜单渲染出「系统管理 / 书柜管理 / 学习内容 / 读者管理 / 数据与备份」等路由；控制台无 5xx。截图 `.ai-out/go-admin-login-page-308.png`、`.ai-out/go-admin-console-308.png`，结果 `.ai-out/go-admin-browser-308.json`（忽略，不提交）。首页统计、通知与 SSE 等未实现接口返回 404 并在页面提示「接口不存在」，与本 Issue 范围一致。
- 浏览器登录抓包暴露的 axios 字符串请求体会被 JSON 再编码为 `"<base64>"`；Java 的 Base64 解码忽略引号，Go 在解密前显式去除成对引号，已补单测，避免 UI 与 curl 两种形态行为不一致。

### 未验证

- 未执行 Java 服务与 Go 服务对同一验证库的成功业务逐字节差分；`getInfo`/`getRouters` 字段按 Java 源码复刻，真实 Java 成功响应未取得（登录写共享库，按隔离规则未执行）。
- 未在共享 `livebook` 库执行 v35 迁移；部署前必须由维护窗口按 `AGENTS.md` 8.7/8.9 执行。
- `access_path` 非空或 `ip_whitelist` 非空的后台客户端当前明确拒绝（503）；未实现路径/IP 白名单匹配。
- 验证码限流（Java 10 次/分钟/IP）未实现；仅一次性消费与失败锁定。
- 完整的后台业务页面（首页统计、通知、用户管理）仍 404，不属于本 Issue 范围。

### 阻塞

无。上述未验证项均为后续阶段或部署动作，不阻塞本 Issue 的登录与会话闭环。

## 8. 回滚

- 代码：整体撤销对应 Squash 提交；会话键自然过期，不写共享库。
- SQL：v35 为新增表与触发器。回滚可删除触发器与函数、删除 `livebook_admin_auth_state`；已交付迁移条目不得修改，只能追加新版本说明。
- 未合并前不清理 worktree 与分支，由主代理复核后执行。

## 9. 交付记录

- PR #319：`feat: 实现Go若依后台登录与会话认证`，分支 `308-feat-Go若依后台登录与会话认证-20261205`，首个提交 `a8b974e`，base `05963f5`。
- 自检评论：<https://github.com/code-chenxi/LiveBook/pull/319#issuecomment-7434430306>；Issue #308 已切到 `status:in-review`。
- 证据：`.ai-out/go-admin-http-308.json`、`.ai-out/go-admin-browser-308.json`、`.ai-out/go-admin-login-page-308.png`、`.ai-out/go-admin-console-308.png`（均忽略，不提交）。
- 停止条件：PR 未合并；由父会话独立复核后执行 Squash 合并、Issue 关闭与 worktree/分支/验证容器清理。
