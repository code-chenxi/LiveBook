"use strict";
/* 思维导图：纯前端，数据存 IndexedDB（livebook-mindmaps） */

/* ---------- 纯逻辑（Node 可测） ---------- */
const MindmapCore = (() => {
  let seq = 0;
  const uid = () => Date.now().toString(36) + (seq++).toString(36) + Math.random().toString(36).slice(2, 7);
  const createNode = (text) => ({ id: uid(), text: text || "新节点", collapsed: false, children: [] });

  function find(root, id, parent = null, index = -1) {
    if (root.id === id) return { node: root, parent, index };
    for (let i = 0; i < root.children.length; i++) {
      const hit = find(root.children[i], id, root, i);
      if (hit) return hit;
    }
    return null;
  }
  const isDescendant = (node, id) => node.id === id || node.children.some((c) => isDescendant(c, id));
  function count(node) { return 1 + node.children.reduce((n, c) => n + count(c), 0); }

  function addChild(root, parentId, text) {
    const hit = find(root, parentId);
    if (!hit) return null;
    const node = createNode(text);
    hit.node.children.push(node);
    hit.node.collapsed = false;
    return node;
  }
  function addSibling(root, id, text) {
    const hit = find(root, id);
    if (!hit || !hit.parent) return null; // 根节点没有同级
    const node = createNode(text);
    hit.parent.children.splice(hit.index + 1, 0, node);
    return node;
  }
  function remove(root, id) {
    const hit = find(root, id);
    if (!hit || !hit.parent) return false; // 根节点不可删
    hit.parent.children.splice(hit.index, 1);
    return true;
  }
  /* mode: child=成为子节点，before/after=同级排序插入 */
  function move(root, id, targetId, mode) {
    if (id === targetId) return false;
    const src = find(root, id);
    const dst = find(root, targetId);
    if (!src || !dst || !src.parent) return false;
    if (isDescendant(src.node, targetId)) return false;
    if (mode !== "child" && !dst.parent) return false;
    src.parent.children.splice(src.index, 1);
    const dst2 = find(root, targetId); // 删除后下标可能变化，重新定位
    if (mode === "child") {
      dst2.node.children.push(src.node);
      dst2.node.collapsed = false;
    } else {
      dst2.parent.children.splice(mode === "before" ? dst2.index : dst2.index + 1, 0, src.node);
    }
    return true;
  }

  /* 升层级：成为父级的同级、排在父级之后（一级分支已在顶层，升不动） */
  function promote(root, id) {
    const hit = find(root, id);
    if (!hit || !hit.parent || hit.parent === root) return false;
    const parentHit = find(root, hit.parent.id);
    hit.parent.children.splice(hit.index, 1);
    parentHit.parent.children.splice(parentHit.index + 1, 0, hit.node);
    return true;
  }
  /* 降层级：成为上一个同级的子节点（没有上一个同级降不动） */
  function demote(root, id) {
    const hit = find(root, id);
    if (!hit || !hit.parent || hit.index === 0) return false;
    const prev = hit.parent.children[hit.index - 1];
    hit.parent.children.splice(hit.index, 1);
    prev.children.push(hit.node);
    prev.collapsed = false;
    return true;
  }
  /* 同级排序：与上/下一个同级交换，dir=-1 上移、1 下移 */
  function reorder(root, id, dir) {
    const hit = find(root, id);
    if (!hit || !hit.parent) return false;
    const j = hit.index + (dir < 0 ? -1 : 1);
    if (j < 0 || j >= hit.parent.children.length) return false;
    const sibs = hit.parent.children;
    [sibs[hit.index], sibs[j]] = [sibs[j], sibs[hit.index]];
    return true;
  }
  /* 复制整棵子树：新 id、保留文字/折叠/原文来源，插在原节点之后 */
  function cloneSubtree(node) {
    const copy = { id: uid(), text: node.text, collapsed: !!node.collapsed,
      children: (node.children || []).map(cloneSubtree) };
    if (node.src) copy.src = { ...node.src };
    return copy;
  }
  function duplicate(root, id) {
    const hit = find(root, id);
    if (!hit || !hit.parent) return null; // 中心主题不复制
    const copy = cloneSubtree(hit.node);
    hit.parent.children.splice(hit.index + 1, 0, copy);
    return copy;
  }
  function toggleCollapse(root, id) {
    const hit = find(root, id);
    if (!hit || !hit.node.children.length) return false;
    hit.node.collapsed = !hit.node.collapsed;
    return true;
  }

  /* 一级分支配色体系：每个一级分支一色，其下子节点同色系，
     连线、边框、缩略图、大纲圆点共用同一套 */
  const BRANCH_COLORS = ["#2563eb", "#ea580c", "#16a34a", "#9333ea", "#dc2626", "#0891b2", "#db2777", "#65a30d"];
  const branchColor = (i) => BRANCH_COLORS[((i % BRANCH_COLORS.length) + BRANCH_COLORS.length) % BRANCH_COLORS.length];
  /* 主题配色（模仿 XMind 的一键换主题）：每套 8 个分支色 + 中心色。
     rainbow 中心色为 null，表示沿用全站主色（浅色黑/深色白）。 */
  const THEMES = {
    rainbow: { root: null, colors: BRANCH_COLORS },
    business: { root: "#1d4ed8", colors: ["#2563eb", "#0284c7", "#1d4ed8", "#0891b2", "#3b82f6", "#0369a1", "#6366f1", "#0ea5e9"] },
    forest: { root: "#166534", colors: ["#16a34a", "#65a30d", "#059669", "#4d7c0f", "#15803d", "#0d9488", "#3f6212", "#047857"] },
    warm: { root: "#c2410c", colors: ["#ea580c", "#dc2626", "#d97706", "#db2777", "#b45309", "#c2410c", "#e11d48", "#a16207"] },
  };
  const themeOf = (id) => THEMES[id] || THEMES.rainbow;
  const themeColor = (id, i) => { const c = themeOf(id).colors; return c[((i % c.length) + c.length) % c.length]; };
  const themeRoot = (id) => themeOf(id).root;
  /* 导图外观设置存导图记录（theme/structure/numbering 可选字段）；
     旧数据没有这些字段时归一化为默认彩虹/向右/无编号，不丢数据。 */
  function normalizeSettings(map) {
    const m = map || {};
    return {
      theme: THEMES[m.theme] ? m.theme : "rainbow",
      structure: m.structure === "both" ? "both" : "right",
      numbering: m.numbering === true,
    };
  }
  /* 节点编号：一级 1、2…，二级 1.1、1.2…，根节点无编号。折叠子树也编号。 */
  function numberingMap(root) {
    const out = new Map();
    if (!root) return out;
    const walk = (n, prefix) => {
      if (prefix) out.set(n.id, prefix);
      n.children.forEach((c, i) => walk(c, prefix ? prefix + "." + (i + 1) : String(i + 1)));
    };
    walk(root, "");
    return out;
  }
  const COL = 252, GAP_Y = 16;
  /* 节点尺寸：长文字换行增高不截断。按字宽估行数，宽度封顶后折行 */
  function nodeSize(text, depth, number) {
    const root = depth === 0, stage = depth === 1;
    const padX = root ? 50 : stage ? 42 : 38; /* 含左右内边距与编号徽标余量，文字不被挤换行 */
    const maxW = root ? 300 : stage ? 248 : 228;
    const minW = root ? 132 : stage ? 108 : 92;
    let tw = number ? String(number).length * 8.4 + 16 : 0; /* 编号徽标占宽 */
    for (const ch of String(text || "")) tw += ch.charCodeAt(0) > 255 ? (root ? 16.5 : 14.5) : (root ? 9.5 : 8.2);
    const w = Math.max(minW, Math.min(maxW, Math.ceil(tw + padX)));
    const lines = Math.max(1, Math.ceil(tw / Math.max(40, w - padX + 6)));
    const lineH = root ? 23 : 20;
    const h = Math.max(root ? 52 : stage ? 44 : 40, lines * lineH + (root ? 24 : 18));
    return { w, h, lines };
  }
  const nodeWidth = (text, isRoot) => nodeSize(text, isRoot ? 0 : 2).w;
  /* 树形布局：变量高度，折叠子树不占位；branch=所属一级分支序号。
     structure=right 向右逻辑图（全部向右）；both 双向思维导图
     （一级分支按子树高度均衡地分左右两侧，保持原顺序连续分段，
     左侧节点 x 为负、side=-1）。numbering 时节点宽度含编号。 */
  function layout(root, opts) {
    const o = opts || {};
    const nums = o.numbering ? numberingMap(root) : new Map();
    const pos = new Map();
    const visible = (n) => (n.collapsed ? [] : n.children);
    /* 带原文页码徽标的节点多一行徽标高，布局预留不与兄弟重叠 */
    const sizeOf = (n, depth) => {
      const size = nodeSize(n.text, depth, nums.get(n.id));
      if (n.src && n.src.page) size.h += 27;
      return size;
    };
    function height(n, depth) {
      const kids = visible(n);
      const own = sizeOf(n, depth).h + GAP_Y;
      return kids.length ? Math.max(own, kids.reduce((sum, c) => sum + height(c, depth + 1), 0)) : own;
    }
    function place(n, depth, top, branch, side) {
      const h = height(n, depth);
      const size = sizeOf(n, depth);
      const x = side < 0 ? -(depth * COL) : depth * COL;
      pos.set(n.id, { x, y: top + h / 2 - size.h / 2, w: size.w, h: size.h, depth, branch, side, number: nums.get(n.id) || "" });
      let y = top;
      visible(n).forEach((c, i) => {
        place(c, depth + 1, y, depth === 0 ? i : branch, side);
        y += height(c, depth + 1);
      });
    }
    const kids = visible(root);
    const kidH = kids.map((c) => height(c, 1));
    let split = kids.length; /* 前 split 个分支在右侧，其余在左侧 */
    if (o.structure === "both" && kids.length > 1) {
      let best = Infinity;
      for (let k = 1; k < kids.length; k++) {
        const right = kidH.slice(0, k).reduce((a, b) => a + b, 0);
        const left = kidH.slice(k).reduce((a, b) => a + b, 0);
        if (Math.abs(right - left) < best) { best = Math.abs(right - left); split = k; }
      }
    }
    const rightH = kidH.slice(0, split).reduce((a, b) => a + b, 0);
    const leftH = kidH.slice(split).reduce((a, b) => a + b, 0);
    const rootSize = nodeSize(root.text, 0);
    const totalH = Math.max(rightH, leftH, rootSize.h + GAP_Y);
    pos.set(root.id, { x: 0, y: totalH / 2 - rootSize.h / 2, w: rootSize.w, h: rootSize.h, depth: 0, branch: -1, side: 0, number: "" });
    let y = (totalH - rightH) / 2;
    kids.slice(0, split).forEach((c, i) => { place(c, 1, y, i, 1); y += kidH[i]; });
    y = (totalH - leftH) / 2;
    kids.slice(split).forEach((c, j) => { place(c, 1, y, split + j, -1); y += kidH[split + j]; });
    return pos;
  }
  /* 布局包围盒（双向布局 minX 为负，fit 与导出 PNG 都靠它定位） */
  function layoutBounds(pos) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of pos.values()) {
      minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x + p.w); maxY = Math.max(maxY, p.y + p.h);
    }
    if (!isFinite(minX)) return { minX: 0, minY: 0, maxX: 0, maxY: 0, w: 0, h: 0 };
    return { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY };
  }
  /* 节点原文来源（批注生成导图时写入的可选字段）：只认 bookId/page/annoId，
     旧节点没有此字段返回 null，导入/导出/备份都原样保留 */
  function normalizeSrc(src) {
    if (!src || typeof src !== "object" || !src.bookId) return null;
    const out = { bookId: String(src.bookId) };
    const page = parseInt(src.page, 10);
    if (page > 0) out.page = page;
    if (src.annoId) out.annoId = String(src.annoId);
    return out;
  }
  /* 来源 -> 书籍深链（跳页 + 批注闪烁定位） */
  function srcHref(src) {
    const v = normalizeSrc(src);
    if (!v) return "";
    let href = "#/book/" + encodeURIComponent(v.bookId);
    const params = [];
    if (v.page) params.push("page=" + v.page);
    if (v.annoId) params.push("anno=" + encodeURIComponent(v.annoId));
    return params.length ? href + "?" + params.join("&") : href;
  }
  /* 大纲行（幕布式）：可见节点按树序，带层级与折叠状态 */
  function outlineRows(root) {
    const rows = [];
    const nums = numberingMap(root);
    const walk = (n, depth, branch) => {
      rows.push({ id: n.id, text: n.text, depth, branch, number: nums.get(n.id) || "", collapsed: !!n.collapsed, hasChildren: n.children.length > 0, childCount: n.children.length, src: normalizeSrc(n.src) });
      if (!n.collapsed) n.children.forEach((c, i) => walk(c, depth + 1, depth === 0 ? i : branch));
    };
    if (root) walk(root, 0, -1);
    return rows;
  }
  /* 导出 Markdown 大纲：标题 + 缩进列表，折叠节点也全量导出 */
  function toMarkdown(root, title) {
    if (!root) return "";
    const lines = ["# " + String(title || root.text || ""), ""];
    const walk = (n, depth) => {
      lines.push("  ".repeat(depth) + "- " + String(n.text || "").replace(/\s+/g, " "));
      n.children.forEach((c) => walk(c, depth + 1));
    };
    root.children.forEach((c) => walk(c, 0));
    return lines.join("\n") + "\n";
  }
  /* 撤销栈纯逻辑：past/future 存快照字符串，上限封顶 */
  function pushHistory(stack, snapshot, limit = 50) {
    const past = [...stack.past, snapshot].slice(-limit);
    return { past, future: [] };
  }
  function undoHistory(stack, current) {
    if (!stack.past.length) return null;
    return {
      state: stack.past[stack.past.length - 1],
      stack: { past: stack.past.slice(0, -1), future: [current, ...stack.future].slice(0, 50) },
    };
  }
  function redoHistory(stack, current) {
    if (!stack.future.length) return null;
    return {
      state: stack.future[0],
      stack: { past: [...stack.past, current].slice(-50), future: stack.future.slice(1) },
    };
  }
  /* 手势判定：长按（静止够久）/ 双击（间隔够短且同节点） */
  const isLongPress = (ms, dist) => ms >= 480 && dist <= 10;
  const isDoubleTap = (gapMs, sameNode) => !!sameNode && gapMs >= 0 && gapMs <= 320;
  /* 预览文字多行换行：字号固定在可读下限以上（根 10.5 / 其余 9.5，
     都是预览坐标系像素），长文本按节点宽逐行折，超过行数上限才在
     末行省略。绝不为了塞下整句把字号压到 5-6px 单行截断。 */
  function thumbTextFit(text, w, h, isRoot, maxLines = 4) {
    const raw = String(text || "").replace(/\s+/g, " ").trim();
    const fs = isRoot ? 10.5 : 9.5;
    const lineH = fs * 1.28;
    const unit = (ch) => ch.charCodeAt(0) > 255 ? 1 : ch === " " ? 0.35 : 0.58;
    const cap = Math.max(2, (w - 10) / fs); /* 每行可容纳的字宽单位 */
    const lines = [];
    let line = "", used = 0;
    for (const ch of raw) {
      const u = unit(ch);
      if (used + u > cap && line) { lines.push(line.trimEnd()); line = ch === " " ? "" : ch; used = ch === " " ? 0 : u; }
      else { line += ch; used += u; }
    }
    if (line || !lines.length) lines.push(line);
    let full = true;
    if (lines.length > maxLines) {
      full = false;
      lines.length = maxLines;
      let last = lines[maxLines - 1];
      while (last && [...last].reduce((n, ch) => n + unit(ch), 0) + 0.6 > cap) last = last.slice(0, -1);
      lines[maxLines - 1] = last + "…";
    }
    return { fs, lineH, lines, text: lines.join("\n"), full, h: lines.length * lineH + 9 };
  }
  /* 列表缩略预览：预览专用布局，不再把编辑器节点等比缩小。
     列宽按深度固定，节点高只由预览实际行数决定（无编辑器高度空白）；
     内容太高时先减行数上限、再只留一级分支、再少留分支，
     保证整图按接近 1:1 放进盒子、字号不被二次缩小，
     相邻分支不会被长节点挤到底边。 */
  function thumbPreview(root, boxW = 272, boxH = 140) {
    if (!root) return { nodes: [], edges: [], w: boxW, h: boxH, k: 1 };
    const COLW = { 0: [180], 1: [88, 176], 2: [68, 96, 96], 3: [56, 72, 72, 56] };
    const GAPX = 6, GAPY = 7;
    const build = (capLines, depthLimit, branchLimit) => {
      const included = [];
      const collect = (n, depth, branch) => {
        included.push({ n, depth, branch });
        if (n.collapsed || depth >= depthLimit) return;
        const kids = depth === 0 ? n.children.slice(0, branchLimit) : n.children;
        kids.forEach((c, i) => collect(c, depth + 1, depth === 0 ? i : branch));
      };
      collect(root, 0, -1);
      const maxDepth = Math.max(...included.map((e) => e.depth));
      const widths = COLW[Math.min(3, maxDepth)];
      const xs = widths.map((_, i) => widths.slice(0, i).reduce((a, b) => a + b, 0) + i * GAPX);
      const totalW = xs[xs.length - 1] + widths[widths.length - 1];
      const sizeOf = new Map(), kidsOf = new Map();
      for (const e of included) {
        const fit = thumbTextFit(e.n.text, widths[Math.min(3, e.depth)], 0, e.depth === 0, e.depth === 0 ? 2 : capLines);
        sizeOf.set(e.n.id, { fit, w: widths[Math.min(3, e.depth)], h: Math.max(22, fit.h) });
        kidsOf.set(e.n.id, e.n.collapsed || e.depth >= depthLimit ? []
          : (e.depth === 0 ? e.n.children.slice(0, branchLimit) : e.n.children));
      }
      const subH = (n) => {
        const kids = kidsOf.get(n.id);
        const own = sizeOf.get(n.id).h;
        return kids.length ? Math.max(own, kids.reduce((s, c) => s + subH(c), 0) + GAPY * (kids.length - 1)) : own;
      };
      const totalH = subH(root);
      const nodes = [], edges = [], byId = new Map();
      const place = (n, depth, branch, top) => {
        const size = sizeOf.get(n.id), sh = subH(n);
        const node = { id: n.id, text: n.text, depth, branch, x: xs[Math.min(3, depth)],
          y: top + sh / 2 - size.h / 2, w: size.w, h: size.h,
          lines: size.fit.lines, fs: size.fit.fs, lineH: size.fit.lineH, full: size.fit.full };
        nodes.push(node); byId.set(n.id, node);
        let y = top;
        kidsOf.get(n.id).forEach((c, i) => {
          place(c, depth + 1, depth === 0 ? i : branch, y);
          y += subH(c) + GAPY;
        });
      };
      place(root, 0, -1, 0);
      const link = (n) => kidsOf.get(n.id).forEach((c) => {
        const a = byId.get(n.id), b = byId.get(c.id);
        if (a && b) edges.push({ branch: b.branch, x1: a.x + a.w, y1: a.y + a.h / 2, x2: b.x, y2: b.y + b.h / 2 });
        link(c);
      });
      link(root);
      return { nodes, edges, totalW, totalH };
    };
    const baseDepth = count(root) > 16 ? 1 : 3;
    const attempts = [
      [4, baseDepth, Infinity], [3, baseDepth, Infinity], [2, baseDepth, Infinity],
      [2, 1, Infinity], [2, 1, 6], [2, 1, 5], [2, 1, 4], [2, 1, 3], [2, 1, 2],
    ];
    let built = null;
    for (const [cap, dl, bl] of attempts) {
      built = build(cap, dl, bl);
      if (built.totalH <= boxH - 12) break;
    }
    const k = Math.min(1, (boxW - 12) / built.totalW, (boxH - 12) / built.totalH);
    const ox = (boxW - built.totalW * k) / 2, oy = (boxH - built.totalH * k) / 2;
    const nodes = built.nodes.map((n) => ({ ...n, x: ox + n.x * k, y: oy + n.y * k,
      w: n.w * k, h: n.h * k, fs: n.fs * k, lineH: n.lineH * k }));
    const edges = built.edges.map((e) => ({ branch: e.branch,
      x1: ox + e.x1 * k, y1: oy + e.y1 * k, x2: ox + e.x2 * k, y2: oy + e.y2 * k }));
    return { nodes, edges, w: boxW, h: boxH, k };
  }

  /* ---------- 导出 PNG：先生成整图 SVG（纯逻辑可测），浏览器端再栅格化 ---------- */
  const escXml = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[c]));
  function mixHex(hex, other, ratio) {
    const a = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    const b = [1, 3, 5].map((i) => parseInt(other.slice(i, i + 2), 16));
    return "#" + a.map((v, i) => Math.round(v * ratio + b[i] * (1 - ratio)).toString(16).padStart(2, "0")).join("");
  }
  /* 按节点内宽折行（与 nodeSize 同一套字宽估算，导出文字不溢出节点） */
  function wrapExportText(text, maxW, fontSize) {
    const unit = (ch) => ch.charCodeAt(0) > 255 ? fontSize : ch === " " ? fontSize * 0.32 : fontSize * 0.56;
    const lines = [];
    let line = "", used = 0;
    for (const ch of String(text || "").replace(/\s+/g, " ")) {
      const u = unit(ch);
      if (used + u > maxW && line.trim()) { lines.push(line.trimEnd()); line = ch === " " ? "" : ch; used = ch === " " ? 0 : u; }
      else { line += ch; used += u; }
    }
    if (line || !lines.length) lines.push(line);
    return lines;
  }
  /* 整图 SVG：含主题配色、分支连线、编号、折叠标记；dark 跟随当前深浅主题 */
  function buildExportSvg(root, opts) {
    const o = opts || {};
    const settings = normalizeSettings(o);
    const dark = !!o.dark;
    const pos = layout(root, settings);
    const b = layoutBounds(pos);
    const pad = 44;
    const width = Math.ceil(b.w + pad * 2), height = Math.ceil(b.h + pad * 2);
    const ox = pad - b.minX, oy = pad - b.minY;
    const bg = dark ? "#111114" : "#faf9f6";
    const ink = dark ? "#f4f4f5" : "#1c1c1f";
    const rootFill = themeRoot(settings.theme) || (dark ? "#fafafa" : "#27272a");
    const rootInk = themeRoot(settings.theme) ? "#ffffff" : (dark ? "#18181b" : "#ffffff");
    const font = "-apple-system, 'PingFang SC', 'Microsoft YaHei', 'Noto Sans SC', sans-serif";
    let edges = "", nodes = "";
    const walk = (n) => {
      const p = pos.get(n.id);
      const kids = n.collapsed ? [] : n.children;
      kids.forEach((c) => {
        const q = pos.get(c.id);
        const left = q.side < 0;
        const x1 = (left ? p.x : p.x + p.w) + ox, y1 = p.y + p.h / 2 + oy;
        const x2 = (left ? q.x + q.w : q.x) + ox, y2 = q.y + q.h / 2 + oy;
        const bend = Math.max(30, Math.abs(x2 - x1) * 0.52) * (left ? -1 : 1);
        edges += `<path d="M${x1.toFixed(1)} ${y1.toFixed(1)} C${(x1 + bend).toFixed(1)} ${y1.toFixed(1)}, ${(x2 - bend).toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}" fill="none" stroke="${themeColor(settings.theme, q.branch)}" stroke-width="${p.depth === 0 ? 3 : p.depth === 1 ? 2.4 : 2}" stroke-linecap="round" opacity="0.9"/>`;
        walk(c);
      });
      const isRoot = p.depth === 0, stage = p.depth === 1;
      const color = isRoot ? rootFill : themeColor(settings.theme, p.branch);
      const fill = isRoot ? rootFill
        : stage ? mixHex(color, bg, dark ? 0.24 : 0.1)
        : (dark ? "#1b1b1f" : "#ffffff");
      const fs = isRoot ? 16.5 : stage ? 14.5 : 13.5;
      const label = (p.number ? p.number + "  " : "") + String(n.text || "") +
        (n.src && n.src.page ? "  · p." + n.src.page : "");
      const lines = wrapExportText(label, p.w - (isRoot ? 40 : 28), fs);
      const lineH = fs * 1.45;
      const cx = p.x + p.w / 2 + ox, cy = p.y + p.h / 2 + oy;
      const tspans = lines.map((ln, i) => {
        const dy = (i === 0 ? -(lines.length - 1) * lineH / 2 : lineH).toFixed(1);
        if (i === 0 && p.number && ln.startsWith(p.number)) {
          return `<tspan x="${cx.toFixed(1)}" dy="${dy}"><tspan fill="${isRoot ? rootInk : color}" font-weight="700">${escXml(p.number)}</tspan>${escXml(ln.slice(p.number.length))}</tspan>`;
        }
        return `<tspan x="${cx.toFixed(1)}" dy="${dy}">${escXml(ln)}</tspan>`;
      }).join("");
      const toggle = n.children.length && n.collapsed
        ? (() => { const tx = (p.side < 0 ? p.x : p.x + p.w) + ox; return `<g><circle cx="${tx.toFixed(1)}" cy="${cy.toFixed(1)}" r="11" fill="${bg}" stroke="${color}" stroke-width="2"/><text x="${tx.toFixed(1)}" y="${cy.toFixed(1)}" font-size="10" font-weight="700" fill="${color}" text-anchor="middle" dominant-baseline="central">+${count(n) - 1}</text></g>`; })()
        : "";
      nodes += `<g><rect x="${(p.x + ox).toFixed(1)}" y="${(p.y + oy).toFixed(1)}" width="${p.w}" height="${p.h}" rx="${isRoot ? 18 : stage ? 14 : 11}" fill="${fill}" stroke="${color}" stroke-width="${isRoot || stage ? 2 : 1.6}"/><text x="${cx.toFixed(1)}" y="${cy.toFixed(1)}" font-size="${fs}" font-weight="${isRoot ? 750 : stage ? 700 : 550}" fill="${isRoot ? rootInk : ink}" text-anchor="middle" dominant-baseline="central">${tspans}</text>${toggle}</g>`;
    };
    walk(root);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${font}"><rect width="${width}" height="${height}" fill="${bg}"/>${edges}${nodes}</svg>`;
    return { svg, width, height };
  }
  /* PNG 倍率：默认 2 倍保清晰，超大图封顶最长边 6144px 防画布爆内存 */
  function pngScale(width, height) {
    const scale = Math.min(2, 6144 / Math.max(1, width, height));
    return { scale, pixelW: Math.max(1, Math.round(width * scale)), pixelH: Math.max(1, Math.round(height * scale)) };
  }

  /* 导入校验：结构合法才接受，缺 id / 重复 id 重新生成 */
  function validateTree(raw) {
    if (!raw || typeof raw !== "object" || typeof raw.text !== "string") return null;
    const seen = new Set();
    const walk = (n, depth) => {
      if (!n || typeof n !== "object" || typeof n.text !== "string" || depth > 40) return null;
      const kids = Array.isArray(n.children) ? n.children : [];
      const children = [];
      for (const c of kids) { const v = walk(c, depth + 1); if (!v) return null; children.push(v); }
      let id = typeof n.id === "string" && n.id && !seen.has(n.id) ? n.id : uid();
      seen.add(id);
      const out = { id, text: n.text.slice(0, 500), collapsed: !!n.collapsed, children };
      const src = normalizeSrc(n.src);
      if (src) out.src = src;
      return out;
    };
    return walk(raw, 0);
  }
  /* 可见节点顺序（折叠子树不算），键盘上下/Home/End 按这个顺序走 */
  function visibleOrder(root) {
    const out = [];
    const walk = (n) => { out.push(n.id); if (!n.collapsed) n.children.forEach(walk); };
    walk(root);
    return out;
  }
  const pruneVersions = (list, keep = 20) =>
    [...list].sort((a, b) => b.createdAt - a.createdAt).slice(keep);

  /* 拖拽纯逻辑：阈值要小到一拖就动。旧触摸阈值 10px 又叠加长按菜单，
     慢拖时菜单先弹出来把拖拽取消，用户感觉就是节点拖不动 */
  const dragThreshold = (pointerType) => pointerType === "touch" ? 6 : pointerType === "pen" ? 5 : 4;
  /* 落点模式：目标节点上部=同级前，中部=子节点，下部=同级后 */
  const dropMode = (ratio) => ratio < 0.3 ? "before" : ratio > 0.7 ? "after" : "child";
  /* 就近吸附落点：手指会遮住目标，只认指针正压着的节点太难拖。
     在吸附半径内取离节点矩形最近的一个，模式按指针在目标高度中的位置算；
     根节点没有同级，落到它身上恒为子节点 */
  function pickDropTarget(candidates, x, y, radius = 64) {
    let best = null;
    for (const c of candidates || []) {
      const dx = x < c.left ? c.left - x : x > c.right ? x - c.right : 0;
      const dy = y < c.top ? c.top - y : y > c.bottom ? y - c.bottom : 0;
      const dist = Math.hypot(dx, dy);
      if (dist > radius) continue;
      if (!best || dist < best.dist) {
        const ratio = c.bottom > c.top ? Math.max(0, Math.min(1, (y - c.top) / (c.bottom - c.top))) : 0.5;
        best = { id: c.id, mode: c.isRoot ? "child" : dropMode(ratio), dist };
      }
    }
    return best ? { id: best.id, mode: best.mode } : null;
  }
  /* 拖动时整棵子树跟随的节点 id（含自身，折叠子树不可见不跟） */
  function subtreeIds(node) {
    const out = [node.id];
    if (!node.collapsed) node.children.forEach((c) => out.push(...subtreeIds(c)));
    return out;
  }
  /* 拖到画布边缘自动平移：返回每帧应平移的像素（指针贴边越近越快，上限封顶） */
  function edgePanDelta(x, y, rect, margin = 48, maxStep = 14) {
    const step = (dist) => Math.min(maxStep, Math.max(0, (margin - dist) / margin) * maxStep);
    let dx = 0, dy = 0;
    if (x - rect.left < margin) dx = step(x - rect.left);
    else if (rect.right - x < margin) dx = -step(rect.right - x);
    if (y - rect.top < margin) dy = step(y - rect.top);
    else if (rect.bottom - y < margin) dy = -step(rect.bottom - y);
    return { dx, dy };
  }
  const clampZoom = (k) => Math.max(0.25, Math.min(2.2, k));

  /* 双指捏合：以捏合中心为锚点缩放，中心下的画布点保持不动 */
  function pinchView(view, startDist, curDist, cx, cy) {
    if (!startDist || startDist <= 0) return { ...view };
    const k = clampZoom(view.k * (curDist / startDist));
    const ratio = k / view.k;
    return { k, x: cx - (cx - view.x) * ratio, y: cy - (cy - view.y) * ratio };
  }
  /* 初始视图 fit：内容居中放进画布。stage 尺寸还没布局出来（0）时返回 null，
     调用方下一帧重试——移动端打开导图时画布高度塌陷曾导致一片空白。
     缩放下限 0.3：大图放不下时根节点贴左上仍可见，不被推出视口。 */
  function fitView(stageW, stageH, contentW, contentH) {
    if (!stageW || !stageH || stageW < 10 || stageH < 10) return null;
    const w = Math.max(1, contentW || 1), h = Math.max(1, contentH || 1);
    /* 默认 100%：放得下就不放大也不缩小；放不下才等比缩小适配。
       整图真居中（此前偏上 0.42 且 x 有 24 下限，小图偏左上）。 */
    const k = Math.max(0.3, Math.min(1, (stageW - 48) / w, (stageH - 48) / h));
    return {
      k,
      x: w * k <= stageW ? (stageW - w * k) / 2 : 24,
      y: h * k <= stageH ? (stageH - h * k) / 2 : 24,
    };
  }
  /* 列表缩略图数据：根节点 + 一级分支（最多 4 条），其余计数。
     纯文字排布比等比缩小的节点图可读，卡片一眼看清主题结构。 */
  function thumbData(root) {
    const kids = (root && Array.isArray(root.children)) ? root.children : [];
    return {
      root: String((root && root.text) || ""),
      branches: kids.slice(0, 4).map((c) => String(c.text || "")),
      more: Math.max(0, kids.length - 4),
    };
  }
  /* 自动保存快照：捕获目标导图深拷贝，切导图后定时器仍存回原导图 */
  function makeSaveSnapshot(map) {
    return map ? { id: map.id, map: JSON.parse(JSON.stringify(map)) } : null;
  }
  return { uid, createNode, find, isDescendant, count, addChild, addSibling, remove, move, promote, demote, reorder, duplicate, cloneSubtree, toggleCollapse, nodeWidth, nodeSize, layout, visibleOrder, validateTree, pruneVersions, dragThreshold, dropMode, pickDropTarget, subtreeIds, edgePanDelta, clampZoom, makeSaveSnapshot, normalizeSrc, srcHref, pinchView, fitView, thumbData, BRANCH_COLORS, branchColor, outlineRows, toMarkdown, pushHistory, undoHistory, redoHistory, isLongPress, isDoubleTap, thumbPreview, thumbTextFit, THEMES, themeColor, themeRoot, normalizeSettings, numberingMap, layoutBounds, buildExportSvg, pngScale, wrapExportText };
})();
if (typeof module !== "undefined" && module.exports) module.exports = MindmapCore;

/* ---------- 浏览器端 ---------- */
if (typeof document !== "undefined") (() => {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const t = (k, ...a) => (window.LiveBookI18N ? window.LiveBookI18N.t(k, ...a) : k);
  const ic = (n) => (window.LiveBookIcons ? window.LiveBookIcons.icon(n) : "");

  const askConfirm = (msg, opts) => window.LiveBookDialog.confirm(msg, opts);
  const askPrompt = (label, value) => window.LiveBookDialog.prompt(label, value);
  const showAlert = (msg) => window.LiveBookDialog.alert(msg);
  const showToastMsg = (msg) => window.LiveBookDialog.toast(msg);
  const locale = () => (window.LiveBookI18N ? window.LiveBookI18N.locale() : "zh-CN");
  const fmtDate = (v) => v ? new Date(v).toLocaleString(locale(), { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";
  const quoteBook = (title) => (window.LiveBookI18N && window.LiveBookI18N.lang === "en" ? "“" + title + "”" : "《" + title + "》");
  const C = MindmapCore;

  let dbp = null;
  function db() {
    if (!dbp) dbp = new Promise((res, rej) => {
      const req = indexedDB.open("livebook-mindmaps", 1);
      req.onupgradeneeded = () => {
        const d = req.result;
        d.createObjectStore("maps", { keyPath: "id" });
        const v = d.createObjectStore("versions", { keyPath: "id" });
        v.createIndex("mapId", "mapId");
      };
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(req.error);
    });
    return dbp;
  }
  async function tx(store, mode, fn) {
    const d = await db();
    return new Promise((res, rej) => {
      const t = d.transaction(store, mode);
      const out = fn(t.objectStore(store));
      t.oncomplete = () => res(out && out._v);
      t.onerror = () => rej(t.error);
      if (out && out.onsuccess !== undefined) out.onsuccess = () => { out._v = out.result; };
    });
  }
  const get = (s, k) => tx(s, "readonly", (o) => o.get(k));
  const getAll = (s) => tx(s, "readonly", (o) => o.getAll());
  const put = (s, v) => tx(s, "readwrite", (o) => o.put(v));
  const del = (s, k) => tx(s, "readwrite", (o) => o.delete(k));
  async function versionsOf(mapId) {
    const d = await db();
    return new Promise((res, rej) => {
      const req = d.transaction("versions").objectStore("versions").index("mapId").getAll(mapId);
      req.onsuccess = () => res(req.result.sort((a, b) => b.createdAt - a.createdAt));
      req.onerror = () => rej(req.error);
    });
  }
  /* 书架的书（只读；书架库不存在时不创建，避免污染一期数据库） */
  async function libraryBooks() {
    try {
      const names = (await indexedDB.databases()).map((d) => d.name);
      if (!names.includes("livebook-library")) return [];
      return await new Promise((res) => {
        const req = indexedDB.open("livebook-library");
        req.onsuccess = () => {
          const d = req.result;
          if (!d.objectStoreNames.contains("books")) { d.close(); return res([]); }
          const q = d.transaction("books").objectStore("books").getAll();
          q.onsuccess = () => { d.close(); res(q.result); };
          q.onerror = () => { d.close(); res([]); };
        };
        req.onerror = () => res([]);
      });
    } catch (_) { return []; }
  }

  /* ---------- 导图列表 ---------- */
  async function renderList() {
    const maps = (await getAll("maps")).sort((a, b) => b.updatedAt - a.updatedAt);
    $("#map-empty").hidden = maps.length > 0;
    $("#map-empty").textContent = t("mapEmpty"); /* 加载失败文案不污染空状态 */
    $("#map-grid").innerHTML = maps.map((m) => {
      const pv = C.thumbPreview(m.root);
      const mTheme = C.normalizeSettings(m).theme;
      const mRoot = C.themeRoot(mTheme);
      const thumb = `<span class="map-thumb" aria-hidden="true"><svg viewBox="0 0 ${pv.w} ${pv.h}" preserveAspectRatio="xMidYMid meet">${
        pv.edges.map((e) => `<path d="M${e.x1.toFixed(1)} ${e.y1.toFixed(1)} C${((e.x1 + e.x2) / 2).toFixed(1)} ${e.y1.toFixed(1)}, ${((e.x1 + e.x2) / 2).toFixed(1)} ${e.y2.toFixed(1)}, ${e.x2.toFixed(1)} ${e.y2.toFixed(1)}" fill="none" stroke="${C.themeColor(mTheme, e.branch)}" stroke-width="1.6" stroke-linecap="round" opacity=".75"/>`).join("")}${
        pv.nodes.map((n) => { const root = n.depth === 0;
          const lines = n.lines && n.lines.length ? n.lines : [n.text];
          const cx = (n.x + n.w / 2).toFixed(1);
          const tspans = lines.map((ln, i) =>
            `<tspan x="${cx}" dy="${(i === 0 ? -(lines.length - 1) * n.lineH / 2 : n.lineH).toFixed(1)}">${esc(ln)}</tspan>`).join("");
          return `<g><rect x="${n.x.toFixed(1)}" y="${n.y.toFixed(1)}" width="${n.w.toFixed(1)}" height="${n.h.toFixed(1)}" rx="${Math.min(7, n.h / 2.4).toFixed(1)}" class="thumb-node${root ? " is-root" : ""}" style="--branch:${root ? (mRoot || "var(--primary)") : C.themeColor(mTheme, n.branch)}${root ? `;fill:${mRoot || "var(--primary)"};stroke:${mRoot || "var(--primary)"}` : ""}"/><text x="${cx}" y="${(n.y + n.h / 2).toFixed(1)}" class="thumb-text${root ? " is-root" : ""}" style="font-size:${n.fs.toFixed(1)}px${root ? `;fill:${mRoot ? "#ffffff" : "var(--primary-ink)"}` : ""}">${tspans}</text></g>`; }).join("")
      }</svg></span>`;
      /* 分支名只在左侧预览里出现一次，右侧不再用标签重复一遍 */
      return `
      <article class="map-card has-thumb">
        <a class="map-card-main" href="#/mindmap/${m.id}">${thumb}<span class="map-card-text">
          <span class="map-card-title">${esc(m.title)}</span>
          <span class="map-card-stats"><span>${ic("nodes")} ${esc(t("nodeCount", C.count(m.root)))}</span><span>${ic("branch")} ${esc(t("branchCount", (m.root && m.root.children || []).length))}</span><span>${ic("clock")} ${esc(t("updatedShort", fmtDate(m.updatedAt)))}</span>${m.bookTitle ? `<span>${ic("bookOpen")} ${esc(quoteBook(m.bookTitle))}</span>` : ""}</span>
        </span></a>
        <div class="map-card-actions">
          <button type="button" class="mini" data-rename="${m.id}">${t("rename")}</button>
          <button type="button" class="mini" data-export="${m.id}">${t("export")}</button>
          <button type="button" class="mini danger" data-del-map="${m.id}">${t("delete")}</button>
        </div>
      </article>`;
    }).join("");
    const byId = (id) => maps.find((m) => m.id === id);
    $("#map-grid").querySelectorAll("[data-rename]").forEach((b) => b.addEventListener("click", async () => {
      const m = byId(b.dataset.rename);
      const title = await askPrompt(t("mapNamePrompt"), m.title);
      if (title && title.trim()) { m.title = title.trim(); m.updatedAt = Date.now(); await put("maps", m); renderList(); }
    }));
    $("#map-grid").querySelectorAll("[data-export]").forEach((b) => b.addEventListener("click", () => exportMap(byId(b.dataset.export))));
    $("#map-grid").querySelectorAll("[data-del-map]").forEach((b) => b.addEventListener("click", async () => {
      const m = byId(b.dataset.delMap);
      if (!(await askConfirm(t("deleteMapConfirm", m.title), { danger: true, confirmText: t("delete") }))) return;
      await del("maps", m.id);
      for (const v of await versionsOf(m.id)) await del("versions", v.id);
      showToastMsg(t("deletedToast", m.title));
      renderList();
    }));
  }
  function exportMap(m) {
    if (!m) return;
    const st = C.normalizeSettings(m);
    const data = { app: "livebook-mindmap", version: 1, title: m.title, bookTitle: m.bookTitle || "", root: m.root,
      theme: st.theme, structure: st.structure, numbering: st.numbering, exportedAt: new Date().toISOString() };
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    a.download = `${m.title || t("mapFileFallback")}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  async function importMap(file) {
    try {
      const data = JSON.parse(await file.text());
      const root = C.validateTree(data.root || data);
      if (!root) throw new Error(t("noValidTree"));
      const now = Date.now();
      const st = C.normalizeSettings(data);
      const m = { id: C.uid(), title: String(data.title || file.name.replace(/\.json$/i, "") || t("importedMap")),
        bookId: "", bookTitle: String(data.bookTitle || ""), root,
        theme: st.theme, structure: st.structure, numbering: st.numbering, createdAt: now, updatedAt: now };
      await put("maps", m);
      location.hash = `#/mindmap/${m.id}`;
    } catch (e) { showAlert(t("importFailed", e.message)); }
  }

  /* ---------- 编辑器 ---------- */
  let cur = null;      // 当前导图
  let selected = null; // 选中节点 id
  let view = { x: 60, y: 40, k: 1 };
  let viewTouched = false; /* 用户手动平移/缩放过后，resize 不再自动 fit 抢视图 */
  let saveTimer = null, lastSnapshot = 0;
  let hist = { past: [], future: [] };
  const settings = () => C.normalizeSettings(cur);
  const layoutOf = () => C.layout(cur.root, settings());
  const colorOf = (branch) => C.themeColor(settings().theme, branch);
  const snapState = () => JSON.stringify({ root: cur.root, selected });
  function recordHistory() {
    if (!cur) return;
    hist = C.pushHistory(hist, snapState());
    updateUndoButtons();
  }
  function updateUndoButtons() {
    const u = $("#map-undo"), r = $("#map-redo");
    if (u) u.disabled = !hist.past.length;
    if (r) r.disabled = !hist.future.length;
    const del = $("#node-delete");
    if (del) del.disabled = !cur || selected === cur.root.id;
  }
  function applyHistoryState(state) {
    const parsed = JSON.parse(state);
    cur.root = parsed.root;
    selected = C.find(cur.root, parsed.selected) ? parsed.selected : cur.root.id;
    render(); scheduleSave(true); updateUndoButtons();
  }
  function doUndo() {
    if (!cur) return;
    const out = C.undoHistory(hist, snapState());
    if (!out) return;
    hist = out.stack;
    applyHistoryState(out.state);
  }
  function doRedo() {
    if (!cur) return;
    const out = C.redoHistory(hist, snapState());
    if (!out) return;
    hist = out.stack;
    applyHistoryState(out.state);
  }

  async function renderBookOptions() {
    if (!cur) return;
    const books = await libraryBooks();
    $("#map-book").innerHTML = `<option value="">${t("noLinkBook")}</option>` +
      books.map((b) => `<option value="${b.id}" ${b.id === cur.bookId ? "selected" : ""}>${esc(quoteBook(b.title))}</option>`).join("");
  }
  let openMapSeq = 0;
  async function openMap(id) {
    const seq = ++openMapSeq;
    const map = await get("maps", id);
    if (seq !== openMapSeq) return; /* 快速切换：慢的旧打开不覆盖后打开的 */
    cur = map;
    if (!cur) { $("#map-title").textContent = t("mapNotFound"); $("#map-world").innerHTML = ""; return; }
    selected = cur.root.id;
    editingOutlineId = null;
    hist = { past: [], future: [] };
    $("#map-title").textContent = cur.title;
    document.title = cur.title + " · LiveBook";
    await renderBookOptions();
    viewTouched = false;
    render();
    requestAnimationFrame(() => fit()); /* 等布局完成再量画布尺寸，移动端不量到 0 */
    renderVersions();
  }
  let pendingMapSave = null;
  function scheduleSave(snapshot) {
    if (!cur) return;
    pendingMapSave = { snap: C.makeSaveSnapshot(cur), snapshot: !!snapshot };
    clearTimeout(saveTimer);
    $("#map-status").textContent = t("saving");
    saveTimer = setTimeout(flushMapSave, 400);
  }
  async function flushMapSave() {
    clearTimeout(saveTimer);
    const pending = pendingMapSave;
    if (!pending) return;
    pendingMapSave = null;
    pending.snap.map.updatedAt = Date.now();
    try {
      const stored = await get("maps", pending.snap.id);
      if (!stored) return; /* 已删除不复活 */
      await put("maps", pending.snap.map);
      if (cur && cur.id === pending.snap.id) {
        cur.updatedAt = pending.snap.map.updatedAt;
        $("#map-status").textContent = t("savedLocal");
        if (pending.snapshot && Date.now() - lastSnapshot > 60000) await snapshotNow();
      }
    } catch (e) {
      if (cur && cur.id === pending.snap.id)
        $("#map-status").textContent = t("saveFailed", e.message || e);
    }
  }
  async function snapshotNow(label) {
    lastSnapshot = Date.now();
    await put("versions", { id: C.uid(), mapId: cur.id, title: cur.title,
      root: JSON.parse(JSON.stringify(cur.root)), createdAt: Date.now(), label: label || "" });
    for (const v of C.pruneVersions(await versionsOf(cur.id), 20)) await del("versions", v.id);
    renderVersions();
  }
  async function renderVersions() {
    if (!cur) return;
    const list = await versionsOf(cur.id);
    $("#version-list").innerHTML = list.length ? list.map((v) => `
      <div class="version-row">
        <span>${fmtDate(v.createdAt)}${v.label ? ` · ${esc(v.label)}` : ""} · ${esc(t("nodeCount", C.count(v.root)))}</span>
        <button type="button" class="mini" data-restore="${v.id}">${t("restore")}</button>
      </div>`).join("") : `<p class="muted">${t("noVersions")}</p>`;
    $("#version-list").querySelectorAll("[data-restore]").forEach((b) => b.addEventListener("click", async () => {
      const v = list.find((x) => x.id === b.dataset.restore);
      if (!(await askConfirm(t("restoreConfirm", fmtDate(v.createdAt))))) return;
      await snapshotNow(t("beforeRestore"));
      cur.root = JSON.parse(JSON.stringify(v.root));
      cur.title = v.title;
      $("#map-title").textContent = cur.title;
      selected = cur.root.id;
      viewTouched = false;
      render(); requestAnimationFrame(() => fit()); scheduleSave(false);
    }));
  }

  /* 平移/缩放只改 world 的 transform，不重建节点（拖拽、平移、滚轮每帧走这里） */
  function applyView() {
    $("#map-world").style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.k})`;
    const stage = $("#map-stage");
    if (stage) stage.style.backgroundPosition = `${view.x % 24}px ${view.y % 24}px, 0 0`;
    const pct = $("#map-zoom-pct");
    if (pct) pct.textContent = Math.round(view.k * 100) + "%";
  }
  function render() {
    if (!cur) return;
    const pos = layoutOf();
    const world = $("#map-world");
    const rootColor = C.themeRoot(settings().theme);
    world.style.setProperty("--mm-root", rootColor || "var(--primary)");
    world.style.setProperty("--mm-root-ink", rootColor ? "#ffffff" : "var(--primary-ink)");
    applyView();
    let edges = "", nodes = "";
    const walk = (n) => {
      const p = pos.get(n.id);
      const kids = n.collapsed ? [] : n.children;
      kids.forEach((c) => {
        const q = pos.get(c.id);
        const color = colorOf(q.branch);
        const left = q.side < 0;
        const x1 = left ? p.x : p.x + p.w, y1 = p.y + p.h / 2;
        const x2 = left ? q.x + q.w : q.x, y2 = q.y + q.h / 2;
        const bend = Math.max(28, Math.abs(x2 - x1) * 0.52) * (left ? -1 : 1);
        edges += `<path d="M${x1} ${y1} C${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}" style="stroke:${color};stroke-width:${p.depth === 0 ? 2.8 : p.depth === 1 ? 2.2 : 1.8}"/>`;
        walk(c);
      });
      const root = n === cur.root;
      const tier = root ? " root" : p.depth === 1 ? " stage" : " sub";
      const nodeStyle = root
        ? `left:${p.x}px;top:${p.y}px;width:${p.w}px;min-height:${p.h}px`
        : `left:${p.x}px;top:${p.y}px;width:${p.w}px;min-height:${p.h}px;--branch:${colorOf(p.branch)}`;
      nodes += `<div class="mm-node${tier}${p.side < 0 ? " side-left" : ""}${n.id === selected ? " selected" : ""}" data-id="${n.id}"
        tabindex="0" role="treeitem" aria-selected="${n.id === selected}" aria-label="${esc((p.number ? p.number + " " : "") + n.text)}"
        style="${nodeStyle}" title="${esc(n.text)}">
        ${p.number ? `<span class="mm-number" aria-hidden="true">${esc(p.number)}</span>` : ""}<span class="mm-text">${esc(n.text)}</span>${n.src && n.src.page ? `<a class="mm-src" href="${esc(C.srcHref(n.src))}" aria-label="${esc(t("nodeSrcJump", n.src.page))}" title="${esc(t("nodeSrcJump", n.src.page))}">${ic("bookOpen")}<span>${esc(t("annoPageShort", n.src.page))}</span></a>` : ""}
        ${n.children.length ? `<button type="button" class="mm-toggle" data-toggle="${n.id}" aria-label="${n.collapsed ? t("expand") : t("collapse")}" aria-expanded="${!n.collapsed}">${n.collapsed ? "+" + (C.count(n) - 1) : "−"}</button>` : ""}
      </div>`;
    };
    walk(cur.root);
    const b = C.layoutBounds(pos);
    /* SVG 覆盖负坐标区（双向布局左侧），viewBox 平移到包围盒 */
    world.innerHTML = `<svg class="mm-edges" width="${b.w + 160}" height="${b.h + 160}" viewBox="${b.minX - 80} ${b.minY - 80} ${b.w + 160} ${b.h + 160}" style="left:${b.minX - 80}px;top:${b.minY - 80}px">${edges}</svg>${nodes}`;
    world.querySelectorAll(".mm-node").forEach((el) => {
      el.addEventListener("pointerdown", (e) => startDrag(e, el));
      el.addEventListener("dblclick", () => startEdit(el.dataset.id));
    });
    world.querySelectorAll("[data-toggle], .mm-src").forEach((b) => b.addEventListener("pointerdown", (e) => e.stopPropagation()));
    renderOutline();
    updateUndoButtons();
    world.querySelectorAll("[data-toggle]").forEach((b) => b.addEventListener("click", () => {
      const hit = C.find(cur.root, b.dataset.toggle);
      hit.node.collapsed = !hit.node.collapsed;
      render(); scheduleSave(false);
    }));
  }
  let fitRetries = 0;
  function fit() {
    if (!cur) return;
    const stage = $("#map-stage").getBoundingClientRect();
    const b = C.layoutBounds(layoutOf());
    const next = C.fitView(stage.width, stage.height, b.w, b.h);
    if (!next) {
      /* 画布尺寸还没出来（移动端首帧/高度塌陷）：下一帧重试，不把视图算到视口外 */
      if (fitRetries++ < 20) requestAnimationFrame(fit);
      return;
    }
    fitRetries = 0;
    /* fitView 按内容从 (0,0) 起算，双向布局要扣掉包围盒左上角 */
    view = { k: next.k, x: next.x - b.minX * next.k, y: next.y - b.minY * next.k };
    if ($("#map-world").children.length) applyView(); else render();
  }
  /* 选中只切换已有节点的 class，不全量 render：拖拽开始时 render 会销毁
     正要拖的元素，transform 加在脱离 DOM 的元素上，视觉上拖不动 */
  function select(id, focus) {
    selected = id;
    document.querySelectorAll(".mm-node").forEach((n) => {
      const on = n.dataset.id === id;
      n.classList.toggle("selected", on);
      n.setAttribute("aria-selected", on ? "true" : "false");
    });
    document.querySelectorAll(".mm-outline-row").forEach((n) => n.classList.toggle("selected", n.dataset.id === id));
    updateUndoButtons();
    if (!focus || !cur) return;
    /* 焦点跟随：键盘选中后把焦点给节点元素并确保在视口内 */
    const pos = layoutOf().get(id);
    const stage = $("#map-stage").getBoundingClientRect();
    if (pos) {
      const margin = 28;
      const sx = view.x + pos.x * view.k, sy = view.y + pos.y * view.k;
      const sw = pos.w * view.k, sh = pos.h * view.k;
      if (sx < margin) view.x += margin - sx;
      if (sy < margin) view.y += margin - sy;
      if (sx + sw > stage.width - margin) view.x -= sx + sw - (stage.width - margin);
      if (sy + sh > stage.height - margin) view.y -= sy + sh - (stage.height - margin);
      applyView();
    }
    const el = document.querySelector(`.mm-node[data-id="${id}"]`);
    if (el) el.focus({ preventScroll: true });
  }
  function startEdit(id) {
    const el = document.querySelector(`.mm-node[data-id="${id}"]`);
    const hit = C.find(cur.root, id);
    if (!el || !hit) return;
    selected = id;
    const input = document.createElement("input");
    input.className = "mm-edit";
    input.value = hit.node.text;
    el.replaceChildren(input);
    input.focus(); input.select();
    let done = false;
    const commit = (save) => {
      if (done) return; done = true;
      if (save && input.value.trim() && input.value.trim() !== hit.node.text) { recordHistory(); hit.node.text = input.value.trim(); scheduleSave(true); }
      render();
    };
    input.addEventListener("blur", () => commit(true));
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") commit(true);
      if (e.key === "Escape") commit(false);
    });
    input.addEventListener("pointerdown", (e) => e.stopPropagation());
  }
  function addChild() {
    if (!cur) return;
    recordHistory();
    const node = C.addChild(cur.root, selected, t("newNode"));
    if (node) { selected = node.id; render(); scheduleSave(true); startEdit(node.id); }
  }
  function addSibling() {
    if (!cur) return;
    if (!C.find(cur.root, selected)?.parent) { addChild(); return; }
    recordHistory();
    const node = C.addSibling(cur.root, selected, t("newNode"));
    if (node) { selected = node.id; render(); scheduleSave(true); startEdit(node.id); }
  }
  function removeSelected() {
    if (!cur) return;
    const hit = C.find(cur.root, selected);
    if (!hit || !hit.parent) return;
    const parentId = hit.parent.id;
    recordHistory();
    if (C.remove(cur.root, selected)) { selected = parentId; render(); scheduleSave(true); }
  }

  /* 快捷键/大纲共用的结构操作：成功才入撤销栈，失败不留空步 */
  function tryMutate(fn) {
    if (!cur) return false;
    const before = snapState();
    if (!fn()) return false;
    hist = C.pushHistory(hist, before);
    render(); scheduleSave(true); updateUndoButtons();
    return true;
  }
  const promoteSelected = () => tryMutate(() => C.promote(cur.root, selected));
  const demoteSelected = () => tryMutate(() => C.demote(cur.root, selected));
  const reorderSelected = (dir) => tryMutate(() => C.reorder(cur.root, selected, dir));
  function duplicateSelected() {
    let copy = null;
    if (tryMutate(() => { copy = C.duplicate(cur.root, selected); return !!copy; }) && copy) {
      selected = copy.id; render(); select(copy.id, true);
    }
  }
  const toggleCollapseSelected = () => tryMutate(() => C.toggleCollapse(cur.root, selected));

  /* 拖拽节点换父/排序；拖空白处平移；滚轮缩放。
     同一时刻只认一根指针（多指冲突防护），pointercancel / Esc 取消拖拽。 */
  let activePointer = null;
  let cancelActiveDrag = null;
  function startDrag(e, el) {
    if (e.button !== 0 || activePointer !== null) return;
    if (e.target.closest(".mm-toggle, .mm-edit, .mm-src")) return;
    activePointer = e.pointerId;
    const id = el.dataset.id;
    const hit = C.find(cur.root, id);
    if (!hit) { activePointer = null; return; }
    const isRoot = !hit.parent;
    select(id); // 只切换 class，el 不会被销毁
    /* 指针捕获：手指滑出节点/画布也不丢 move/up，移动端拖动不中断 */
    try { el.setPointerCapture(e.pointerId); } catch (_) {}
    const startX = e.clientX, startY = e.clientY;
    const viewStart = { x: view.x, y: view.y };
    const threshold = C.dragThreshold(e.pointerType);
    const subtree = new Set(C.subtreeIds(hit.node));
    const followers = [...document.querySelectorAll(".mm-node")]
      .filter((n) => subtree.has(n.dataset.id));
    let dragging = false, target = null, cancelled = false, finished = false;
    let lastX = startX, lastY = startY, panRaf = 0;
    const downAt = Date.now();
    /* 长按菜单只认静止长按；一旦移动超过拖动阈值立即取消计时，
       慢拖不会被菜单抢走（旧逻辑 500ms 菜单取消拖拽是拖不动的主因之一） */
    let longTimer = setTimeout(() => {
      if (!dragging && C.isLongPress(Date.now() - downAt, Math.hypot(lastX - startX, lastY - startY))) {
        if (navigator.vibrate) navigator.vibrate(12);
        finish(false);
        openContextMenu(id, lastX, lastY);
      }
    }, 560);
    /* 落点提示条：拖动中实时告诉用户松手会发生什么 */
    const hint = document.createElement("div");
    hint.className = "mm-drop-hint";
    hint.hidden = true;
    $("#map-stage").appendChild(hint);
    const paint = () => {
      if (isRoot) {
        /* 中心节点没有父级可换，拖它就是拖整张图平移，不回弹 */
        view.x = viewStart.x + (lastX - startX);
        view.y = viewStart.y + (lastY - startY);
        viewTouched = true;
        applyView();
        return;
      }
      /* 边缘自动平移改了 view，节点位移要扣掉平移量才跟得住指针 */
      const dx = (lastX - startX - (view.x - viewStart.x)) / view.k;
      const dy = (lastY - startY - (view.y - viewStart.y)) / view.k;
      followers.forEach((n) => {
        n.style.transform = `translate(${dx}px, ${dy}px)${n === el ? " scale(1.04)" : ""}`;
      });
      const candidates = [...document.querySelectorAll(".mm-node")]
        .filter((n) => !subtree.has(n.dataset.id))
        .map((n) => {
          const r = n.getBoundingClientRect();
          return { id: n.dataset.id, left: r.left, top: r.top, right: r.right, bottom: r.bottom,
            isRoot: n.dataset.id === cur.root.id };
        });
      const next = C.pickDropTarget(candidates, lastX, lastY, e.pointerType === "touch" ? 72 : 56);
      const changed = JSON.stringify(next) !== JSON.stringify(target);
      target = next;
      document.querySelectorAll(".mm-node").forEach((n) =>
        n.classList.remove("drop-child", "drop-before", "drop-after"));
      if (target) {
        const n = document.querySelector(`.mm-node[data-id="${target.id}"]`);
        if (n) n.classList.add("drop-" + target.mode);
        const stage = $("#map-stage").getBoundingClientRect();
        hint.textContent = t(target.mode === "child" ? "dropAsChild"
          : target.mode === "before" ? "dropBefore" : "dropAfter");
        hint.hidden = false;
        hint.style.left = Math.max(8, Math.min(lastX - stage.left + 14, stage.width - 150)) + "px";
        hint.style.top = Math.max(8, Math.min(lastY - stage.top - 44, stage.height - 48)) + "px";
        if (changed && e.pointerType === "touch" && navigator.vibrate) navigator.vibrate(6);
      } else {
        hint.hidden = true;
      }
    };
    const edgeLoop = () => {
      panRaf = 0;
      if (!dragging || cancelled || isRoot) return;
      const rect = $("#map-stage").getBoundingClientRect();
      const { dx, dy } = C.edgePanDelta(lastX, lastY, rect, 64, 18);
      if (dx || dy) { view.x += dx; view.y += dy; viewTouched = true; applyView(); paint(); }
      panRaf = requestAnimationFrame(edgeLoop);
    };
    const move = (ev) => {
      if (ev.pointerId !== activePointer) return;
      lastX = ev.clientX; lastY = ev.clientY;
      const dist = Math.hypot(lastX - startX, lastY - startY);
      if (dist > threshold) clearTimeout(longTimer);
      if (!dragging && dist < threshold) return;
      if (!dragging) {
        dragging = true;
        el.classList.add("dragging");
        followers.forEach((n) => { if (n !== el) n.classList.add("drag-follower"); });
        $("#map-stage").classList.add("mm-dragging");
        if (e.pointerType === "touch" && navigator.vibrate) navigator.vibrate(8);
        panRaf = requestAnimationFrame(edgeLoop);
      }
      if (ev.cancelable) ev.preventDefault();
      paint();
    };
    const finish = (commit) => {
      if (finished) return;
      finished = true;
      clearTimeout(longTimer);
      cancelActiveDrag = null;
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", up);
      document.removeEventListener("pointercancel", cancel);
      document.removeEventListener("keydown", onKey, true);
      el.removeEventListener("lostpointercapture", cancel);
      if (panRaf) cancelAnimationFrame(panRaf);
      hint.remove();
      $("#map-stage").classList.remove("mm-dragging");
      document.querySelectorAll(".mm-node").forEach((n) =>
        n.classList.remove("drop-child", "drop-before", "drop-after"));
      const settle = () => {
        if (activePointer === e.pointerId) activePointer = null;
        followers.forEach((n) => {
          n.classList.remove("dragging", "drag-follower", "drag-settle");
          n.style.transform = "";
        });
        if (dragging && commit && target && !isRoot) {
          recordHistory();
          if (C.move(cur.root, id, target.id, target.mode)) scheduleSave(true);
          else { hist.past.pop(); updateUndoButtons(); }
        }
        if (dragging && !isRoot) render();
      };
      if (dragging && !isRoot) {
        /* 松手吸附：有落点短暂停顿后落位，无落点平滑滑回原位 */
        followers.forEach((n) => n.classList.add("drag-settle"));
        if (!(commit && target)) {
          followers.forEach((n) => { n.style.transform = ""; });
        }
        setTimeout(settle, commit && target ? 90 : 170);
      } else {
        settle();
      }
    };
    const up = (ev) => {
      if (ev.pointerId !== activePointer) return;
      const wasDragging = dragging;
      finish(true);
      if (!wasDragging && ev.pointerType === "touch") {
        const now = Date.now();
        if (C.isDoubleTap(now - (startDrag._lastTapAt || 0), startDrag._lastTapId === id)) {
          startDrag._lastTapAt = 0; startDrag._lastTapId = null;
          startEdit(id);
        } else { startDrag._lastTapAt = now; startDrag._lastTapId = id; }
      }
    };
    const cancel = (ev) => {
      if (ev.pointerId === activePointer) { cancelled = true; finish(false); }
    };
    const onKey = (ev) => {
      if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); cancelled = true; finish(false); }
    };
    document.addEventListener("pointermove", move, { passive: false });
    document.addEventListener("pointerup", up);
    document.addEventListener("pointercancel", cancel);
    document.addEventListener("keydown", onKey, true);
    el.addEventListener("lostpointercapture", cancel);
    cancelActiveDrag = () => { cancelled = true; finish(false); };
  }
  /* ---------- 大纲（幕布式列表，可直接编辑） ---------- */
  let editingOutlineId = null;
  function startOutlineEdit(id) {
    if (!C.find(cur.root, id)) return;
    selected = id;
    editingOutlineId = id;
    renderOutline();
  }
  /* 行内编辑提交：改文字与后续动作（加同级/子节点/升降层级/排序）算一步撤销 */
  function commitOutline(next) {
    const input = document.querySelector(".mm-outline-input");
    const id = editingOutlineId;
    if (!input || !id) { editingOutlineId = null; return; }
    const hit = C.find(cur.root, id);
    editingOutlineId = null;
    if (!hit) { render(); return; }
    const before = snapState();
    let changed = false, focusId = id, keepEditing = false;
    const text = input.value.trim();
    if (text && text !== hit.node.text) { hit.node.text = text; changed = true; }
    if (next === "sibling" || next === "child") {
      const node = next === "child" ? C.addChild(cur.root, id, t("newNode"))
        : (hit.parent ? C.addSibling(cur.root, id, t("newNode")) : C.addChild(cur.root, id, t("newNode")));
      if (node) { changed = true; focusId = node.id; keepEditing = true; }
    } else if (next === "promote") { changed = C.promote(cur.root, id) || changed; keepEditing = true; }
    else if (next === "demote") { changed = C.demote(cur.root, id) || changed; keepEditing = true; }
    else if (next === "up" || next === "down") { changed = C.reorder(cur.root, id, next === "up" ? -1 : 1) || changed; keepEditing = true; }
    selected = focusId;
    if (changed) { hist = C.pushHistory(hist, before); scheduleSave(true); }
    if (keepEditing) editingOutlineId = focusId;
    render();
  }
  function renderOutline() {
    const list = $("#map-outline-list");
    if (!list || !cur || $("#map-outline-panel").hidden) return;
    const showNum = settings().numbering;
    const rootId = cur.root.id;
    list.innerHTML = C.outlineRows(cur.root).map((r) => `
      <div class="mm-outline-row${r.id === selected ? " selected" : ""}" data-id="${r.id}" style="--depth:${r.depth};--branch:${r.depth === 0 ? (C.themeRoot(settings().theme) || "var(--primary)") : colorOf(r.branch)}">
        ${r.id !== rootId ? `<button type="button" class="mm-outline-grip" data-outline-grip="${r.id}" aria-label="${t("outlineDrag")}" title="${t("outlineDrag")}">${ic("grip")}</button>` : `<span class="mm-outline-grip is-root" aria-hidden="true"></span>`}
        ${r.hasChildren
          ? `<button type="button" class="mm-outline-toggle" data-outline-toggle="${r.id}" aria-label="${r.collapsed ? t("expand") : t("collapse")}" aria-expanded="${!r.collapsed}">${ic(r.collapsed ? "chevronRight" : "chevronDown")}</button>`
          : `<span class="mm-outline-dot" aria-hidden="true"></span>`}
        ${r.id === editingOutlineId
          ? `<input class="mm-outline-input" value="${esc(r.text)}" aria-label="${t("outlineEdit")}" autocomplete="off">`
          : `<button type="button" class="mm-outline-text" data-outline-pick="${r.id}">${showNum && r.number ? `<span class="mm-outline-number">${esc(r.number)}</span>` : ""}${esc(r.text)}${r.collapsed && r.childCount ? ` <span class="mm-outline-count">+${C.count(C.find(cur.root, r.id).node) - 1}</span>` : ""}</button>`}
        ${r.src && r.src.page ? `<a class="mm-outline-src" href="${esc(C.srcHref(r.src))}" aria-label="${esc(t("nodeSrcJump", r.src.page))}">${ic("bookOpen")}<span>${esc(t("annoPageShort", r.src.page))}</span></a>` : ""}
        <span class="mm-outline-acts">
          <button type="button" class="mm-outline-act" data-outline-edit="${r.id}" aria-label="${t("outlineEdit")}" title="${t("outlineEdit")}">${ic("pencil")}</button>
          ${r.id !== rootId ? `<button type="button" class="mm-outline-act" data-outline-sibling="${r.id}" aria-label="${t("addSiblingHere")}" title="${t("addSiblingHere")}">${ic("sibling")}</button>` : ""}
          <button type="button" class="mm-outline-act mm-outline-add" data-outline-add="${r.id}" aria-label="${t("addChildHere")}" title="${t("addChildHere")}">${ic("plus")}</button>
          ${r.id !== rootId ? `<button type="button" class="mm-outline-act is-danger" data-outline-del="${r.id}" aria-label="${t("outlineDelete")}" title="${t("outlineDelete")}">${ic("trash")}</button>` : ""}
        </span>
      </div>`).join("");
    list.querySelectorAll("[data-outline-pick]").forEach((b) => {
      b.addEventListener("click", () => select(b.dataset.outlinePick, true));
      b.addEventListener("dblclick", () => startOutlineEdit(b.dataset.outlinePick));
    });
    list.querySelectorAll("[data-outline-toggle]").forEach((b) => b.addEventListener("click", () => {
      const hit = C.find(cur.root, b.dataset.outlineToggle);
      if (hit) { hit.node.collapsed = !hit.node.collapsed; render(); scheduleSave(false); }
    }));
    list.querySelectorAll("[data-outline-add]").forEach((b) => b.addEventListener("click", () => {
      selected = b.dataset.outlineAdd;
      let node = null;
      if (tryMutate(() => { node = C.addChild(cur.root, selected, t("newNode")); return !!node; }) && node)
        startOutlineEdit(node.id);
    }));
    list.querySelectorAll("[data-outline-sibling]").forEach((b) => b.addEventListener("click", () => {
      selected = b.dataset.outlineSibling;
      let node = null;
      if (tryMutate(() => { node = C.addSibling(cur.root, selected, t("newNode")); return !!node; }) && node)
        startOutlineEdit(node.id);
    }));
    list.querySelectorAll("[data-outline-edit]").forEach((b) =>
      b.addEventListener("click", () => startOutlineEdit(b.dataset.outlineEdit)));
    list.querySelectorAll("[data-outline-del]").forEach((b) => b.addEventListener("click", () => {
      selected = b.dataset.outlineDel;
      removeSelected();
    }));
    list.querySelectorAll("[data-outline-grip]").forEach((b) =>
      b.addEventListener("pointerdown", (e) => startOutlineDrag(e, b.dataset.outlineGrip)));
    const input = list.querySelector(".mm-outline-input");
    if (input) {
      input.focus(); input.select();
      let done = false;
      const finish = (next) => { if (!done) { done = true; commitOutline(next); } };
      input.addEventListener("blur", () => finish(null));
      input.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "Enter") { e.preventDefault(); finish("sibling"); }
        else if (e.key === "Tab") { e.preventDefault(); finish(e.shiftKey ? "promote" : "child"); }
        else if (e.altKey && e.key === "ArrowUp") { e.preventDefault(); finish("up"); }
        else if (e.altKey && e.key === "ArrowDown") { e.preventDefault(); finish("down"); }
        else if (e.key === "Escape") { done = true; editingOutlineId = null; render(); }
      });
    }
  }
  /* 大纲拖拽排序：拖手柄，落点按位置分移到上方/下方/成为子节点（横拖靠右） */
  function startOutlineDrag(e, id) {
    if (e.button !== 0) return;
    e.preventDefault();
    const list = $("#map-outline-list");
    const srcRow = list.querySelector(`.mm-outline-row[data-id="${id}"]`);
    let target = null; // {id, mode}
    const clearMarks = () => list.querySelectorAll(".drop-before,.drop-after,.drop-child")
      .forEach((n) => n.classList.remove("drop-before", "drop-after", "drop-child"));
    const move = (ev) => {
      if (srcRow) srcRow.classList.add("is-dragging");
      const el = document.elementFromPoint(ev.clientX, ev.clientY);
      const row = el && el.closest ? el.closest(".mm-outline-row") : null;
      clearMarks(); target = null;
      if (!row || row.dataset.id === id) return;
      const src = C.find(cur.root, id);
      if (!src || C.isDescendant(src.node, row.dataset.id)) return;
      const rect = row.getBoundingClientRect();
      const mode = ev.clientX - rect.left > 110 ? "child"
        : (ev.clientY - rect.top < rect.height / 2 ? "before" : "after");
      if (mode !== "child" && row.dataset.id === cur.root.id) return;
      target = { id: row.dataset.id, mode };
      row.classList.add("drop-" + mode);
    };
    const up = () => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", up);
      document.removeEventListener("pointercancel", up);
      clearMarks();
      if (srcRow) srcRow.classList.remove("is-dragging");
      if (target) { selected = id; tryMutate(() => C.move(cur.root, id, target.id, target.mode)); }
    };
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", up);
    document.addEventListener("pointercancel", up);
  }
  function toggleOutline(force) {
    const panel = $("#map-outline-panel");
    panel.hidden = force !== undefined ? !force : !panel.hidden;
    $("#map-outline").setAttribute("aria-pressed", panel.hidden ? "false" : "true");
    if (!panel.hidden) renderOutline();
  }
  /* ---------- 底部菜单（导出 / 更多）与长按菜单 ---------- */
  function rescueBookSelect() {
    const sel = $("#map-book");
    if (sel && sel.closest("#map-sheet")) {
      sel.hidden = true;
      $("#map-editor").appendChild(sel);
    }
  }
  function closeSheets() {
    rescueBookSelect();
    $("#map-sheet").hidden = true;
    $("#map-context").hidden = true;
  }
  function openSheet(items) {
    rescueBookSelect();
    const sheet = $("#map-sheet");
    sheet.innerHTML = items.map((it, i) => it.html
      ? `<div class="map-sheet-row">${it.html}</div>`
      : `<button type="button" class="map-sheet-item${it.danger ? " is-danger" : ""}" data-sheet="${i}">${ic(it.icon)}<span>${esc(it.label)}</span></button>`).join("");
    sheet.hidden = false;
    sheet.querySelectorAll("[data-sheet]").forEach((b) => b.addEventListener("click", () => {
      closeSheets();
      items[Number(b.dataset.sheet)].run();
    }));
    const bookSel = sheet.querySelector("#map-book-slot");
    if (bookSel) {
      bookSel.appendChild($("#map-book"));
      $("#map-book").hidden = false;
    }
  }
  /* 导出 PNG：整图 SVG 栅格化为 2 倍图下载，主题/结构/编号/折叠与当前一致 */
  async function exportPng() {
    if (!cur) return;
    try {
      const dark = document.documentElement.dataset.theme === "dark";
      const { svg, width, height } = C.buildExportSvg(cur.root, { ...settings(), dark });
      const { pixelW, pixelH } = C.pngScale(width, height);
      const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }));
      try {
        const img = new Image();
        await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
        const canvas = document.createElement("canvas");
        canvas.width = pixelW; canvas.height = pixelH;
        canvas.getContext("2d").drawImage(img, 0, 0, pixelW, pixelH);
        const blob = await new Promise((res) => canvas.toBlob(res, "image/png"));
        if (!blob) throw new Error("png");
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = `${cur.title || t("mapFileFallback")}.png`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        showToastMsg(t("pngExported"));
      } finally { URL.revokeObjectURL(url); }
    } catch (_) { showToastMsg(t("pngExportFailed")); }
  }
  /* 外观面板（模仿 XMind 格式面板）：主题配色 / 结构 / 编号，点选即时生效并存导图 */
  function openStyleSheet() {
    if (!cur) return;
    rescueBookSelect();
    const sheet = $("#map-sheet");
    const themeIds = ["rainbow", "business", "forest", "warm"];
    const themeLabel = { rainbow: "themeRainbow", business: "themeBusiness", forest: "themeForest", warm: "themeWarm" };
    const renderSheet = () => {
      const st = settings();
      sheet.innerHTML = `
        <div class="map-style-head"><span>${esc(t("mapStyle"))}</span>
          <button type="button" class="map-style-close" data-style-close aria-label="${esc(t("close"))}">${ic("x")}</button></div>
        <p class="map-style-label">${esc(t("mapTheme"))}</p>
        <div class="map-theme-grid">${themeIds.map((id) => `
          <button type="button" class="map-theme-btn${st.theme === id ? " is-on" : ""}" data-theme-pick="${id}" aria-pressed="${st.theme === id}">
            <span class="map-theme-dots" aria-hidden="true">${C.THEMES[id].colors.slice(0, 4).map((c) => `<i style="background:${c}"></i>`).join("")}</span>
            <span>${esc(t(themeLabel[id]))}</span>
          </button>`).join("")}</div>
        <p class="map-style-label">${esc(t("mapStructure"))}</p>
        <div class="map-seg" role="group" aria-label="${esc(t("mapStructure"))}">
          <button type="button" data-structure-pick="both" aria-pressed="${st.structure === "both"}" class="${st.structure === "both" ? "is-on" : ""}">${ic("mindmap")}<span>${esc(t("structureBoth"))}</span></button>
          <button type="button" data-structure-pick="right" aria-pressed="${st.structure === "right"}" class="${st.structure === "right" ? "is-on" : ""}">${ic("branch")}<span>${esc(t("structureRight"))}</span></button>
        </div>
        <button type="button" class="map-switch-row" data-numbering-toggle role="switch" aria-checked="${st.numbering}">
          <span class="map-switch-text">${ic("hash")}<span>${esc(t("nodeNumbering"))}</span></span>
          <span class="map-switch${st.numbering ? " is-on" : ""}" aria-hidden="true"><i></i></span>
        </button>`;
      sheet.querySelector("[data-style-close]").addEventListener("click", closeSheets);
      sheet.querySelectorAll("[data-theme-pick]").forEach((b) => b.addEventListener("click", () => {
        cur.theme = b.dataset.themePick;
        scheduleSave(false); render(); renderSheet();
      }));
      sheet.querySelectorAll("[data-structure-pick]").forEach((b) => b.addEventListener("click", () => {
        if (settings().structure === b.dataset.structurePick) return;
        cur.structure = b.dataset.structurePick;
        scheduleSave(false); render(); viewTouched = false; fit(); renderSheet();
      }));
      sheet.querySelector("[data-numbering-toggle]").addEventListener("click", () => {
        cur.numbering = !settings().numbering;
        scheduleSave(false); render(); viewTouched = false; fit(); renderSheet();
      });
    };
    renderSheet();
    sheet.hidden = false;
  }
  /* 快捷键速查（模仿 XMind 帮助面板）：更多菜单或 ? 键打开 */
  function openShortcutsSheet() {
    rescueBookSelect();
    const sheet = $("#map-sheet");
    const rows = [
      ["Tab", "scChild"], ["Enter", "scSibling"], ["Space / F2", "scEdit"],
      ["Delete", "scDelete"], ["← ↑ ↓ →", "scNavigate"],
      ["Shift + Tab", "scPromote"], ["Alt + ← / →", "scPromoteDemote"],
      ["Alt + ↑ / Alt + ↓", "scReorder"], ["Ctrl/⌘ + D", "scDuplicate"],
      ["Ctrl/⌘ + .", "scCollapse"], ["Ctrl/⌘ + Z / Y", "scUndoRedo"],
      ["Home / End", "scHomeEnd"], ["?", "scHelp"],
    ];
    sheet.innerHTML = `
      <div class="map-style-head"><span>${esc(t("shortcutsTitle"))}</span>
        <button type="button" class="map-style-close" data-style-close aria-label="${esc(t("close"))}">${ic("x")}</button></div>
      <div class="sc-list">${rows.map(([k, label]) =>
        `<div class="sc-row"><kbd>${esc(k)}</kbd><span>${esc(t(label))}</span></div>`).join("")}</div>
      <p class="sc-hint">${esc(t("scOutlineHint"))}</p>`;
    sheet.querySelector("[data-style-close]").addEventListener("click", closeSheets);
    sheet.hidden = false;
  }
  function openExportSheet() {
    if (!cur) return;
    openSheet([
      { icon: "image", label: t("exportPng"), run: () => exportPng() },
      { icon: "file", label: t("exportJson"), run: () => exportMap(cur) },
      { icon: "note", label: t("exportMarkdown"), run: () => {
          const a = document.createElement("a");
          a.href = URL.createObjectURL(new Blob([C.toMarkdown(cur.root, cur.title)], { type: "text/markdown" }));
          a.download = `${cur.title || t("mapFileFallback")}.md`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        } },
      { icon: "outline", label: t("copyOutline"), run: async () => {
          try { await navigator.clipboard.writeText(C.toMarkdown(cur.root, cur.title)); showToastMsg(t("outlineCopied")); }
          catch (_) { showToastMsg(t("copyFailedShort")); }
        } },
    ]);
  }
  function openMoreSheet() {
    if (!cur) return;
    openSheet([
      { icon: "palette", label: t("mapStyle"), run: () => openStyleSheet() },
      { icon: "pencil", label: t("rename"), run: () => $("#map-rename").click() },
      { html: `<span class="map-sheet-label">${ic("link")}<span>${esc(t("linkedBook"))}</span></span><span id="map-book-slot"></span>` },
      { icon: "save", label: t("saveVersion"), run: () => $("#map-snapshot").click() },
      { icon: "history", label: t("history"), run: () => $("#map-history").click() },
      { icon: "fit", label: t("fitView"), run: () => fit() },
      { icon: "keyboard", label: t("shortcutsTitle"), run: () => openShortcutsSheet() },
    ]);
  }
  function openContextMenu(id, clientX, clientY) {
    const hit = C.find(cur.root, id);
    if (!hit) return;
    select(id);
    const menu = $("#map-context");
    const src = C.normalizeSrc(hit.node.src);
    const items = [
      ...(src && src.page
        ? [{ icon: "bookOpen", label: t("nodeSrcJump", src.page),
             run: () => { location.hash = C.srcHref(src); } }]
        : []),
      { icon: "child", label: t("addChildHere"), run: () => addChild() },
      ...(hit.parent ? [{ icon: "sibling", label: t("addSiblingHere"), run: () => addSibling() }] : []),
      { icon: "pencil", label: t("editNode"), run: () => startEdit(id) },
      ...(hit.parent ? [{ icon: "copy", label: t("scDuplicate"), run: () => duplicateSelected() }] : []),
      ...(hit.node.children.length
        ? [{ icon: hit.node.collapsed ? "chevronRight" : "chevronDown",
             label: hit.node.collapsed ? t("expandNode") : t("collapseNode"),
             run: () => { hit.node.collapsed = !hit.node.collapsed; render(); scheduleSave(false); } }]
        : []),
      ...(hit.parent ? [{ icon: "trash", label: t("delete"), danger: true, run: () => removeSelected() }] : []),
    ];
    menu.innerHTML = items.map((it, i) =>
      `<button type="button" class="map-sheet-item${it.danger ? " is-danger" : ""}" data-ctx="${i}">${ic(it.icon)}<span>${esc(it.label)}</span></button>`).join("");
    const stage = $("#map-stage").getBoundingClientRect();
    menu.hidden = false;
    const mw = menu.offsetWidth || 190, mh = menu.offsetHeight || items.length * 46;
    menu.style.left = Math.max(8, Math.min(clientX - stage.left, stage.width - mw - 8)) + "px";
    menu.style.top = Math.max(8, Math.min(clientY - stage.top + 10, stage.height - mh - 8)) + "px";
    menu.querySelectorAll("[data-ctx]").forEach((b) => b.addEventListener("click", () => {
      closeSheets();
      items[Number(b.dataset.ctx)].run();
    }));
  }
  function bindStage() {
    const stage = $("#map-stage");
    /* 双指捏合缩放（移动端）：捕获阶段跟踪，开始捏合先取消节点拖拽，
       捏合期间 activePointer 占位阻止新的拖拽/平移 */
    const stagePointers = new Map();
    let pinch = null;
    stage.addEventListener("pointerdown", (e) => {
      stagePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (stagePointers.size === 2 && cur) {
        if (cancelActiveDrag) cancelActiveDrag();
        const [a, b] = [...stagePointers.values()];
        pinch = { startDist: Math.hypot(a.x - b.x, a.y - b.y), view: { ...view } };
        viewTouched = true;
        activePointer = -1;
      }
    }, true);
    stage.addEventListener("pointermove", (e) => {
      if (!stagePointers.has(e.pointerId)) return;
      stagePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (!pinch || stagePointers.size !== 2) return;
      const [a, b] = [...stagePointers.values()];
      const rect = stage.getBoundingClientRect();
      view = C.pinchView(pinch.view, pinch.startDist,
        Math.hypot(a.x - b.x, a.y - b.y),
        (a.x + b.x) / 2 - rect.left, (a.y + b.y) / 2 - rect.top);
      applyView();
    }, true);
    const endPointer = (e) => {
      stagePointers.delete(e.pointerId);
      if (stagePointers.size < 2) pinch = null;
      if (stagePointers.size === 0 && activePointer === -1) activePointer = null;
    };
    stage.addEventListener("pointerup", endPointer, true);
    stage.addEventListener("pointercancel", endPointer, true);
    stage.addEventListener("pointerdown", (e) => {
      if (activePointer !== null) return;
      if (e.target !== stage && e.target.id !== "map-world" && !e.target.classList.contains("mm-edges")) return;
      activePointer = e.pointerId;
      const sx = e.clientX - view.x, sy = e.clientY - view.y;
      const move = (ev) => {
        if (ev.pointerId !== activePointer) return;
        viewTouched = true;
        view.x = ev.clientX - sx; view.y = ev.clientY - sy; applyView();
      };
      const done = (ev) => {
        if (ev.pointerId !== activePointer) return;
        activePointer = null;
        document.removeEventListener("pointermove", move);
        document.removeEventListener("pointerup", done);
        document.removeEventListener("pointercancel", done);
      };
      document.addEventListener("pointermove", move);
      document.addEventListener("pointerup", done);
      document.addEventListener("pointercancel", done);
    });
    stage.addEventListener("pointerdown", (e) => {
      if (!e.target.closest("#map-sheet, #map-context, .map-actions, .map-zoom")) closeSheets();
    });
    stage.addEventListener("contextmenu", (e) => {
      const node = e.target.closest(".mm-node");
      if (node) { e.preventDefault(); openContextMenu(node.dataset.id, e.clientX, e.clientY); }
    });
    stage.addEventListener("wheel", (e) => {
      e.preventDefault();
      viewTouched = true;
      const r = stage.getBoundingClientRect();
      const px = e.clientX - r.left, py = e.clientY - r.top;
      const k = C.clampZoom(view.k * (e.deltaY < 0 ? 1.1 : 0.9));
      view.x = px - (px - view.x) * (k / view.k);
      view.y = py - (py - view.y) * (k / view.k);
      view.k = k;
      applyView();
    }, { passive: false });
    document.addEventListener("keydown", (e) => {
      if ($("#map-editor").hidden || !cur || /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
      /* Tab/Enter/Delete 只在节点/画布聚焦时是导图快捷键，工具栏按钮上保留原生焦点导航 */
      const ae = document.activeElement;
      const inStage = ae === document.body || ae.closest("#map-stage");
      if (!inStage && ["Tab", "Enter", "Delete", "Backspace", "F2", "Home", "End", " "].includes(e.key)) return;
      if (e.key === "?") { e.preventDefault(); openShortcutsSheet(); }
      else if (e.key === "Escape" && !$("#map-sheet").hidden) { closeSheets(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? doRedo() : doUndo(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") { e.preventDefault(); doRedo(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") { e.preventDefault(); duplicateSelected(); }
      else if ((e.ctrlKey || e.metaKey) && e.key === ".") { e.preventDefault(); toggleCollapseSelected(); }
      else if (e.altKey && e.key === "ArrowUp") { e.preventDefault(); reorderSelected(-1); }
      else if (e.altKey && e.key === "ArrowDown") { e.preventDefault(); reorderSelected(1); }
      else if (e.altKey && e.key === "ArrowLeft") { e.preventDefault(); promoteSelected(); }
      else if (e.altKey && e.key === "ArrowRight") { e.preventDefault(); demoteSelected(); }
      else if (e.key === "Tab" && e.shiftKey) { e.preventDefault(); promoteSelected(); }
      else if (e.key === "Tab") { e.preventDefault(); addChild(); }
      else if (e.key === " " && (ae === document.body || ae.closest(".mm-node"))) { e.preventDefault(); startEdit(selected); }
      else if (e.key === "Enter") { e.preventDefault(); addSibling(); }
      else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); removeSelected(); }
      else if (e.key === "F2") { e.preventDefault(); startEdit(selected); }
      else if (e.key === "Home" || e.key === "End") {
        e.preventDefault();
        const order = C.visibleOrder(cur.root);
        select(e.key === "Home" ? order[0] : order[order.length - 1], true);
      }
      else if (e.key.startsWith("Arrow")) {
        e.preventDefault();
        const hit = C.find(cur.root, selected);
        if (!hit) return;
        const side = layoutOf().get(selected)?.side || 1;
        const toParent = side < 0 ? "ArrowRight" : "ArrowLeft";
        const toChild = side < 0 ? "ArrowLeft" : "ArrowRight";
        if (e.key === toParent && hit.parent) select(hit.parent.id, true);
        if (e.key === toChild && hit.node.children.length) {
          if (hit.node.collapsed) { hit.node.collapsed = false; scheduleSave(false); }
          select(hit.node.children[0].id, true);
        }
        if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          const order = C.visibleOrder(cur.root);
          const next = order[order.indexOf(selected) + (e.key === "ArrowUp" ? -1 : 1)];
          if (next) select(next, true);
        }
      }
    });
  }

  function bind() {
    $("#map-new").addEventListener("click", async () => {
      const now = Date.now();
      const m = { id: C.uid(), title: t("untitledMap"), bookId: "", bookTitle: "",
        theme: "rainbow", structure: "right", numbering: false,
        root: { id: C.uid(), text: t("centerTopic"), collapsed: false, children: [C.createNode(t("branchOne")), C.createNode(t("branchTwo"))] },
        createdAt: now, updatedAt: now };
      await put("maps", m);
      location.hash = `#/mindmap/${m.id}`;
    });
    const input = $("#map-import-input");
    $("#map-import").addEventListener("click", () => input.click());
    input.addEventListener("change", () => { if (input.files[0]) importMap(input.files[0]); input.value = ""; });
    $("#map-title").addEventListener("click", () => $("#map-rename").click());
    $("#map-rename").addEventListener("click", async () => {
      if (!cur) return;
      const title = await askPrompt(t("mapNamePrompt"), cur.title);
      if (title && title.trim()) { cur.title = title.trim(); $("#map-title").textContent = cur.title; document.title = cur.title + " · LiveBook"; scheduleSave(false); }
    });
    $("#map-book").addEventListener("change", async (e) => {
      if (!cur) return;
      cur.bookId = e.target.value;
      cur.bookTitle = e.target.selectedOptions[0].textContent.replace(/^[《“]|[》”]$/g, "");
      if (!cur.bookId) cur.bookTitle = "";
      scheduleSave(false);
    });
    $("#node-child").addEventListener("click", addChild);
    $("#node-sibling").addEventListener("click", addSibling);
    $("#node-delete").addEventListener("click", removeSelected);
    $("#node-rename").addEventListener("click", () => { if (cur && selected) startEdit(selected); });
    $("#map-fit").addEventListener("click", fit);
    $("#map-zoom-in").addEventListener("click", () => { viewTouched = true; view.k = C.clampZoom(view.k * 1.15); applyView(); });
    $("#map-zoom-out").addEventListener("click", () => { viewTouched = true; view.k = C.clampZoom(view.k * 0.87); applyView(); });
    /* 旋转/缩放窗口：没手动动过视图就重新 fit，根节点保持可见 */
    let resizeTimer = null;
    window.addEventListener("resize", () => {
      if ($("#map-editor").hidden || !cur || viewTouched) return;
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(fit, 150);
    });
    $("#map-export").addEventListener("click", openExportSheet);
    $("#map-more").addEventListener("click", openMoreSheet);
    $("#map-undo").addEventListener("click", doUndo);
    $("#map-redo").addEventListener("click", doRedo);
    $("#map-outline").addEventListener("click", () => toggleOutline());
    $("#map-outline-close").addEventListener("click", () => toggleOutline(false));
    $("#map-snapshot").addEventListener("click", async () => { if (!cur) return; await snapshotNow(t("manualSave")); $("#map-status").textContent = t("versionSaved"); });
    $("#map-history").addEventListener("click", () => {
      const panel = $("#history-panel");
      panel.hidden = !panel.hidden;
      $("#map-history").setAttribute("aria-pressed", panel.hidden ? "false" : "true");
    });
    bindStage();
  }

  function show(viewName, mapId) {
    flushMapSave(); /* 离开编辑器前落盘未保存改动 */
    document.body.classList.remove("reading");
    $("#home").hidden = true;
    $("#reader").hidden = true;
    $("#library").hidden = true;
    $("#book-reader").hidden = true;
    $("#labs").hidden = true;
    { const d = $("#data"); if (d) d.hidden = true; }
    $("#lab-editor").hidden = true;
    $("#mindmaps").hidden = viewName !== "list";
    $("#map-editor").hidden = viewName !== "editor";
    document.querySelectorAll(".topnav a, .tabbar a").forEach((a) => {
      const on = a.dataset.nav === "mindmap";
      a.classList.toggle("active", on);
      if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });
    if (viewName === "list") {
      document.title = t("mindmapsTitle") + " · LiveBook";
      renderList().catch((e) => { $("#map-empty").hidden = false; $("#map-empty").textContent = t("listLoadFailed", e.message); });
    }
    if (viewName === "editor") {
      $("#map-title").textContent = t("loading");
      openMap(mapId).catch((e) => { $("#map-title").textContent = t("listLoadFailed", e.message); });
    }
  }
  document.addEventListener("livebook-lang", () => {
    if (!$("#mindmaps").hidden) {
      document.title = t("mindmapsTitle") + " · LiveBook";
      renderList().catch(() => {});
    }
    if (!$("#map-editor").hidden && cur) {
      renderBookOptions().catch(() => {});
      renderVersions().catch(() => {});
      if (!document.querySelector(".mm-edit")) render(); // 编辑节点中不打断输入
      renderOutline();
    }
  });
  bind();
  window.LiveBookMindmap = { show };
})();
