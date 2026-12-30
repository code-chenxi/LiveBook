# Go 若依审计日志与监控接口实施记录（2026-12-05）

Issue #316，依赖 #308 后台登录与会话认证。目标是在不修改 Java、UI 与共享库的前提下，让当前后台 UI 的登录日志、操作日志、在线用户与缓存监控页面可以在 Go 后端上工作，并明确强退与清理操作的键与数据边界。

## 1. 范围与端点

| 方法 | 路径 | 权限串 | 说明 |
|---|---|---|---|
| GET | `/monitor/loginInfo/list` | `monitor:logininfo:list` | 登录日志分页、筛选、排序 |
| POST | `/monitor/loginInfo/export` | `monitor:logininfo:export` | 表单编码请求体；返回 xlsx |
| DELETE | `/monitor/loginInfo/{infoIds}` | `monitor:logininfo:remove` | 逗号分隔主键 |
| DELETE | `/monitor/loginInfo/clean` | `monitor:logininfo:remove` | 清空登录日志 |
| GET | `/monitor/loginInfo/unlock/{userName}` | `monitor:logininfo:unlock` | 清理 Go 自己的登录失败计数 |
| GET | `/monitor/operlog/list` | `monitor:operlog:list` | 操作日志分页、筛选、排序 |
| POST | `/monitor/operlog/export` | `monitor:operlog:export` | 表单编码请求体；返回 xlsx |
| DELETE | `/monitor/operlog/{operIds}` | `monitor:operlog:remove` | 逗号分隔主键 |
| DELETE | `/monitor/operlog/clean` | `monitor:operlog:remove` | 清空操作日志 |
| GET | `/monitor/online/list` | `monitor:online:list` | Go 后台会话列表 |
| GET | `/monitor/online` | 仅登录 | 当前账号自己的在线设备 |
| DELETE | `/monitor/online/{tokenId}` | `monitor:online:forceLogout` | 强制下线单个 Go 后台会话 |
| DELETE | `/monitor/online/myself/{tokenId}` | 仅登录 | 只允许删除本人会话 |
| GET | `/monitor/cache` | `monitor:cache:list` | Redis INFO、DBSIZE、commandstats |

UI 的操作日志“详情”弹窗直接使用列表行数据，Java 也没有 `GET /monitor/operlog/{operId}`，因此不新增详情端点。未实现的 `/monitor/snailai/**` 与 `/snailai/**` 不注册，统一落到 404，不恢复已移除的 SnailAI 集中监控组件。

## 2. 线契约

- 统一包络 `{code,msg,data,page}`；分页响应 `data` 为 `{rows,total}`，顶层 `page` 与 `data` 相同。`total` 与主键按 Java `long` 规则经 `contract.Long` 输出：超出 JavaScript 安全整数时为字符串。
- `loginTime`/`operTime` 输出 `yyyy-MM-dd HH:mm:ss`，空值保持 `null`；`SysLoginInfoVo`/`SysOperLogVo` 的字段名与可空性与 Java 一致。
- 缺权限：HTTP 200、`code:403`、`msg:"没有访问权限，请联系管理员授权"`，与 Java `SaTokenExceptionHandler` 一致。
- 参数业务错误：HTTP 200、`code:500`。排序参数不符合规范时复用 Java 文案 `参数不符合规范，不能进行查询`；方向错误为 `排序参数有误`；主键类型错误按 Java `MethodArgumentTypeMismatchException` 的格式给出 `参数[infoIds]/[operIds]`。
- 依赖故障：HTTP 503；未登录：HTTP 200 + `code:401`；未注册路径：HTTP 404；方法不支持：HTTP 405。
- 导出：`application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;charset=UTF-8`，`Content-Disposition` 与 `download-filename` 使用百分号编码的 `<32位hex>_<sheetName>.xlsx`。列顺序与 `SysLoginInfoVo`/`SysOperLogVo` 的 `@ExcelProperty` 一致，字典列读取 `sys_dict_data` 标签，操作类别使用 Java 的 `0=其它,1=后台用户,2=手机端用户` 转换。

## 3. 查询语义

- 登录日志筛选：`ipaddr`、`userName` 模糊匹配，`status` 等值，`params[beginTime]`/`params[endTime]` 区间；缺省排序 `info_id desc`。
- 操作日志筛选：`operIp`、`title`、`operName`、`browser`、`os` 模糊，`status`、`userId`、`deptId`、`clientKey`、`deviceType` 等值，`businessType > 0` 时等值、`businessTypes` 数组时 `IN`，时间区间同上；缺省排序 `oper_id desc`。
- UI 提交的 `ascending`/`descending` 映射为 `asc`/`desc`；排序列只接受该 VO 暴露的字段名，再映射到固定列名，不接受 `,` 多字段排序，避免把用户输入拼进 `ORDER BY`。
- 分页缺省与 Java 一致：`pageNum<=0` 取 1，缺省 `pageSize` 视为不分页（上限 `MaxInt32`），并限制偏移量避免溢出。
- 所有条件与主键都走参数占位符，删除只接受显式主键数组；清空为独立的无 `WHERE` 语句，必须同时具备 DELETE 方法、权限串与 UI 二次确认。

## 4. 在线会话与强退边界

- 只 SCAN `livebook:go:admin:session:*`（每批 200），逐键 GET 并解析既有会话载荷；缺失、过期、损坏或非后台前缀的记录跳过，不访问 Java `satoken:*`、前台 `livebook:go:front:session:*` 或业务缓存键。
- 行内 `tokenId` 是会话键的 SHA-256 十六进制摘要后缀（64 位小写），不是原始令牌；强退与本人下线都先校验该格式，再到固定前缀下删除单个键。
- `userName`、`deptName`、`clientKey`、`deviceType` 回查 `sys_user`/`sys_dept`/`sys_client`；账号或客户端已不存在的会话不展示。`loginTime` 取会话 `issuedAt` 的 epoch 毫秒，与 Java `SysUserOnline.loginTime` 一致。
- Go 会话载荷不记录客户端 IP、登录地点、浏览器与操作系统，也不保存原始 User-Agent；这些字段保持空串，注释与文档明确“不伪造”。若要补全，需要单独立 Issue 扩展会话载荷或登录元数据，不能根据请求头臆造历史会话。
- `DELETE /monitor/online/myself/{tokenId}` 先读取会话，只有 `userID` 等于当前登录账号才删除；缺失或他人 token 静默成功，与 Java 的过滤语义一致。

## 5. 缓存监控

`GET /monitor/cache` 只执行 Redis `INFO` 与 `DBSIZE`：`info` 为 INFO 的属性表，`dbSize` 为当前库键数，`commandStats` 从 `cmdstat_*` 行提取 `calls=` 到 `,usec` 之间的字符串并按命令名排序。端点不删除、不清空任何键，也不提供写接口。

## 6. 审计脱敏

`operParam`、`jsonResult` 与导出内容在输出前解析 JSON，将 `password`、`oldPassword`、`newPassword`、`confirmPassword`、`token`、`access_token`、`refresh_token`、`authorization`、`secret`（忽略大小写与 `_`/`-`）对应的值替换为 `******`；不可解析为 JSON 的文本保持原样，避免破坏既有内容。该清单是 Java `SystemConstants.EXCLUDE_PROPERTIES` 的超集，属于读取侧兜底，不改变写入格式。

## 7. 代码结构

| 位置 | 作用 |
|---|---|
| `internal/adminmonitor/` | 领域模型、查询解析、权限校验、脱敏、导出表格与业务编排；不直接依赖 SQL/Redis |
| `internal/storage/postgres/admin_monitor.go` | 审计表查询/删除、在线会话的账号/客户端回查、字典标签；条件全部参数化 |
| `internal/storage/redissession/admin_index.go` | `SCAN` 后台会话、按摘要读取与删除；拒绝其他前缀 |
| `internal/storage/rediscache/` | Redis INFO/DBSIZE 只读适配器 |
| `internal/httpapi/admin_monitor.go` | 路由、参数解析、错误映射与 xlsx 响应 |
| `internal/httpapi/xlsx.go` | 标准库实现的最小 OOXML 工作簿，无新增依赖 |

接线只改三处：`httpapi.AdminOptions` 增加 `Monitor` 字段并纳入 `ready()`、`handler.go` 增加一个带注释的注册块、`app/server.go` 增加 `Admin.Monitor` 字段与一段构造代码。没有新增第三方依赖，`go.mod`/`go.sum` 与许可声明不变。

## 8. 验证记录

本轮按用户要求只做代码审查与本地工具链检查，不创建或连接隔离库、Redis、MinIO，不运行 Docker、真实 HTTP、浏览器或 Playwright。

### 已验证

- `cd livebook-server-go && gofmt -w cmd internal`：执行成功，`gofmt -l cmd internal` 无输出。
- `go vet ./...`：通过。
- `go test -count=1 ./...`：全部包通过，包括新增的 `internal/adminmonitor`、`internal/storage/redissession`、`internal/storage/rediscache`、`internal/httpapi`、`internal/storage/postgres` 单元测试；带 `LIVEBOOK_GO_TEST_DSN` 才执行的集成测试被跳过。
- `go build ./...`：编译通过。
- 新增端点与权限矩阵按 Java Controller、`SysLoginInfoVo`/`SysOperLogVo`、`SysUserOnline`、`CacheListInfoVo` 源码与 `scripts/compat/manifest.json` 逐项对齐；强退只接受 `livebook:go:admin:session:` 的 64 位小写摘要，删除路径不构造其他前缀。

### 未验证

- 真实 PostgreSQL/Redis 读写、隔离库迁移、真实 HTTP 请求与响应、浏览器页面与截图、Docker `test`/`runtime` 镜像构建、与 Java 服务的逐字节差分、导出文件在 Excel 中的实际打开效果。
- Go 会话不记录客户端 IP/UA 与登录地点，在线页这四列为空；是否需要扩展会话载荷或登录元数据留给后续 Issue。
- 多字段排序（逗号分隔）在 Go 侧显式拒绝；UI 只提交单字段排序。

### 阻塞

- 无。
