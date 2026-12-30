# LiveBook

LiveBook 静态工作台：把仓库 `docs/` 下的设计与计划文档渲染成可搜索、可导航的阅读站。纯前端，没有后端、没有数据库，打开就能看。

## 本地预览

```bash
python3 workbench/build.py          # 生成索引（docs/ 有增删改时重跑）
cd workbench && python3 -m http.server 8000
```

浏览器打开 <http://localhost:8000>。Windows 上把 `python3` 换成 `python` 即可。

## 内容范围

共 55 篇 Markdown，全部来自仓库 `docs/`，工作台不另存一份正文源头：

| 分组 | 篇数 | 位置 |
|---|---|---|
| 设计与计划 | 42 | `docs/livebook/` |
| 历史记录 | 8 | `docs/livebook/history/` |
| 共享规范 | 5 | `docs/shared/` |

`workbench/build.py` 把这 55 篇复制到 `workbench/content/` 并生成 `workbench/index.json`（标题、分组、日期、摘要、全文搜索文本），改完 `docs/` 重跑一遍即可，索引可复现。

## 工作台功能

- 文档列表按分组展示，顶部搜索按标题和正文全文过滤（按 `/` 快速聚焦）
- Markdown 渲染：标题、代码块、表格、列表、引用
- 阅读页右侧目录（窄屏自动隐藏）
- 默认白色，可切深色，选择记在浏览器本地

技术形态：静态 HTML/CSS/JS，无框架、无构建依赖，`build.py` 只用 Python 标准库。

## 旧代码去哪了

2026-12-30 改造时删除了旧应用代码：Java 后端、Go 后端、旧前端、`runner`、`sql`、`docker`、`env`、`scripts`、`prototype`、`backup` 及根目录旧配置文件。后端太重、没必要，本仓库改为纯静态工作台，并以全新历史重新建仓，旧后端代码已彻底删除、不再保留。仓库只保留 `docs/`、工作台和协作规范。

## 未迁移的内容

书籍、PDF、笔记、思维导图等数据原先存在 PostgreSQL 与 MinIO 里，不在这个仓库中，因此没有迁入工作台；仓库内可迁移的只有 `docs/` 的 55 篇文档。

## 协作

流程见 [AGENTS.md](AGENTS.md)：Issue + 任务分支 + PR，英文 commit/Issue 标题，`gh` 直连。
