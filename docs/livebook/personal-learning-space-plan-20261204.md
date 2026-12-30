# 个人学习空间自助管理实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 保留公共书库，实现前台私人书籍/PDF/分类标签自助管理及后台按用户查看。
**Architecture:** 现有书籍、分类、标签表增加公共/私人归属；独立书柜关系保存个人整理信息；统一资源授权策略约束文件及关联入口。
**Tech Stack:** 以现有 Java、Spring、MyBatis-Plus、PostgreSQL、Vue、TypeScript 工程为准，不加框架依赖。
**Spec:** 本文件第 1 节为本轮执行范围；完整设计草稿见设计 Issue #270，本轮按用户要求直接实现、验证后置，不宣称完整设计已审批。

## Global Constraints

- 用户明确要求先快速实现，完整构建、API、数据库与浏览器验证后置；所有未验证候选保持 Draft，不合并 main。
- 仅在 Issue #272 对应工作区开发，不修改主工作区、通用框架或未交付 OCR/Go 能力。
- SQL 最终结构与追加幂等迁移双写，业务表 livebook_ 前缀，关联双主键，所有字段及表有注释。
- 不复制 .env；凭据仅由主工作区根 .env 在进程内读取，不执行共享库 DDL，不改已交付迁移。
- 公共书可阅读/收藏但不可由前台修改；私人新建默认本人；公共书个人分类标签互不影响。

## Review Focus

- 他人私人书通过 ID、馆藏编号、PDF Range、封面、媒体和导出不可绕过授权。
- 公共书的个人分类标签及派生学习记录不能被其他用户读取或修改。
- 私人 PDF 查重不得跨用户复用对象、封面或泄露其他记录。
- 用户提供的 owner/scope、关联分类标签、父分类和批量 ID 必须校验。
- 新书无阅读记录也进入书柜；历史读书记录回填幂等，移出书柜不删除公共资源。

## 1. 本轮范围与接口契约

现有书籍/分类/标签新增 resourceScope(public/private)、ownerUserId。旧数据均 public，不把审计 create_by 当作所有者。私人书籍内部馆藏编号保持全局唯一，由后端生成。个人书柜为 livebook_bookshelf(user_id,book_id)，个人书柜标签为 livebook_bookshelf_tag(book_id,tag_id)，并校验行内 user_id 与标签/书柜一致。

所有新接口位于 /livebook/front/space：

| 方法和路径 | 请求 | 返回的 R.data |
|---|---|---|
| GET /books | 现有书籍分页查询，限本人创建的私人书 | PageResult<LiveBookBookVo> |
| POST /books | LiveBookBookBo | 新书 ID |
| PUT /books | LiveBookBookBo（含 id） | 成功结果 |
| DELETE /books/{id} | 无 | 成功结果，逻辑删除 |
| POST /books/{id}/restore | 无 | 成功结果 |
| POST /books/{id}/pdf | multipart file | LiveBookBookImportVo |
| POST /books/{id}/cover | multipart file | 受保护的封面访问路径 |
| POST /shelf/{bookId} | 无 | 成功结果，幂等加入 |
| DELETE /shelf/{bookId} | 无 | 成功结果，移出不删书 |
| PUT /shelf/{bookId} | categoryId、tagIds、sort | 成功结果，校验个人整理信息 |
| GET /categories | 无 | LiveBookCategoryVo 树列表 |
| POST /categories | 现有分类 BO | 新分类 ID |
| PUT /categories | 现有分类 BO | 成功结果 |
| DELETE /categories/{id} | 无 | 成功结果，有引用拒绝 |
| GET /tags | 无 | LiveBookTagVo 列表 |
| POST /tags | 现有标签 BO | 新标签 ID |
| PUT /tags | 现有标签 BO | 成功结果 |
| DELETE /tags/{id} | 无 | 成功结果，有引用拒绝 |

现有 GET /livebook/front/book/list：scope=mine 使用书柜关联和本人分类标签过滤；其他 scope 只返回公共书。BookVo 增加 resourceScope、ownerUserId、personalCategoryId、personalTagIds、inBookshelf，原公共分类标签字段保持语义。后台 BookBo 增加 resourceScope、ownerUserId 筛选。

统一策略类 LiveBookResourceAccess（Spring component）：requireReadableBook(Long) 返回 LiveBookBook；requireOwnedPrivateBook(Long) 返回 LiveBookBook；requireOwnedCategory(Long) 返回 LiveBookCategory；requireOwnedTag(Long) 返回 LiveBookTag。前台调用前仍校验前台身份；媒体公共原件与私人派生内容分别授权。

## 2. 实施任务

### Task A：数据、书柜与自助后端

- [x] 修改 schema/migration（仅追加）、Book/Category/Tag domain/BO/VO、相关服务查询；新增书柜 domain/mapper 与 FrontSpaceController/Service。
- [x] 实现上述接口，私人归属强制、树校验、同名边界、引用检查、历史回填和新书自动入柜。
- [x] 后台返回 scope/owner 并筛选，前台公开列表不得包含私人书。
- [ ] 后置验证：模块编译/单测、独立库双跑、真实双用户 API。

### Task B：前台页面与后台归属展示

- [x] 新增前台 space API 与 manage 页面，提供私人书籍、PDF、分类、标签自助入口。
- [x] 整合现有书柜/公共检索、加入/移出与个人整理入口；更新导航和中英文文本。
- [x] 后台书籍/分类/标签展示 scope 与 owner，提供适当筛选，不向前台开放后台接口。
- [ ] 后置验证：pnpm install/lint/test/build:prod/test:e2e 和真实浏览器。

### Task C：文件与学习边界

- [x] 统一策略用于现有 FrontBook、阅读/章节/批注/导图/学习关联；审计私人派生内容。
- [x] 保护封面、媒体、PDF Range、导出；私人响应 no-store；私人导入仅同所有者查重。
- [ ] 后置验证：越权 ID/编号/批量/关联/缓存/导出和同设备换账号。

### Task D：整合与交付

- [x] 实现统一资源访问策略，协调三组接口，最小静态检查与编码自查。
- [x] 提交实现；按用户停止验证指令记录未完成项并推进 PR #273 合并。
- [ ] 完整运行验收未完成；用户已明确要求停止，不把代码交付等同运行验收通过。

## 3. 实现与交付记录

2026-12-04 实现私人书籍增改删/回收站恢复、PDF/封面上传、私人分类标签、公共书加入/移出及个人整理、后台 scope/owner 展示筛选。前台入口 `/library/manage`，继续复用书柜和公共检索；私人媒体与封面通过前台认证 blob 显示。整合 #269 的本人导出逻辑，保留公共书与私人学习内容的授权边界。

### 用户停止验证指令

用户于 2026-12-04 明确要求“不要验证了”。本次停止后续测试、构建、运行验收及独立审查，按已有“#273 处理掉”和先完成 PR 合并的指令推进代码交付。同步主干和解决冲突后的版本不复跑验收；以下历史证据不能视为最终合并版本全部通过。

### 停止前已取得的证据

- 前端 install、lint、452 项单测、build:prod 与 vue-tsc 通过。
- 后端模块 253 项单测通过；早先完整 package 与独立镜像构建通过，最终重打包在停止指令后中止。
- 独立空库/升级库的 SQL 双跑、业务注释与回填语义已经留有记录。
- 首轮真实 HTTP 执行 152 请求，216 检查通过、11 检查失败。部分失败来自旧接口合法的 null/空数组语义，部分揭示 PDF Range 头和混合归属批量删除问题。已修复完整 Range 头透传、删除前全批次归属检查，并为资源拒绝补充 403；修复后未进行完整 HTTP 复验。

### 未执行与剩余边界

- 最终目录对齐与集成后的构建、镜像、HTTP、后台三类权限和浏览器 E2E 未完成，不能记为通过；用户已明确停止这些验证。
- 个人书柜 sort 可更新，当前 VO 不单独回显个人 sort，未编辑排序时前端不提交该字段。
- PDF/封面上传重试保留在当前弹窗；刷新后需重新选择文件，没有断点续传。
- no-store 不能撤销历史客户端缓存或已签发 OSS 地址；本次不清理历史对象。
- 旧环境必须通过 migration 升级，不能先用最终 schema 创建空书柜表再期待首次建表回填。
- 后台私人封面与笔记图片已有受保护显示实现；真实浏览器验收在停止指令后不再执行。
