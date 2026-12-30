# 思维导图自由编辑与高度定制设计

- 日期：2026-12-01
- 关联 Issue：#180
- 状态：设计已确认，按阶段实施
- 适用代码：`livebook-ui/src/views/livebook/library/`、`livebook-server-java/livebook-modules/livebook-core`

## 1. 背景与结论

现有思维导图是只读聚合视图：节点由书籍、章节、批注、学习单元与 Markdown 笔记实时生成，布局固定为从左到右，样式分别硬编码在 `MindmapNode.vue` 与 `mindmapExport.ts`，持久化只保存节点位置与折叠状态。

产品确认的三条需求：

1. **完全自由**：节点可任意增删改、拖拽换父/排序，支持多根与浮动主题。
2. **位置保留**：切换结构时，每种结构各自保留手动拖拽的位置。
3. **每书主题**：主题按书保存，不做账号级主题中心。

结论：导图从“视图偏好”升级为“用户文档”。保留 Vue Flow 作为画布与交互底座，自建文档层、命令层、布局层、样式层与同步层；不引入第三方思维导图引擎。

## 2. 范围

### 2.1 本期目标能力

- 节点：新增子/同级、改名、删除、拖拽换父、同级排序、折叠、脱离阅读数据
- 操作：多选、框选、复制/粘贴/剪切、撤销重做、快捷键、右键菜单
- 内容：备注、图标、标签、超链接、图片（MinIO 资产）
- 结构：关联线、边界、概要、多根/浮动主题
- 布局：向右/向左/双向逻辑图、组织结构图、时间轴、放射图、鱼骨图
- 位置：每种结构独立保存手动位置
- 外观：主题全局、层级、节点类型、分支、节点五级样式
- 数据：首次从阅读数据生成，之后手动差异同步，不静默覆盖用户编辑
- 导出：SVG/PNG 与画布同源样式，支持主题背景、形状、线型、水印

### 2.2 非目标

- 富文本、数学公式、附件、音频、演示模式、大纲模式、协同编辑、版本历史不在首批交付
- 不导入/导出 XMind 文件；先提供自有 JSON 导入导出作为备份与迁移手段
- 不把图片等内容内联进文档 JSON

## 3. 文档模型

导图是一篇完整文档，前端使用引擎无关的 schema，后端按整篇快照保存。

```ts
interface MindmapDocument {
  version: 1;
  theme: MindmapTheme;
  structure: StructureId;
  spacing: { horizontal: number; vertical: number };
  canvas: CanvasOptions;
  roots: MindNodeDoc[];                // 多根：主树 + 浮动主题
  edges: FreeEdge[];                   // 关联线
  boundaries: Boundary[];              // 边界
  summaries: Summary[];                // 概要
  positionsByStructure: Partial<Record<StructureId, Record<string, Point>>>;
  meta: { sourceSyncedAt?: string };
}

interface MindNodeDoc {
  id: string;
  kind: MindNodeKind;                  // book/chapter/group/annotation/cell/note/topic
  type: 'topic' | 'linked';
  children: MindNodeDoc[];
  sort: number;
  text: string;
  floating?: boolean;                  // 仅根节点使用，表示浮动主题
  source?: SourceRef;                  // linked 节点的阅读数据来源
  sourceMissing?: boolean;             // 源数据已删除，节点保留
  textOverride?: boolean;              // 用户改过文案，同步不覆盖
  hidden?: boolean;                    // 用户删除的派生节点墓碑
  collapsed?: boolean;
  style?: MindmapNodeStyle;            // 节点级覆盖
  branchStyle?: MindmapNodeStyle;      // 分支样式，向子树继承
  note?: string;
  icons?: string[];
  tags?: string[];
  hyperlink?: string;
  image?: { assetId: string; width: number; height: number };
}
```

`SourceRef` 含 `kind`、`id`、`fingerprint`。`fingerprint` 由源文本、页码等摘要生成，用于同步时判断源内容是否变化。

### 3.1 多根与浮动主题

- `roots` 是数组，主树与浮动主题都是根。
- 主树根节点 `kind = 'book'`；浮动主题 `kind = 'topic'` 且 `floating = true`。
- 布局引擎负责主树排布；浮动主题按 `positionsByStructure[current]` 的绝对坐标排布，没有记录时放在主树右侧空白区。
- 导出、框选、缩放到全部节点时按全部根计算包围盒。

### 3.2 关联线、边界、概要

- 关联线：`from`/`to` 为节点 ID，可有标签与线条样式。
- 边界：挂在父节点上，用 `startSort`/`endSort` 标记连续子节点范围。
- 概要：同范围，另有文本与样式；概要是叶子，不允许再挂子节点。

文档校验必须检查引用存在、范围合法、节点 ID 唯一、无环。

## 4. 样式系统

样式解析优先级从低到高：

```
主题全局 global
  → 主题层级 levels[depth]
  → 主题节点类型 kinds[kind]
  → 分支样式（祖先链 branchStyle，近的覆盖远的）
  → 节点样式 node.style
```

- 彩虹分支在层级/类型之后、分支/节点之前着色，只影响线条颜色，节点可显式覆盖。
- 解析结果是完整对象 `ResolvedNodeStyle`，画布与 SVG 导出共用同一个 resolver。
- 连线样式取目标节点的解析结果（XMind 的线属于子分支）。
- 主题按书保存完整对象；应用内置主题时复制，不做引用，避免改一处影响所有书。

## 5. 每结构位置

```ts
positionsByStructure: {
  'logic-right': { 'chapter-12': { x: 320, y: 80 } },
  'org-down': { 'chapter-12': { x: 120, y: 240 } }
}
```

- 自动布局先算出全部节点位置，位置表覆盖自动结果。
- 拖拽写入当前结构的位置表；切换结构读取对应表，没有则重新自动布局。
- “整理布局”只清空当前结构的位置表。
- 旧 `layout.positions` 迁移到 `logic-right`。
- 拖拽语义：
  - 拖到节点中心：换父，成为最后一个子节点
  - 拖到同级间隙：排序
  - `Alt` + 拖拽：自由定位，写位置表
  - 自动布局与整理布局不清除自由定位，只清除没有手动记录的自动位置

## 6. 阅读数据同步

采用“首次生成 + 手动差异同步”，不静默覆盖用户编辑。

1. 文档为空时，从当前阅读聚合数据生成初始树，套默认主题，旧位置归入 `logic-right`。
2. 阅读数据变化时只提示差异数量，不自动改文档。
3. 用户触发同步后展示 diff：
   - 新增源：插入最近的 linked 祖先下，找不到则挂在主根下
   - 源已删除：标记 `sourceMissing`，节点变灰，不自动删
   - 源文案变化：`textOverride = false` 才更新，否则保留用户文案并提示
   - 用户删除过的派生节点（`hidden = true`）：不重新插入
   - 用户移动过的节点：保持当前位置与父级
4. 确认后写入，更新 `meta.sourceSyncedAt`。
5. linked 节点可点击回跳原文，也可“脱离阅读数据”转为普通 topic。

### 6.1 同步落地方式（实现决策）

本期不新增 `POST /sync` 接口，同步按「纯前端 diff + 现有 `PUT /document` 保存」落地：

1. 前端调用现有 `GET /livebook/front/mindmap/{bookId}` 获取聚合数据，用 `buildMindTree` 转成源节点列表，按 `kind:id` 建立索引并计算与文档同源的 `fingerprint`。
2. `mindmap-editor/sync.ts` 生成差异：新增（带最近 linked 祖先与挂载位置）、文案更新/源恢复、源缺失、跳过（`textOverride`、`hidden` 墓碑、已脱离）。
3. 弹窗展示差异，用户确认后 `applySourceSync` 生成新文档并写入 `meta.sourceSyncedAt`，再走既有自动保存与 `PUT /document`（revision 乐观锁不变）。
4. 应用过程只改文案、指纹、`sourceMissing` 与新增节点，不移动、不重排、不删除已有节点；派生节点删除写 `hidden` 墓碑，`view.ts` 不渲染隐藏子树。

该决策与 §7.2 的 `POST /sync` 预留不冲突：服务端接口保留给后续「多端一致 diff」或「服务端合并」场景；当前方案把 diff 留在浏览器，避免为纯客户端合并新增一套服务端协议与测试面。代价是每次同步都需要前端拉取完整聚合数据，且后端无法审计 diff 明细。

### 6.2 实现边界

- `document.ts` 只追加纯函数，不改既有签名与类型语义。
- 同步命令整篇结果作为一条可撤销命令，`commit` / `undo` / `redo` 内部不变。
- 源数据大批量变化时差异列表较长，弹窗内部滚动展示。
- 子节点重排后边界/概要范围不自动跟随，由 `pruneDocument` 丢弃越界装饰，属后续迭代。

## 7. 后端存储与接口

### 7.1 表结构

`livebook_mindmap` 从布局表升级为导图文档表，保留旧 `layout` 列只读。

```sql
ALTER TABLE livebook_mindmap ADD COLUMN IF NOT EXISTS title VARCHAR(200);
ALTER TABLE livebook_mindmap ADD COLUMN IF NOT EXISTS document JSONB;
ALTER TABLE livebook_mindmap ADD COLUMN IF NOT EXISTS revision INT NOT NULL DEFAULT 1;
ALTER TABLE livebook_mindmap ADD COLUMN IF NOT EXISTS source_synced_at TIMESTAMPTZ;
```

- `document` 为空表示尚未初始化，首次打开由前端生成并保存。
- `revision` 做乐观锁，每次保存 +1。
- `layout` 仅用于旧数据兜底，停止写入，待迁移完成后单独清理。
- `book_id + create_by` 唯一索引不变。

选择整篇 JSONB 快照而不是节点/边多表：导图是整篇读写的文档，自动保存频繁、树与装饰嵌套、没有跨文档查询需求。拆表会把每次自动保存变成树 diff + 多表事务。该决定需在评审中确认；若坚持拆表，自动保存接口必须改为增量协议。

### 7.2 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/livebook/front/mindmap/{bookId}` | 保持现有聚合视图，供首次生成与源数据同步使用 |
| GET | `/livebook/front/mindmap/{bookId}/document` | 返回 `document`、`revision`、`updatedAt`；未初始化时 `document` 为 null、`revision` 为 0 |
| PUT | `/livebook/front/mindmap/{bookId}/document` | 提交 `{ revision, document }`；版本冲突返回 HTTP 409 |
| POST | `/livebook/front/mindmap/{bookId}/sync` | 返回差异预览；确认后应用 |
| POST | `/livebook/front/mindmap/{bookId}/reset` | 从阅读数据重新生成，需二次确认 |

`revision` 语义：旧布局行或新用户首次读取返回 0；首次保存写入 `revision = 1`；此后每次保存必须携带当前值，服务端原子校验并 +1。

### 7.3 服务端校验

- 文档大小上限 8MB，节点数 5000，树深度 32
- 节点 ID 唯一、父引用合法、无环、sort 有限
- 文本、备注、标签、图标、超链接数量与长度限制
- 颜色、字体、线型、形状白名单
- 图片仅允许 `assetId`，校验格式与归属
- 未知 `version` 直接拒绝

## 8. 前端架构

```
mindmap-editor/
  document.ts          类型、工厂、树操作、校验、裁剪
  styles.ts            样式解析器
  themes.ts            内置主题
  sync.ts              源数据 diff 与合并（后续）
  layout/              各结构布局引擎（后续）
  components/          画布、节点、连线、检查器、工具栏（后续）
```

- 文档用 `shallowRef` 持有，命令返回新的根引用。
- 撤销用命令逆操作，不整树快照。
- 行内编辑用 contenteditable，处理中文 `compositionstart/end`，Enter 提交、Esc 取消。
- 快捷键：Tab 子节点、Enter 同级、Delete 删除、F2 改名、Ctrl/Cmd+Z 撤销、Ctrl/Cmd+Shift+Z 重做、Ctrl/Cmd+C/V/X 复制粘贴剪切、Ctrl/Cmd+A 全选。
- 大文档默认折叠、只渲染可视区域，超过 1000 节点提示性能模式。

## 9. 导出

- 消费同一套 `ResolvedNodeStyle` 与文档，支持主题背景、渐变、形状、字体、线型、虚线、箭头、水印
- 支持当前折叠/全部展开、PNG 倍率、透明背景
- 图片节点导出时从后端取流并内联，避免导出后失效
- SVG 为主格式，PNG 走 Canvas；JSON 导入导出用于备份与迁移

## 10. 分期

| 阶段 | 内容 | 预估 |
|---|---|---|
| P0 | 设计文档、文档模型、样式解析、单测 | 3–5 人日 |
| P1 | 表结构/API、乐观锁、树编辑、拖拽、撤销、自动保存、回跳原文 | 10–15 人日 |
| P2 | 主题/样式、三种结构、每结构位置、导出对齐 | 10–15 人日 |
| P3 | 备注/图标/标签/链接/图片、关联线/边界/概要、同步 diff | 8–12 人日 |
| P4 | 浮动主题/多根完善、大纲、历史版本、JSON 导入导出 | 5–10 人日 |

本 Issue（#180）只交付 P0：设计文档、文档模型、样式解析与单测，不接 UI、不改现有页面行为。

## 11. 验收

- 文档模型支持多根、任意层级、增删改移、环检测、引用校验与孤儿裁剪
- 样式优先级有单测覆盖，分支继承与彩虹分支行为明确
- 不影响现有导图页面，新增模块可独立测试
- `pnpm lint`、`pnpm test`、`pnpm build:prod` 通过
- 后端接口与 SQL 变更在后续 Issue 中按双写制度验证

## 12. 风险

- 完整 XMind 级编辑器工作量大，必须按 Issue/PR 分阶段交付，避免一次性大改
- 整篇 JSONB 文档与仓库“少塞 JSONB”规范存在张力，需在评审中确认并写入 ADR
- 多根/浮动主题改变布局、导出、框选假设，后续布局引擎必须显式覆盖
- 自动保存与多标签页并发需要 revision 冲突处理，不能静默覆盖
- 第三方思维导图库在“多根 + 每结构位置 + 派生节点回跳”上均需二次改造，且 `simple-mind-map` 开源库已停止维护，因此选择自研编辑层
