# Go 公告、站内消息与 SSE 推送实施记录（2026-12-05）

Issue #314；基线 `18426d1`（已含 #308 会话、#313 字典参数）。目标是把若依后台当前 UI 实际调用的公告、消息盒子与实时推送接口补到 Go 后端，响应、权限与分页语义对齐 Java，同时保持会话与推送通道各自独立。

## 契约来源

- UI 调用：`livebook-ui/src/api/system/notice/index.ts`、`livebook-ui/src/api/system/message/index.ts`、`livebook-ui/src/utils/push.ts`、`livebook-ui/src/views/system/notice/index.vue`。
- 机器清册：`scripts/compat/manifest.json` 的 `system.notice`、`resource.message` 分组与 `stream_transports`。
- Java 实现：`SysNoticeController` / `SysNoticeServiceImpl`、`SysMessageController` / `SysMessageServiceImpl`、`SseController` / `SseEmitterSessionManager`、`PushPayloadDTO`。

## 端点与行为

| 方法 | 路径 | 权限 | 关键行为 |
|---|---|---|---|
| GET | `/system/notice/list` | `system:notice:list` | 分页 `pageNum`/`pageSize`；过滤 `noticeTitle` 模糊、`noticeType` 等值、`createByName` 匹配 `sys_user.user_name`；`status` 参数与 Java 一样忽略；按 `notice_id` 升序 |
| GET | `/system/notice/{noticeId}` | `system:notice:query` | 不存在时 `data:null` |
| POST | `/system/notice` | `system:notice:add` | 校验标题必填、≤50 字；同一事务写 `sys_notice` 与 `sys_message`，再向在线连接广播 |
| PUT | `/system/notice` | `system:notice:edit` | 未提供的字段保留原值（对齐 MyBatis-Plus 忽略 null）；0 行更新返回业务失败「操作失败」 |
| DELETE | `/system/notice/{ids}` | `system:notice:remove` | 逗号分隔批量删除；0 行返回「操作失败」 |
| GET | `/resource/message/box` | 登录 | 分 `system`/`notice` 两类，各取近 30 天最多 15 条，附当前用户 `isRead` |
| GET | `/resource/message/page` | 登录 | 过滤 `category`、`keyword`（标题或摘要模糊）、`beginTime`/`endTime`（两者都提供才生效）、`isRead`；按 `create_time`、`message_id` 倒序 |
| POST | `/resource/message/read` | 登录 | 请求体为消息 ID 数组；去重、忽略非正数；返回实际新增已读记录数 |
| GET | `/resource/message/unreadCount` | 登录 | 返回 `{"system":n,"notice":m}`，两个键始终存在 |
| GET | `/resource/message/close` | 登录 | 按当前令牌断开本进程 SSE 连接 |
| GET | `/resource/message` | 登录 | SSE 长连接，见下节 |

可见性口径与 Java 一致：`send_user_ids = '0'` 为全局广播，否则用 PostgreSQL 版 `find_in_set` 等价式 `strpos(',' || send_user_ids || ',', ',' || userId || ',') > 0` 判断接收人。

公告新增时的推送体与 Java `PushPayloadDTO` 相同：`messageId`、`type=notice`、`source=notice`、`message="[类型标签] 标题"`、`data`（`noticeType`/`noticeTypeLabel`/`noticeTitle`/`noticeId`/`noticeContent`/`status`）、`path=/system/notice?noticeId=…`、`timestamp`。公告状态字段 `status`（0 正常 1 关闭）只做存储与回显；与 Java 相同，新增即发布，修改不重复发布。

## SSE 设计

- 路径与 UI 一致：`VITE_APP_MESSAGE_PATH` 默认 `/resource/message`；UI 在查询串拼接 `Authorization=Bearer <token>&clientid=<clientid>`，EventSource 无法设置请求头，因此该入口额外接受查询参数凭据，其余入口仍只认请求头。
- 鉴权复用后台会话：`adminauth.SessionService.Authenticate`，令牌校验规则与 `RequireAdminSession` 完全相同；只登记 Go 进程内的连接，不读取也不写入 Java `Sa-Token` 会话键，前台会话键同样不参与。
- 帧格式：连接成功 `: connected`，心跳 `: heartbeat`（60 秒），业务帧 `event: message` + `data: <JSON>`（与 Java `SseEmitter` 一致）；同一令牌的新连接会让旧连接先收到 `data: kicked` 再关闭。
- 长连接资源控制：服务默认 `-write-timeout 30s` 会截断响应写入，处理器通过 `http.ResponseController.SetWriteDeadline(time.Time{})` 显式清除；连接最长 24 小时（对齐 `message.sse-timeout`），心跳失败、慢客户端（待发帧超过 16）或客户端断开都会回收；`reqctx` 的 `statusRecorder.Unwrap` 保证 `ResponseController` 能取到真实写入器。
- 推送只发给目标用户已建立的连接；全局公告才广播。连接表按「用户 + 令牌」分组，断开时只在仍是当前登记的情况下移除，避免旧连接收尾误删新连接。

## 代码落点

- `livebook-server-go/internal/adminnotify/`：`model.go`（领域类型、契约常量、VO 映射）、`service.go`（权限、校验、事务编排、推送触发）、`push.go`（进程内 Hub 与帧编码）、`handler.go`（子路由、参数解析、SSE 循环），测试 `service_test.go`、`handler_test.go`、`push_test.go`。
- `livebook-server-go/internal/storage/postgres/admin_notify.go`：`sys_notice`、`sys_message`、`sys_message_read` 的参数化 SQL，全部写操作走 `WithTx` 或单语句事务语义；`admin_notify_test.go` 校验参数化与幂等写法。
- `livebook-server-go/internal/httpapi/admin_notify.go`：`WithAdminNotify` 选项、逐条注册（不使用 `/system/**` 通配）、查询参数凭据中间件与令牌上下文。
- `handler.go` 仅增加一个带注释的注册块与选项字段；`server.go` 仅增加 `Notify` 字段与一段构造。

## 数据库依赖

- `sys_notice`、`sys_message` 已在框架脚本 `sql/postgres/postgres_ry_vue.sql` 中，本 PR 不修改。
- `sys_message_read` 由未合入的 #263「补齐框架数据库初始化缺口」补充（`read_id` 主键、`(user_id, message_id)` 唯一索引）。Go 的未读统计、盒子与已读标记都依赖该表；**在该 DDL 合入前，新库上的消息接口会返回 503**。按仓库规范，框架表不在 `sql/livebook_schema.sql` / `sql/livebook_migration.sql` 手写，因此本 PR 不复制该 DDL。

## 验证记录

在 `.worktrees/314-feat-Go若依公告消息推送-20261205/livebook-server-go/` 执行：

```bash
gofmt -w cmd internal && go vet ./... && go test -count=1 ./... && go build ./...
```

- `go vet ./...`：通过。
- `go test -count=1 ./...`：全部包通过，其中新增 `internal/adminnotify` 22 个用例覆盖权限、分页、公告写入与推送体、消息盒子/分页/已读/未读、Hub 定向投递与广播、同令牌踢线、SSE 首帧与推送、SSE 关闭接口；`internal/httpapi` 5 个用例覆盖依赖缺失时 404、请求头与查询参数凭据、过期与依赖故障；`internal/storage/postgres` 2 个用例覆盖 SQL 参数化、`find_in_set` 等价式与 `ON CONFLICT` 幂等。
- `go build ./...`：通过。

## 未验证与限制

- 真实 PostgreSQL/Redis/MinIO、真实 HTTP 与浏览器联调未执行：本轮按交付要求只做代码级验证（格式、静态检查、单元测试、编译），未连接任何共享环境。
- `sys_message_read` 依赖 #263 的 DDL，合入前无法在真实库验证已读与未读；解除条件为 #263 合入后，在独立验证库执行 `schema`/`migration` 双跑并完成真实 HTTP 验收。
- 推送只在单进程内分发，未接入 Redis 主题做跨实例广播；多实例部署时每个实例只能触达自身连接。解除条件为后续需要横向扩容时单独立 Issue 设计跨实例通道。
- 未实现 WebSocket 传输：UI 默认 `VITE_APP_MESSAGE_TRANSPORT=sse`，切换到 `websocket` 时该路径仍为 404。
- 公告标题未复刻 Java `@Xss` 校验；前端展示侧已有 `sanitizeHtml`，后端如需同规则应单独立 Issue。
- 未复刻 Java 的 `@Log` 操作审计与 `@RepeatSubmit` 防重：前者需要接入审计写入（见 #324），后者依赖 Redis；如需与 Java 完全一致应单独立 Issue。
