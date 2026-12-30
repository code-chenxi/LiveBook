# LiveBook 笔记资源与媒体代理

对应 Issue #59，说明笔记图片资源的存储、上传与访问路径。

## 存储口径

| 层 | 内容 | 说明 |
|---|---|---|
| PostgreSQL `livebook_asset` | object_key、MIME、大小、SHA-256、原始文件名 | 库内只存元数据，不存二进制 |
| PostgreSQL `livebook_asset_note` | note_id + asset_id 双主键 | 笔记与资源的权威多对多关系，反向查询建索引 |
| MinIO（桶 `ruoyi`，私有） | 图片字节 | 不开放匿名读取，禁止 `mc anonymous set download` |

## 接口

- `POST /livebook/asset/upload`（`livebook:asset:upload`，multipart `file`）：校验类型与单张上限，上传 MinIO 并写 `livebook_asset`，返回资源信息。
- `GET /livebook/asset/list/{noteId}`（`livebook:asset:list`）：按笔记查询已关联资源。
- `POST /livebook/asset/link`（`livebook:asset:link`）：建立笔记与资源关联。
- `DELETE /livebook/asset/{id}`（`livebook:asset:remove`）：删除资源记录。
- `GET /livebook/media/{assetId}`：媒体代理，按 `livebook_asset.mime` 回填响应头并流式转发对象字节；未登录或无权限时返回 401/403。

## 前端引用约定

- 编辑器中图片节点的 `src` 使用 `/livebook/media/{assetId}`，Markdown 内同样写该相对路径。
- 前台/后台均通过后端代理访问，避免直链与预签名 URL 过期问题。
- 导出 ZIP 时按需将资源复制到 `assets/` 并把引用改为 `assets/<文件名>`（由导出的文件 Issue 接入）。

## 配置

- 单张图片上限默认 10MB（接口层校验），更大文件应直接拒绝并提示。
- 上传对象 key 沿用 OSS 服务的日期路径规则，`sha256` 用于完整性校验与重复上传排查。