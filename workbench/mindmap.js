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

  const NODE_H = 38, SLOT = 54, COL = 236;
  /* 节点宽度按字号/内边距算：根节点 15.5px 字 + 左右 20px 内边距，
     普通节点 13px 字 + 左右 14px；再留余量，长标题才截断省略。
     此前统一按普通节点算，「中心主题」被截成「中心…」。 */
  const nodeWidth = (text, isRoot) => {
    let w = isRoot ? 52 : 40;
    for (const ch of String(text)) w += ch.charCodeAt(0) > 255 ? (isRoot ? 17 : 15) : (isRoot ? 9.5 : 8.5);
    return Math.max(isRoot ? 124 : 96, Math.min(240, Math.ceil(w)));
  };
  /* 左到右树形布局：返回 Map id -> {x,y,w,h,depth}，折叠子树不占位 */
  function layout(root) {
    const pos = new Map();
    const visible = (n) => (n.collapsed ? [] : n.children);
    function height(n) {
      const kids = visible(n);
      return kids.length ? kids.reduce((s, c) => s + height(c), 0) : SLOT;
    }
    function place(n, depth, top) {
      const h = height(n);
      pos.set(n.id, { x: depth * COL, y: top + h / 2 - NODE_H / 2, w: nodeWidth(n.text, depth === 0), h: NODE_H, depth });
      let y = top;
      for (const c of visible(n)) { place(c, depth + 1, y); y += height(c); }
    }
    place(root, 0, 0);
    return pos;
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
      return { id, text: n.text.slice(0, 500), collapsed: !!n.collapsed, children };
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

  /* 拖拽纯逻辑：触摸手指粗，阈值比鼠标大，避免点选误拖 */
  const dragThreshold = (pointerType) => pointerType === "touch" ? 10 : pointerType === "pen" ? 6 : 5;
  /* 落点模式：目标节点上部=同级前，中部=子节点，下部=同级后 */
  const dropMode = (ratio) => ratio < 0.28 ? "before" : ratio > 0.72 ? "after" : "child";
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
  return { uid, createNode, find, isDescendant, count, addChild, addSibling, remove, move, nodeWidth, layout, visibleOrder, validateTree, pruneVersions, dragThreshold, dropMode, edgePanDelta, clampZoom, makeSaveSnapshot, pinchView, fitView, thumbData };
})();
if (typeof module !== "undefined" && module.exports) module.exports = MindmapCore;

/* ---------- 浏览器端 ---------- */
if (typeof document !== "undefined") (() => {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const t = (k, ...a) => (window.LiveBookI18N ? window.LiveBookI18N.t(k, ...a) : k);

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
      const th = C.thumbData(m.root);
      const thumb = `<span class="map-thumb" aria-hidden="true"><span class="map-thumb-root">${esc(th.root)}</span>${
        th.branches.map((b) => `<span class="map-thumb-branch">${esc(b)}</span>`).join("")}${
        th.more ? `<span class="map-thumb-more">${esc(t("moreBranches", th.more))}</span>` : ""}</span>`;
      const chips = th.branches.map((b) => `<span class="map-chip">${esc(b)}</span>`).join("") +
        (th.more ? `<span class="map-chip is-more">${esc(t("moreBranches", th.more))}</span>` : "");
      return `
      <article class="map-card has-thumb">
        <a class="map-card-main" href="#/mindmap/${m.id}">${thumb}<span class="map-card-text">
          <span class="map-card-title">${esc(m.title)}</span>
          <span class="map-card-stats"><span>🧩 ${esc(t("nodeCount", C.count(m.root)))}</span><span>🌿 ${esc(t("branchCount", (m.root && m.root.children || []).length))}</span><span>🕐 ${esc(t("updatedShort", fmtDate(m.updatedAt)))}</span>${m.bookTitle ? `<span>📖 ${esc(quoteBook(m.bookTitle))}</span>` : ""}</span>
          ${chips ? `<span class="map-chips">${chips}</span>` : ""}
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
    const data = { app: "livebook-mindmap", version: 1, title: m.title, bookTitle: m.bookTitle || "", root: m.root, exportedAt: new Date().toISOString() };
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
      const m = { id: C.uid(), title: String(data.title || file.name.replace(/\.json$/i, "") || t("importedMap")),
        bookId: "", bookTitle: String(data.bookTitle || ""), root, createdAt: now, updatedAt: now };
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
    const pct = $("#map-zoom-pct");
    if (pct) pct.textContent = Math.round(view.k * 100) + "%";
  }
  function render() {
    if (!cur) return;
    const pos = C.layout(cur.root);
    const world = $("#map-world");
    applyView();
    const BRANCH = ["#1a73e8", "#e8710a", "#188038", "#9334e6", "#d93025", "#0097a7", "#c2185b", "#5f6368"];
    let edges = "", nodes = "";
    const walk = (n, branch) => {
      const p = pos.get(n.id);
      const kids = n.collapsed ? [] : n.children;
      kids.forEach((c, i) => {
        const color = p.depth === 0 ? BRANCH[i % BRANCH.length] : branch;
        const q = pos.get(c.id);
        const x1 = p.x + p.w, y1 = p.y + p.h / 2, x2 = q.x, y2 = q.y + q.h / 2, mx = (x1 + x2) / 2;
        edges += `<path d="M${x1} ${y1} C${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}" stroke="${color}"/>`;
        walk(c, color);
      });
      const root = n === cur.root;
      const tier = root ? " root" : p.depth === 1 ? " stage" : " sub";
      const nodeStyle = root
        ? `left:${p.x}px;top:${p.y}px;width:${p.w}px;background:var(--primary);color:var(--primary-ink);border-color:var(--primary)`
        : `left:${p.x}px;top:${p.y}px;width:${p.w}px;--branch:${branch}`;
      nodes += `<div class="mm-node${tier}${n.id === selected ? " selected" : ""}" data-id="${n.id}"
        tabindex="0" role="treeitem" aria-selected="${n.id === selected}" aria-label="${esc(n.text)}"
        style="${nodeStyle}" title="${esc(n.text)}">
        <span class="mm-text">${esc(n.text)}</span>
        ${n.children.length ? `<button type="button" class="mm-toggle" data-toggle="${n.id}" aria-label="${n.collapsed ? t("expand") : t("collapse")}" aria-expanded="${!n.collapsed}">${n.collapsed ? "+" + (C.count(n) - 1) : "−"}</button>` : ""}
      </div>`;
    };
    walk(cur.root, "#18181b");
    const maxX = Math.max(...[...pos.values()].map((p) => p.x + p.w)) + 80;
    const maxY = Math.max(...[...pos.values()].map((p) => p.y + p.h)) + 80;
    world.innerHTML = `<svg class="mm-edges" width="${maxX}" height="${maxY}">${edges}</svg>${nodes}`;
    world.querySelectorAll(".mm-node").forEach((el) => {
      el.addEventListener("pointerdown", (e) => startDrag(e, el));
      el.addEventListener("dblclick", () => startEdit(el.dataset.id));
    });
    world.querySelectorAll("[data-toggle]").forEach((b) => b.addEventListener("pointerdown", (e) => e.stopPropagation()));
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
    const pos = C.layout(cur.root);
    const w = Math.max(...[...pos.values()].map((p) => p.x + p.w));
    const h = Math.max(...[...pos.values()].map((p) => p.y + p.h));
    const next = C.fitView(stage.width, stage.height, w, h);
    if (!next) {
      /* 画布尺寸还没出来（移动端首帧/高度塌陷）：下一帧重试，不把视图算到视口外 */
      if (fitRetries++ < 20) requestAnimationFrame(fit);
      return;
    }
    fitRetries = 0;
    view = next;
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
    if (!focus || !cur) return;
    /* 焦点跟随：键盘选中后把焦点给节点元素并确保在视口内 */
    const pos = C.layout(cur.root).get(id);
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
      if (save && input.value.trim()) { hit.node.text = input.value.trim(); scheduleSave(true); }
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
    const node = C.addChild(cur.root, selected, t("newNode"));
    if (node) { selected = node.id; render(); scheduleSave(true); startEdit(node.id); }
  }
  function addSibling() {
    if (!cur) return;
    const node = C.addSibling(cur.root, selected, t("newNode"));
    if (node) { selected = node.id; render(); scheduleSave(true); startEdit(node.id); }
    else addChild();
  }
  function removeSelected() {
    if (!cur) return;
    const hit = C.find(cur.root, selected);
    if (!hit || !hit.parent) return;
    const parentId = hit.parent.id;
    if (C.remove(cur.root, selected)) { selected = parentId; render(); scheduleSave(true); }
  }

  /* 拖拽节点换父/排序；拖空白处平移；滚轮缩放。
     同一时刻只认一根指针（多指冲突防护），pointercancel / Esc 取消拖拽。 */
  let activePointer = null;
  let cancelActiveDrag = null;
  function startDrag(e, el) {
    if (e.button !== 0 || activePointer !== null) return;
    activePointer = e.pointerId;
    const id = el.dataset.id;
    select(id); // 只切换 class，el 不会被销毁
    const startX = e.clientX, startY = e.clientY;
    const viewStart = { x: view.x, y: view.y };
    const threshold = C.dragThreshold(e.pointerType);
    let dragging = false, target = null, cancelled = false;
    let lastX = startX, lastY = startY, panRaf = 0;
    const paint = () => {
      /* 边缘自动平移改了 view，节点位移要扣掉平移量才跟得住指针 */
      const dx = (lastX - startX - (view.x - viewStart.x)) / view.k;
      const dy = (lastY - startY - (view.y - viewStart.y)) / view.k;
      el.style.transform = `translate(${dx}px, ${dy}px)`;
      target = null;
      document.querySelectorAll(".mm-node").forEach((n) => n.classList.remove("drop-child", "drop-before", "drop-after"));
      for (const n of document.querySelectorAll(".mm-node")) {
        if (n === el) continue;
        const r = n.getBoundingClientRect();
        if (lastX < r.left - 8 || lastX > r.right + 8 || lastY < r.top - 6 || lastY > r.bottom + 6) continue;
        const mode = C.dropMode((lastY - r.top) / r.height);
        if (mode !== "child" && n.dataset.id === cur.root.id) continue;
        if (C.isDescendant(C.find(cur.root, id).node, n.dataset.id)) continue;
        target = { id: n.dataset.id, mode };
        n.classList.add("drop-" + mode);
        break;
      }
    };
    const edgeLoop = () => {
      panRaf = 0;
      if (!dragging || cancelled) return;
      const rect = $("#map-stage").getBoundingClientRect();
      const { dx, dy } = C.edgePanDelta(lastX, lastY, rect);
      if (dx || dy) { view.x += dx; view.y += dy; applyView(); paint(); }
      panRaf = requestAnimationFrame(edgeLoop);
    };
    const move = (ev) => {
      if (ev.pointerId !== activePointer) return;
      lastX = ev.clientX; lastY = ev.clientY;
      if (!dragging && Math.hypot(ev.clientX - startX, ev.clientY - startY) < threshold) return;
      if (!dragging) { dragging = true; el.classList.add("dragging"); panRaf = requestAnimationFrame(edgeLoop); }
      paint();
    };
    const finish = (commit) => {
      cancelActiveDrag = null;
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", up);
      document.removeEventListener("pointercancel", cancel);
      document.removeEventListener("keydown", onKey, true);
      if (panRaf) cancelAnimationFrame(panRaf);
      activePointer = null;
      el.classList.remove("dragging");
      el.style.transform = "";
      document.querySelectorAll(".mm-node").forEach((n) => n.classList.remove("drop-child", "drop-before", "drop-after"));
      if (dragging && commit && target && C.move(cur.root, id, target.id, target.mode)) scheduleSave(true);
      if (dragging) render();
    };
    const up = (ev) => { if (ev.pointerId === activePointer) finish(true); };
    const cancel = (ev) => { if (ev.pointerId === activePointer) { cancelled = true; finish(false); } };
    const onKey = (ev) => {
      if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); cancelled = true; finish(false); }
    };
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", up);
    document.addEventListener("pointercancel", cancel);
    document.addEventListener("keydown", onKey, true);
    cancelActiveDrag = () => { cancelled = true; finish(false); };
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
      if (!inStage && ["Tab", "Enter", "Delete", "Backspace", "F2", "Home", "End"].includes(e.key)) return;
      if (e.key === "Tab") { e.preventDefault(); addChild(); }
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
        if (e.key === "ArrowLeft" && hit.parent) select(hit.parent.id, true);
        if (e.key === "ArrowRight" && hit.node.children.length) {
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
      if (title && title.trim()) { cur.title = title.trim(); $("#map-title").textContent = cur.title; scheduleSave(false); }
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
    $("#map-export").addEventListener("click", () => exportMap(cur));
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
    }
  });
  bind();
  window.LiveBookMindmap = { show };
})();
