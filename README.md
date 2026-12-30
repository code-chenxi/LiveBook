# LiveBook

LiveBook 静态工作台：文档阅读、书架与 PDF 阅读、笔记批注、思维导图、代码与 SQL 实验，全部纯前端，没有后端。书籍、笔记、导图与实验存在浏览器本地（IndexedDB），不上传。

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

- 文档：列表按分组展示，顶部搜索按标题和正文全文过滤（按 `/` 快速聚焦）；Markdown 渲染与右侧目录
- 书架：本地导入 PDF（文件选择或拖拽），存浏览器 IndexedDB；书目含封面、页数、大小、最近阅读与进度，可删除
- 阅读器：pdf.js 渲染（CDN 固定版本 3.11.174），翻页、跳页、缩放、书籍目录、键盘翻页，进度自动保存
- 笔记批注：每本书一份 Markdown 笔记（编辑/预览，自动保存）；按页批注分重点、收藏、疑问（可标已理解），点击跳回对应页
- 思维导图：多张导图存浏览器本地，可关联书架书籍；节点增删改、折叠、拖拽换父与同级排序、画布平移缩放；快捷键 Tab 加子节点、Enter 加同级、Delete 删除、双击或 F2 改名、方向键移动选中；历史版本自动快照保留最近 20 个可恢复；JSON 导入导出
- 代码实验：JavaScript / Python / SQL 三种实验，可关联书架书籍，代码自动保存，运行记录保留最近 30 次；JS 在 Worker 里隔离运行（5 秒超时终止），Python 用 Pyodide（CDN 固定版本 0.27.8，首次运行下载约 10 MB），SQL 用 sql.js 即 SQLite wasm（CDN 固定版本 1.17.0），结果表格展示，实验库可导出/导入 `.sqlite` 文件；SQLite 只用于 SQL 实验区，应用数据仍存 IndexedDB。Pyodide 与 sql.js 走 CDN，离线时 Python/SQL 实验不可用，JS 实验不受影响
- 默认白色，可切深色，选择记在浏览器本地

技术形态：静态 HTML/CSS/JS，无框架、无构建依赖，`build.py` 只用 Python 标准库。注意：书架数据只在这台设备的这个浏览器里，清浏览器数据会一起清掉；全量导出/导入在第四期。

## 路线图

原有功能纯前端一期一期重做，排期见 GitHub 里程碑与 Issue：

| 期 | 内容 | 状态 |
|---|---|---|
| 第一期 | 书架、PDF 阅读、笔记批注 | 已上线 |
| 第二期 | 思维导图（节点编辑、拖拽、历史版本） | 已上线 |
| 第三期 | 代码与 SQL 实验（JS 直接跑、Python Pyodide、SQL SQLite wasm） | 已上线 |
| 第四期 | OCR（Tesseract.js）与数据迁移（全量导出/导入、旧数据库导入说明） | 待做 |

## 旧代码去哪了

2026-12-30 改造时删除了旧应用代码：Java 后端、Go 后端、旧前端、`runner`、`sql`、`docker`、`env`、`scripts`、`prototype`、`backup` 及根目录旧配置文件。后端太重、没必要，本仓库改为纯静态工作台，并以全新历史重新建仓，旧后端代码已彻底删除、不再保留。仓库只保留 `docs/`、工作台和协作规范。

## 未迁移的内容

书籍、PDF、笔记、思维导图等旧数据原先存在 PostgreSQL 与 MinIO 里，不在这个仓库中；第一期起新数据存浏览器本地，旧数据导入路径在第四期补。

## 协作

流程见 [AGENTS.md](AGENTS.md)：Issue + 任务分支 + PR，commit/Issue/PR/里程碑全中文，`gh` 直连。
