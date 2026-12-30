# Go 若依对象存储与通用上传实施记录（2026-12-05）

Issue #315，依赖 #307 运行时与 #308 后台会话。目标是在不修改 Java、UI 与框架 SQL 的前提下，接通当前后台 UI 使用的 `/resource/oss/**` 端点，并保持私有桶、凭据不外泄与引用校验删除。

## 1. 范围与端点

| 方法 | 路径 | 权限码 | 实现要点 |
|---|---|---|---|
| GET | `/resource/oss/config/list` | `system:ossConfig:list` | 分页、`configKey`/`bucketName`/`status` 过滤 |
| GET | `/resource/oss/config/{ossConfigId}` | `system:ossConfig:list` | 单条配置 |
| POST | `/resource/oss/config` | `system:ossConfig:add` | 新增；`status=Y` 时切换唯一默认 |
| PUT | `/resource/oss/config` | `system:ossConfig:edit` | 修改；空白凭据保留原值 |
| DELETE | `/resource/oss/config/{ossConfigIds}` | `system:ossConfig:remove` | 系统内置与被文件引用时拒绝 |
| PUT | `/resource/oss/config/changeStatus` | `system:ossConfig:edit` | 切换默认配置 |
| GET | `/resource/oss/list` | `system:oss:list` | 分页、文件名/原名/后缀/服务商过滤 |
| GET | `/resource/oss/listByIds/{ossIds}` | `system:oss:query` | 按请求顺序返回存在的记录 |
| POST | `/resource/oss/upload` | `system:oss:upload` | multipart `file` + 可选 `ossExt` |
| GET | `/resource/oss/download/{ossId}` | `system:oss:download` | 流式、单段 Range、206、Content-Disposition |
| DELETE | `/resource/oss/{ossIds}` | `system:oss:remove` | 先查引用，再删对象与 `sys_oss` 行 |

未登录：HTTP 200 + `code:401`；无权限：HTTP 200 + `code:403`；依赖故障：HTTP 503；业务参数/冲突：HTTP 200 + `code:500`，与 Java `R` 包络一致。下载失败返回 HTTP 404，Range 越界返回 HTTP 416 并带 `Content-Range: bytes */size`。

## 2. 模块边界

- `internal/oss`：文件名安全化、扩展名与文件头校验、对象键、Range 解析、分页排序归一化、权限通配、配置/对象用例。
- `internal/objectstore`：minio-go 客户端，只做 Put/Get/Stat/Delete/Presign；错误文本固定，不包含 endpoint、桶名、凭据或对象键。
- `internal/storage/postgres/oss.go`：`sys_oss`、`sys_oss_config` 读写与引用查询。
- `internal/httpapi/oss.go`：路由、multipart、JSON 限制、流式响应；`handler.go` 只增加一个注册块。
- `internal/app/server.go`：只增加 `Runtime.OSS` 字段与 `newOSS` 构造代码。
- `internal/adminconsole`：只增加 `Permissions(ctx,userID)`，供受控接口复核权限码。

## 3. 安全与契约

- 凭据只从 `sys_oss_config` 读取；`ConfigView` 中 `accessKey`/`secretKey` 始终为空，错误与日志不包含两者。
- 上传先校验扩展名白名单，再校验文件头：PNG/JPEG/GIF/WebP/BMP/PDF/DOCX/XLSX/PPTX/DOC/XLS/PPT/TXT/MD/CSV/MP4/WEBM/MOV/MP3/WAV/OGG/M4A。HTML/JS/SVG/可执行文件与扩展名不匹配的文件拒绝。
- 文件名只保留基名，去掉路径、控制字符与 Windows 保留字符，最长 120 个字符并保留扩展名；对象键完全由服务端生成。
- 单文件上限默认 210 MiB，`LIVEBOOK_GO_OSS_MAX_UPLOAD_BYTES` 可调，范围 1 B–1 GiB；HTTP 请求体另有 220 MiB + 1 MiB 上限。
- 桶保持私有：Go 不创建桶、不修改桶策略、不设置对象 ACL；列表与上传响应返回 120 秒预签名 URL。
- `sys_oss` 保存对象键（`file_name`）、原名、后缀、URL、服务商；MIME 与大小写入 `ext1` JSON（框架表没有独立列，不修改 `sql/postgres/`）。
- 删除对象前查询 `livebook_asset.oss_id`、`livebook_book_file.oss_id`、`sys_user.avatar`；任一引用存在即拒绝。删除配置前检查系统内置 ID 与 `sys_oss.service` 使用量。

## 4. 与 Java 的有意差异

- Java `SysOssConfigVo` 回传 `accessKey`/`secretKey`；Go 按 Issue 要求全部置空。编辑时回传空凭据表示保留原值。
- Java 列表对 `access_policy` 非 private 的桶返回普通 URL；Go 统一返回预签名 URL，避免依赖桶匿名读。
- Java 删除对象不检查引用；Go 在删除前检查业务引用，冲突时拒绝。

## 5. 依赖

新增 `github.com/minio/minio-go/v7 v7.4.1`（Apache-2.0）及其传递依赖，已在 `go.mod`、`THIRD_PARTY_NOTICES.md` 与技术基线登记。

## 6. 验证记录

### 已验证

- `cd livebook-server-go && gofmt -w cmd internal`：无格式差异。
- `go vet ./...`：通过。
- `go test -count=1 ./...`：全部包通过，包含 OSS 校验、分页排序、权限通配、Range、配置脱敏、上传/下载/删除用例与 HTTP 路由。
- `go build ./...`：通过。

### 未验证

真实 PostgreSQL、Redis、MinIO、HTTP 与浏览器验证本轮未执行，原因：用户明确要求本轮仅做代码审查，跳过所有真实环境验证。解除条件：在独立验证库、独立 Redis 库序号与独立桶/前缀上执行上传、Range 206、非法 MIME/超大文件、删除引用、401/403/404 与匿名桶拒绝，并走通浏览器上传/下载。

### 阻塞

无。
