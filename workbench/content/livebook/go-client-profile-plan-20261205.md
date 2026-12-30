# Go 若依客户端与个人资料管理实施记录

> 关联 Issue：#312；日期：2026-12-05；里程碑：M17 若依框架 Go 版。
> 基线：`origin/main` `fa9d0cf`（#326 用户与角色管理）。
> 依赖：#308/#319 后台登录与会话、#309/#321 权限与菜单、#311/#326 用户与角色、#315/#323 对象存储上传。

**目标：** 让同一份 UI 在 Go 目标下完成 `sys_client` 的日常维护与当前后台账号的个人资料管理：客户端分页/详情/新增/修改/删除/启停，个人资料查询与修改、改密。响应包络、权限、分页、长整数、业务错误与 Java 契约一致。

**边界：** 只改 `livebook-server-go/` 与本文及 `docs/shared/agent-playbook.md` 的 Go 段落；不改 Java、UI、`sql/postgres/`；不新增或修改 SQL——`sys_client`、`sys_user`、`sys_oss` 与 `livebook_admin_auth_state` 触发器均已由既有脚本提供。未连接共享 `livebook` 库、Redis、MinIO，未运行 Docker、真实 HTTP 或浏览器。

## 端点与权限

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/system/client/list` | `system:client:list` | 分页；`clientId`/`clientKey`/`clientSecret`/`status` 等值过滤，按 `id` 升序；`data` 与顶层 `page` 同时返回 |
| GET | `/system/client/{id}` | `system:client:query` | 详情；不存在返回 `data:null`，与 Java `R.ok(null)` 一致 |
| POST | `/system/client` | `system:client:add` | `clientKey`、`clientId` 唯一；`clientId = md5(clientKey + clientSecret)` |
| PUT | `/system/client` | `system:client:edit` | 只更新请求提供的字段；`clientKey`、`clientId` 仍须唯一 |
| PUT | `/system/client/changeStatus` | `system:client:edit` | 按请求体 `clientId` 更新 `status`，只接受 `0/1` |
| DELETE | `/system/client/{ids}` | `system:client:remove` | 逗号分隔批量逻辑删除；任一条命中即成功 |
| GET | `/system/user/profile` | 仅后台会话 | 返回 `user/roleGroup/postGroup`，不使用列表页的脱敏规则 |
| PUT | `/system/user/profile` | 仅后台会话 | 只改 `nickName/email/phoneNumber/gender/avatar`，不接受请求体 `userId` |
| PUT | `/system/user/profile/updatePwd` | 仅后台会话 | 正文复用登录的 RSA/AES 解密头；旧密码 BCrypt 校验 |

未纳入本 Issue：

- `POST /system/client/export` 与 Excel 生成保持 404；UI 导出按钮在 Go 目标下不可用，后续按需单独立 Issue。
- 不新增头像上传端点：UI 头像先调用已交付的 `POST /resource/oss/upload`，再用返回的 `ossId` 调用 `PUT /system/user/profile`。
- 不放宽 `access_path`/`ip_whitelist` 鉴权策略。Go 后台会话对非空 `access_path` 或 `ip_whitelist` 的客户端仍按既有实现拒绝登录；本 Issue 只负责配置维护，不实现规则匹配。

## 与 Java 的对齐

- 响应：`code/msg/data/page` 四字段；普通成功 `page:null`；分页成功 `page == data`；`contract.Long` 在 `[-9007199254740991,9007199254740991]` 外输出字符串；分页 `pageNum/pageSize` 非正数按 Java 默认回退到 `1` 与 `Integer.MAX_VALUE`。
- 权限：复用 `RequireAdminSession` 与 `RequireAdminPermission`；未登录 HTTP 200 + `code:401`；缺权限 HTTP 200 + `code:403` + “没有访问权限，请联系管理员授权”；个人资料只要求会话，与 Java 无 `@SaCheckPermission` 一致。
- 客户端唯一性：新增校验 `client_key` 与生成的 `client_id`；修改校验 `client_key` 与请求携带的 `client_id`，均排除自身。错误文案沿用 Java：`新增客户端'x'失败，客户端key已存在`、`修改客户端'x'失败，客户端key已存在`；`clientId` 冲突补 `...客户端id已存在`。
- 客户端规则：`grantTypeList` 去重后逗号拼接；`accessPath`/`ipWhitelist` 支持 `,;换行` 分隔并去空；`accessPath` 补前导 `/`，`*` 与 `/**` 归一为 `/**`。新增校验授权类型格式（小写字母开头，字母数字下划线连字符）、访问路径格式（以 `/` 开头、无空白、无 `//` 与 `..`）与各列长度；Java 只做归一化，本 Issue 选择更严格的入库校验以避免跨前后台路径配置错误。
- 客户端写入：新增/修改/启停/删除全部参数化 SQL 并包在 `WithTx` 内；新增使用雪花 ID，写入 `create_by/update_by`；删除按 `del_flag='1'` 逻辑删除。启停按 `client_id` 更新，与 Java `updateClientStatus(clientId, status)` 一致。
- Java 缓存：Java 以 Redisson RMap `sys_client` 缓存 `SysClientVo`（字段为 `clientId`）。Go 修改/启停后 `HDel sys_client <clientId>`，删除后 `Del sys_client`，只失效不写入；Redis 异常不回滚已提交的数据库写入。
- 客户端停用：Go 会话每次认证都重读 `sys_client.status` 与 `del_flag`，停用或删除后旧 token 在下一次请求即失效；该行为由既有会话层保证，本 Issue 未改动。
- 个人资料：`ProfileUserVo` 只输出 `userId/deptId/userName/nickName/userType/email/phoneNumber/gender/avatar/avatarUrl/loginIp/loginDate/deptName`；`roleGroup`/`postGroup` 按 `sys_user_role`、`sys_user_post` 拼接角色名与岗位名，无关联时为空字符串。
- 资料修改：复刻 `@Xss`（昵称含 HTML 标记拒绝）、昵称 ≤30、邮箱 ≤50 且格式合法、手机号 `^1[3-9]\d{9}$`、性别 `0/1/2`；手机号与邮箱仅在非空时按 `del_flag='0'` 判重并排除自身，文案为 `修改用户'x'失败，手机号码已存在` / `...邮箱账号已存在`。只更新请求提供的字段，空字符串表示清空。
- 前台隔离：后台会话层已拒绝 `user_type='lb_front'`；`adminprofile` 在读取记录后再次校验，前台账号即使绕过会话也返回 403。
- 改密：正文解密规则与 `resetPwd` 相同，缺少加密头返回 Java 的 403 文案，解密失败返回业务错误；旧密码错误、新旧相同、空值文案与 Java 一致；成功后只写 `sys_user.password`，`trg_sys_user_admin_auth_state` 在同一语句后推进 `livebook_admin_auth_state.auth_version`，Go 不手写、不重置该版本。
- 密码摘要：BCrypt 默认成本（10），与 `sysaccount` 及 Java `BCrypt.hashpw` 兼容。

## 代码落点

- `internal/sysclient/model.go`：权限常量、分页/过滤、记录与补丁、VO、存储与缓存端口。
- `internal/sysclient/service.go`：校验、`md5(clientKey+clientSecret)`、规则归一化、唯一性与错误文案。
- `internal/sysclient/cache.go`：只删除 Java `sys_client` RMap 的单个字段或整组。
- `internal/adminprofile/model.go`：`ProfileVo`、资料/改密表单、存储端口。
- `internal/adminprofile/service.go`：资料读取、角色/岗位组、资料校验与唯一性、BCrypt 改密、前台账号拒绝。
- `internal/storage/postgres/sysclient.go`：`sys_client` 参数化读写、分页、唯一性与事务写入。
- `internal/storage/postgres/adminprofile.go`：复用 `SysAccountStore` 的用户读取与资料更新，补充角色/岗位名称、唯一性与 `SetPassword`。
- `internal/httpapi/admin_client_profile.go`：一个注册块覆盖 9 个端点、正文解析、请求解密与错误映射。
- `internal/httpapi/handler.go`：一个带注释的注册块；`internal/app/server.go`：字段与一段构造、一处路由挂载。

`/system/user/profile` 与 #326 的 `/system/user/` 子树并存依赖 Go 1.22+ ServeMux 的精确路径优先；回归测试显式同时挂载两组路由，确认 Profile 路由不会被用户子树分派器吞掉。

## 验证

本轮按用户明确要求只做代码审查与本地单元验证：不创建或连接隔离库、Redis、MinIO，不运行 Docker、真实 HTTP、浏览器或 Playwright。

### 已验证

- 先写失败测试：实现前 `go test ./internal/sysclient ./internal/adminprofile ./internal/httpapi` 因 `Service`、`New`、`Record`、`AdminClientProfileOptions` 等符号缺失而编译失败；实现后通过。
- `cd livebook-server-go && gofmt -w cmd internal`：通过，`gofmt -l cmd internal` 无输出。
- `go vet ./...`：通过。
- `go test -count=1 ./...`：全部包通过。新增覆盖：
  - 客户端：分页与规则列表回填、非正数分页回退、`md5` 客户端 id、默认超时与状态、`clientKey`/`clientId` 唯一文案、授权类型与访问路径校验、`*` 归一为 `/**`、修改补丁与 Java 缓存失效、修改 0 行 `操作失败`、改 clientId 冲突、启停状态校验与缓存失效、批量删除与整组缓存清理、详情不存在返回 null。
  - 个人资料：资料 VO 与角色/岗位组、空组保持空字符串、匿名与不存在账号、前台账号拒绝、昵称 XSS/长度、邮箱/手机号/性别格式、手机号与邮箱唯一文案、只写请求字段且忽略请求体 `userId`、空邮箱跳过判重、存储失败映射、旧密码错误/新旧相同/空值、成功后 BCrypt 摘要且只写密码列、0 行失败文案。
  - HTTP：9 个端点未登录 401、个人资料仅会话、客户端缺权限 403、分页包络与长整数、详情/新增/启停/删除参数转发、路径 ID 与批量 ID 非法、`export` 保持 404、业务错误与 503 映射、加密头缺失 403 与解密后转发、与 #326 用户子树并存、依赖缺失时保持 404。
  - 缓存：`HDel sys_client <clientId>` 与 `Del sys_client` 的删除范围，空 `clientId` 不触碰 Redis。
- `go build ./...`：通过。
- 未修改 SQL、Java、UI；`git status --short` 只包含本文与 Go 源码/测试。

### 未验证

- 真实 PostgreSQL、Redis、HTTP 与浏览器均未验证，原因：用户要求本轮仅代码审查。
- Java/Go 响应差分、真实分页数据、`sys_client` 写入与 Java `sys_client` RMap 的实际失效、客户端停用后旧 token 的真实 401、改密后 `livebook_admin_auth_state.auth_version` 的真实递增、BCrypt 与 Java 摘要互认、RSA/AES 正文在真实 UI 中的链路均未执行。
- `access_path`/`ip_whitelist` 规则匹配仍未实现：配置非空后 Go 后台登录会按既有策略返回 503，Java 侧行为未在本 Issue 验证。
- `export` 与头像上传端点未交付，UI 导出按钮在 Go 目标下会 404；头像上传依赖已交付的 OSS 接口，未做真实 multipart 联调。
- profile 的空值形态以数据库默认 `''` 为前提；若历史行 `email/phone_number/login_ip` 为 NULL，Java 输出 `null` 而 Go 输出 `""`，未做差分。

### 阻塞

- 无。

## 回滚

只新增 Go 源码、测试与本文，未改 SQL/Java/UI。回滚可整体撤销对应 Squash 提交；客户端 Java 缓存失效为尽力而为，不影响数据库回滚。真实验收所需的隔离库、Redis 库序号与端口按 playbook 第 9.1 节创建并在验收后删除。
