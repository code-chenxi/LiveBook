"use strict";
/* 书架 / PDF 阅读 / 笔记 / 划线批注 / OCR：纯前端，数据存 IndexedDB */

/* ---------- 纯逻辑（Node 可实测） ---------- */
const LibraryCore = (() => {
  /* PDF 元数据标题经常是章节名/软件名，不可靠时回退文件名 */
  function pickTitle(metaTitle, fileName) {
    const fromFile = String(fileName || "").replace(/\.pdf$/i, "").trim();
    const meta = String(metaTitle || "").trim();
    if (!meta) return fromFile || "未命名书籍";
    const unreliable =
      /^第\s*[\d一二三四五六七八九十百]+\s*[章节回部篇]/.test(meta) ||
      /^(chapter|part|section|untitled|microsoft word|adobe|pdf)\b/i.test(meta) ||
      /\.pdf$/i.test(meta) || meta.length < 2;
    return unreliable ? (fromFile || meta) : meta;
  }
  /* 书架进度回显：progressPage>1 就算读过，不只看 lastReadAt */
  function progressInfo(book) {
    const page = Math.max(1, Math.min(book.progressPage || 1, book.pages || 1));
    const pct = book.pages ? Math.round((page / book.pages) * 100) : 0;
    const started = page > 1 || !!book.lastReadAt;
    return { page, pct, started };
  }
  /* 读完判定：进度 ≥99%（按原始比例，不看四舍五入后的百分比） */
  function isFinished(book) {
    if (!book || !book.pages) return false;
    const p = progressInfo(book);
    return p.started && p.page / book.pages >= 0.99;
  }
  /* 继续阅读大卡选书：读过的书里最近读的那本；无书/全未读返回 null */
  function pickContinueBook(books) {
    const started = (books || []).filter((b) => b && progressInfo(b).started);
    if (!started.length) return null;
    return started.sort((a, b) =>
      (b.lastReadAt || 0) - (a.lastReadAt || 0) ||
      (b.addedAt || 0) - (a.addedAt || 0))[0];
  }
  /* 书签归一化：旧书无 bookmarks 字段按空；坏数据过滤，同页去重留最早，按页排序 */
  function normalizeBookmarks(raw, totalPages) {
    const byPage = new Map();
    for (const item of Array.isArray(raw) ? raw : []) {
      const page = Math.floor(Number(item && item.page));
      if (!Number.isFinite(page) || page < 1) continue;
      if (totalPages && page > totalPages) continue;
      const createdAt = Number(item.createdAt) || 0;
      const prev = byPage.get(page);
      if (!prev || createdAt < prev.createdAt)
        byPage.set(page, { id: String(item.id || ("bm-" + page)), page, createdAt });
    }
    return [...byPage.values()].sort((a, b) => a.page - b.page);
  }
  /* 书签开关：当前页已有则移除，没有则添加；返回新列表与是否新增 */
  function toggleBookmark(list, page, now, id) {
    const clean = normalizeBookmarks(list);
    const p = Math.floor(Number(page));
    if (!Number.isFinite(p) || p < 1) return { list: clean, added: false };
    if (clean.some((b) => b.page === p))
      return { list: clean.filter((b) => b.page !== p), added: false };
    return { list: normalizeBookmarks([...clean,
      { id: id || ("bm-" + p + "-" + (now || 0)), page: p, createdAt: now || 0 }]),
      added: true };
  }
  /* 阅读设置归一化：纸张 white/sepia/night，亮度钳在 40~100，坏数据回默认 */
  function normalizeReaderSettings(raw) {
    const s = raw && typeof raw === "object" ? raw : {};
    const paper = ["white", "sepia", "night"].includes(s.paper) ? s.paper : "white";
    const n = Number(s.brightness);
    const brightness = Number.isFinite(n) ? Math.max(40, Math.min(100, Math.round(n))) : 100;
    return { paper, brightness };
  }
  /* 亮度遮罩不透明度：100 不遮，40 遮六成（滑杆下限），不全黑 */
  function brightnessOverlay(brightness) {
    const b = normalizeReaderSettings({ brightness }).brightness;
    return Math.round((100 - b) / 100 * 1000) / 1000;
  }
  /* 适宽/适高缩放：pageW/pageH 为 scale=1 时的页尺寸（pt），stage 为可用像素 */
  function fitScale(mode, pageW, pageH, stageW, stageH, pad = 24) {
    if (mode === "width") return Math.max(0.2, (stageW - pad) / pageW);
    if (mode === "height") return Math.max(0.2, (stageH - pad) / pageH);
    return 96 / 72; /* 实际大小：100% = 96dpi */
  }
  const scaleToPercent = (scale) => Math.round((scale / (96 / 72)) * 100);
  /* 进度条拖动预览（微信读书式气泡）：页码钳位、百分比、所在章节下标 */
  function sliderPreview(page, total, outlinePages) {
    const tot = Math.max(1, Math.floor(Number(total)) || 1);
    const pg = Math.max(1, Math.min(tot, Math.round(Number(page)) || 1));
    return { page: pg, total: tot, pct: Math.round((pg / tot) * 100),
      chapterIndex: currentOutlineIndex(outlinePages || [], pg),
      ratio: tot > 1 ? (pg - 1) / (tot - 1) : 0 };
  }
  /* 章节刻度：只取一级目录页码，去重、太密的合并（间隔 <0.8% 跳过），上限 80 */
  function chapterTicks(outlinePages, depths, total) {
    const tot = Math.max(1, Math.floor(Number(total)) || 1);
    const out = [];
    (outlinePages || []).forEach((pg, i) => {
      if (pg == null || (depths && depths[i] !== 0)) return;
      const page = Math.max(1, Math.min(tot, Math.floor(pg)));
      const ratio = tot > 1 ? (page - 1) / (tot - 1) : 0;
      if (out.length && ratio - out[out.length - 1].ratio < 0.008) return;
      if (out.length < 80) out.push({ page, ratio });
    });
    return out;
  }
  /* 捏合回弹（Apple Books 式）：缩到适宽以下松手回适宽，不停在小图；
     适宽的 98% 内算贴合直接回适宽，其余保留目标缩放 */
  function snapZoom(pending, fit) {
    const f = Number(fit), p = Number(pending);
    if (!Number.isFinite(f) || f <= 0 || !Number.isFinite(p)) return pending;
    return p < f * 1.02 ? f : p;
  }
  /* 阅读时长：本地日期键（按用户时区跨天归零今日量） */
  function readDateKey(d) {
    const dt = d instanceof Date ? d : new Date(d == null ? Date.now() : d);
    const pad = (n) => String(n).padStart(2, "0");
    return dt.getFullYear() + "-" + pad(dt.getMonth() + 1) + "-" + pad(dt.getDate());
  }
  /* 时长归一化：旧书无 readStats 按零；坏数据过滤；只留最近 31 天分日记录 */
  function normalizeReadStats(raw) {
    const r = raw && typeof raw === "object" ? raw : {};
    const days = {};
    for (const [k, v] of Object.entries(r.days && typeof r.days === "object" ? r.days : {})) {
      const sec = Math.floor(Number(v));
      if (/^\d{4}-\d{2}-\d{2}$/.test(k) && Number.isFinite(sec) && sec > 0) days[k] = sec;
    }
    const keys = Object.keys(days).sort();
    for (const k of keys.slice(0, Math.max(0, keys.length - 31))) delete days[k];
    const total = Math.floor(Number(r.totalSec));
    return { totalSec: Number.isFinite(total) && total > 0 ? total : 0, days };
  }
  /* 累加一段阅读秒数（单段钳 0~3600，防挂机/时钟跳变灌水），返回新统计 */
  function addReadSeconds(raw, sec, dateKey) {
    const stats = normalizeReadStats(raw);
    const add = Math.max(0, Math.min(3600, Math.floor(Number(sec)) || 0));
    if (!add) return stats;
    const key = /^\d{4}-\d{2}-\d{2}$/.test(dateKey || "") ? dateKey : readDateKey();
    stats.totalSec += add;
    stats.days[key] = (stats.days[key] || 0) + add;
    return normalizeReadStats(stats);
  }
  const todayReadSec = (raw, dateKey) =>
    normalizeReadStats(raw).days[dateKey || readDateKey()] || 0;
  /* 时长展示分档：0 不显示 / 不满 1 分钟 / 分钟 / 小时+分钟 */
  function readDurationParts(sec) {
    const s = Math.max(0, Math.floor(Number(sec)) || 0);
    if (!s) return { kind: "none", hours: 0, minutes: 0 };
    if (s < 60) return { kind: "underMinute", hours: 0, minutes: 0 };
    const m = Math.round(s / 60);
    if (m < 60) return { kind: "minutes", hours: 0, minutes: m };
    return { kind: "hours", hours: Math.floor(m / 60), minutes: m % 60 };
  }
  /* 书籍状态：在读（读过未读完）/ 读完（≥99%）/ 未读，供书架筛选 */
  function bookStatus(book) {
    if (isFinished(book)) return "finished";
    return progressInfo(book || {}).started ? "reading" : "unread";
  }
  const normalizeShelfFilter = (v) =>
    ["all", "reading", "finished", "unread"].includes(v) ? v : "all";
  const normalizeShelfView = (v) => (v === "list" ? "list" : "grid");
  function shelfFilterCounts(books) {
    const counts = { all: 0, reading: 0, finished: 0, unread: 0 };
    for (const b of books || []) { counts.all++; counts[bookStatus(b)]++; }
    return counts;
  }
  function filterBooksByStatus(books, filter) {
    const f = normalizeShelfFilter(filter);
    return f === "all" ? [...(books || [])]
      : (books || []).filter((b) => bookStatus(b) === f);
  }
  /* 按出版社分组：组内保持传入顺序，组按本数降序、同数按名称，未识别（空）排最后 */
  function groupBooksByPublisher(books) {
    const groups = new Map();
    for (const b of books || []) {
      const name = String((b && b.publisher) || "").trim();
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(b);
    }
    return [...groups.entries()]
      .map(([publisher, list]) => ({ publisher, books: list }))
      .sort((a, b) => (!a.publisher) - (!b.publisher) ||
        b.books.length - a.books.length ||
        a.publisher.localeCompare(b.publisher, "zh-CN"));
  }
  /* 阅读统计（微信读书式）：本周周一至今日时长、累计、读完本数、批注总数
     （跨页分组只算一条）、连续阅读天数（今天还没读则从昨天往前数，
     分日记录只保留最近 31 天，连续天数以此为上限如实呈现）、本周逐日柱状 */
  function readingStats(books, annotations, now) {
    const today = new Date(now == null ? Date.now() : now);
    today.setHours(0, 0, 0, 0);
    const monday = new Date(today);
    monday.setDate(today.getDate() - ((today.getDay() + 6) % 7));
    const mergedDays = {};
    let totalSec = 0, finishedCount = 0;
    for (const b of books || []) {
      const st = normalizeReadStats(b && b.readStats);
      totalSec += st.totalSec;
      for (const [k, v] of Object.entries(st.days))
        mergedDays[k] = (mergedDays[k] || 0) + v;
      if (isFinished(b)) finishedCount++;
    }
    const weekDays = [];
    let weekSec = 0;
    for (let i = 0; i < 7; i++) {
      const d = new Date(monday); d.setDate(monday.getDate() + i);
      const key = readDateKey(d);
      const sec = mergedDays[key] || 0;
      if (d <= today) weekSec += sec;
      weekDays.push({ key, sec, isToday: d.getTime() === today.getTime(),
        future: d > today });
    }
    let streakDays = 0;
    const cursor = new Date(today);
    if (!mergedDays[readDateKey(cursor)]) cursor.setDate(cursor.getDate() - 1);
    while (streakDays < 366 && mergedDays[readDateKey(cursor)] > 0) {
      streakDays++; cursor.setDate(cursor.getDate() - 1);
    }
    const annoKeys = new Set();
    for (const a of annotations || []) if (a) annoKeys.add(a.groupId || a.id);
    return { weekSec, totalSec, finishedCount,
      annotationCount: annoKeys.size, streakDays, weekDays };
  }
  /* 选区矩形（视口坐标）-> 相对页坐标（0~1 分数），缩放后仍对齐 */
  function rectsToFractions(clientRects, pageRect) {
    const out = [];
    for (const r of clientRects) {
      if (r.width < 2 || r.height < 2) continue;
      const x = (r.left - pageRect.left) / pageRect.width;
      const y = (r.top - pageRect.top) / pageRect.height;
      const w = r.width / pageRect.width;
      const h = r.height / pageRect.height;
      if (x + w < 0 || y + h < 0 || x > 1 || y > 1) continue;
      const cx = Math.max(0, x), cy = Math.max(0, y);
      out.push({ x: cx, y: cy, w: Math.min(1, x + w) - cx, h: Math.min(1, y + h) - cy });
    }
    return mergeRects(out.filter((r) => r.w > 0.0005 && r.h > 0.0005));
  }
  /* 合并同行重叠/紧贴的矩形（文字层嵌套 span 会让选区矩形重复），跨栏大间隙不合并 */
  function mergeRects(rects) {
    const sorted = [...rects].sort((a, b) => a.y - b.y || a.x - b.x);
    const out = [];
    for (const r of sorted) {
      const hit = out.find((o) => {
        const vOverlap = Math.min(o.y + o.h, r.y + r.h) - Math.max(o.y, r.y);
        const hGap = Math.max(o.x, r.x) - Math.min(o.x + o.w, r.x + r.w);
        return vOverlap > Math.min(o.h, r.h) * 0.5 && hGap < 0.015; /* 词间距合并，栏间距通常远大于此 */
      });
      if (hit) {
        const x2 = Math.max(hit.x + hit.w, r.x + r.w), y2 = Math.max(hit.y + hit.h, r.y + r.h);
        hit.x = Math.min(hit.x, r.x); hit.y = Math.min(hit.y, r.y);
        hit.w = x2 - hit.x; hit.h = y2 - hit.y;
      } else out.push({ ...r });
    }
    return out;
  }
  /* 相对页坐标 -> PDF 坐标（原点左下，单位 pt） */
  function fractionToPdfRect(r, pageW, pageH) {
    return { x: r.x * pageW, y: pageH - (r.y + r.h) * pageH, width: r.w * pageW, height: r.h * pageH };
  }
  const pointInRects = (fx, fy, rects, pad = 0) =>
    (rects || []).some((r) => fx >= r.x - pad && fx <= r.x + r.w + pad && fy >= r.y - pad && fy <= r.y + r.h + pad);
  /* 点击命中：带容差（下划线很细），重叠时取面积最小、再取最新的一条 */
  function hitAnnotation(annotations, page, fx, fy) {
    const hits = (annotations || []).filter((a) => a.page === page && pointInRects(fx, fy, a.rects, 0.006));
    hits.sort((a, b) => {
      const area = (x) => (x.rects || []).reduce((n, r) => n + r.w * r.h, 0);
      return area(a) - area(b) || (b.createdAt || 0) - (a.createdAt || 0);
    });
    return hits[0] || null;
  }
  /* 批注标签：存可选 tags 数组兼容旧数据（旧批注无此字段）；
     输入 "#重点 复习，#公式" 解析成 ["重点","复习","公式"]，去重保序 */
  function parseTags(input) {
    const raw = Array.isArray(input) ? input.join(" ") : String(input || "");
    const out = [], seen = new Set();
    for (const part of raw.split(/[\s,，、;；]+/)) {
      const tag = part.replace(/^#+/, "").trim().slice(0, 30);
      if (!tag) continue;
      const key = tag.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key); out.push(tag);
      if (out.length >= 20) break;
    }
    return out;
  }
  const annoTags = (a) => parseTags(a && a.tags);
  /* 全书标签汇总：按条数降序、同数按名称，供筛选胶囊 */
  function collectTags(list) {
    const counts = new Map();
    for (const a of dedupeAnnotations(list))
      for (const tag of annoTags(a)) counts.set(tag, (counts.get(tag) || 0) + 1);
    return [...counts.entries()].map(([tag, count]) => ({ tag, count }))
      .sort((x, y) => y.count - x.count || x.tag.localeCompare(y.tag, "zh-CN"));
  }
  /* 跨页批注同组只留首段（评论/标签整组同步，首段即代表） */
  function dedupeAnnotations(list) {
    const seen = new Set(), out = [];
    for (const a of list || []) {
      const key = a.groupId || a.id;
      if (seen.has(key)) continue;
      seen.add(key); out.push(a);
    }
    return out;
  }
  /* 导出顺序：按页码、再按创建时间，读起来跟书走 */
  const sortAnnotations = (list) => dedupeAnnotations(list).sort((a, b) =>
    (a.page || 0) - (b.page || 0) || (a.createdAt || 0) - (b.createdAt || 0));
  /* 划线颜色记忆归一化：只认四色，其余回落黄色 */
  const normalizeHlColor = (v) => ["yellow", "green", "pink", "blue"].includes(v) ? v : "yellow";
  /* 整本批注导出 Markdown：引文块 + 评论 + 标签 + 页码分组。
     labels 由调用方按当前语言传入，缺省中文。 */
  function annotationsToMarkdown(title, list, labels) {
    const L = Object.assign({ suffix: "批注", total: (n) => `共 ${n} 条`,
      page: (n) => `第 ${n} 页`, comment: "评论", tags: "标签" }, labels || {});
    const items = sortAnnotations(list);
    const lines = [`# ${title} · ${L.suffix}`, "", `> ${L.total(items.length)}`, ""];
    let lastPage = null;
    for (const a of items) {
      if (a.page !== lastPage) { lines.push(`## ${L.page(a.page)}`, ""); lastPage = a.page; }
      const quote = String(a.quote || a.text || "").trim();
      if (quote) for (const ql of quote.split(/\n+/)) lines.push(`> ${ql}`);
      const comment = String(a.comment || "").trim();
      const sep = /[^\x00-\xff]/.test(L.comment) ? "：" : ": ";
      if (comment) lines.push("", `- ${L.comment}${sep}${comment}`);
      const tags = annoTags(a);
      if (tags.length) lines.push(`- ${L.tags}${sep}${tags.map((x) => "#" + x).join(" ")}`);
      lines.push("");
    }
    return lines.join("\n").trimEnd() + "\n";
  }
  /* 一键复制全部划线：纯文本，引文 + 页码，评论跟在下一行 */
  function annotationsToText(list, labels) {
    const L = Object.assign({ page: (n) => `第 ${n} 页` }, labels || {});
    return sortAnnotations(list).map((a) => {
      const quote = String(a.quote || a.text || "").trim();
      const comment = String(a.comment || "").trim();
      const tags = annoTags(a);
      let block = `${quote}（${L.page(a.page)}）`;
      if (comment) block += `\n${comment}`;
      if (tags.length) block += `\n${tags.map((x) => "#" + x).join(" ")}`;
      return block;
    }).join("\n\n");
  }
  /* 整本批注生成导图（模仿 MarginNote 笔记与导图联动）：根=书名，
     一级按页码分组，引文为节点，评论/标签为子节点；节点带可选
     src 来源（bookId/page/annoId）供导图里点页码回原文，旧导图无此字段不受影响 */
  function annotationsToMindmap(title, list, labels, bookId, idFn) {
    const L = Object.assign({ page: (n) => `第 ${n} 页` }, labels || {});
    let seq = 0;
    const nid = idFn || (() => Date.now().toString(36) + (seq++).toString(36) +
      Math.random().toString(36).slice(2, 7));
    const node = (text, src, children) => {
      const n = { id: nid(), text: String(text || "").slice(0, 500), collapsed: false, children: children || [] };
      if (src) n.src = src;
      return n;
    };
    const root = node(title, bookId ? { bookId } : null, []);
    let pageNode = null, lastPage = null;
    for (const a of sortAnnotations(list)) {
      if (a.page !== lastPage) {
        lastPage = a.page;
        pageNode = node(L.page(a.page), bookId ? { bookId, page: a.page } : null, []);
        root.children.push(pageNode);
      }
      const quote = String(a.quote || a.text || a.comment || "").trim();
      const kids = [];
      const comment = String(a.comment || "").trim();
      if (comment && comment !== quote) kids.push(node(comment));
      const tags = annoTags(a);
      if (tags.length) kids.push(node(tags.map((x) => "#" + x).join(" ")));
      pageNode.children.push(node(quote,
        bookId ? { bookId, page: a.page, annoId: a.id } : null, kids));
    }
    return root;
  }
  /* 批注筛选：query 搜引文/评论/标签/页码，color/kind/tag 为 all/空时不过滤 */
  function filterAnnotations(list, filter) {
    const f = filter || {};
    const q = String(f.query || "").trim().toLowerCase().replace(/^#/, "");
    return (list || []).filter((a) => {
      const legacy = !a.rects || !a.rects.length;
      if (f.color && f.color !== "all" && (legacy || (a.color || "yellow") !== f.color)) return false;
      if (f.kind === "highlight" && (legacy || a.kind === "underline")) return false;
      if (f.kind === "underline" && a.kind !== "underline") return false;
      if (f.kind === "comment" && !(a.comment || "").trim()) return false;
      if (f.kind === "legacy" && !legacy) return false;
      if (f.tag && !annoTags(a).some((x) => x.toLowerCase() === String(f.tag).toLowerCase())) return false;
      if (q && !((a.quote || a.text || "") + " " + (a.comment || "") + " " +
        annoTags(a).join(" ") + " " + a.page).toLowerCase().includes(q)) return false;
      return true;
    });
  }
  /* 书架搜索 + 排序：recent 最近阅读 / title 书名 / progress 阅读进度 / publisher 出版社分组 */
  function sortBooks(books, mode, query, titleOf) {
    const q = String(query || "").trim().toLowerCase();
    const title = titleOf || ((b) => b.title || b.fileName || "");
    const list = (books || []).filter((b) => !q ||
      (title(b) + " " + (b.fileName || "")).toLowerCase().includes(q));
    const recent = (b) => b.lastReadAt || b.addedAt || 0;
    if (mode === "publisher") list.sort((a, b) =>
      (!String(a.publisher || "").trim()) - (!String(b.publisher || "").trim()) ||
      String(a.publisher || "").trim().localeCompare(String(b.publisher || "").trim(), "zh-CN") ||
      title(a).localeCompare(title(b), "zh-CN"));
    else if (mode === "title") list.sort((a, b) => title(a).localeCompare(title(b), "zh-CN") || recent(b) - recent(a));
    else if (mode === "progress") list.sort((a, b) =>
      progressInfo(b).pct - progressInfo(a).pct || recent(b) - recent(a));
    else list.sort((a, b) => recent(b) - recent(a));
    return list;
  }
  /* 目录当前章节：页码不超过当前页的最后一条下标，无则 -1 */
  function currentOutlineIndex(pages, page) {
    let idx = -1;
    (pages || []).forEach((p, i) => { if (p != null && p <= page) idx = i; });
    return idx;
  }
  /* 目录层级推断：很多扫描书的 outline 是平铺的（全部同级），层级只写在
     标题编号里（第1章 / 1.1 / 1.2.1）。推断不出返回 null，回退 outline 原始层级。 */
  function inferOutlineDepth(title) {
    const s = String(title || "").trim().replace(/\s+/g, " ");
    if (!s) return null;
    if (/^第\s*[\d一二三四五六七八九十百]+\s*[篇部卷章]/.test(s)) return 0;
    if (/^第\s*[\d一二三四五六七八九十百]+\s*节/.test(s)) return 1;
    if (/^(前言|序言|序|目录|参考文献|附录|索引|后记|致谢|内容简介|出版说明|版权)/.test(s)) return 0;
    const num = s.match(/^(\d+(?:\.\d+)+)(?=[\s、.．:：]|$)/) ||
      s.match(/^([A-Za-z](?:\.\d+)+)(?=[\s、.．:：]|$)/);
    if (num) return Math.min(4, num[1].split(".").length - 1); /* 1.1→1，1.2.1→2，A.1→1 */
    if (/^\d{1,2}[\s、.．]\s*\D/.test(s)) return 0; /* 「1 概述」式章标题 */
    return null;
  }
  /* 平铺目录 -> 树：有效层级取 outline 层级与标题推断的较大者
     （有篇/章嵌套时 outline 更深，平铺时靠编号推断），跳级时钳到父级+1 */
  function buildOutlineTree(flat) {
    const nodes = (flat || []).map((it) => {
      const treeDepth = Math.max(0, it.depth || 0);
      const inferred = inferOutlineDepth(it.title);
      return { title: it.title || "", dest: it.dest,
        depth: inferred == null ? treeDepth : Math.max(treeDepth, inferred),
        parent: -1, children: [] };
    });
    const stack = [];
    nodes.forEach((node, i) => {
      while (stack.length && nodes[stack[stack.length - 1]].depth >= node.depth) stack.pop();
      node.parent = stack.length ? stack[stack.length - 1] : -1;
      node.depth = node.parent >= 0 ? Math.min(node.depth, nodes[node.parent].depth + 1) : 0;
      if (node.parent >= 0) nodes[node.parent].children.push(i);
      stack.push(i);
    });
    return nodes;
  }
  /* 折叠状态下可见的行（下标数组）：祖先全部展开才可见 */
  function visibleOutlineRows(nodes, expanded) {
    const open = expanded instanceof Set ? expanded : new Set(expanded || []);
    const rows = [];
    const walk = (i) => {
      rows.push(i);
      if (open.has(i)) nodes[i].children.forEach(walk);
    };
    (nodes || []).forEach((n, i) => { if (n.parent < 0) walk(i); });
    return rows;
  }
  /* 默认展开到当前章：当前条目的祖先链 + 当前条目本身展开，其余折叠；
     还没读到第一章时展开第一个有子级的顶层条目 */
  function defaultOutlineExpanded(nodes, currentIdx) {
    const open = new Set();
    if (!nodes || !nodes.length) return open;
    if (currentIdx == null || currentIdx < 0 || !nodes[currentIdx]) {
      const first = nodes.findIndex((n) => n.parent < 0 && n.children.length);
      if (first >= 0) open.add(first);
      return open;
    }
    let i = currentIdx;
    while (i >= 0) { open.add(i); i = nodes[i].parent; }
    return open;
  }
  /* 翻页后保证当前条目可见：在已有展开状态上补展开祖先链，不收起用户展开的 */
  function ensureOutlineExpanded(nodes, expanded, currentIdx) {
    const open = new Set(expanded || []);
    if (!nodes || currentIdx == null || currentIdx < 0 || !nodes[currentIdx]) return open;
    let i = currentIdx;
    while (i >= 0) { open.add(i); i = nodes[i].parent; }
    return open;
  }
  /* 配额预估：quota/usage 拿不到时放行（unknown），不误拦 */
  function quotaCheck(usage, quota, incoming) {
    if (quota == null || usage == null) return { ok: true, unknown: true, free: null };
    const free = Math.max(0, quota - usage);
    return { ok: incoming <= free, unknown: false, free };
  }
  /* pdf.js 文字层 items -> 纯文本（按行拼） */
  function textItemsToText(items) {
    let out = "", lastY = null;
    for (const it of items) {
      const y = it.transform ? Math.round(it.transform[5]) : null;
      if (lastY !== null && y !== null && Math.abs(y - lastY) > 2 && out && !out.endsWith("\n")) out += "\n";
      out += it.str;
      if (it.hasEOL) out += "\n";
      else if (it.str && !/[\s，。；：、,.!?）」』]$/.test(it.str)) out += " ";
      lastY = y;
    }
    return out.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  }
  /* 文件大小：10240 MB 这类写法升到 GB，整数不带 .0 */
  function fmtSize(n) {
    const units = ["B", "KB", "MB", "GB", "TB"];
    let v = Math.max(0, Number(n) || 0), i = 0;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
    const text = i === 0 ? String(Math.round(v))
      : v >= 100 ? String(Math.round(v))
      : v >= 10 ? String(Math.round(v * 10) / 10)
      : String(Math.round(v * 100) / 100);
    return text + " " + units[i];
  }
  const clampScale = (scale) => Math.max(0.3, Math.min(5, Number(scale) || 0.3));
  /* 左右滑翻页判定：位移过阈值（屏宽 12%，48~90px）或快速轻扫，且横向明显占优 */
  function classifySwipe(dx, dy, dt, width) {
    if (Math.abs(dx) <= Math.abs(dy) * 1.4) return null;
    const threshold = Math.min(90, Math.max(48, (width || 375) * 0.12));
    const flick = Math.abs(dx) > 28 && Math.abs(dx) / Math.max(1, dt || 0) > 0.45;
    if (Math.abs(dx) < threshold && !flick) return null;
    return dx < 0 ? "next" : "prev";
  }
  /* 单页上下滑：只在已滚到页顶/页底时翻页，页内滚动不抢 */
  function classifyVerticalSwipe(dx, dy, atTop, atBottom) {
    if (Math.abs(dy) < 70 || Math.abs(dy) <= Math.abs(dx) * 1.4) return null;
    if (dy < 0 && atBottom) return "next";
    if (dy > 0 && atTop) return "prev";
    return null;
  }
  /* 点按分区：左右各 22% 翻页，中间切换控制条 */
  function tapZone(x, width) {
    const r = width > 0 ? x / width : 0.5;
    return r < 0.22 ? "prev" : r > 0.78 ? "next" : "center";
  }
  /* 双指捏合：按指距比例缩放，钳制范围 */
  function pinchScale(startDist, curDist, startScale) {
    if (!startDist || startDist <= 0) return clampScale(startScale);
    return clampScale(startScale * (curDist / startDist));
  }
  const isLongPress = (dt, moved) => dt >= 450 && moved <= 10;
  /* 手势总判定（纯逻辑）：多指=捏合，长按=选字，连续模式=原生滚动，
     放大后单指=平移查看，未放大单页横滑=翻页，其余不抢 */
  function decideGesture(g) {
    if ((g.pointers || 1) >= 2) return "pinch";
    if (g.handleDrag) return "handle";
    if (g.selecting) return "select";
    if (g.longPress) return "select";
    if (g.readMode === "scroll") return "scroll";
    if (g.zoomed) return "pan";
    const swipe = classifySwipe(g.dx || 0, g.dy || 0, g.dt || 0, g.width);
    if (swipe) return "swipe-" + swipe;
    if (Math.abs(g.dy || 0) > Math.abs(g.dx || 0)) return "scroll";
    return "none";
  }
  /* ---------- 阅读卡数据组装（纯逻辑） ---------- */
  /* 批注计数：跨页同组只算一条，另数带评论的条数 */
  function countAnnotations(list) {
    const seen = new Set();
    let total = 0, withComment = 0;
    for (const a of list || []) {
      const key = a.groupId || a.id;
      if (seen.has(key)) continue;
      seen.add(key); total++;
      if ((a.comment || "").trim()) withComment++;
    }
    return { total, withComment };
  }
  /* 笔记概况：非空白字符数与非空行数，无笔记如实为 0 */
  function noteSummary(text) {
    const s = String(text || "");
    return {
      has: !!s.trim(),
      chars: s.replace(/\s/g, "").length,
      lines: s.split("\n").filter((l) => l.trim()).length,
    };
  }
  /* 阅读卡要展示的全部数据：进度/批注/笔记都从真实记录算，缺失不编造 */
  function bookDetailInfo(book, annotations, noteText) {
    const p = progressInfo(book || {});
    const anno = countAnnotations(annotations);
    const note = noteSummary(noteText);
    return {
      page: p.page, pages: (book && book.pages) || 0, pct: p.pct, started: p.started,
      finished: p.started && !!book.pages && p.page >= book.pages,
      size: (book && book.size) || 0,
      addedAt: (book && book.addedAt) || 0,
      lastReadAt: (book && book.lastReadAt) || 0,
      isbn: ((book && book.isbn) || "").trim(),
      publisher: ((book && book.publisher) || "").trim(),
      annotationCount: anno.total, commentCount: anno.withComment,
      noteChars: note.chars, noteLines: note.lines, hasNote: note.has,
    };
  }
  /* 旧书补提取条件：任一字段为空且从未提取过（手动保存后不再自动提取） */
  function needsMetaExtraction(book) {
    if (!book || book.metaExtractTried) return false;
    return !String(book.isbn || "").trim() || !String(book.publisher || "").trim();
  }

  /* ---------- ISBN / 出版社提取（纯逻辑） ----------
     来源：PDF 元数据 + 前几页（版权页）文字层。扫描版无文字层提取不到，
     返回空字符串，界面显示「未识别」，绝不编造。 */
  function isValidIsbn13(digits) {
    if (!/^97[89]\d{10}$/.test(digits || "")) return false;
    let sum = 0;
    for (let i = 0; i < 13; i++) sum += Number(digits[i]) * (i % 2 ? 3 : 1);
    return sum % 10 === 0; /* 校验位防误报：随机 13 位数字只有约 1/10 能过 */
  }
  function extractIsbn(text) {
    const s = String(text || "");
    const candidates = [];
    const re = /97[89](?:[ -]?\d){10}/g;
    let m;
    while ((m = re.exec(s))) {
      const before = s[m.index - 1] || "", after = s[m.index + m[0].length] || "";
      if (/\d/.test(before) || /\d/.test(after)) continue; /* 更长数字串的一部分，不是 ISBN */
      const digits = m[0].replace(/\D/g, "");
      if (!isValidIsbn13(digits)) continue;
      const labeled = /ISBN/i.test(s.slice(Math.max(0, m.index - 24), m.index));
      candidates.push({ value: m[0].replace(/\s+/g, "-"), labeled });
    }
    const pick = candidates.find((c) => c.labeled) || candidates[0];
    return pick ? pick.value : "";
  }
  const PUBLISHER_BLACKLIST = /^(本|该|此|各|某|原|新)?(出版社|出版集团|出版公司)$/;
  function cleanPublisherName(raw) {
    let name = String(raw || "").trim()
      .replace(/^[^一-鿿A-Za-z]+/, "")
      .replace(/^(本书|本刊)?(由|经|与|和|及)+/, "")
      .trim();
    if (name.length < 4 || name.length > 24) return "";
    if (PUBLISHER_BLACKLIST.test(name)) return "";
    if (/[的了是为在地址电话网址发行印刷经销]/.test(name.replace(/(出版社|出版集团|出版公司)$/, ""))) return "";
    return name;
  }
  function publisherFromText(text) {
    const s = String(text || "");
    const cn = /([一-鿿A-Za-z·]{2,24}?(?:出版社|出版集团|出版公司))/g;
    let m;
    while ((m = cn.exec(s))) {
      /* 只取最后一个分隔符之后的部分，避免把整句吞进来 */
      const tail = m[1].split(/[：:、，。；;《》「」\s]/).pop();
      const name = cleanPublisherName(tail);
      if (name) return name;
    }
    const en = /\b([A-Z][A-Za-z&.'-]*(?:\s+[A-Z][A-Za-z&.'-]*){0,4}\s+(?:University\s+)?(?:Press|Publishing(?:\s+House)?|Publishers))\b/;
    const hit = s.match(en);
    return hit ? hit[1].trim() : "";
  }
  function extractPublisher(text) {
    const lines = String(text || "").split("\n").map((l) => l.trim()).filter(Boolean);
    /* 第一遍：带标签的行（出版社：/出版发行：/Publisher:）最可信 */
    for (const line of lines) {
      const labeled = line.match(/(出版社|出版单位|出版者|出版发行|Publisher|Published by)\s*([:：])?\s*(.+)$/i);
      if (!labeled) continue;
      const rest = labeled[3].trim();
      const named = publisherFromText(rest);
      if (named) return named;
      /* 标签后直接就是名字（如 Publisher: Springer）：必须有冒号，
         短且不像地址/否定说法才收，防「本书的出版社没有写明」误报 */
      if (!labeled[2] && !/^(Publisher|Published by)$/i.test(labeled[1])) continue;
      const bare = rest.split(/[，。；;|]/)[0].trim();
      if (bare && bare.length <= 40 && !/地址|电话|网址|没有|未写|不详|未知|http|www\.|@|\d{5,}/i.test(bare) &&
          !PUBLISHER_BLACKLIST.test(bare)) return bare;
    }
    /* 第二遍：正文里出现的「××出版社/出版集团」 */
    for (const line of lines) {
      const named = publisherFromText(line);
      if (named) return named;
    }
    return "";
  }
  function extractBookMeta(text) {
    return { isbn: extractIsbn(text), publisher: extractPublisher(text) };
  }
  /* ---------- OCR 文本解析（扫描版版权页兜底，纯逻辑） ----------
     OCR 常见问题：全角字符、汉字间插空格、ISBN 数字被读成 O/l/I、
     连字符与空格位置乱。解析时先归一化，ISBN 仍过校验位才收，不编造。 */
  function normalizeOcrText(text) {
    return String(text || "")
      .replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
      .replace(/　/g, " ");
  }
  const ocrDigit = (c) => /[0-9]/.test(c) ? c : /[OoQ]/.test(c) ? "0" : /[Il|]/.test(c) ? "1" : "";
  function isValidIsbn10(s) {
    if (!/^\d{9}[\dX]$/.test(s || "")) return false;
    let sum = 0;
    for (let i = 0; i < 10; i++) sum += (10 - i) * (s[i] === "X" ? 10 : Number(s[i]));
    return sum % 11 === 0;
  }
  function extractIsbnOcr(text) {
    const s = normalizeOcrText(text);
    const clean = extractIsbn(s);
    if (clean) return clean;
    /* 带 ISBN 标签的优先：取标签后一段，把 O/l/I 等误读映射回数字再验校验位 */
    const labelRe = /I\s*S\s*B\s*N/gi;
    let m;
    while ((m = labelRe.exec(s))) {
      const seg = s.slice(m.index + m[0].length, m.index + m[0].length + 42);
      let digits = "";
      for (const c of seg) {
        const d = ocrDigit(c);
        if (d) digits += d;
        else if ((c === "X" || c === "x") && digits.length === 9) digits += "X";
        if (digits.length >= 13) break;
      }
      if (/^97[89]/.test(digits)) {
        /* 978/979 开头只按 ISBN-13 验，校验位不对就放弃，不截成 ISBN-10 误报 */
        if (digits.length >= 13 && isValidIsbn13(digits.slice(0, 13)))
          return digits.slice(0, 13);
      } else if (digits.length >= 10 && isValidIsbn10(digits.slice(0, 10))) {
        return digits.slice(0, 10);
      }
    }
    /* 无标签：找数字样长串（含误读字母与分隔符），13 位窗口过校验位才收 */
    const seqRe = /[0-9OoQIl|][0-9OoQIl|\s-]{11,24}[0-9OoQIl|]/g;
    while ((m = seqRe.exec(s))) {
      const digits = [...m[0]].map(ocrDigit).join("");
      for (let i = 0; i + 13 <= digits.length; i++) {
        const cand = digits.slice(i, i + 13);
        if (isValidIsbn13(cand)) return cand;
      }
    }
    return "";
  }
  const KNOWN_PUBLISHERS = [
    "电子工业出版社", "机械工业出版社", "人民邮电出版社", "清华大学出版社",
    "北京大学出版社", "高等教育出版社", "科学出版社", "中国电力出版社",
    "北京航空航天大学出版社", "西安电子科技大学出版社", "电子科技大学出版社",
    "华中科技大学出版社", "浙江大学出版社", "上海交通大学出版社", "南京大学出版社",
    "武汉大学出版社", "中国人民大学出版社", "北京师范大学出版社", "华东师范大学出版社",
    "北京理工大学出版社", "哈尔滨工业大学出版社", "同济大学出版社", "东南大学出版社",
    "天津大学出版社", "大连理工大学出版社", "重庆大学出版社", "中南大学出版社",
    "湖南大学出版社", "厦门大学出版社", "中山大学出版社", "四川大学出版社",
    "山东大学出版社", "吉林大学出版社", "东北大学出版社", "中国科学技术大学出版社",
    "北京邮电大学出版社", "中国人民公安大学出版社", "人民出版社", "人民文学出版社",
    "商务印书馆", "中华书局", "中信出版社", "生活·读书·新知三联书店", "三联书店",
    "上海译文出版社", "译林出版社", "湖南文艺出版社", "江苏凤凰文艺出版社",
    "长江文艺出版社", "作家出版社", "中国青年出版社", "中国建筑工业出版社",
    "化学工业出版社", "中国石化出版社", "石油工业出版社", "国防工业出版社",
    "航空工业出版社", "人民交通出版社", "中国铁道出版社", "中国农业出版社",
    "中国林业出版社", "中国医药科技出版社", "人民卫生出版社", "中国中医药出版社",
    "法律出版社", "中国法制出版社", "经济科学出版社", "中国财政经济出版社",
    "企业管理出版社", "群众出版社", "新华出版社", "光明日报出版社",
    "中国社会科学出版社", "社会科学文献出版社", "中国水利水电出版社",
    "中国环境出版社", "气象出版社", "测绘出版社", "海洋出版社", "地质出版社",
  ];
  function extractPublisherOcr(text) {
    let s = normalizeOcrText(text);
    /* 去掉汉字之间的空格（OCR 常把「电子工业出版社」读成带空格），
       并修正「出版社」几个字的常见误读 */
    for (let i = 0; i < 4; i++)
      s = s.replace(/([一-鿿])\s+([一-鿿])/g, "$1$2");
    s = s.replace(/出版[杜壮扳]/g, "出版社").replace(/出[饭版]社/g, "出版社")
      .replace(/出版集[闭困团]/g, "出版集团");
    /* 常见出版社名录：取文本中最先出现的一个（版权页出版者通常最靠前） */
    let best = "", bestAt = Infinity;
    for (const name of KNOWN_PUBLISHERS) {
      const at = s.indexOf(name);
      if (at >= 0 && at < bestAt) { best = name; bestAt = at; }
    }
    if (best) return best;
    return extractPublisher(s);
  }
  function extractBookMetaOcr(text) {
    return { isbn: extractIsbnOcr(text), publisher: extractPublisherOcr(text) };
  }
  /* ---------- 扫描页 OCR 词框 / 队列 / 书内搜索（纯逻辑） ----------
     词框坐标统一存相对页分数（0~1），缩放后仍对齐原文，
     与批注 rects 同一套坐标，划线高亮直接复用。 */
  function ocrWordsFromData(data, canvasW, canvasH) {
    if (!data || !canvasW || !canvasH) return [];
    const round4 = (v) => Math.round(v * 10000) / 10000;
    const convert = (list) => (list || []).map((w) => {
      const b = w.bbox || {};
      const text = String(w.text || "").trim();
      if (!text || b.x1 <= b.x0 || b.y1 <= b.y0) return null;
      if (w.confidence != null && w.confidence < 25) return null; /* 低置信多为噪点 */
      return { t: text,
        x: round4(Math.max(0, b.x0 / canvasW)), y: round4(Math.max(0, b.y0 / canvasH)),
        w: round4(Math.min(1, (b.x1 - b.x0) / canvasW)),
        h: round4(Math.min(1, (b.y1 - b.y0) / canvasH)),
        c: w.confidence == null ? null : Math.round(w.confidence) };
    }).filter(Boolean);
    const words = convert(data.words);
    if (words.length >= 3) return words;
    const lines = convert(data.lines); /* 词框太少时退到行框，至少能整行选 */
    return lines.length > words.length ? lines : words;
  }
  /* 懒 OCR 队列计划（整本提前 OCR 没覆盖到的页兜底）：当前页优先，再邻近页；
     已缓存/已失败/越界跳过，只做当前页 ±1。 */
  function ocrQueuePlan(current, total, cached, failed) {
    const skip = new Set([...(cached || []), ...(failed || [])]);
    return [current, current + 1, current - 1]
      .filter((p) => p >= 1 && p <= total && !skip.has(p));
  }
  const needsOcr = (hasText, cached) => !hasText && !cached;
  /* ---------- 整本提前 OCR（纯逻辑） ----------
     导入时就排队整本识别，用的时候只读缓存。先抽样查文字层：
     绝大多数页有文字层的是文字版书，整本跳过；扫描/混合书再逐页查，
     只识别没有文字层且没缓存的页，已缓存页永不重跑（中断续跑靠这个）。 */
  const OCR_TEXT_MIN = 20; /* 与阅读/搜索一致：去空白不足 20 字算扫描页 */
  const hasTextLayer = (text) => String(text || "").replace(/\s/g, "").length >= OCR_TEXT_MIN;
  /* 抽样页：跳过封面/版权页一带，余下均匀取至多 16 页；小书全查不抽样 */
  function ocrSamplePages(total) {
    const n = Math.max(0, total | 0);
    if (n <= 20) return Array.from({ length: n }, (_, i) => i + 1);
    const count = 16, start = 3, out = [];
    for (let i = 0; i < count; i++)
      out.push(Math.min(n, start + Math.floor((i * (n - start)) / count)));
    return [...new Set(out)];
  }
  /* 抽样判定：大书且抽样页 >=80% 有文字层才整本跳过，其余逐页查精确处理 */
  function ocrSampleDecision(total, sampleText, sampleCount) {
    if ((total | 0) <= 20 || !sampleCount) return "full";
    return sampleText / sampleCount >= 0.8 ? "skip" : "full";
  }
  /* 整本计划：missing 只含未缓存的扫描页（续跑只跑这些） */
  function ocrBookPlan(total, cachedPages, textPages) {
    const n = Math.max(0, total | 0);
    const cached = new Set((cachedPages || []).filter((p) => p >= 1 && p <= n));
    const text = new Set((textPages || []).filter((p) => p >= 1 && p <= n && !cached.has(p)));
    const missing = [];
    for (let p = 1; p <= n; p++) if (!cached.has(p) && !text.has(p)) missing.push(p);
    return { total: n, missing, ocrDone: cached.size, textCount: text.size,
      scannedTotal: cached.size + missing.length,
      done: cached.size + text.size };
  }
  /* 真实百分比：已处理页 + 当前页识别分数，未全完不报 100 */
  function ocrBookPercent(total, done, currentFrac) {
    const n = Math.max(0, total | 0);
    if (!n) return 100;
    const d = Math.max(0, Math.min(n, Number(done) || 0));
    if (d >= n) return 100;
    const f = Math.max(0, Math.min(1, Number(currentFrac) || 0));
    return Math.min(99, Math.floor(((d + f) / n) * 100));
  }
  /* 剩余时间只按本轮实测速度估，没跑完一页不瞎报 */
  function ocrEtaSeconds(elapsedMs, doneThisRun, remaining) {
    if (!doneThisRun || !remaining || !(elapsedMs > 0)) return null;
    return Math.round((elapsedMs / doneThisRun) * remaining / 1000);
  }
  const isLargeOcrBook = (total) => (Number(total) || 0) >= 200;
  /* 无封面书的字封面配色：书名哈希取暖色相，同书恒定、不随机 */
  function coverHue(title) {
    let h = 0;
    for (const ch of String(title || "")) h = (h * 31 + ch.codePointAt(0)) % 360;
    return [18, 36, 96, 152, 196, 222, 262, 330][h % 8];
  }
  /* 展示状态归一：关页面后残留的 running/pending 是已中断；
     备份恢复会清 OCR 缓存，done 但缓存对不上时降为未完成可补做 */
  function ocrDisplayState(ocr, cachedCount, total, active) {
    if (active) return ocr && ocr.state === "queued" ? "queued" : "running";
    if (!ocr || !ocr.state) return "unknown";
    if (ocr.state === "running" || ocr.state === "pending" || ocr.state === "checking")
      return "interrupted";
    if (ocr.state === "done" && (ocr.ocrDone || 0) > 0 &&
        (cachedCount || 0) < ocr.ocrDone) return "partial";
    return ocr.state;
  }
  /* 阅读时把当前页提到剩余队列最前，先识别正在看的页 */
  function prioritizeOcrPage(list, page) {
    const out = [...(list || [])];
    const at = out.indexOf(page);
    if (at > 0) { out.splice(at, 1); out.unshift(page); }
    return out;
  }
  /* 书内搜索：pages=[{page,text}]，返回每页首个命中摘要与命中次数 */
  function searchPages(pages, query, cap) {
    const q = String(query || "").trim().toLowerCase();
    if (!q) return [];
    const out = [];
    for (const { page, text } of pages || []) {
      const s = String(text || "");
      const lower = s.toLowerCase();
      let count = 0, at = -1, from = 0;
      for (;;) {
        const hit = lower.indexOf(q, from);
        if (hit < 0) break;
        if (at < 0) at = hit;
        count++; from = hit + q.length;
      }
      if (!count) continue;
      const start = Math.max(0, at - 28), end = Math.min(s.length, at + q.length + 42);
      out.push({ page, count,
        snippet: (start > 0 ? "…" : "") + s.slice(start, end).replace(/\s+/g, " ") +
          (end < s.length ? "…" : "") });
      if (out.length >= (cap || 200)) break;
    }
    return out;
  }
  /* 搜索命中在 OCR 词框上的矩形：词框拼起来找查询串（中文常一字一框），
     返回覆盖命中的词框矩形，用于跳页后闪烁定位 */
  function matchWordRects(words, query) {
    const q = String(query || "").replace(/\s+/g, "").toLowerCase();
    if (!q || !words || !words.length) return [];
    let joined = "";
    const spans = words.map((w) => {
      const text = String(w.t || "").replace(/\s+/g, "").toLowerCase();
      const span = { start: joined.length, end: joined.length + text.length, word: w };
      joined += text;
      return span;
    });
    const at = joined.indexOf(q);
    if (at < 0) return [];
    return spans.filter((sp) => sp.end > at && sp.start < at + q.length)
      .map((sp) => ({ x: sp.word.x, y: sp.word.y, w: sp.word.w, h: sp.word.h }));
  }

  /* ---------- 滑词选择（纯逻辑） ----------
     选词单位统一为相对页分数的词/字框：中文逐字、英文逐词、标点单独成框。
     文字层与 OCR 词框都先拆成这种单位，滑动时吸附到最近的单位，
     不再依赖浏览器原生选区（iOS 长按会把整页选上）。 */
  function splitTextUnits(text) {
    const s = String(text || "");
    const units = [];
    const re = /[A-Za-z0-9]+(?:['’.-][A-Za-z0-9]+)*|[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]|\S/g;
    let m;
    while ((m = re.exec(s))) units.push({ text: m[0], start: m.index, end: m.index + m[0].length });
    return units;
  }
  /* 词框按行排序：纵向重叠过半算同一行，行内按 x 排，赋 line/index */
  function orderWords(words) {
    const list = (words || []).filter((w) => w && w.w > 0 && w.h > 0 && String(w.t || "").trim())
      .map((w) => ({ ...w }))
      .sort((a, b) => (a.y + a.h / 2) - (b.y + b.h / 2) || a.x - b.x);
    const lines = [];
    for (const w of list) {
      const cy = w.y + w.h / 2;
      let line = null, best = Infinity;
      for (const l of lines) {
        const overlap = Math.min(l.y2, w.y + w.h) - Math.max(l.y1, w.y);
        const dist = Math.abs(l.cy - cy);
        if ((overlap > Math.min(w.h, l.y2 - l.y1) * 0.45 || dist < Math.max(w.h, l.y2 - l.y1) * 0.6) && dist < best) {
          line = l; best = dist;
        }
      }
      if (!line) { line = { y1: w.y, y2: w.y + w.h, cy, items: [] }; lines.push(line); }
      line.items.push(w);
      line.y1 = Math.min(line.y1, w.y); line.y2 = Math.max(line.y2, w.y + w.h);
      line.cy = (line.y1 + line.y2) / 2;
    }
    lines.sort((a, b) => a.cy - b.cy);
    const out = [];
    lines.forEach((l, li) => {
      l.items.sort((a, b) => a.x - b.x);
      for (const w of l.items) { w.line = li; w.index = out.length; out.push(w); }
    });
    return out;
  }
  /* 点吸附到词：先取包含点的最小框，否则取容差内最近的框，太远返回 -1
     （滑动到页边空白时保持原选区，不乱跳） */
  function hitWordIndex(words, fx, fy, tol) {
    if (!words || !words.length) return -1;
    let containing = -1, containingArea = Infinity;
    let nearest = -1, nearestDist = Infinity;
    words.forEach((w, i) => {
      if (fx >= w.x && fx <= w.x + w.w && fy >= w.y && fy <= w.y + w.h) {
        const area = w.w * w.h;
        if (area < containingArea) { containing = i; containingArea = area; }
      }
      const dx = fx < w.x ? w.x - fx : fx > w.x + w.w ? fx - (w.x + w.w) : 0;
      const dy = fy < w.y ? w.y - fy : fy > w.y + w.h ? fy - (w.y + w.h) : 0;
      const dist = Math.hypot(dx, dy * 1.3); /* 纵向距离权重高，避免串行 */
      if (dist < nearestDist) { nearestDist = dist; nearest = i; }
    });
    if (containing >= 0) return containing;
    return nearestDist <= (tol == null ? 0.04 : tol) ? nearest : -1;
  }
  const clampIndex = (words, i) => Math.max(0, Math.min((words || []).length - 1, i | 0));
  /* anchor/focus（可跨页）归一化为 start<=end */
  function normalizeSelection(anchor, focus) {
    if (!anchor || !focus) return null;
    const cmp = (anchor.page - focus.page) || (anchor.index - focus.index);
    return cmp <= 0 ? { start: { ...anchor }, end: { ...focus } }
      : { start: { ...focus }, end: { ...anchor } };
  }
  function selectionUnits(words, start, end) {
    if (!words || !words.length) return [];
    const a = clampIndex(words, Math.min(start, end));
    const b = clampIndex(words, Math.max(start, end));
    return words.slice(a, b + 1);
  }
  /* 引文拼装：换行保留，英文词间补空格，中文逐字直接连 */
  function joinUnits(units) {
    let out = "", prev = null;
    for (const u of units || []) {
      const text = String(u.t || "");
      if (!text) continue;
      if (prev) {
        if (u.line != null && prev.line != null && u.line !== prev.line) out += "\n";
        else if (/[A-Za-z0-9]$/.test(prev.t) && /^[A-Za-z0-9]/.test(text)) out += " ";
        else if (/[,.;:!?]$/.test(prev.t) && /^[A-Za-z0-9]/.test(text)) out += " ";
      }
      out += text;
      prev = u;
    }
    return out.trim();
  }
  const selectionQuote = (words, start, end) => joinUnits(selectionUnits(words, start, end));
  /* 选区高亮矩形：同行相邻单位并成一条，栏间大间隙断开不糊成一片 */
  function selectionRects(words, start, end) {
    const units = selectionUnits(words, start, end);
    const rects = [];
    let curRect = null, prev = null;
    for (const u of units) {
      const gap = prev ? u.x - (prev.x + prev.w) : 0;
      if (!curRect || (prev && u.line !== prev.line) || gap > 0.035) {
        curRect = { x: u.x, y: u.y, w: u.w, h: u.h };
        rects.push(curRect);
      } else {
        const x2 = Math.max(curRect.x + curRect.w, u.x + u.w);
        const y2 = Math.max(curRect.y + curRect.h, u.y + u.h);
        curRect.x = Math.min(curRect.x, u.x); curRect.y = Math.min(curRect.y, u.y);
        curRect.w = x2 - curRect.x; curRect.h = y2 - curRect.y;
      }
      prev = u;
    }
    return rects;
  }
  /* 手柄微调：拖到哪吸附到哪个词，起点不越过终点、终点不越过起点 */
  function adjustHandle(words, sel, handle, fx, fy) {
    if (!sel) return null;
    const hit = hitWordIndex(words, fx, fy);
    if (hit < 0) return { start: sel.start, end: sel.end };
    if (handle === "start") return { start: Math.min(hit, sel.end), end: sel.end };
    return { start: sel.start, end: Math.max(hit, sel.start) };
  }
  /* 长按进滑词（触摸/笔：按住不动），鼠标拖动直接进滑词 */
  function shouldActivateSlideSelect(g) {
    if (!g || g.hasWords === false) return false;
    if (g.pointerType === "mouse" || g.pointerType === "pen") return (g.moved || 0) >= 4;
    return (g.dt || 0) >= 380 && (g.moved || 0) <= 12;
  }
  /* 批注条放置：优先放选区上方，放不下放下方，横向钳在视口内不遮选区 */
  function placeSelectionTools(box, viewport, size) {
    const gap = 10, margin = 8;
    const w = Math.min(size.w || 320, Math.max(0, viewport.w - margin * 2));
    const h = size.h || 48;
    const left = Math.max(margin, Math.min(viewport.w - w - margin,
      (box.left + box.right) / 2 - w / 2));
    if (box.top - gap - h >= margin)
      return { left, top: box.top - gap - h, placement: "above" };
    if (box.bottom + gap + h <= viewport.h - margin)
      return { left, top: box.bottom + gap, placement: "below" };
    /* 选区占满屏：贴视口底部，保证按钮够得着 */
    return { left, top: Math.max(margin, viewport.h - h - margin), placement: "overlay" };
  }
  /* ---------- 导入进度（纯逻辑） ----------
     每本按 读取→解析→整理→存入 四阶段推进，多本按大小加权，
     几百 MB 的文件也有真实百分比，不无声卡住。 */
  const IMPORT_STAGES = { reading: [0, 0.35], parsing: [0.35, 0.7],
    cover: [0.7, 0.85], saving: [0.85, 1], done: [1, 1] };
  function importStageFraction(stage, frac) {
    const range = IMPORT_STAGES[stage] || [0, 0];
    const f = Math.max(0, Math.min(1, Number(frac) || 0));
    return range[0] + (range[1] - range[0]) * f;
  }
  function importProgress(files, index, stage, frac) {
    const sizes = (files || []).map((f) => Math.max(0, (f && f.size) || 0));
    const weights = sizes.map((n) => n + 262144); /* 小文件也占一点权重 */
    const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
    const i = Math.max(0, Math.min(sizes.length - 1, index | 0));
    const doneWeight = weights.slice(0, i).reduce((a, b) => a + b, 0);
    const current = (weights[i] || 0) * importStageFraction(stage, frac);
    let percent = Math.round(((doneWeight + current) / totalWeight) * 100);
    if (!(stage === "done" && i >= sizes.length - 1)) percent = Math.min(99, percent);
    return { percent: Math.max(0, Math.min(100, percent)), stage: stage || "reading",
      index: i, totalFiles: sizes.length, fileSize: sizes[i] || 0,
      totalSize: sizes.reduce((a, b) => a + b, 0) };
  }
  const isLargeImport = (size) => (Number(size) || 0) >= 100 * 1024 * 1024;
  const COLORS = {
    yellow: { label: "黄", css: "rgba(255,214,64,.38)", solid: "#e8a100", rgb: [1, 0.84, 0.25] },
    green: { label: "绿", css: "rgba(105,240,174,.34)", solid: "#0da35e", rgb: [0.41, 0.94, 0.68] },
    pink: { label: "粉", css: "rgba(255,138,188,.34)", solid: "#e5498a", rgb: [1, 0.54, 0.74] },
    blue: { label: "蓝", css: "rgba(110,190,255,.34)", solid: "#1f8ae0", rgb: [0.43, 0.75, 1] },
  };
  return { pickTitle, progressInfo, isFinished, pickContinueBook, normalizeBookmarks, toggleBookmark, normalizeReaderSettings, brightnessOverlay, fitScale, scaleToPercent, sliderPreview, chapterTicks, snapZoom, readDateKey, normalizeReadStats, addReadSeconds, todayReadSec, readDurationParts, bookStatus, normalizeShelfFilter, normalizeShelfView, shelfFilterCounts, filterBooksByStatus, groupBooksByPublisher, readingStats, rectsToFractions, mergeRects, fractionToPdfRect, pointInRects, hitAnnotation, filterAnnotations, parseTags, annoTags, collectTags, dedupeAnnotations, sortAnnotations, normalizeHlColor, annotationsToMarkdown, annotationsToText, annotationsToMindmap, sortBooks, currentOutlineIndex, inferOutlineDepth, buildOutlineTree, visibleOutlineRows, defaultOutlineExpanded, ensureOutlineExpanded, quotaCheck, textItemsToText, fmtSize, clampScale, classifySwipe, classifyVerticalSwipe, tapZone, pinchScale, isLongPress, decideGesture, countAnnotations, noteSummary, bookDetailInfo, needsMetaExtraction, isValidIsbn13, isValidIsbn10, extractIsbn, extractPublisher, extractBookMeta, normalizeOcrText, extractIsbnOcr, extractPublisherOcr, extractBookMetaOcr, ocrWordsFromData, ocrQueuePlan, needsOcr, hasTextLayer, ocrSamplePages, ocrSampleDecision, ocrBookPlan, ocrBookPercent, ocrEtaSeconds, isLargeOcrBook, ocrDisplayState, prioritizeOcrPage, coverHue, searchPages, matchWordRects, splitTextUnits, orderWords, hitWordIndex, normalizeSelection, selectionUnits, joinUnits, selectionQuote, selectionRects, adjustHandle, shouldActivateSlideSelect, placeSelectionTools, importStageFraction, importProgress, isLargeImport, COLORS };
})();
if (typeof module !== "undefined" && module.exports) module.exports = LibraryCore;

/* ---------- 浏览器端 ---------- */
const LB = typeof document !== "undefined" ? (() => {
  const $ = (s) => document.querySelector(s);
  const C = LibraryCore;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmtSize = C.fmtSize;
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const t = (k, ...a) => (window.LiveBookI18N ? window.LiveBookI18N.t(k, ...a) : k);
  const ic = (n) => (window.LiveBookIcons ? window.LiveBookIcons.icon(n) : "");

  const askConfirm = (msg, opts) => window.LiveBookDialog.confirm(msg, opts);
  const askPrompt = (label, value) => window.LiveBookDialog.prompt(label, value);
  const showAlert = (msg) => window.LiveBookDialog.alert(msg);
  const showToastMsg = (msg) => window.LiveBookDialog.toast(msg);
  const locale = () => (window.LiveBookI18N ? window.LiveBookI18N.locale() : "zh-CN");
  const fmtDate = (v) => v ? new Date(v).toLocaleDateString(locale()) : "—";
  const fmtDateTime = (v) => v ? new Date(v).toLocaleString(locale(),
    { year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";
  /* pickTitle 的中文兜底是存量哨兵值，显示时按当前语言呈现 */
  const displayTitle = (b) => {
    const title = C.pickTitle(b.title, b.fileName).replace(/\.pdf$/i, "");
    return title === "未命名书籍" ? t("untitledBook") : title;
  };

  /* ---------- IndexedDB ---------- */
  let dbp = null;
  function db() {
    if (!dbp) dbp = new Promise((res, rej) => {
      /* v2 新增 ocrPages（扫描页 OCR 缓存，派生数据可再生）；
         旧 store 原样保留，升级兼容已有书籍/笔记/批注 */
      const req = indexedDB.open("livebook-library", 2);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains("books")) d.createObjectStore("books", { keyPath: "id" });
        if (!d.objectStoreNames.contains("files")) d.createObjectStore("files", { keyPath: "id" });
        if (!d.objectStoreNames.contains("notes")) d.createObjectStore("notes", { keyPath: "bookId" });
        if (!d.objectStoreNames.contains("annotations")) {
          const a = d.createObjectStore("annotations", { keyPath: "id" });
          a.createIndex("bookId", "bookId");
        }
        if (!d.objectStoreNames.contains("ocrPages")) {
          const o = d.createObjectStore("ocrPages", { keyPath: "id" });
          o.createIndex("bookId", "bookId");
        }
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
  async function annotationsOf(bookId) {
    const d = await db();
    return new Promise((res, rej) => {
      const req = d.transaction("annotations").objectStore("annotations").index("bookId").getAll(bookId);
      req.onsuccess = () => res(req.result.sort((a, b) => a.page - b.page || a.createdAt - b.createdAt));
      req.onerror = () => rej(req.error);
    });
  }

  /* OCR 缓存：id=bookId:page，存全文与词框（相对页分数） */
  const ocrCacheId = (bookId, page) => bookId + ":" + page;
  const getOcrCache = (bookId, page) =>
    get("ocrPages", ocrCacheId(bookId, page)).catch(() => null);
  async function ocrCachePages(bookId) {
    try {
      const d = await db();
      return await new Promise((res, rej) => {
        const req = d.transaction("ocrPages").objectStore("ocrPages").index("bookId").getAll(bookId);
        req.onsuccess = () => res(req.result);
        req.onerror = () => rej(req.error);
      });
    } catch (_) { return []; }
  }
  async function deleteOcrCache(bookId) {
    for (const r of await ocrCachePages(bookId)) await del("ocrPages", r.id).catch(() => {});
  }
  async function ocrCacheCount(bookId) {
    try {
      const d = await db();
      return await new Promise((res, rej) => {
        const req = d.transaction("ocrPages").objectStore("ocrPages").index("bookId").count(bookId);
        req.onsuccess = () => res(req.result || 0);
        req.onerror = () => rej(req.error);
      });
    } catch (_) { return 0; }
  }

  /* ---------- 整本提前 OCR 队列 ----------
     导入后自动排队，老书手动补做走同一条队列。全站串行一本一本、一页一页，
     不卡页面；进度面板可关掉后台继续，书架卡/阅读卡同步状态；
     状态落 book.ocr（兼容旧书目，无此字段即未做），结果落现有 ocrPages，
     取消/关页面后已缓存页不重跑，续跑只跑未识别页。 */
  const preOcrJobs = new Map(); /* bookId -> job（排队中或运行中） */
  const preOcrQueue = [];
  let preOcrActiveJob = null, preOcrLastJob = null;
  let ocrPanelDismissed = false, ocrPanelHideTimer = null;
  const sleep0 = () => new Promise((res) => setTimeout(res, 0));

  function ocrJobPercent(job) {
    return C.ocrBookPercent(job.total, job.done,
      job.phase === "running" ? (job.currentPct || 0) / 100 : 0);
  }
  function ocrEtaText(job) {
    if (!job.runStartedAt || !job.remaining || !job.remaining.length) return "";
    const sec = C.ocrEtaSeconds(Date.now() - job.runStartedAt,
      job.runDonePages, job.remaining.length);
    if (sec == null) return "";
    return sec < 60 ? t("preOcrEtaLess") : t("preOcrEta", Math.ceil(sec / 60));
  }
  /* 状态文案：job 与书目记录共用一套字段（ocrDone/total/done） */
  function ocrStatusText(state, info) {
    const a = info.ocrDone || 0, b = info.total || 0;
    switch (state) {
      case "queued": return t("preOcrQueued", a, b);
      case "checking": return t("preOcrChecking", info.checkingPage || 0, b);
      case "preparing": return t("preOcrPreparing", info.currentPct || 0);
      case "cancelling": return t("preOcrCancelling");
      case "running": return t("preOcrRunning", info.currentPage || 0,
        info.done || 0, b, info.percent || 0);
      case "done": return t("preOcrDone", a, b);
      case "skipped": return t("preOcrSkipped");
      case "cancelled": return t("preOcrCancelled", a, b);
      case "interrupted": return t("preOcrInterrupted", a, b);
      case "partial": return t("preOcrPartial", a, b);
      case "error": return t("preOcrError", info.error || "", a, b);
      default: return t("preOcrUnknown", a, b);
    }
  }
  function ocrJobState(job) {
    if (job.finalState) return job.finalState;
    if (job.state === "queued") return "queued";
    if (job.cancelled) return "cancelling";
    return job.phase || "running";
  }
  /* 书架卡/阅读卡的 OCR 行：状态 + 进度条 + 入口按钮（完成/跳过不占位） */
  function ocrRowHtml(book, cachedCount) {
    const job = preOcrJobs.get(book.id);
    const total = book.pages || (book.ocr && book.ocr.total) || 0;
    const state = job ? ocrJobState(job)
      : C.ocrDisplayState(book.ocr, cachedCount, total, false);
    const info = job ? { ...job, percent: ocrJobPercent(job) }
      : { ocrDone: cachedCount || 0, total, done: (book.ocr && book.ocr.done) || 0,
          error: book.ocr && book.ocr.error };
    const hidden = !job && (state === "done" || state === "skipped");
    const pct = job ? info.percent
      : C.ocrBookPercent(total, Math.max(info.done, info.ocrDone), 0);
    /* 只显示进度状态，不给手动按钮：导入后与打开站点时自动后台续跑 */
    return `<span class="book-ocr-row" data-ocr-row="${book.id}"${hidden ? " hidden" : ""}>
      <span class="book-ocr-status" data-ocr-status>${esc(ocrStatusText(state, info))}</span>
      <span class="book-ocr-track" aria-hidden="true"><span data-ocr-fill style="width:${pct}%"></span></span>
    </span>`;
  }
  function updateOcrRowEl(row, job) {
    if (!row || !job) return;
    row.hidden = false;
    const state = ocrJobState(job);
    const pct = ocrJobPercent(job);
    const status = row.querySelector("[data-ocr-status]");
    if (status) status.textContent = ocrStatusText(state, { ...job, percent: pct });
    const fill = row.querySelector("[data-ocr-fill]");
    if (fill) fill.style.width = pct + "%";
  }
  function renderOcrPanel() {
    const panel = $("#ocr-job-panel");
    if (!panel) return;
    const job = preOcrActiveJob || preOcrQueue[0] || preOcrLastJob;
    if (!job || ocrPanelDismissed) { panel.hidden = true; return; }
    clearTimeout(ocrPanelHideTimer);
    panel.hidden = false;
    panel.classList.toggle("is-error", job.finalState === "error" || job.finalState === "partial");
    panel.classList.toggle("is-done", job.finalState === "done" || job.finalState === "skipped");
    $("#ocr-job-name").textContent = job.title || "";
    const pct = ocrJobPercent(job);
    $("#ocr-job-meta").textContent = (job.ocrDone || 0) + "/" + job.total + " · " + pct + "%";
    $("#ocr-job-fill").style.width = pct + "%";
    $("#ocr-job-bar-wrap").setAttribute("aria-valuenow", pct);
    const eta = job.finalState ? "" : ocrEtaText(job);
    const queued = preOcrQueue.length;
    $("#ocr-job-stage").textContent = ocrStatusText(ocrJobState(job), { ...job, percent: pct }) +
      (eta ? " · " + eta : "") +
      (queued && job === preOcrActiveJob ? " · " + t("preOcrQueuedBooks", queued) : "");
    $("#ocr-job-hint").textContent = C.isLargeOcrBook(job.total) && !job.finalState
      ? t("preOcrLargeHint", job.total) : t("preOcrHint");
    $("#ocr-job-cancel").hidden = !!job.finalState;
    $("#ocr-job-background").hidden = !!job.finalState;
  }
  function updateOcrUi(job) {
    renderOcrPanel();
    updateOcrRowEl(document.querySelector(`[data-ocr-row="${job.bookId}"]`), job);
    if (detail && detail.book.id === job.bookId)
      updateOcrRowEl($("#book-detail-card").querySelector("[data-detail-ocr-box]"), job);
    if (cur && cur.book.id === job.bookId && !job.finalState)
      setOcrProgress(t("preOcrShelf", ocrJobPercent(job), job.done, job.total));
  }
  async function persistOcrState(job, state) {
    const book = await get("books", job.bookId).catch(() => null);
    if (!book) { job.bookGone = true; job.cancelled = true; return null; }
    book.ocr = { state, total: job.total, done: job.done, ocrDone: job.ocrDone,
      textPages: job.textCount, currentPage: job.currentPage || 0,
      error: job.error || "", updatedAt: Date.now() };
    await put("books", book).catch(() => {});
    if (detail && detail.book.id === job.bookId) detail.book.ocr = book.ocr;
    job.title = displayTitle(book);
    return book;
  }
  function enqueuePreOcr(book, opts = {}) {
    if (!book || !book.id) return null;
    let job = preOcrJobs.get(book.id);
    if (!job) {
      const prev = book.ocr || {};
      job = { bookId: book.id, title: displayTitle(book),
        total: book.pages || prev.total || 0, state: "queued", phase: "checking",
        done: prev.done || 0, ocrDone: prev.ocrDone || 0, textCount: prev.textPages || 0,
        currentPage: 0, currentPct: 0, checkingPage: 0, remaining: [], failed: [],
        cancelled: false, finalState: "", error: "", runDonePages: 0,
        runStartedAt: 0, priorityPage: 0, bookGone: false };
      preOcrJobs.set(book.id, job);
      preOcrQueue.push(job);
      persistOcrState(job, "pending").catch(() => {});
    }
    if (opts.showPanel) ocrPanelDismissed = false;
    updateOcrUi(job);
    processPreOcrQueue();
    return job;
  }
  function cancelPreOcr(bookId) {
    const job = preOcrJobs.get(bookId);
    if (!job) return;
    job.cancelled = true;
    if (job.state === "queued") {
      const at = preOcrQueue.indexOf(job);
      if (at >= 0) preOcrQueue.splice(at, 1);
      preOcrJobs.delete(bookId);
      job.finalState = "cancelled";
      preOcrLastJob = job;
      persistOcrState(job, "cancelled").then(() => {
        updateOcrUi(job); renderLibrary().catch(() => {});
        if (detail && detail.book.id === bookId) refreshBookDetail().catch(() => {});
      });
    } else updateOcrUi(job);
  }
  async function processPreOcrQueue() {
    if (preOcrActiveJob) return;
    const job = preOcrQueue.shift();
    if (!job) return;
    preOcrActiveJob = job;
    job.state = "running";
    updateOcrUi(job);
    try { await runPreOcrJob(job); }
    catch (e) {
      job.finalState = "error"; job.error = e.message || String(e);
      await persistOcrState(job, "error").catch(() => {});
    }
    preOcrActiveJob = null;
    preOcrJobs.delete(job.bookId);
    preOcrLastJob = job;
    updateOcrUi(job);
    if (cur && cur.book.id === job.bookId) setOcrProgress("");
    if (ocrPanelDismissed && !job.bookGone && job.finalState)
      showToastMsg(ocrStatusText(job.finalState, job));
    renderLibrary().catch(() => {});
    if (detail && detail.book.id === job.bookId) refreshBookDetail().catch(() => {});
    if (!preOcrQueue.length) {
      clearTimeout(ocrPanelHideTimer);
      ocrPanelHideTimer = setTimeout(() => {
        preOcrLastJob = null; renderOcrPanel();
      }, 6000);
    }
    processPreOcrQueue();
  }
  async function pageHasText(doc, pageNum, bookId) {
    try {
      const page = await doc.getPage(pageNum);
      const text = C.textItemsToText((await page.getTextContent()).items);
      const has = C.hasTextLayer(text);
      if (cur && cur.book.id === bookId) cur.textPages.set(pageNum, has);
      return has;
    } catch (_) { return false; }
  }
  /* 整本识别完顺手用缓存补 ISBN/出版社，不再单独跑一遍 */
  async function fillMetaFromOcrCache(bookId) {
    const book = await get("books", bookId).catch(() => null);
    if (!book || (book.isbn && book.publisher)) return;
    const records = (await ocrCachePages(bookId))
      .filter((r) => r.page <= 8).sort((a, b) => a.page - b.page);
    if (!records.length) return;
    const parsed = C.extractBookMetaOcr(records.map((r) => r.text || "").join("\n"));
    let changed = false;
    if (!book.isbn && parsed.isbn) { book.isbn = parsed.isbn; changed = true; }
    if (!book.publisher && parsed.publisher) { book.publisher = parsed.publisher; changed = true; }
    if (changed) await put("books", book).catch(() => {});
  }
  async function runPreOcrJob(job) {
    const book = await get("books", job.bookId).catch(() => null);
    const fileRec = await get("files", job.bookId).catch(() => null);
    if (!book || !fileRec) throw new Error(t("pdfMissing"));
    job.title = displayTitle(book);
    const lib = await pdfjs();
    const doc = await lib.getDocument({ data: await fileRec.blob.arrayBuffer() }).promise;
    try {
      job.total = doc.numPages;
      const cached = new Set((await ocrCachePages(job.bookId)).map((r) => r.page));
      job.ocrDone = Math.min(job.total, cached.size);
      /* 续跑基线：已处理页数不倒退；缓存对不上（备份恢复清过）则以缓存为准 */
      const prev = book.ocr || {};
      job.done = (prev.ocrDone || 0) > job.ocrDone
        ? job.ocrDone : Math.max(job.ocrDone, Math.min(job.total, prev.done || 0));
      job.phase = "checking";
      updateOcrUi(job);
      /* 抽样判定文字版：绝大多数页有文字层就整本跳过，不逐页查大书 */
      const sample = C.ocrSamplePages(job.total);
      let sampleText = 0;
      for (let i = 0; i < sample.length; i++) {
        if (job.cancelled) break;
        job.checkingPage = sample[i];
        if (await pageHasText(doc, sample[i], job.bookId)) sampleText++;
        if (i % 4 === 3) { updateOcrUi(job); await sleep0(); }
      }
      if (!job.cancelled &&
          C.ocrSampleDecision(job.total, sampleText, sample.length) === "skip") {
        job.textCount = job.total - job.ocrDone;
        job.done = job.total;
        job.finalState = "skipped";
        await persistOcrState(job, "skipped");
        return;
      }
      /* 逐页查文字层，只把未缓存的扫描页排进识别队列 */
      const textPages = [];
      for (let p = 1; p <= job.total; p++) {
        if (job.cancelled) break;
        job.checkingPage = p;
        if (cached.has(p)) continue;
        if (await pageHasText(doc, p, job.bookId)) textPages.push(p);
        job.textCount = textPages.length;
        job.done = Math.max(job.done, job.ocrDone + job.textCount);
        if (p % 8 === 0) { updateOcrUi(job); await sleep0(); }
        if (p % 50 === 0) await persistOcrState(job, "running");
      }
      const plan = C.ocrBookPlan(job.total, [...cached], textPages);
      job.textCount = plan.textCount;
      job.ocrDone = plan.ocrDone;
      job.done = Math.max(job.done, plan.done);
      job.remaining = job.priorityPage
        ? C.prioritizeOcrPage(plan.missing, job.priorityPage) : [...plan.missing];
      if (job.cancelled) {
        job.finalState = "cancelled";
        await persistOcrState(job, "cancelled");
        return;
      }
      if (!job.remaining.length) {
        job.done = job.total;
        job.finalState = plan.scannedTotal ? "done" : "skipped";
        await persistOcrState(job, job.finalState);
        if (job.finalState === "done") await fillMetaFromOcrCache(job.bookId);
        return;
      }
      await persistOcrState(job, "running");
      job.runStartedAt = Date.now();
      while (job.remaining.length) {
        if (job.cancelled) break;
        const pageNum = job.remaining.shift();
        job.currentPage = pageNum;
        job.currentPct = 0;
        job.phase = "running";
        updateOcrUi(job);
        try {
          const record = await runOcrPage(doc, job.bookId, pageNum, (m) => {
            if (m.status === "recognizing text") {
              job.phase = "running";
              job.currentPct = Math.round((m.progress || 0) * 100);
            } else if (m.progress != null) {
              job.phase = "preparing";
              job.currentPct = Math.round(m.progress * 100);
            }
            updateOcrUi(job);
          });
          job.ocrDone++;
          job.runDonePages++;
          job.done = Math.min(job.total, job.ocrDone + job.textCount);
          job.currentPct = 0;
          const wrap = document.querySelector(
            `#pdf-stage .page-wrap[data-page="${pageNum}"]`);
          if (wrap && cur && cur.book.id === job.bookId) {
            renderOcrLayer(wrap, record);
            if (pageNum === cur.page) updateScanHint();
          }
          await persistOcrState(job, "running");
        } catch (e) {
          job.failed.push(pageNum);
          if (e.message === t("ocrLoadFailed")) throw e; /* 引擎起不来，整本停下报错 */
        }
        updateOcrUi(job);
        await sleep0(); /* 页间让出主线程，串行不卡页面 */
      }
      job.currentPage = 0;
      if (job.cancelled) job.finalState = "cancelled";
      else if (job.failed.length) {
        job.finalState = "partial";
        job.error = job.failed.length + "";
      } else {
        job.done = job.total;
        job.finalState = "done";
      }
      await persistOcrState(job, job.finalState);
      if (job.finalState === "done") await fillMetaFromOcrCache(job.bookId);
    } finally {
      await doc.destroy().catch(() => {});
      if (job.bookGone) await deleteOcrCache(job.bookId).catch(() => {});
    }
  }

  /* ---------- CDN 库懒加载 ---------- */
  const scriptCache = {};
  function loadScript(src, globalName, errMsg) {
    if (!scriptCache[src]) scriptCache[src] = new Promise((res, rej) => {
      if (window[globalName]) return res(window[globalName]);
      const s = document.createElement("script");
      s.src = src;
      s.onload = () => res(window[globalName]);
      s.onerror = () => { delete scriptCache[src]; s.remove(); rej(new Error(errMsg)); };
      document.head.appendChild(s);
    });
    return scriptCache[src];
  }
  async function pdfjs() {
    const lib = await loadScript(
      "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js",
      "pdfjsLib", t("pdfjsLoadFailed"));
    lib.GlobalWorkerOptions.workerSrc =
      "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
    return lib;
  }
  const tesseractLib = () => loadScript(
    "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js",
    "Tesseract", t("ocrLoadFailed"));
  const pdfLib = () => loadScript(
    "https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js",
    "PDFLib", t("pdfLibLoadFailed"));

  /* ---------- 书架 ---------- */
  /* ISBN/出版社提取：先 PDF 元数据，再扫前 5 页文字层（版权页通常在内）。
     扫描版无文字层提取不到就留空，界面显示「未识别」，不编造。 */
  async function extractMetaFromDoc(doc, metaInfo) {
    const lines = [];
    if (metaInfo) for (const [k, v] of Object.entries(metaInfo))
      if (typeof v === "string" && v.trim()) lines.push(k + ": " + v.trim());
    const scanPages = Math.min(5, doc.numPages);
    for (let p = 1; p <= scanPages; p++) {
      try {
        const page = await doc.getPage(p);
        lines.push(C.textItemsToText((await page.getTextContent()).items));
      } catch (_) { /* 单页读不到跳过，其余页继续 */ }
    }
    return C.extractBookMeta(lines.join("\n"));
  }
  /* 导入进度面板：文件名/大小/阶段/百分比，大文件不无声卡住 */
  let importing = false, importHideTimer = null;
  function setImportProgress(state) {
    const panel = $("#import-progress");
    if (!panel) return;
    clearTimeout(importHideTimer);
    panel.hidden = false;
    panel.classList.toggle("is-error", !!state.error);
    panel.classList.toggle("is-done", !!state.done);
    $("#import-progress-name").textContent = state.name || "";
    $("#import-progress-meta").textContent = state.meta || "";
    $("#import-progress-stage").textContent = state.stageText || "";
    $("#import-progress-fill").style.width = (state.percent || 0) + "%";
    $("#import-progress-bar-wrap").setAttribute("aria-valuenow", state.percent || 0);
    $("#import-progress-close").hidden = !(state.error || state.done);
    const btn = $("#import-btn");
    if (btn) btn.disabled = importing;
  }
  function hideImportProgress(delay) {
    clearTimeout(importHideTimer);
    importHideTimer = setTimeout(() => {
      const panel = $("#import-progress");
      if (panel) panel.hidden = true;
    }, delay || 0);
  }
  const nextFrame = () => new Promise((res) => requestAnimationFrame(() => setTimeout(res, 0)));
  /* 分块读取并报真实字节进度；不支持 stream 时退回 arrayBuffer */
  async function readFileWithProgress(file, onProgress) {
    if (!file.stream) { const buf = await file.arrayBuffer(); onProgress(1); return buf; }
    const reader = file.stream().getReader();
    const chunks = [];
    let loaded = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      loaded += value.byteLength;
      onProgress(file.size ? loaded / file.size : 1);
    }
    const buf = new Uint8Array(loaded);
    let at = 0;
    for (const chunk of chunks) { buf.set(chunk, at); at += chunk.byteLength; }
    return buf.buffer;
  }
  async function importFiles(files) {
    if (importing) return;
    const list = [...files].filter((f) => /\.pdf$/i.test(f.name) || f.type === "application/pdf");
    if (!list.length) { showToastMsg(t("choosePdf")); return; }
    /* 导入前配额预估：明显装不下先问，不等写一半才失败 */
    try {
      const est = await navigator.storage.estimate();
      const total = list.reduce((n, f) => n + f.size, 0);
      const check = C.quotaCheck(est.usage, est.quota, total);
      if (!check.ok && !(await askConfirm(t("quotaWarnImport", fmtSize(total), fmtSize(check.free))))) return;
    } catch (_) { /* 估算不可用就照常导入，失败时再报 */ }
    importing = true;
    const totalSize = list.reduce((n, f) => n + f.size, 0);
    const largeHint = C.isLargeImport(totalSize) ? " " + t("importLargeHint") : "";
    const report = (index, stage, frac, stageText) => {
      const prog = C.importProgress(list, index, stage, frac);
      setImportProgress({ name: list[index] ? list[index].name : "",
        meta: t("importProgressMeta", index + 1, list.length, fmtSize(prog.fileSize)) +
          " · " + prog.percent + "%",
        percent: prog.percent, stageText: stageText + largeHint });
    };
    report(0, "reading", 0, t("importStageReading", 0));
    await nextFrame(); /* 先让进度面板画出来，再开始重活 */
    let lib;
    try { lib = await pdfjs(); } catch (e) {
      importing = false;
      setImportProgress({ name: list[0].name, meta: fmtSize(totalSize), percent: 0,
        error: true, stageText: t("importStageFailed") + "：" + e.message });
      showAlert(t("importPdfFailed", e.message));
      return;
    }
    const failed = [];
    const imported = [];
    for (let index = 0; index < list.length; index++) {
      const file = list[index];
      try {
        report(index, "reading", 0, t("importStageReading", 0));
        let lastReadPct = -1;
        const buf = await readFileWithProgress(file, (frac) => {
          const pct = Math.round(frac * 100);
          if (pct !== lastReadPct) {
            lastReadPct = pct;
            report(index, "reading", frac, t("importStageReading", pct));
          }
        });
        report(index, "parsing", 0, t("importStageParsing"));
        await nextFrame();
        const task = lib.getDocument({ data: buf.slice(0) });
        if (task.onProgress) task.onProgress = ({ loaded, total }) => {
          if (total) report(index, "parsing", loaded / total, t("importStageParsing"));
        };
        const doc = await task.promise;
        try {
          report(index, "cover", 0, t("importStageCover"));
          await nextFrame();
          let metaTitle = "", metaInfo = null;
          try { const meta = await doc.getMetadata(); metaInfo = meta.info || null; metaTitle = (metaInfo && metaInfo.Title) || ""; } catch (_) { /* 无元数据 */ }
          let cover = "";
          try {
            const page = await doc.getPage(1);
            const vp = page.getViewport({ scale: 0.6 });
            const c = document.createElement("canvas");
            c.width = vp.width; c.height = vp.height;
            await page.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise;
            cover = c.toDataURL("image/jpeg", 0.78);
          } catch (_) { /* 封面失败不阻断导入 */ }
          const extracted = await extractMetaFromDoc(doc, metaInfo)
            .catch(() => ({ isbn: "", publisher: "" }));
          report(index, "saving", 0, t("importStageSaving"));
          await nextFrame();
          const id = uid();
          try {
            await put("files", { id, blob: new Blob([buf], { type: "application/pdf" }) });
            report(index, "saving", 0.6, t("importStageSaving"));
            const newBook = { id, title: C.pickTitle(metaTitle, file.name), fileName: file.name,
              pages: doc.numPages, size: file.size, cover,
              isbn: extracted.isbn, publisher: extracted.publisher, metaExtractTried: true,
              addedAt: Date.now(), lastReadAt: 0, progressPage: 1 };
            await put("books", newBook);
            imported.push(newBook);
          } catch (e) {
            await del("files", id).catch(() => {}); /* 书目没写成不留孤儿文件 */
            throw e;
          }
          report(index, "saving", 1, t("importStageSaving"));
        } finally { await doc.destroy().catch(() => {}); }
      } catch (e) {
        failed.push(file.name + "：" + (e && e.name === "QuotaExceededError" ? t("quotaExceeded") : e.message));
      }
    }
    importing = false;
    if (failed.length) {
      setImportProgress({ name: failed[0].split("：")[0], meta: fmtSize(totalSize),
        percent: C.importProgress(list, list.length - 1, "done", 1).percent,
        error: true, stageText: t("importStageFailed") + "：" + failed.join("；") });
      showAlert(t("importPdfFailed", failed.join("\n")));
    } else {
      setImportProgress({ name: list[list.length - 1].name,
        meta: t("importProgressMeta", list.length, list.length, fmtSize(totalSize)) + " · 100%",
        percent: 100, done: true, stageText: t("importStageDone") });
      hideImportProgress(2200);
    }
    const btn = $("#import-btn");
    if (btn) btn.disabled = false;
    await renderLibrary();
    /* 导入完立刻排队整本提前 OCR：扫描版后台串行识别，有文字层自动跳过，
       不阻塞进书架/阅读，用的时候直接读缓存 */
    imported.forEach((book, i) => enqueuePreOcr(book, { showPanel: i === 0 }));
  }

  /* 阅读时长文案：今日优先，今日为零只显累计；都没有不显示 */
  function fmtDuration(sec) {
    const d = C.readDurationParts(sec);
    if (d.kind === "none") return "";
    if (d.kind === "underMinute") return t("durUnderMinute");
    if (d.kind === "minutes") return t("durMinutes", d.minutes);
    return d.minutes ? t("durHours", d.hours, d.minutes) : t("durHoursOnly", d.hours);
  }
  function readStatsText(book) {
    const today = C.todayReadSec(book && book.readStats);
    const total = C.normalizeReadStats(book && book.readStats).totalSec;
    const parts = [];
    if (today) parts.push(t("readToday", fmtDuration(today)));
    if (total && total !== today) parts.push(t("readTotal", fmtDuration(total)));
    return parts.join(" · ");
  }
  const shelf = { query: "",
    sort: localStorage.getItem("livebook-shelf-sort") || "recent",
    filter: C.normalizeShelfFilter(localStorage.getItem("livebook-shelf-filter")),
    view: C.normalizeShelfView(localStorage.getItem("livebook-shelf-view")) };
  /* 状态筛选胶囊（微信读书/Apple Books 式）：全部/在读/读完/未读带本数 */
  function renderShelfFilters(all) {
    const box = $("#shelf-filters");
    if (!box) return;
    box.hidden = !all.length;
    if (!all.length) { box.innerHTML = ""; return; }
    const counts = C.shelfFilterCounts(all);
    box.innerHTML = ["all", "reading", "finished", "unread"].map((f) =>
      `<button type="button" class="shelf-filter-chip${shelf.filter === f ? " is-active" : ""}"
        data-shelf-filter="${f}" aria-pressed="${shelf.filter === f}">${
        esc(t("filter" + f[0].toUpperCase() + f.slice(1)))}<span>${counts[f]}</span></button>`
    ).join("");
  }
  /* 阅读统计卡（微信读书式）：本周/累计时长、读完、批注、连续天数 + 本周逐日柱 */
  function renderReadingStats(all, annotations) {
    const box = $("#reading-stats");
    if (!box) return;
    if (!all.length || shelf.query.trim()) { box.hidden = true; box.innerHTML = ""; return; }
    const st = C.readingStats(all, annotations);
    const dur = (sec) => fmtDuration(sec) || t("statsZero");
    const maxSec = Math.max(1, ...st.weekDays.map((d) => d.sec));
    const weekday = new Intl.DateTimeFormat(locale(), { weekday: "narrow" });
    const cell = (label, value) =>
      `<div class="stats-cell"><span class="stats-value">${esc(value)}</span><span class="stats-label">${esc(label)}</span></div>`;
    box.hidden = false;
    box.innerHTML = `
      <div class="stats-head">${ic("chart")}<span>${esc(t("statsTitle"))}</span></div>
      <div class="stats-grid">
        ${cell(t("statsWeek"), dur(st.weekSec))}
        ${cell(t("statsTotal"), dur(st.totalSec))}
        ${cell(t("statsFinished"), t("statsBooksVal", st.finishedCount))}
        ${cell(t("statsAnnotations"), t("statsAnnoVal", st.annotationCount))}
        ${cell(t("statsStreak"), t("statsStreakVal", st.streakDays))}
      </div>
      <div class="stats-week" role="img" aria-label="${esc(t("statsWeekAria", dur(st.weekSec)))}">
        ${st.weekDays.map((d) => `
        <span class="stats-day${d.isToday ? " is-today" : ""}${d.future ? " is-future" : ""}">
          <span class="stats-bar-track"><span class="stats-bar" style="height:${d.sec ? Math.max(8, Math.round(d.sec / maxSec * 100)) : 0}%"></span></span>
          <span class="stats-day-label">${esc(weekday.format(new Date(d.key + "T12:00:00")))}</span>
        </span>`).join("")}
      </div>`;
  }
  async function renderLibrary() {
    const all = await getAll("books");
    const ocrCounts = new Map(await Promise.all(all.map(async (b) =>
      [b.id, await ocrCacheCount(b.id)])));
    const books = C.filterBooksByStatus(
      C.sortBooks(all, shelf.sort, shelf.query, displayTitle), shelf.filter);
    const annotations = shelf.query.trim() ? []
      : await getAll("annotations").catch(() => []);
    $("#book-empty").hidden = all.length > 0;
    $("#book-empty").textContent = t("bookEmpty"); /* 加载失败文案不污染空状态 */
    const shelfSearchEl = $("#shelf-search"), shelfSortEl = $("#shelf-sort");
    if (shelfSearchEl) shelfSearchEl.disabled = all.length === 0;
    if (shelfSortEl) shelfSortEl.disabled = all.length === 0;
    /* 空书架只留标题与导入入口，搜索/排序有书再出现 */
    const searchWrap = document.querySelector("#library .shelf-search-wrap");
    if (searchWrap) searchWrap.hidden = all.length === 0;
    const subbar = document.querySelector("#library .shelf-subbar");
    if (subbar) subbar.hidden = all.length === 0;
    const countEl = $("#shelf-count");
    if (countEl) countEl.textContent = all.length ? t("shelfCount", all.length) : "";
    const readModeEl = $("#shelf-readmode");
    if (readModeEl) readModeEl.value = localStorage.getItem("livebook-read-mode") === "scroll" ? "scroll" : "single";
    const noMatch = $("#book-no-match");
    if (noMatch) {
      noMatch.hidden = !(all.length && !books.length);
      noMatch.textContent = t(!shelf.query.trim() && shelf.filter !== "all"
        ? "bookNoMatchFilter" : "bookNoMatch");
    }
    renderShelfFilters(all);
    renderReadingStats(all, annotations);
    /* 继续阅读大卡（微信读书式）：最近读的那本一点直达；无书/未读/搜索时不显示 */
    const contBox = $("#continue-reading");
    if (contBox) {
      const cont = (shelf.query.trim() || shelf.filter !== "all")
        ? null : C.pickContinueBook(all);
      if (!cont) { contBox.hidden = true; contBox.innerHTML = ""; }
      else {
        const p = C.progressInfo(cont);
        const title = displayTitle(cont);
        contBox.hidden = false;
        contBox.innerHTML = `
        <a class="continue-card" href="#/book/${cont.id}"
          aria-label="${esc(t("continueReadingTitle", title))}">
          <span class="continue-cover">${detailCoverHtml(cont, title)}</span>
          <span class="continue-main">
            <span class="continue-label">${ic("bookOpen")} ${esc(t("continueReading"))}</span>
            <span class="continue-title">${esc(title)}</span>
            <span class="continue-meta">${esc(t("shelfReadPct", p.pct))} · ${esc(t("progressPageOf", p.page, cont.pages || p.page))}${readStatsText(cont) ? " · " + esc(readStatsText(cont)) : ""}</span>
            <span class="continue-track" aria-hidden="true"><span style="width:${p.pct}%"></span></span>
          </span>
          <span class="continue-go" aria-hidden="true">${ic("chevronRight")}</span>
        </a>`;
      }
    }
    /* 导入入口是网格上方的紧凑横条，网格只放书；书卡只留封面/书名/进度。
       按出版社排序时插入分组头；列表视图靠 is-list 类切换行式排布 */
    const gridEl = $("#book-grid");
    gridEl.classList.toggle("is-empty", all.length === 0);
    gridEl.classList.toggle("is-list", shelf.view === "list");
    const viewBtn = $("#shelf-view-toggle");
    if (viewBtn) {
      viewBtn.innerHTML = ic(shelf.view === "list" ? "layoutGrid" : "listRows");
      viewBtn.setAttribute("aria-label", t(shelf.view === "list" ? "viewGrid" : "viewList"));
      viewBtn.title = t(shelf.view === "list" ? "viewGrid" : "viewList");
    }
    const cardHtml = (b) => {
      const p = C.progressInfo(b);
      const title = displayTitle(b);
      return `
      <article class="book-card">
        <button type="button" class="book-open" data-open-book="${b.id}"
          aria-haspopup="dialog" aria-label="${esc(t("viewBookDetail", title))}">
          <span class="book-cover">
            ${b.cover ? `<img alt="" src="${b.cover}">` : `<span class="book-cover-fallback" style="--cover-hue:${C.coverHue(title)}"><span class="fallback-title">${esc(title)}</span>${b.publisher ? `<span class="fallback-publisher">${esc(b.publisher)}</span>` : ""}</span>`}
            ${C.isFinished(b) ? `<span class="book-finished-badge">${esc(t("finishedBadge"))}</span>` : ""}
          </span>
          <span class="book-main"><span class="book-title" title="${esc(title)}">${esc(title)}</span>
          <span class="book-meta-line">${p.started ? esc(t("shelfReadPct", p.pct)) : esc(t("unread"))}${b.pages ? " · " + esc(t("shelfPages", b.pages)) : ""}</span>
          <span class="book-list-extra">
            ${b.publisher ? `<span class="book-list-publisher">${esc(b.publisher)}</span>` : ""}
            <span class="book-list-track" aria-hidden="true"><span style="width:${p.started ? p.pct : 0}%"></span></span>
            <span class="book-list-meta">${p.started ? esc(t("progressPageOf", p.page, b.pages || p.page)) : esc(t("unread"))}${b.lastReadAt ? " · " + esc(t("lastRead")) + " " + esc(fmtDate(b.lastReadAt)) : ""}</span>
          </span></span>
        </button>
        ${ocrRowHtml(b, ocrCounts.get(b.id) || 0)}
      </article>`;
    };
    gridEl.innerHTML = shelf.sort === "publisher"
      ? C.groupBooksByPublisher(books).map((g) =>
          `<h2 class="shelf-group-head">${esc(g.publisher || t("unknownPublisher"))}<span>${esc(t("groupCount", g.books.length))}</span></h2>` +
          g.books.map(cardHtml).join("")).join("")
      : books.map(cardHtml).join("");
    $("#book-grid").querySelectorAll("[data-open-book]").forEach((btn) =>
      btn.addEventListener("click", () => openBookDetail(btn.dataset.openBook, btn)));
  }

  /* ---------- 书籍阅读卡 ---------- */
  let detail = null; /* {book, trigger, seq, extracting} */
  const metaAttemptedSession = new Set(); /* 本次会话已试过补提取的书，失败不反复刷 */
  function detailCoverHtml(book, title) {
    return book.cover ? `<img alt="" src="${book.cover}">`
      : `<span class="book-cover-fallback" style="--cover-hue:${C.coverHue(title)}"><span class="fallback-title">${esc(title)}</span>${book.publisher ? `<span class="fallback-publisher">${esc(book.publisher)}</span>` : ""}</span>`;
  }
  function renderBookDetail(info, noteUpdatedAt) {
    const book = detail.book;
    const title = displayTitle(book);
    const extracting = detail.extracting;
    const metaValue = (v) => v ? esc(v) : (extracting ? t("metaExtracting") : t("metaUnknown"));
    const progressText = !info.started ? t("progressNotStarted", info.pages)
      : info.finished ? t("progressFinished", info.pages)
      : t("progressPageOf", info.page, info.pages);
    const statsText = readStatsText(book);
    const annoText = info.commentCount
      ? t("annoCommentSummary", info.annotationCount, info.commentCount)
      : t("annoSummary", info.annotationCount);
    const noteText = info.hasNote
      ? t("noteSummary", info.noteChars) + (noteUpdatedAt ? " · " + t("noteUpdated", fmtDate(noteUpdatedAt)) : "")
      : t("noteNone");
    const row = (icon, label, value) =>
      `<div class="detail-meta-row"><dt>${ic(icon)}<span>${label}</span></dt><dd>${value}</dd></div>`;
    const ocrState = C.ocrDisplayState(book.ocr, detail.ocrCached || 0,
      book.pages, preOcrJobs.has(book.id));
    $("#book-detail-card").innerHTML = `
      <button type="button" class="detail-close" data-detail-close aria-label="${t("close")}">${ic("x")}</button>
      <header class="detail-hero">
        <div class="detail-cover">${detailCoverHtml(book, title)}</div>
        <div class="detail-head">
          <h2 id="detail-title"><span>${esc(title)}</span><button type="button" class="detail-rename-btn" data-detail-rename aria-label="${t("rename")}" title="${t("rename")}">${ic("pencil")}</button></h2>
          ${info.publisher ? `<p class="detail-publisher">${esc(info.publisher)}</p>` : ""}
          ${info.isbn ? `<p class="detail-isbn">ISBN ${esc(info.isbn)}</p>` : ""}
          <p class="detail-head-meta">${info.pages} ${t("pages")} · ${fmtSize(info.size)}</p>
        </div>
      </header>
      <section class="detail-progress" aria-label="${esc(progressText)}">
        <div class="detail-progress-row">
          <span class="detail-pct">${info.started ? info.pct : 0}%</span>
          <span class="detail-progress-text">${progressText}${statsText ? " · " + esc(statsText) : ""}</span>
        </div>
        <span class="detail-progress-track"><span style="width:${info.started ? info.pct : 0}%"></span></span>
      </section>
      <section class="detail-meta-wrap">
        <dl class="detail-meta">
          ${row("barcode", t("detailIsbn"), metaValue(info.isbn))}
          ${row("building", t("detailPublisher"), metaValue(info.publisher))}
          ${row("calendar", t("detailAdded"), fmtDateTime(info.addedAt))}
          ${row("clock", t("lastRead"), info.lastReadAt ? fmtDateTime(info.lastReadAt) : t("unread"))}
          ${row("highlighter", t("annotations"), annoText)}
          ${row("note", t("notes"), noteText)}
        </dl>
        ${(!info.isbn || !info.publisher) ? `<button type="button" class="detail-ocr-btn" data-detail-ocr
          ${detail.ocrRunning || extracting || preOcrJobs.has(book.id) ? "disabled" : ""}>${ic("scan")} ${detail.ocrRunning ? t("metaOcrRunning") : t("metaOcrBtn")}</button>
        <p class="detail-ocr-hint">${t("metaOcrHint")}</p>` : ""}
      </section>
      <section class="detail-ocr-box" data-detail-ocr-box>
        <div class="detail-ocr-head">${ic("scan")} <strong>${t("preOcrTitle")}</strong></div>
        ${ocrRowHtml(book, detail.ocrCached || 0).replace('class="book-ocr-row"', 'class="book-ocr-row detail-ocr-row"').replace(' hidden>', '>')}
        ${(ocrState !== "done" && ocrState !== "skipped")
          ? `<p class="detail-ocr-hint">${C.isLargeOcrBook(book.pages) ? t("preOcrLargeHint", book.pages) : t("preOcrHint")}</p>` : ""}
      </section>
      <footer class="detail-actions">
        <a class="primary-btn detail-read" href="#/book/${book.id}" data-detail-read>
          ${ic("bookOpen")} ${info.started ? t("continueReading") : t("startReading")}</a>
        <div class="detail-sub-actions">
          <button type="button" class="ghost-btn" data-detail-export>${ic("export")} ${t("exportAnnotatedPdf")}</button>
          <button type="button" class="ghost-btn detail-delete" data-detail-delete>${ic("trash")} ${t("delete")}</button>
        </div>
        <p class="detail-status" data-detail-status aria-live="polite">${esc(detail.statusMsg || "")}</p>
      </footer>`;
    bindBookDetail();
    const card = $("#book-detail-card");
    if (!$("#book-detail").hidden && !card.contains(document.activeElement)) {
      const readBtn = card.querySelector("[data-detail-read]");
      if (readBtn) readBtn.focus({ preventScroll: true });
    }
  }
  async function refreshBookDetail() {
    if (!detail) return;
    const seq = detail.seq;
    const [annotations, noteRec, ocrCached] = await Promise.all([
      annotationsOf(detail.book.id).catch(() => []),
      get("notes", detail.book.id).catch(() => null),
      ocrCacheCount(detail.book.id),
    ]);
    detail.ocrCached = ocrCached;
    if (!detail || detail.seq !== seq) return;
    detail.info = C.bookDetailInfo(detail.book, annotations, noteRec ? noteRec.text : "");
    detail.noteUpdatedAt = noteRec ? noteRec.updatedAt : 0;
    renderBookDetail(detail.info, detail.noteUpdatedAt);
  }
  /* 旧书补提取：字段为空且没试过才扫一次，成功保存（含没找到）；
     加载失败只记本次会话，不落盘，下次打开还能再试，不刷屏 */
  async function maybeExtractMeta() {
    if (!detail || !C.needsMetaExtraction(detail.book)) return;
    if (metaAttemptedSession.has(detail.book.id)) return;
    metaAttemptedSession.add(detail.book.id);
    const seq = detail.seq;
    detail.extracting = true;
    if (detail.info) renderBookDetail(detail.info, detail.noteUpdatedAt);
    try {
      const fileRec = await get("files", detail.book.id);
      if (!fileRec) throw new Error(t("pdfMissing"));
      const lib = await pdfjs();
      const doc = await lib.getDocument({ data: await fileRec.blob.arrayBuffer() }).promise;
      let metaInfo = null;
      try { metaInfo = (await doc.getMetadata()).info || null; } catch (_) { /* 无元数据 */ }
      const extracted = await extractMetaFromDoc(doc, metaInfo);
      await doc.destroy().catch(() => {});
      if (!detail || detail.seq !== seq) return;
      if (!String(detail.book.isbn || "").trim() && extracted.isbn) detail.book.isbn = extracted.isbn;
      if (!String(detail.book.publisher || "").trim() && extracted.publisher)
        detail.book.publisher = extracted.publisher;
      detail.book.metaExtractTried = true;
      await put("books", detail.book);
    } catch (_) { /* 提取失败留空显示未识别，不打扰 */ }
    if (!detail || detail.seq !== seq) return;
    detail.extracting = false;
    await refreshBookDetail();
  }
  function setDetailStatus(msg) {
    if (detail) detail.statusMsg = msg;
    const el = $("#book-detail-card").querySelector("[data-detail-status]");
    if (el) el.textContent = msg;
  }
  /* 扫描版 OCR 兜底：手动触发才跑（重活不自动跑）。对前 8 页按版权页
     候选顺序（2~8 页优先，封面最后）逐页识别：有文字层的页直接解析，
     无文字层渲染成图走 Tesseract.js；ISBN 过校验位、出版社匹配名录才填，
     只补空字段，识别不到如实提示手动填，不编造。 */
  async function runMetaOcr() {
    if (!detail || detail.ocrRunning) return;
    const seq = detail.seq;
    detail.ocrRunning = true;
    if (detail.info) renderBookDetail(detail.info, detail.noteUpdatedAt);
    const alive = () => detail && detail.seq === seq;
    try {
      const fileRec = await get("files", detail.book.id);
      if (!fileRec) throw new Error(t("pdfMissing"));
      const lib = await pdfjs();
      const doc = await lib.getDocument({ data: await fileRec.blob.arrayBuffer() }).promise;
      const total = Math.min(8, doc.numPages);
      const order = [2, 3, 4, 5, 6, 7, 8, 1].filter((p) => p <= total);
      const found = { isbn: String(detail.book.isbn || "").trim(),
        publisher: String(detail.book.publisher || "").trim() };
      const texts = [];
      const merge = () => {
        const parsed = C.extractBookMetaOcr(texts.join("\n"));
        if (!found.isbn && parsed.isbn) found.isbn = parsed.isbn;
        if (!found.publisher && parsed.publisher) found.publisher = parsed.publisher;
      };
      for (const p of order) {
        if (!alive()) { await doc.destroy().catch(() => {}); return; }
        if (found.isbn && found.publisher) break;
        setDetailStatus(t("metaOcrPage", p, total));
        const page = await doc.getPage(p);
        const text = C.textItemsToText((await page.getTextContent()).items);
        if (C.hasTextLayer(text)) {
          texts.push(text); merge(); continue; /* 有文字层，OCR 同一页不会更好 */
        }
        /* 与阅读划线/提取/书内搜索共用 OCR 缓存：识别过的页直接用 */
        const record = await runOcrPage(doc, detail.book.id, p, (m) => {
          if (!alive()) return;
          if (m.status === "recognizing text")
            setDetailStatus(t("metaOcrPct", p, Math.round(m.progress * 100)));
          else if (m.progress != null)
            setDetailStatus(t("metaOcrPreparing", Math.round(m.progress * 100)));
        });
        texts.push(record.text || "");
        merge();
      }
      await doc.destroy().catch(() => {});
      if (!alive()) return;
      let changed = false;
      if (!String(detail.book.isbn || "").trim() && found.isbn) { detail.book.isbn = found.isbn; changed = true; }
      if (!String(detail.book.publisher || "").trim() && found.publisher) {
        detail.book.publisher = found.publisher; changed = true;
      }
      if (changed) await put("books", detail.book);
      detail.ocrRunning = false;
      await refreshBookDetail();
      if (!alive()) return;
      const hasIsbn = !!String(detail.book.isbn || "").trim();
      const hasPublisher = !!String(detail.book.publisher || "").trim();
      if (hasIsbn && hasPublisher) setDetailStatus(t("metaOcrDone"));
      else setDetailStatus(t(changed ? "metaOcrPartial" : "metaOcrFailed"));
    } catch (e) {
      if (!alive()) return;
      detail.ocrRunning = false;
      if (detail.info) renderBookDetail(detail.info, detail.noteUpdatedAt);
      setDetailStatus(t("metaOcrError", e.message));
    }
  }
  async function openBookDetail(id, trigger) {
    const book = await get("books", id);
    if (!book) return;
    detail = { book, trigger: trigger || null, seq: Date.now() + Math.random(),
      extracting: false, ocrRunning: false, statusMsg: "", info: null, noteUpdatedAt: 0, ocrCached: 0 };
    const overlay = $("#book-detail");
    overlay.hidden = false;
    document.body.classList.add("detail-open");
    detail.info = C.bookDetailInfo(book, [], "");
    renderBookDetail(detail.info, 0);
    const readBtn = overlay.querySelector("[data-detail-read]");
    if (readBtn) readBtn.focus();
    await refreshBookDetail();
    maybeExtractMeta();
  }
  function closeBookDetail(restoreFocus = true) {
    if (!detail) return;
    const trigger = detail.trigger;
    detail = null;
    $("#book-detail").hidden = true;
    document.body.classList.remove("detail-open");
    if (restoreFocus && trigger && trigger.isConnected) trigger.focus();
  }
  function bindBookDetail() {
    const card = $("#book-detail-card");
    const status = (msg) => setDetailStatus(msg);
    card.querySelector("[data-detail-close]").addEventListener("click", () => closeBookDetail());
    card.querySelector("[data-detail-read]").addEventListener("click", () => closeBookDetail(false));
    card.querySelector("[data-detail-export]").addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true; status(t("exporting"));
      try {
        await exportAnnotatedPdf(detail.book);
        status(t("exportDone"));
      } catch (err) { status(err.message); }
      btn.disabled = false;
    });
    card.querySelector("[data-detail-rename]").addEventListener("click", async () => {
      const title = await askPrompt(t("bookNamePrompt"), displayTitle(detail.book));
      if (title && title.trim()) {
        detail.book.title = title.trim();
        await put("books", detail.book);
        if (!$("#book-reader").hidden && cur && cur.book.id === detail.book.id) {
          $("#book-title").textContent = displayTitle(detail.book);
          document.title = displayTitle(detail.book) + " · LiveBook";
        }
        await refreshBookDetail();
        renderLibrary();
      }
    });
    card.querySelector("[data-detail-delete]").addEventListener("click", async () => {
      const book = detail.book;
      if (!(await askConfirm(t("deleteBookConfirm", displayTitle(book)), { danger: true, confirmText: t("delete") }))) return;
      cancelPreOcr(book.id);
      await del("books", book.id); await del("files", book.id); await del("notes", book.id);
      for (const a of await annotationsOf(book.id)) await del("annotations", a.id);
      await deleteOcrCache(book.id);
      closeBookDetail(false);
      renderLibrary();
    });
    const ocrBtn = card.querySelector("[data-detail-ocr]");
    if (ocrBtn) ocrBtn.addEventListener("click", () => runMetaOcr());
  }

  /* ---------- 阅读器 ---------- */
  let cur = null; // {book, doc, page, scale, mode, rendering, pending, annotations, hasText}
  const ui = {
    outline: localStorage.getItem("livebook-reader-outline") === "1",
    notes: localStorage.getItem("livebook-reader-notes") === "1",
  };
  const isMobilePanels = () => window.innerWidth <= 820;
  function applyPanels() {
    /* 移动端目录/笔记互斥：两个抽屉同时开会叠在一起，只留一个 */
    if (isMobilePanels() && ui.outline && ui.notes) ui.outline = false;
    $("#outline-panel").hidden = !ui.outline;
    $("#notes-panel").hidden = !ui.notes;
    const backdrop = $("#reader-backdrop");
    if (backdrop) backdrop.hidden = !(ui.outline || ui.notes);
    $("#toggle-outline").classList.toggle("active", ui.outline);
    $("#toggle-notes").classList.toggle("active", ui.notes);
    $("#toggle-outline").setAttribute("aria-pressed", ui.outline ? "true" : "false");
    $("#toggle-notes").setAttribute("aria-pressed", ui.notes ? "true" : "false");
    document.querySelectorAll("[data-panel-tab]").forEach((btn) => {
      const on = btn.dataset.panelTab === "outline" ? ui.outline : ui.notes;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    });
    localStorage.setItem("livebook-reader-outline", ui.outline ? "1" : "0");
    localStorage.setItem("livebook-reader-notes", ui.notes ? "1" : "0");
    $("#book-reader").classList.toggle("panel-open", ui.outline || ui.notes);
    if (ui.outline || ui.notes) showControls();
    else scheduleHideControls();
    if (ui.outline) markOutline(true); /* 打开目录时当前章节滚到可见 */
  }
  function setPanel(name, open) {
    ui[name] = open;
    if (open && isMobilePanels()) ui[name === "outline" ? "notes" : "outline"] = false;
    applyPanels();
  }
  function closePanels() { ui.outline = false; ui.notes = false; applyPanels(); }

  /* ---------- 阅读设置（Apple Books 式底部抽屉）：纸张/翻页/亮度，记住选择 ---------- */
  const readerSettings = (() => {
    try { return C.normalizeReaderSettings(
      JSON.parse(localStorage.getItem("livebook-reader-settings") || "null")); }
    catch (_) { return C.normalizeReaderSettings(null); }
  })();
  let settingsOpen = false;
  function applyReaderSettings() {
    const stage = $("#pdf-stage");
    if (stage) stage.dataset.paper = readerSettings.paper;
    const dim = $("#reader-brightness");
    if (dim) dim.style.opacity = C.brightnessOverlay(readerSettings.brightness);
    document.querySelectorAll("[data-paper]").forEach((btn) => {
      const on = btn.dataset.paper === readerSettings.paper;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    });
    const slider = $("#brightness-slider");
    if (slider && document.activeElement !== slider) slider.value = readerSettings.brightness;
    const val = $("#brightness-value");
    if (val) val.textContent = readerSettings.brightness + "%";
    const mode = cur ? cur.readMode
      : (localStorage.getItem("livebook-read-mode") === "scroll" ? "scroll" : "single");
    document.querySelectorAll("[data-read-mode]").forEach((btn) => {
      const on = btn.dataset.readMode === mode;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }
  function saveReaderSettings() {
    try { localStorage.setItem("livebook-reader-settings", JSON.stringify(readerSettings)); }
    catch (_) { /* 隐私模式存不下，本次会话仍生效 */ }
    applyReaderSettings();
  }
  function setSettingsOpen(open) {
    settingsOpen = open;
    $("#reader-settings").hidden = !open;
    $("#reader-settings-backdrop").hidden = !open;
    const btn = $("#toggle-settings");
    if (btn) btn.setAttribute("aria-expanded", open ? "true" : "false");
    if (open) { applyReaderSettings(); showControls(); }
    else scheduleHideControls();
  }

  /* ---------- 书签（Apple Books 式）：存书目记录 bookmarks 字段，旧书无字段按空 ---------- */
  function updateBookmarkBtn() {
    const btn = $("#toggle-bookmark");
    if (!btn) return;
    const on = !!cur && (cur.bookmarks || []).some((b) => b.page === cur.page);
    btn.classList.toggle("active", on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
    btn.setAttribute("aria-label", t(on ? "bookmarkRemove" : "bookmarkAdd"));
    btn.title = t(on ? "bookmarkRemove" : "bookmarkAdd");
  }
  function renderBookmarkList() {
    const list = cur ? (cur.bookmarks || []) : [];
    document.querySelectorAll("[data-bookmark-list]").forEach((box) => {
      box.innerHTML = list.length ? list.map((b) => `
        <div class="bookmark-row ${cur && b.page === cur.page ? "current" : ""}" data-bookmark-row="${b.page}">
          <button type="button" class="bookmark-main" data-goto-bookmark="${b.page}">
            ${ic("bookmark")}
            <span class="bookmark-page">${esc(t("annoPage", b.page))}</span>
            ${b.createdAt ? `<span class="bookmark-date">${esc(fmtDate(b.createdAt))}</span>` : ""}
          </button>
          <button type="button" class="mini bookmark-del" data-del-bookmark="${b.page}"
            aria-label="${esc(t("bookmarkDeletePage", b.page))}">${t("delete")}</button>
        </div>`).join("")
        : `<p class="muted bookmark-empty">${esc(t("noBookmarks"))}</p>`;
      box.querySelectorAll("[data-goto-bookmark]").forEach((btn) =>
        btn.addEventListener("click", () => {
          gotoPage(+btn.dataset.gotoBookmark);
          if (isMobilePanels()) closePanels();
        }));
      box.querySelectorAll("[data-del-bookmark]").forEach((btn) =>
        btn.addEventListener("click", () => removeBookmark(+btn.dataset.delBookmark)));
    });
    updateBookmarkBtn();
  }
  async function persistBookmarks() {
    if (!cur) return;
    cur.book.bookmarks = cur.bookmarks;
    await put("books", cur.book).catch(() => { /* 下次翻页 saveProgress 会再存整本记录 */ });
  }
  async function toggleCurrentBookmark() {
    if (!cur) return;
    const r = C.toggleBookmark(cur.bookmarks, cur.page, Date.now(), uid());
    cur.bookmarks = r.list;
    await persistBookmarks();
    renderBookmarkList();
    showToast(t(r.added ? "bookmarkAdded" : "bookmarkRemoved", cur.page));
    showControls();
  }
  async function removeBookmark(page) {
    if (!cur) return;
    cur.bookmarks = (cur.bookmarks || []).filter((b) => b.page !== page);
    await persistBookmarks();
    renderBookmarkList();
  }
  function markCurrentBookmark() {
    document.querySelectorAll("[data-bookmark-row]").forEach((el) =>
      el.classList.toggle("current", !!cur && +el.dataset.bookmarkRow === cur.page));
    updateBookmarkBtn();
  }

  /* ---------- 沉浸控制条：点中央/鼠标移顶部浮出，无操作自动隐藏 ---------- */
  let controlsTimer = null, controlsHover = false;
  const controlsPinned = () => ui.outline || ui.notes || settingsOpen || controlsHover ||
    $("#reader-controls").contains(document.activeElement);
  function showControls() {
    $("#book-reader").classList.add("controls-visible");
    scheduleHideControls();
  }
  function scheduleHideControls() {
    clearTimeout(controlsTimer);
    controlsTimer = setTimeout(() => {
      if (!controlsPinned()) $("#book-reader").classList.remove("controls-visible");
      else scheduleHideControls();
    }, 2800);
  }
  function hideControls() {
    clearTimeout(controlsTimer);
    if (!controlsPinned()) $("#book-reader").classList.remove("controls-visible");
  }
  function toggleControls() {
    if ($("#book-reader").classList.contains("controls-visible")) hideControls();
    else showControls();
  }
  const fitWidthScale = () => C.fitScale("width", cur.baseW, cur.baseH,
    $("#pdf-stage").clientWidth, $("#pdf-stage").clientHeight);
  const isZoomed = () => !!cur && cur.scale > fitWidthScale() * 1.05;
  /* 未放大单页：横向手势归我们翻页（touch-action pan-y），纵向仍原生滚动；
     连续/放大：双向原生滚动平移，捏合仍归我们 */
  function updateTouchAction() {
    $("#pdf-stage").classList.toggle("swipe-x",
      !!cur && cur.readMode === "single" && !isZoomed());
  }
  function scanHintHtml() {
    return `<p id="scan-hint" class="scan-hint" hidden><span>${t("scanHint")}</span>` +
      `<button type="button" class="scan-hint-close" data-dismiss-scan aria-label="${t("dismissHint")}">×</button></p>`;
  }
  function updateScanHint() {
    const hint = $("#scan-hint");
    if (!hint || !cur) return;
    const dismissed = localStorage.getItem("livebook-scan-hint-dismissed") === "1";
    hint.hidden = dismissed || cur.textPages.get(cur.page) !== false;
  }

  let openBookSeq = 0;
  async function openBook(id, target) {
    const seq = ++openBookSeq;
    const book = await get("books", id);
    const fileRec = await get("files", id);
    if (seq !== openBookSeq) return; /* 快速切书：慢的旧打开不覆盖后打开的 */
    if (!book || !fileRec) {
      cur = null;
      $("#book-title").textContent = t("bookNotFound");
      $("#pdf-stage").innerHTML = `<p class="reader-missing">${t("bookNotFound")}</p>`;
      return;
    }
    const lib = await pdfjs();
    const buf = await fileRec.blob.arrayBuffer();
    const doc = await lib.getDocument({ data: buf }).promise;
    if (seq !== openBookSeq) { await doc.destroy().catch(() => {}); return; }
    const baseVp = (await doc.getPage(1)).getViewport({ scale: 1 });
    if (seq !== openBookSeq) { await doc.destroy().catch(() => {}); return; }
    const targetPage = target && target.page
      ? Math.max(1, Math.min(target.page, doc.numPages)) : 0;
    cur = { book, doc, page: targetPage || Math.min(book.progressPage || 1, doc.numPages),
      scale: 1.4, mode: "width", rendering: false, pending: false, annotations: [], hasText: true,
      baseW: baseVp.width, baseH: baseVp.height,
      readMode: localStorage.getItem("livebook-read-mode") === "scroll" ? "scroll" : "single",
      rendered: new Map(), textPages: new Map(), observer: null, keepObserver: null,
      generation: 0, renderTokens: new Map(), renderTasks: new Map(),
      outlinePages: [], outlineMarked: -2, outlineNodes: null, outlineExpanded: new Set(),
      bookmarks: C.normalizeBookmarks(book.bookmarks, doc.numPages),
      wordCache: new Map() };
    clearSlideSelection();
    $("#book-title").textContent = displayTitle(book);
    document.title = displayTitle(book) + " · LiveBook";
    $("#page-total").textContent = doc.numPages;
    const slider = $("#page-slider");
    slider.max = doc.numPages; slider.value = cur.page;
    book.lastReadAt = Date.now();
    if (targetPage) book.progressPage = targetPage; /* 深链跳页即新的阅读位置 */
    await put("books", book);
    if (seq !== openBookSeq) return;
    cur.annotations = await annotationsOf(book.id);
    ui.outline = false; ui.notes = false; /* 沉浸打开：面板默认收起，不沿用上次展开 */
    applyPanels();
    setSettingsOpen(false);
    applyReaderSettings();
    renderBookmarkList();
    updateReadModeUi();
    showControls(); /* 打开时短暂浮出控制条，几秒后自动隐藏 */
    await renderOutline();
    buildStage();
    await renderPage();
    if (cur.readMode === "scroll") gotoPage(cur.page);
    await loadNote();
    renderAnnotationList();
    renderChapterTicks();
    startReadTimer();
    /* 深链定位：批注闪烁（导图节点/全局搜索回原文），或打开笔记预览（双链/搜索笔记） */
    if (target && target.anno) {
      renderHighlights(target.anno);
      setTimeout(() => renderHighlights(), 2200);
    }
    if (target && target.note) {
      setPanel("notes", true);
      document.querySelector('[data-note-tab="preview"]')?.click();
    }
  }

  async function renderOutline() {
    const box = $("#outline");
    try {
      const outline = await cur.doc.getOutline();
      if (!outline || !outline.length) { box.innerHTML = `<p class="muted">${t("noOutline")}</p>`; return; }
      const flat = [];
      const walk = (items, depth) => items.forEach((it) => { flat.push({ ...it, depth }); if (it.items) walk(it.items, depth + 1); });
      walk(outline, 0);
      /* 解析每条目录的页码，用于当前章节高亮；解析失败的条目不高亮但仍可点 */
      const doc = cur.doc;
      cur.outlinePages = await Promise.all(flat.map(async (it) => {
        try {
          const target = typeof it.dest === "string" ? await doc.getDestination(it.dest) : it.dest;
          if (!target) return null;
          return typeof target[0] === "number" ? target[0] + 1 : (await doc.getPageIndex(target[0])) + 1;
        } catch (_) { return null; }
      }));
      if (!cur || cur.doc !== doc) return;
      /* 建树：outline 平铺时按标题编号推断层级（第1章/1.1/1.2.1），
         默认只展开到当前章，其余章节折叠 */
      cur.outlineNodes = C.buildOutlineTree(flat);
      cur.outlineMarked = -2;
      cur.outlineExpanded = C.defaultOutlineExpanded(cur.outlineNodes,
        C.currentOutlineIndex(cur.outlinePages, cur.page));
      renderOutlineRows();
      renderChapterTicks();
      markOutline(true);
    } catch (_) { box.innerHTML = `<p class="muted">${t("outlineFailed")}</p>`; }
  }
  /* 目录行渲染：缩进 + 字重/字号分章/节/小节，长标题省略不挤页码，
     有子级的行带折叠箭头（点箭头只折叠，点标题跳页） */
  function renderOutlineRows() {
    const box = $("#outline");
    if (!cur || !cur.outlineNodes) return;
    const rows = C.visibleOutlineRows(cur.outlineNodes, cur.outlineExpanded);
    box.innerHTML = rows.map((i) => {
      const node = cur.outlineNodes[i];
      const hasChildren = node.children.length > 0;
      const open = cur.outlineExpanded.has(i);
      const toggle = hasChildren
        ? `<button type="button" class="outline-toggle ${open ? "open" : ""}" data-outline-toggle="${i}"
            aria-expanded="${open ? "true" : "false"}"
            aria-label="${esc(t(open ? "collapse" : "expand"))}"><span aria-hidden="true">›</span></button>`
        : `<span class="outline-toggle-spacer" aria-hidden="true"></span>`;
      return `<div class="outline-row outline-lvl-${Math.min(node.depth, 3)}" data-i="${i}"
          style="padding-left:${6 + node.depth * 18}px">
        ${toggle}
        <button type="button" class="outline-item" data-outline-goto="${i}" title="${esc(node.title)}">
          <span class="outline-title">${esc(node.title)}</span>
          ${cur.outlinePages[i] ? `<span class="outline-page">${cur.outlinePages[i]}</span>` : ""}
        </button>
      </div>`;
    }).join("");
    box.querySelectorAll("[data-outline-toggle]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const i = +btn.dataset.outlineToggle;
        if (cur.outlineExpanded.has(i)) cur.outlineExpanded.delete(i);
        else cur.outlineExpanded.add(i);
        renderOutlineRows();
        markOutline();
        const again = box.querySelector(`[data-outline-toggle="${i}"]`);
        if (again) again.focus({ preventScroll: true }); /* 重渲染不丢键盘焦点 */
      }));
    box.querySelectorAll("[data-outline-goto]").forEach((btn) =>
      btn.addEventListener("click", async () => {
        const node = cur.outlineNodes[+btn.dataset.outlineGoto];
        const dest = node && node.dest;
        const target = typeof dest === "string" ? await cur.doc.getDestination(dest) : dest;
        if (target) gotoPage(typeof target[0] === "number" ? target[0] + 1
          : (await cur.doc.getPageIndex(target[0])) + 1);
        if (isMobilePanels()) setPanel("outline", false);
      }));
  }

  function markOutline(scroll) {
    if (!cur || !cur.outlinePages || !cur.outlinePages.length || !cur.outlineNodes) return;
    const idx = C.currentOutlineIndex(cur.outlinePages, cur.page);
    /* 翻页后当前条目被折叠藏住时补展开祖先链，保证高亮行可见 */
    if (idx >= 0 && !C.visibleOutlineRows(cur.outlineNodes, cur.outlineExpanded).includes(idx)) {
      cur.outlineExpanded = C.ensureOutlineExpanded(cur.outlineNodes, cur.outlineExpanded, idx);
      renderOutlineRows();
    }
    document.querySelectorAll("#outline .outline-row").forEach((el) => {
      const on = +el.dataset.i === idx;
      el.classList.toggle("current", on);
      const btn = el.querySelector(".outline-item");
      if (btn) {
        if (on) btn.setAttribute("aria-current", "true");
        else btn.removeAttribute("aria-current");
      }
    });
    if (ui.outline && idx >= 0 && (scroll || idx !== cur.outlineMarked)) {
      const el = document.querySelector(`#outline .outline-row[data-i="${idx}"]`);
      if (el) el.scrollIntoView({ block: "center" });
    }
    cur.outlineMarked = idx;
  }
  function saveProgress() {
    if (!cur) return;
    cur.book.progressPage = cur.page;
    cur.book.lastReadAt = Date.now();
    put("books", cur.book).catch(() => { /* 下次翻页再存 */ });
  }
  /* 阅读时长累计：阅读页前台停留才计，每 15 秒落盘，隐藏/离开/切书先结算；
     单段由 addReadSeconds 钳上限，存书目 readStats 可选字段兼容旧数据 */
  let readTickAt = 0, readTimer = null;
  function flushReadTime() {
    if (!cur || !readTickAt) { readTickAt = Date.now(); return; }
    const sec = Math.floor((Date.now() - readTickAt) / 1000);
    readTickAt = Date.now();
    if (sec <= 0 || document.hidden || $("#book-reader").hidden) return;
    cur.book.readStats = C.addReadSeconds(cur.book.readStats, sec, C.readDateKey());
    put("books", cur.book).catch(() => { /* 下次结算再存 */ });
  }
  function startReadTimer() {
    stopReadTimer();
    readTickAt = Date.now();
    readTimer = setInterval(flushReadTime, 15000);
  }
  function stopReadTimer() {
    flushReadTime();
    if (readTimer) clearInterval(readTimer);
    readTimer = null; readTickAt = 0;
  }
  /* 章节刻度：一级目录在进度条上的位置，拖动时一眼看章节分布 */
  function renderChapterTicks() {
    const box = $("#chapter-ticks");
    if (!box) return;
    if (!cur || !cur.outlinePages || !cur.outlinePages.length) { box.innerHTML = ""; return; }
    const depths = (cur.outlineNodes || []).map((n) => n.depth);
    box.innerHTML = C.chapterTicks(cur.outlinePages, depths.length ? depths : null, cur.doc.numPages)
      .map((tk) => `<i style="left:${(tk.ratio * 100).toFixed(2)}%"></i>`).join("");
  }
  /* 进度拖动预览气泡（微信读书式）：页码/百分比/章节跟随滑块，松手才跳页 */
  function showSliderPreview() {
    if (!cur) return;
    const slider = $("#page-slider"), bubble = $("#slider-preview");
    if (!slider || !bubble) return;
    const pv = C.sliderPreview(+slider.value, cur.doc.numPages, cur.outlinePages);
    $("#slider-preview-page").textContent =
      t("progressPageOf", pv.page, pv.total) + " · " + pv.pct + "%";
    const node = pv.chapterIndex >= 0 && cur.outlineNodes
      ? cur.outlineNodes[pv.chapterIndex] : null;
    $("#slider-preview-chapter").textContent = node ? node.title : "";
    /* 气泡中心对齐滑块拇指（轨道两端各留半个拇指宽），并钳在底栏内不溢出 */
    const wrap = slider.parentElement;
    const thumb = 16, track = Math.max(0, slider.clientWidth - thumb);
    const x = thumb / 2 + pv.ratio * track;
    bubble.hidden = false;
    const half = bubble.offsetWidth / 2;
    bubble.style.left = Math.max(half - 4, Math.min(wrap.clientWidth - half + 4, x)) + "px";
  }
  function hideSliderPreview() {
    const bubble = $("#slider-preview");
    if (bubble) bubble.hidden = true;
  }
  function updatePageUi() {
    $("#page-input").value = cur.page;
    const pct = Math.round((cur.page / cur.doc.numPages) * 100);
    $("#page-pct").textContent = pct + "%";
    const slider = $("#page-slider");
    slider.max = cur.doc.numPages;
    if (document.activeElement !== slider) slider.value = cur.page;
    $("#reader-progress-fill").style.width = pct + "%";
    updateScanHint();
    updateTouchAction();
    markOutline();
    markCurrentBookmark();
  }

  function wrapHtml(page) {
    return `<div class="page-wrap" data-page="${page}">
      <canvas class="page-canvas"></canvas>
      <div class="hl-layer"></div>
      <div class="sel-layer"></div>
      <div class="textLayer"></div>
    </div>`;
  }
  function stageScale() {
    const stage = $("#pdf-stage");
    if (cur.mode === "width" || cur.mode === "height" || cur.mode === "actual")
      return C.fitScale(cur.mode, cur.baseW, cur.baseH, stage.clientWidth, stage.clientHeight);
    return cur.scale;
  }
  function unloadPage(pageNum) {
    if (!cur || !cur.rendered.has(pageNum)) return;
    cur.rendered.delete(pageNum);
    cur.renderTokens.set(pageNum, (cur.renderTokens.get(pageNum) || 0) + 1);
    const task = cur.renderTasks.get(pageNum);
    if (task) { try { task.cancel(); } catch (_) { /* 已完成 */ } cur.renderTasks.delete(pageNum); }
    const wrap = document.querySelector(`#pdf-stage .page-wrap[data-page="${pageNum}"]`);
    if (!wrap) return;
    const canvas = wrap.querySelector(".page-canvas");
    canvas.width = 0; canvas.height = 0; /* 释放画布像素内存 */
    wrap.querySelector(".textLayer").innerHTML = "";
    wrap.querySelector(".hl-layer").innerHTML = "";
    const selLayer = wrap.querySelector(".sel-layer");
    if (selLayer) selLayer.innerHTML = "";
    const scale = stageScale();
    wrap.style.width = (wrap.dataset.pw || cur.baseW) * scale + "px";
    wrap.style.height = (wrap.dataset.ph || cur.baseH) * scale + "px";
  }
  /* 缩放时作废在途渲染，避免旧比例画布落到新尺寸占位上 */
  function invalidateRenders() {
    if (!cur) return;
    cur.generation++;
    for (const task of cur.renderTasks.values()) { try { task.cancel(); } catch (_) { /* 已完成 */ } }
    cur.renderTasks.clear();
    cur.rendered.clear();
  }
  function buildStage() {
    const stage = $("#pdf-stage");
    stage.dataset.mode = cur.readMode;
    cur.generation++;
    if (cur.observer) { cur.observer.disconnect(); cur.observer = null; }
    if (cur.keepObserver) { cur.keepObserver.disconnect(); cur.keepObserver = null; }
    for (const task of cur.renderTasks.values()) { try { task.cancel(); } catch (_) { /* 已完成 */ } }
    cur.renderTasks.clear();
    cur.rendered.clear();
    if (cur.readMode === "scroll") {
      stage.innerHTML = `<div class="stage-inner">` +
        Array.from({ length: cur.doc.numPages }, (_, i) => wrapHtml(i + 1)).join("") +
        `</div>` + scanHintHtml();
      sizePlaceholders();
      cur.observer = new IntersectionObserver((entries) => {
        for (const e of entries) if (e.isIntersecting) renderInto(+e.target.dataset.page);
      }, { root: stage, rootMargin: "600px 0px" });
      /* 回收：离开较远范围的页释放画布与文字层，翻回时重渲染，避免长书内存一直涨 */
      cur.keepObserver = new IntersectionObserver((entries) => {
        for (const e of entries) if (!e.isIntersecting) unloadPage(+e.target.dataset.page);
      }, { root: stage, rootMargin: "2200px 0px" });
      stage.querySelectorAll(".page-wrap").forEach((w) => { cur.observer.observe(w); cur.keepObserver.observe(w); });
    } else {
      stage.innerHTML = `<div class="stage-inner">${wrapHtml(cur.page)}</div>` + scanHintHtml();
    }
    updateTouchAction();
    updateScanHint();
  }
  function sizePlaceholders() {
    const scale = stageScale();
    cur.scale = scale;
    document.querySelectorAll("#pdf-stage .page-wrap").forEach((w) => {
      if (!cur.rendered.has(+w.dataset.page)) {
        w.style.width = (w.dataset.pw || cur.baseW) * scale + "px";
        w.style.height = (w.dataset.ph || cur.baseH) * scale + "px";
      }
    });
    updatePageUi();
  }
  async function renderInto(pageNum) {
    if (!cur) return;
    const wrap = document.querySelector(`#pdf-stage .page-wrap[data-page="${pageNum}"]`);
    if (!wrap) return;
    const scale = stageScale();
    if (cur.rendered.get(pageNum) === scale) return;
    cur.rendered.set(pageNum, scale);
    cur.scale = scale;
    const gen = cur.generation;
    const token = (cur.renderTokens.get(pageNum) || 0) + 1;
    cur.renderTokens.set(pageNum, token);
    const stale = () => !cur || cur.generation !== gen || cur.renderTokens.get(pageNum) !== token || !wrap.isConnected;
    const page = await cur.doc.getPage(pageNum);
    if (stale()) return;
    const vp = page.getViewport({ scale });
    wrap.dataset.pw = vp.width / scale;
    wrap.dataset.ph = vp.height / scale;
    wrap.style.width = vp.width + "px";
    wrap.style.height = vp.height + "px";
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const canvas = wrap.querySelector(".page-canvas");
    canvas.width = Math.floor(vp.width * dpr);
    canvas.height = Math.floor(vp.height * dpr);
    canvas.style.width = vp.width + "px";
    canvas.style.height = vp.height + "px";
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const task = page.render({ canvasContext: ctx, viewport: vp });
    cur.renderTasks.set(pageNum, task);
    try { await task.promise; } catch (e) {
      if (stale() || (e && e.name === "RenderingCancelledException")) return;
      throw e;
    } finally { if (cur && cur.renderTasks.get(pageNum) === task) cur.renderTasks.delete(pageNum); }
    if (stale()) return;
    const textLayer = wrap.querySelector(".textLayer");
    textLayer.innerHTML = "";
    if (cur.wordCache) cur.wordCache.delete(pageNum);
    textLayer.style.setProperty("--scale-factor", vp.scale);
    const textContent = await page.getTextContent();
    if (stale()) return;
    const hasText = textContent.items.some((i) => i.str && i.str.trim());
    cur.textPages.set(pageNum, hasText);
    if (pageNum === cur.page) { cur.hasText = hasText; updateScanHint(); }
    if (hasText && window.pdfjsLib.renderTextLayer) {
      await window.pdfjsLib.renderTextLayer({
        textContentSource: textContent, container: textLayer, viewport: vp, textDivs: [],
      }).promise;
      if (stale()) return;
    } else if (!hasText) {
      /* 扫描页：有 OCR 缓存直接铺可选中词框层；没有则后台懒 OCR 当前页及邻近页 */
      const record = await getOcrCache(cur.book.id, pageNum);
      if (stale()) return;
      if (record && record.words && record.words.length) {
        renderOcrLayer(wrap, record);
        if (pageNum === cur.page) updateScanHint();
      } else scheduleOcrAround();
    }
    renderHighlights();
    renderSlideSelection();
    updatePageUi();
  }
  async function renderPage() {
    if (!cur) return;
    if (cur.readMode === "scroll") { sizePlaceholders(); await renderInto(cur.page); }
    else {
      const wrap = document.querySelector("#pdf-stage .page-wrap");
      if (!wrap || +wrap.dataset.page !== cur.page) buildStage();
      await renderInto(cur.page);
    }
    saveProgress();
    markCurrentAnnotations();
  }
  function gotoPage(n) {
    if (!cur) return;
    const target = Math.max(1, Math.min(cur.doc.numPages, n | 0));
    if (target !== cur.page) clearSlideSelection();
    cur.page = target;
    updatePageUi();
    saveProgress();
    if (cur.readMode === "scroll") {
      const wrap = document.querySelector(`#pdf-stage .page-wrap[data-page="${cur.page}"]`);
      if (wrap) wrap.scrollIntoView({ block: "start" });
      renderInto(cur.page);
    } else {
      $("#pdf-stage").scrollTop = 0;
      renderPage();
    }
  }
  function updateReadModeUi() {
    const el = $("#shelf-readmode");
    if (el) el.value = cur ? cur.readMode
      : (localStorage.getItem("livebook-read-mode") === "scroll" ? "scroll" : "single");
    applyReaderSettings();
  }
  /* 阅读模式在书架选一次记住，阅读页不放切换按钮 */
  function setReadMode(mode) {
    localStorage.setItem("livebook-read-mode", mode);
    updateReadModeUi();
    if (!cur || cur.readMode === mode) return;
    cur.readMode = mode;
    buildStage();
    renderPage().then(() => { if (mode === "scroll") gotoPage(cur.page); });
  }
  /* 缩放提交：预先摆好占位尺寸，锚点（捏合中心/光标）下的页面位置保持不动 */
  function zoomTo(newScale, clientX, clientY) {
    if (!cur) return;
    const stage = $("#pdf-stage");
    const wrap = document.querySelector(`#pdf-stage .page-wrap[data-page="${cur.page}"]`) ||
      document.querySelector("#pdf-stage .page-wrap");
    const cx = clientX == null ? stage.getBoundingClientRect().left + stage.clientWidth / 2 : clientX;
    const cy = clientY == null ? stage.getBoundingClientRect().top + stage.clientHeight / 2 : clientY;
    let fx = 0.5, fy = 0.5;
    if (wrap) {
      const r = wrap.getBoundingClientRect();
      if (r.width) fx = (cx - r.left) / r.width;
      if (r.height) fy = (cy - r.top) / r.height;
    }
    cur.mode = "custom";
    cur.scale = C.clampScale(newScale);
    invalidateRenders();
    document.querySelectorAll("#pdf-stage .page-wrap").forEach((w) => {
      w.style.width = (w.dataset.pw || cur.baseW) * cur.scale + "px";
      w.style.height = (w.dataset.ph || cur.baseH) * cur.scale + "px";
    });
    if (wrap) {
      const r = wrap.getBoundingClientRect();
      stage.scrollLeft += (r.left + fx * r.width) - cx;
      stage.scrollTop += (r.top + fy * r.height) - cy;
    }
    renderPage();
  }
  function zoomReset() {
    if (!cur) return;
    cur.mode = "width";
    invalidateRenders();
    renderPage();
  }
  /* 双击缩放带回弹过渡：先 transform 动画到目标比例，再提交真实缩放重渲染 */
  function animateZoomTo(target, clientX, clientY) {
    if (!cur) return;
    const el = document.querySelector("#pdf-stage .stage-inner");
    const from = cur.scale;
    if (!el || !from || Math.abs(target / from - 1) < 0.02) {
      if (target === fitWidthScale()) zoomReset(); else zoomTo(target, clientX, clientY);
      return;
    }
    const r = el.getBoundingClientRect();
    el.style.transition = "transform .22s cubic-bezier(.2,.8,.25,1)";
    el.style.transformOrigin = ((clientX == null ? r.left + r.width / 2 : clientX) - r.left) + "px " +
      ((clientY == null ? r.top + r.height / 2 : clientY) - r.top) + "px";
    el.style.transform = "scale(" + (target / from) + ")";
    setTimeout(() => {
      el.style.transition = ""; el.style.transform = "";
      if (!cur) return;
      if (target === fitWidthScale()) zoomReset(); else zoomTo(target, clientX, clientY);
    }, 230);
  }
  function doubleTapZoom(clientX, clientY) {
    if (!cur) return;
    if (isZoomed()) animateZoomTo(fitWidthScale(), clientX, clientY);
    else animateZoomTo(fitWidthScale() * 2, clientX, clientY);
  }

  /* ---------- 划线批注 ---------- */
  function renderHighlights(flashId) {
    if (!cur) return;
    document.querySelectorAll("#pdf-stage .page-wrap").forEach((wrap) => {
      const pageNum = +wrap.dataset.page;
      const list = cur.annotations.filter((a) => a.page === pageNum && a.rects && a.rects.length);
      wrap.querySelector(".hl-layer").innerHTML = list.map((a) => a.rects.map((r, i) => {
        const color = C.COLORS[a.color] || C.COLORS.yellow;
        const style = `left:${r.x * 100}%;top:${r.y * 100}%;width:${r.w * 100}%;height:${r.h * 100}%`;
        /* 多行衔接：首行只圆左端、末行只圆右端、中间行方角贴合 */
        const pos = a.rects.length === 1 ? "only" : i === 0 ? "first" : i === a.rects.length - 1 ? "last" : "mid";
        return a.kind === "underline"
          ? `<div class="hl-rect underline pos-${pos} ${a.id === flashId ? "flash" : ""}" style="${style};border-bottom-color:${color.solid}"></div>`
          : `<div class="hl-rect pos-${pos} ${a.id === flashId ? "flash" : ""}" style="${style};background:${color.css}"></div>`;
      }).join("")).join("");
    });
  }
  /* 划线颜色记住上次选择：工具条选中态 + 评论/下划线默认色 */
  const hlColor = () => C.normalizeHlColor(localStorage.getItem("livebook-hl-color"));
  function rememberHlColor(color) {
    localStorage.setItem("livebook-hl-color", C.normalizeHlColor(color));
    markSwatches();
  }
  function markSwatches() {
    const curColor = hlColor();
    document.querySelectorAll("[data-hl-color]").forEach((b) => {
      const on = b.dataset.hlColor === curColor;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }
  async function addAnnotation(kind, color, comment) {
    rememberHlColor(color);
    const p = pendingSelection;
    if (!p) return;
    /* 跨页选字按页分段存，共享 groupId，列表里只显示一条、删除整组删 */
    const groupId = p.segments.length > 1 ? uid() : undefined;
    for (let i = 0; i < p.segments.length; i++) {
      const seg = p.segments[i];
      await put("annotations", { id: uid(), bookId: cur.book.id, page: seg.page, kind, color,
        quote: p.quote, rects: seg.rects, comment: i === 0 ? (comment || "") : "",
        ...(groupId ? { groupId } : {}),
        createdAt: Date.now(), updatedAt: Date.now() });
    }
    cur.annotations = await annotationsOf(cur.book.id);
    clearSlideSelection();
    renderHighlights();
    renderAnnotationList();
    showToast(t("annoSaved"));
  }
  /* 统一 toast 反馈：批注保存/复制等操作有明确回执，自动消失不遮正文 */
  function showToast(msg) { showToastMsg(msg); }
  let pendingSelection = null;
  /* ---------- 滑词选择 ----------
     不用浏览器原生选区（iOS 长按选整页）：长按进入、滑动逐词吸附，
     高亮与手柄画在页面上；文字层逐字/逐词拆框，扫描版拆 OCR 词框。
     批注数据仍是 {quote, rects(相对页分数)}，与旧数据/导出完全兼容。 */
  let slideSel = null; /* {anchor:{page,index}, focus:{page,index}, dragging} */
  let suppressClickUntil = 0;
  let lastSelBox = null;
  function hideSelectionTools() { $("#sel-tools").hidden = true; }
  function clearSlideSelection() {
    slideSel = null;
    pendingSelection = null;
    lastSelBox = null;
    hideSelectionTools();
    document.querySelectorAll("#pdf-stage .sel-layer").forEach((l) => { l.innerHTML = ""; });
    const native = window.getSelection && window.getSelection();
    if (native && !native.isCollapsed) native.removeAllRanges();
  }
  /* 一页的选词单位（相对页分数，缩放不变，可缓存） */
  function buildPageWords(wrap) {
    if (!wrap || !cur) return [];
    const page = +wrap.dataset.page;
    if (cur.wordCache && cur.wordCache.has(page)) return cur.wordCache.get(page);
    const wrapRect = wrap.getBoundingClientRect();
    if (!wrapRect.width || !wrapRect.height) return [];
    const units = [];
    if (wrap._ocrRecord && wrap._ocrRecord.words && wrap._ocrRecord.words.length) {
      /* OCR 词框：中文逐字均分框宽，英文整词一框 */
      for (const w of wrap._ocrRecord.words) {
        const parts = C.splitTextUnits(w.t);
        if (!parts.length) continue;
        const totalChars = Math.max(1, String(w.t).replace(/\s/g, "").length);
        let used = 0;
        for (const part of parts) {
          const share = part.text.length / totalChars;
          units.push({ t: part.text, x: w.x + w.w * used, y: w.y,
            w: Math.max(0.001, w.w * share), h: w.h });
          used += share;
        }
      }
    } else {
      /* 文字层：逐单位用 Range 取真实矩形，吸附精度到字/词 */
      const layer = wrap.querySelector(".textLayer");
      if (layer) layer.querySelectorAll("span").forEach((span) => {
        for (const node of span.childNodes) {
          if (node.nodeType !== 3 || !node.textContent.trim()) continue;
          for (const part of C.splitTextUnits(node.textContent)) {
            const range = document.createRange();
            range.setStart(node, part.start);
            range.setEnd(node, part.end);
            const rect = range.getClientRects()[0];
            if (!rect || rect.width < 1 || rect.height < 1) continue;
            units.push({ t: part.text,
              x: (rect.left - wrapRect.left) / wrapRect.width,
              y: (rect.top - wrapRect.top) / wrapRect.height,
              w: rect.width / wrapRect.width, h: rect.height / wrapRect.height });
          }
        }
      });
    }
    const words = C.orderWords(units);
    if (words.length && cur.wordCache) cur.wordCache.set(page, words);
    return words;
  }
  function wordsOfPage(page) {
    if (cur && cur.wordCache && cur.wordCache.has(page)) return cur.wordCache.get(page);
    const wrap = document.querySelector(`#pdf-stage .page-wrap[data-page="${page}"]`);
    return wrap ? buildPageWords(wrap) : [];
  }
  /* 屏幕点 -> 吸附到的词（手指滑出页边一点也钳回最近的词） */
  function pointToWord(clientX, clientY) {
    let best = null, bestDist = Infinity;
    document.querySelectorAll("#pdf-stage .page-wrap").forEach((wrap) => {
      const r = wrap.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const dx = clientX < r.left ? r.left - clientX : clientX > r.right ? clientX - r.right : 0;
      const dy = clientY < r.top ? r.top - clientY : clientY > r.bottom ? clientY - r.bottom : 0;
      const dist = Math.hypot(dx, dy);
      if (dist < bestDist) { bestDist = dist; best = { wrap, rect: r }; }
    });
    if (!best || bestDist > 64) return null;
    const words = buildPageWords(best.wrap);
    if (!words.length) return null;
    const fx = Math.max(0, Math.min(1, (clientX - best.rect.left) / best.rect.width));
    const fy = Math.max(0, Math.min(1, (clientY - best.rect.top) / best.rect.height));
    const index = C.hitWordIndex(words, fx, fy);
    return index < 0 ? null : { page: +best.wrap.dataset.page, index };
  }
  function normalizedSlideSel() {
    return slideSel ? C.normalizeSelection(slideSel.anchor, slideSel.focus) : null;
  }
  function syncPendingSelection() {
    const norm = normalizedSlideSel();
    if (!norm) { pendingSelection = null; return null; }
    const segments = [], quotes = [];
    for (let page = norm.start.page; page <= norm.end.page; page++) {
      const words = wordsOfPage(page);
      if (!words.length) continue;
      const a = page === norm.start.page ? norm.start.index : 0;
      const b = page === norm.end.page ? norm.end.index : words.length - 1;
      const rects = C.selectionRects(words, a, b);
      if (rects.length) segments.push({ page, rects });
      const quote = C.selectionQuote(words, a, b);
      if (quote) quotes.push(quote);
    }
    if (!segments.length) { pendingSelection = null; return null; }
    pendingSelection = { page: segments[0].page, quote: quotes.join("\n"),
      rects: segments[0].rects, segments };
    return pendingSelection;
  }
  function renderSlideSelection() {
    document.querySelectorAll("#pdf-stage .sel-layer").forEach((l) => { l.innerHTML = ""; });
    const norm = normalizedSlideSel();
    if (!norm || !cur) return;
    for (let page = norm.start.page; page <= norm.end.page; page++) {
      const wrap = document.querySelector(`#pdf-stage .page-wrap[data-page="${page}"]`);
      if (!wrap) continue;
      const layer = wrap.querySelector(".sel-layer");
      if (!layer) continue;
      const words = wordsOfPage(page);
      if (!words.length) continue;
      const a = page === norm.start.page ? norm.start.index : 0;
      const b = page === norm.end.page ? norm.end.index : words.length - 1;
      layer.innerHTML = C.selectionRects(words, a, b).map((r) =>
        `<div class="sel-rect" style="left:${r.x * 100}%;top:${r.y * 100}%;width:${r.w * 100}%;height:${r.h * 100}%"></div>`).join("");
      const addHandle = (kind, word, atRight) => {
        if (!word) return;
        const handle = document.createElement("div");
        handle.className = "sel-handle sel-handle-" + kind;
        handle.dataset.selHandle = kind;
        handle.setAttribute("role", "slider");
        handle.setAttribute("aria-label", t(kind === "start" ? "selHandleStart" : "selHandleEnd"));
        handle.style.left = ((atRight ? word.x + word.w : word.x) * 100) + "%";
        handle.style.top = ((kind === "start" ? word.y : word.y + word.h) * 100) + "%";
        handle.addEventListener("pointerdown", onHandlePointerDown);
        layer.appendChild(handle);
      };
      if (page === norm.start.page) addHandle("start", words[a], false);
      if (page === norm.end.page) addHandle("end", words[b], true);
    }
  }
  function selectionViewportBox() {
    const norm = normalizedSlideSel();
    if (!norm) return null;
    let box = null;
    for (let page = norm.start.page; page <= norm.end.page; page++) {
      const wrap = document.querySelector(`#pdf-stage .page-wrap[data-page="${page}"]`);
      if (!wrap) continue;
      const words = wordsOfPage(page);
      if (!words.length) continue;
      const a = page === norm.start.page ? norm.start.index : 0;
      const b = page === norm.end.page ? norm.end.index : words.length - 1;
      const wr = wrap.getBoundingClientRect();
      for (const r of C.selectionRects(words, a, b)) {
        const left = wr.left + r.x * wr.width, top = wr.top + r.y * wr.height;
        const right = left + r.w * wr.width, bottom = top + r.h * wr.height;
        box = box ? { left: Math.min(box.left, left), top: Math.min(box.top, top),
          right: Math.max(box.right, right), bottom: Math.max(box.bottom, bottom) }
          : { left, top, right, bottom };
      }
    }
    return box;
  }
  /* 松手出批注条：放选区上方，放不下放下方，不遮选区 */
  function showSelectionTools() {
    if (!syncPendingSelection()) { hideSelectionTools(); return; }
    const box = selectionViewportBox();
    if (!box) { hideSelectionTools(); return; }
    lastSelBox = box;
    const tools = $("#sel-tools");
    tools.hidden = false;
    markSwatches();
    $("#sel-comment-row").hidden = true;
    const placed = C.placeSelectionTools(box,
      { w: window.innerWidth, h: window.innerHeight },
      { w: tools.offsetWidth || 320, h: tools.offsetHeight || 48 });
    tools.style.left = placed.left + "px";
    tools.style.top = placed.top + "px";
    tools.dataset.placement = placed.placement;
  }
  function repositionSelectionTools() {
    if (!lastSelBox || $("#sel-tools").hidden) return;
    const tools = $("#sel-tools");
    const placed = C.placeSelectionTools(lastSelBox,
      { w: window.innerWidth, h: window.innerHeight },
      { w: tools.offsetWidth || 320, h: tools.offsetHeight || 48 });
    tools.style.left = placed.left + "px";
    tools.style.top = placed.top + "px";
  }
  function startSlideSelection(clientX, clientY) {
    const hit = pointToWord(clientX, clientY);
    if (!hit) return false;
    slideSel = { anchor: hit, focus: hit, dragging: "slide" };
    hideSelectionTools();
    renderSlideSelection();
    return true;
  }
  function updateSlideSelection(clientX, clientY) {
    if (!slideSel) return;
    const hit = pointToWord(clientX, clientY);
    if (!hit) return; /* 滑到空白保持原选区，不乱跳 */
    if (hit.page === slideSel.focus.page && hit.index === slideSel.focus.index) return;
    slideSel.focus = hit;
    renderSlideSelection();
  }
  function finishSlideSelection() {
    if (!slideSel) return;
    slideSel.dragging = null;
    renderSlideSelection();
    showSelectionTools();
  }
  /* 手柄拖动微调：吸附词边界，起点/终点不互相越过 */
  function onHandlePointerDown(e) {
    e.preventDefault();
    e.stopPropagation();
    if (!slideSel) return;
    const kind = e.currentTarget.dataset.selHandle;
    slideSel.dragging = kind;
    hideSelectionTools();
    /* 监听挂 window：重渲染选区会重建手柄 DOM，挂手柄上会被销毁 */
    const move = (ev) => {
      if (!slideSel || slideSel.dragging !== kind) return;
      ev.preventDefault();
      const hit = pointToWord(ev.clientX, ev.clientY);
      if (!hit) return;
      const norm = normalizedSlideSel();
      if (kind === "start") {
        const clamped = (hit.page > norm.end.page ||
          (hit.page === norm.end.page && hit.index > norm.end.index)) ? norm.end : hit;
        slideSel.anchor = clamped; slideSel.focus = norm.end;
      } else {
        const clamped = (hit.page < norm.start.page ||
          (hit.page === norm.start.page && hit.index < norm.start.index)) ? norm.start : hit;
        slideSel.anchor = norm.start; slideSel.focus = clamped;
      }
      renderSlideSelection();
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      if (slideSel) { slideSel.dragging = null; renderSlideSelection(); showSelectionTools(); }
      suppressClickUntil = Date.now() + 400;
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  }
  function openAnnotationPopover(a, clientX, clientY) {
    const pop = $("#anno-pop");
    pop.hidden = false;
    const popW = pop.offsetWidth || 320, popH = pop.offsetHeight || 240;
    pop.style.left = Math.max(8, Math.min(window.innerWidth - popW - 8, clientX - popW / 2)) + "px";
    pop.style.top = Math.max(8, Math.min(window.innerHeight - popH - 8, clientY + 12)) + "px";
    $("#anno-pop-quote").textContent = a.quote || a.text || "";
    $("#anno-pop-comment").value = a.comment || "";
    $("#anno-pop-tags").value = C.annoTags(a).map((x) => "#" + x).join(" ");
    pop.style.setProperty("--anno-color", (C.COLORS[a.color] || C.COLORS.yellow).solid);
    $("#anno-pop-save").onclick = async () => {
      await saveAnnotationFields(a, { comment: $("#anno-pop-comment").value.trim(),
        tags: C.parseTags($("#anno-pop-tags").value) });
      pop.hidden = true;
      renderAnnotationList();
      showToast(t("annoSaved"));
    };
    $("#anno-pop-delete").onclick = async () => {
      await deleteAnnotationGroup(a);
      cur.annotations = await annotationsOf(cur.book.id);
      pop.hidden = true;
      renderHighlights();
      renderAnnotationList();
    };
    $("#anno-pop-close").onclick = () => { pop.hidden = true; };
  }
  /* 评论/标签整组同步：跨页批注点哪一段改的都一致，列表与导出不丢 */
  async function saveAnnotationFields(a, fields) {
    const group = a.groupId ? cur.annotations.filter((x) => x.groupId === a.groupId) : [a];
    for (const x of group) await put("annotations", { ...x, ...fields, updatedAt: Date.now() });
    cur.annotations = await annotationsOf(cur.book.id);
  }
  async function deleteAnnotationGroup(a) {
    const group = a.groupId ? cur.annotations.filter((x) => x.groupId === a.groupId) : [a];
    for (const x of group) await del("annotations", x.id);
    cur.annotations = await annotationsOf(cur.book.id);
  }
  const annoFilter = { query: "", color: "all", kind: "all", tag: "" };
  const ANNO_COLOR_KEYS = { yellow: "colorYellow", green: "colorGreen", pink: "colorPink", blue: "colorBlue" };
  function renderAnnoChips(deduped) {
    /* 颜色筛选胶囊：全部 + 四色点，选中态描边 */
    const colorBox = $("#anno-color-chips");
    if (colorBox) {
      colorBox.innerHTML = ["all", "yellow", "green", "pink", "blue"].map((c) => {
        const on = annoFilter.color === c;
        const dot = c === "all" ? "" :
          `<span class="anno-chip-dot" style="background:${C.COLORS[c].solid}"></span>`;
        const label = c === "all" ? t("annoAllColors") : t(ANNO_COLOR_KEYS[c]);
        return `<button type="button" class="anno-chip ${on ? "active" : ""}" data-anno-color="${c}"
          aria-pressed="${on}">${dot}${esc(label)}</button>`;
      }).join("");
      colorBox.querySelectorAll("[data-anno-color]").forEach((b) =>
        b.addEventListener("click", () => { annoFilter.color = b.dataset.annoColor; renderAnnotationList(); }));
    }
    /* 标签筛选胶囊：有标签才出现，选中再点取消 */
    const tagBox = $("#anno-tag-chips");
    if (tagBox) {
      const tags = C.collectTags(deduped);
      if (annoFilter.tag && !tags.some((x) => x.tag === annoFilter.tag)) annoFilter.tag = "";
      tagBox.hidden = !tags.length;
      tagBox.innerHTML = tags.map(({ tag, count }) => {
        const on = annoFilter.tag === tag;
        return `<button type="button" class="anno-chip anno-tag-chip ${on ? "active" : ""}"
          data-anno-tag="${esc(tag)}" aria-pressed="${on}">#${esc(tag)}<span class="anno-chip-count">${count}</span></button>`;
      }).join("");
      tagBox.querySelectorAll("[data-anno-tag]").forEach((b) =>
        b.addEventListener("click", () => {
          annoFilter.tag = annoFilter.tag === b.dataset.annoTag ? "" : b.dataset.annoTag;
          renderAnnotationList();
        }));
    }
    const exportBtn = $("#anno-export-md"), copyBtn = $("#anno-copy-all"), mapBtn = $("#anno-to-map");
    if (exportBtn) exportBtn.disabled = !deduped.length;
    if (copyBtn) copyBtn.disabled = !deduped.length;
    if (mapBtn) mapBtn.disabled = !deduped.length;
  }
  function renderAnnotationList() {
    if (!cur) return;
    /* 跨页批注同组只显示一张卡；筛选/搜索在去重后的列表上做 */
    const deduped = C.dedupeAnnotations(cur.annotations);
    renderAnnoChips(deduped);
    const list = C.sortAnnotations(C.filterAnnotations(deduped, annoFilter));
    const countEl = $("#anno-count");
    if (countEl) countEl.textContent = deduped.length ? t("annoCount", list.length, deduped.length) : "";
    $("#annotation-list").innerHTML = list.length ? list.map((a) => {
      const legacy = !a.rects || !a.rects.length;
      const color = C.COLORS[a.color] || C.COLORS.yellow;
      const tags = C.annoTags(a);
      const kindLabel = legacy ? t("legacyAnno")
        : a.kind === "underline" ? t("underline") : t(ANNO_COLOR_KEYS[a.color] || "colorYellow");
      return `
      <article class="annotation anno-card ${a.page === cur.page ? "current" : ""}" data-anno="${a.id}"
        style="--anno-color:${color.solid};--anno-soft:${color.css}">
        <button type="button" class="annotation-main" data-goto-anno="${a.id}"
          aria-label="${esc(t("annoJump", a.page))}">
          <span class="anno-card-meta">
            <span class="anno-page-pill">${esc(t("annoPage", a.page))}</span>
            <span class="anno-kind">${esc(kindLabel)}</span>
          </span>
          <span class="annotation-quote">${esc(a.quote || a.text || "")}</span>
          ${a.comment ? `<span class="annotation-text">${esc(a.comment)}</span>` : ""}
        </button>
        ${tags.length ? `<div class="anno-card-tags">${tags.map((tag) =>
          `<span class="anno-tag">#${esc(tag)}<button type="button" class="anno-tag-x"
            data-remove-tag="${esc(tag)}" data-anno-id="${a.id}"
            aria-label="${esc(t("annoRemoveTag", tag))}">×</button></span>`).join("")}</div>` : ""}
        <div class="anno-card-foot">
          <input type="text" class="anno-tag-input" data-tag-input="${a.id}"
            placeholder="${esc(t("annoTagPh"))}" aria-label="${esc(t("annoTagAria"))}" autocomplete="off">
          <button type="button" class="mini anno-del" data-del-annotation="${a.id}">${t("delete")}</button>
        </div>
      </article>`;
    }).join("") : `<p class="muted anno-empty">${t(deduped.length ? "noAnnoMatch" : "noAnnotations")}</p>`;
    const box = $("#annotation-list");
    box.querySelectorAll("[data-goto-anno]").forEach((b) =>
      b.addEventListener("click", () => {
        const a = cur.annotations.find((x) => x.id === b.dataset.gotoAnno);
        if (!a) return;
        if (a.page !== cur.page) { gotoPage(a.page); setTimeout(() => renderHighlights(a.id), 350); }
        else renderHighlights(a.id);
        setTimeout(() => renderHighlights(), 1800);
      }));
    box.querySelectorAll("[data-del-annotation]").forEach((b) =>
      b.addEventListener("click", async () => {
        const a = cur.annotations.find((x) => x.id === b.dataset.delAnnotation);
        if (a) await deleteAnnotationGroup(a);
        renderHighlights();
        renderAnnotationList();
      }));
    box.querySelectorAll("[data-remove-tag]").forEach((b) =>
      b.addEventListener("click", async () => {
        const a = cur.annotations.find((x) => x.id === b.dataset.annoId);
        if (!a) return;
        await saveAnnotationFields(a, { tags: C.annoTags(a).filter((x) => x !== b.dataset.removeTag) });
        renderAnnotationList();
      }));
    box.querySelectorAll("[data-tag-input]").forEach((input) =>
      input.addEventListener("keydown", async (e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        const added = C.parseTags(input.value);
        if (!added.length) return;
        const a = cur.annotations.find((x) => x.id === input.dataset.tagInput);
        if (!a) return;
        await saveAnnotationFields(a, { tags: C.parseTags([...C.annoTags(a), ...added]) });
        renderAnnotationList();
        const again = box.querySelector(`[data-tag-input="${a.id}"]`);
        if (again) again.focus();
      }));
  }
  /* 整本批注导出 Markdown / 复制全部划线（不受当前筛选影响） */
  function annoExportLabels() {
    return { suffix: t("annotations"), total: (n) => t("annoMdTotal", n),
      page: (n) => t("annoPage", n), comment: t("comment"), tags: t("annoTagsLabel") };
  }
  function exportAnnotationsMarkdown() {
    if (!cur) return;
    const items = C.dedupeAnnotations(cur.annotations);
    if (!items.length) { showToast(t("noAnnotations")); return; }
    const md = C.annotationsToMarkdown(displayTitle(cur.book), cur.annotations, annoExportLabels());
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([md], { type: "text/markdown;charset=utf-8" }));
    a.download = `${displayTitle(cur.book)}-${t("annoMdSuffix")}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    showToast(t("annoMdExported", items.length));
  }
  async function copyAllAnnotations() {
    if (!cur) return;
    const items = C.dedupeAnnotations(cur.annotations);
    if (!items.length) { showToast(t("noAnnotations")); return; }
    try {
      await navigator.clipboard.writeText(
        C.annotationsToText(cur.annotations, { page: (n) => t("annoPage", n) }));
      showToast(t("annoCopiedAll", items.length));
    } catch (e) { showToastMsg(t("copyFailed", e.message)); }
  }
  /* 整本批注一键生成导图并直达编辑页（MarginNote 式联动）。
     导图库与 mindmap.js 同一 IndexedDB；库还不存在时按同结构创建。 */
  async function putMindmapRecord(map) {
    const d = await new Promise((res, rej) => {
      const req = indexedDB.open("livebook-mindmaps", 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("maps")) db.createObjectStore("maps", { keyPath: "id" });
        if (!db.objectStoreNames.contains("versions")) {
          const v = db.createObjectStore("versions", { keyPath: "id" });
          v.createIndex("mapId", "mapId");
        }
      };
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(req.error);
    });
    try {
      await new Promise((res, rej) => {
        const tx = d.transaction("maps", "readwrite");
        tx.objectStore("maps").put(map);
        tx.oncomplete = res;
        tx.onerror = () => rej(tx.error);
      });
    } finally { d.close(); }
  }
  async function annotationsToMap() {
    if (!cur) return;
    const items = C.dedupeAnnotations(cur.annotations);
    if (!items.length) { showToast(t("noAnnotations")); return; }
    const title = displayTitle(cur.book);
    const map = {
      id: uid(), title: title + " · " + t("annoMapSuffix"),
      bookId: cur.book.id, bookTitle: title,
      root: C.annotationsToMindmap(title, cur.annotations,
        { page: (n) => t("annoPage", n) }, cur.book.id),
      createdAt: Date.now(), updatedAt: Date.now(),
    };
    try {
      await putMindmapRecord(map);
      showToast(t("annoMapCreated", items.length));
      location.hash = "#/mindmap/" + encodeURIComponent(map.id);
    } catch (e) { showToastMsg(t("saveFailed", e.message)); }
  }
  function markCurrentAnnotations() {
    if (!cur) return;
    document.querySelectorAll("#annotation-list .annotation").forEach((el) => {
      const a = cur.annotations.find((x) => x.id === el.dataset.anno);
      el.classList.toggle("current", !!a && a.page === cur.page);
    });
  }

  /* ---------- 提取文字 / OCR ---------- */
  let ocrWorker = null, ocrProgressCb = null;
  /* Tesseract worker 全站共用一个（提取文字与阅读卡 ISBN/出版社识别），
     进度回调按当前任务切换 */
  async function getOcrWorker(onProgress) {
    ocrProgressCb = onProgress || null;
    if (!ocrWorker) {
      const Tesseract = await tesseractLib();
      ocrWorker = await Tesseract.createWorker("chi_sim+eng", 1, {
        logger: (m) => { if (ocrProgressCb) ocrProgressCb(m); },
      });
    }
    return ocrWorker;
  }
  /* 单页 OCR 并缓存：渲染成图 -> Tesseract 词框 -> 存 IndexedDB。
     已缓存直接返回；有文字层的页调用方先判断，不进这里。 */
  let ocrLock = Promise.resolve();
  async function runOcrPage(doc, bookId, pageNum, onProgress) {
    const cached = await getOcrCache(bookId, pageNum);
    if (cached) return cached;
    /* 全站 OCR 串行锁：整本提前 OCR 与划线/提取/搜索/ISBN 共用一个 worker，
       按页排队互不抢，进度回调不串话 */
    const run = () => runOcrPageLocked(doc, bookId, pageNum, onProgress);
    const result = ocrLock.then(run, run);
    ocrLock = result.catch(() => {});
    return result;
  }
  async function runOcrPageLocked(doc, bookId, pageNum, onProgress) {
    const cached = await getOcrCache(bookId, pageNum);
    if (cached) return cached;
    const page = await doc.getPage(pageNum);
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(2.5, 2000 / Math.max(1, base.width));
    const vp = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(vp.width); canvas.height = Math.floor(vp.height);
    await page.render({ canvasContext: canvas.getContext("2d"), viewport: vp }).promise;
    const worker = await getOcrWorker(onProgress);
    const { data } = await worker.recognize(canvas);
    const record = { id: ocrCacheId(bookId, pageNum), bookId, page: pageNum,
      text: (data.text || "").trim(),
      words: C.ocrWordsFromData(data, canvas.width, canvas.height),
      createdAt: Date.now(), v: 1 };
    await put("ocrPages", record).catch(() => { /* 缓存写失败不阻断使用 */ });
    return record;
  }
  /* OCR 词框 -> 可选中文字层：透明 span 按词框定位，字号按框高、
     横向缩放贴合框宽，选区矩形即词框，划线批注与文字层书同一套流程 */
  const measureCtx = typeof document !== "undefined"
    ? document.createElement("canvas").getContext("2d") : null;
  function renderOcrLayer(wrap, record) {
    if (!wrap || !record || !record.words || !record.words.length) return;
    wrap._ocrRecord = record;
    if (cur && cur.wordCache) cur.wordCache.delete(+wrap.dataset.page);
    const layer = wrap.querySelector(".textLayer");
    if (!layer) return;
    const H = wrap.clientHeight || parseFloat(wrap.style.height) || 0;
    const W = wrap.clientWidth || parseFloat(wrap.style.width) || 0;
    if (!H || !W) return;
    layer.innerHTML = "";
    layer.classList.add("ocr-layer");
    let lastY = null;
    for (const w of record.words) {
      if (lastY !== null && Math.abs(w.y - lastY) > w.h * 0.6)
        layer.appendChild(document.createElement("br"));
      else if (lastY !== null) layer.appendChild(document.createTextNode(" "));
      const span = document.createElement("span");
      span.textContent = w.t;
      const fontPx = Math.max(6, w.h * H * 0.95);
      span.style.left = w.x * 100 + "%";
      span.style.top = w.y * 100 + "%";
      span.style.fontSize = fontPx + "px";
      span.style.lineHeight = "1";
      if (measureCtx) {
        measureCtx.font = fontPx + "px sans-serif";
        const textW = measureCtx.measureText(w.t).width;
        if (textW > 0) {
          const sx = Math.max(0.3, Math.min(3, (w.w * W) / textW));
          span.style.transform = `scaleX(${sx})`;
          span.style.transformOrigin = "0 0";
        }
      }
      layer.appendChild(span);
      lastY = w.y;
    }
    renderSlideSelection();
  }
  /* 懒 OCR 队列：打开扫描页后台识别当前页及邻近页（±1），逐页串行，
     小进度丸不遮挡阅读；失败本会话不重试；切书后排队任务作废 */
  const ocrQueue = [];
  const ocrFailedSession = new Set();
  let ocrQueueRunning = false, ocrScheduleTimer = null;
  function setOcrProgress(msg) {
    const el = $("#ocr-progress");
    if (!el) return;
    el.hidden = !msg;
    if (msg) el.textContent = msg;
  }
  function scheduleOcrAround() {
    if (!cur) return;
    const preJob = preOcrJobs.get(cur.book.id);
    if (preJob) { /* 整本提前 OCR 在跑：当前页提到队首，不再另起懒队列 */
      preJob.priorityPage = cur.page;
      if (preJob.remaining && preJob.remaining.length)
        preJob.remaining = C.prioritizeOcrPage(preJob.remaining, cur.page);
      return;
    }
    clearTimeout(ocrScheduleTimer);
    ocrScheduleTimer = setTimeout(async () => {
      if (!cur || document.hidden) return;
      const bookId = cur.book.id, doc = cur.doc, center = cur.page;
      const cachedPages = (await ocrCachePages(bookId)).map((r) => r.page);
      if (!cur || cur.book.id !== bookId) return;
      const failed = [...ocrFailedSession]
        .filter((k) => k.startsWith(bookId + ":")).map((k) => +k.split(":")[1]);
      for (const p of C.ocrQueuePlan(center, doc.numPages, cachedPages, failed)) {
        if (cur.textPages.get(p) === true) continue; /* 有文字层不跑 OCR */
        if (!ocrQueue.some((j) => j.bookId === bookId && j.page === p))
          ocrQueue.push({ bookId, doc, page: p });
      }
      processOcrQueue();
    }, 450);
  }
  async function processOcrQueue() {
    if (ocrQueueRunning) return;
    ocrQueueRunning = true;
    try {
      while (ocrQueue.length) {
        const job = ocrQueue.shift();
        if (!cur || cur.book.id !== job.bookId) continue; /* 切书作废 */
        if (document.hidden) { ocrQueue.unshift(job); break; }
        try {
          const page = await job.doc.getPage(job.page);
          const text = C.textItemsToText((await page.getTextContent()).items);
          if (C.hasTextLayer(text)) {
            cur.textPages.set(job.page, true);
            continue; /* 有文字层不跑 OCR */
          }
          cur.textPages.set(job.page, false);
          setOcrProgress(t("ocrBgProgress", job.page, 0));
          const record = await runOcrPage(job.doc, job.bookId, job.page, (m) => {
            if (m.status === "recognizing text")
              setOcrProgress(t("ocrBgProgress", job.page, Math.round(m.progress * 100)));
          });
          const wrap = document.querySelector(
            `#pdf-stage .page-wrap[data-page="${job.page}"]`);
          if (wrap && cur && cur.book.id === job.bookId) renderOcrLayer(wrap, record);
          if (cur && job.page === cur.page) updateScanHint();
        } catch (_) {
          ocrFailedSession.add(job.bookId + ":" + job.page);
        }
      }
    } finally {
      ocrQueueRunning = false;
      setOcrProgress("");
    }
  }
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && ocrQueue.length) processOcrQueue();
    else if (!document.hidden) scheduleOcrAround();
  });
  async function extractText() {
    if (!cur) return;
    const panel = $("#ocr-panel");
    panel.hidden = false;
    const status = $("#ocr-status"), out = $("#ocr-text");
    out.value = "";
    status.textContent = t("extractWorking");
    try {
      const page = await cur.doc.getPage(cur.page);
      const text = C.textItemsToText((await page.getTextContent()).items);
      if (C.hasTextLayer(text)) {
        out.value = text;
        status.textContent = t("extractDone", cur.page);
        return;
      }
      const cached = await getOcrCache(cur.book.id, cur.page);
      status.textContent = cached ? t("ocrFromCache") : t("ocrNoTextLayer");
      const record = await runOcrPage(cur.doc, cur.book.id, cur.page, (m) => {
        if (m.status === "recognizing text")
          status.textContent = t("ocrRecognizing", Math.round(m.progress * 100));
        else if (m.status && m.progress != null)
          status.textContent = t("ocrPreparing", m.status, Math.round(m.progress * 100));
      });
      out.value = record.text;
      const wrap = document.querySelector(
        `#pdf-stage .page-wrap[data-page="${cur.page}"]`);
      if (wrap) renderOcrLayer(wrap, record);
      status.textContent = out.value ? t("ocrDone", cur.page) : t("ocrNoResult");
    } catch (e) {
      status.textContent = t("extractFailed", e.message);
    }
  }

  /* ---------- 导出批注版 PDF ---------- */
  async function exportAnnotatedPdf(book) {
    const fileRec = await get("files", book.id);
    if (!fileRec) throw new Error(t("pdfMissing"));
    const annotations = (await annotationsOf(book.id)).filter((a) => a.rects && a.rects.length);
    const { PDFDocument, rgb, PDFName, PDFHexString } = await pdfLib();
    const doc = await PDFDocument.load(await fileRec.blob.arrayBuffer());
    const pages = doc.getPages();
    for (const a of annotations) {
      const page = pages[a.page - 1];
      if (!page) continue;
      const { width, height } = page.getSize();
      const [r, g, b] = (C.COLORS[a.color] || C.COLORS.yellow).rgb;
      for (const rect of a.rects) {
        const p = C.fractionToPdfRect(rect, width, height);
        if (a.kind === "underline") {
          page.drawLine({ start: { x: p.x, y: p.y + 0.5 }, end: { x: p.x + p.width, y: p.y + 0.5 },
            thickness: 1.1, color: rgb(r, g, b), opacity: 0.9 });
        } else {
          /* 高亮上下各收 6% 贴合字高，不顶满行距 */
          page.drawRectangle({ x: p.x - 0.5, y: p.y + p.height * 0.06,
            width: p.width + 1, height: p.height * 0.88,
            color: rgb(r, g, b), opacity: 0.32 });
        }
      }
      if (a.comment) {
        const first = C.fractionToPdfRect(a.rects[0], width, height);
        const annot = doc.context.obj({
          Type: "Annot", Subtype: "Text",
          Rect: [first.x, first.y + first.height, first.x + 20, first.y + first.height + 20],
          Contents: PDFHexString.fromText(`「${a.quote || ""}」\n${a.comment}`),
          Open: false, C: [1, 0.85, 0],
        });
        const ref = doc.context.register(annot);
        const existing = page.node.lookup(PDFName.of("Annots"));
        const items = existing && existing.asArray ? existing.asArray() : [];
        page.node.set(PDFName.of("Annots"), doc.context.obj([...items, ref]));
      }
    }
    const bytes = await doc.save();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
    a.download = `${displayTitle(book)}-${t("annotatedSuffix")}.pdf`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  /* ---------- 笔记 ---------- */
  let noteTimer = null;
  /* 双链目标表（模仿 Obsidian）：书/导图/实验标题 -> 深链。
     导图与实验库只读、不创建；打开笔记时刷新，预览即时解析。 */
  let wikiTargets = [];
  async function readOtherStore(dbName, store) {
    try {
      const names = (await indexedDB.databases()).map((d) => d.name);
      if (!names.includes(dbName)) return [];
      return await new Promise((res) => {
        const req = indexedDB.open(dbName);
        req.onsuccess = () => {
          const d = req.result;
          if (!d.objectStoreNames.contains(store)) { d.close(); return res([]); }
          const q = d.transaction(store).objectStore(store).getAll();
          q.onsuccess = () => { d.close(); res(q.result || []); };
          q.onerror = () => { d.close(); res([]); };
        };
        req.onerror = () => res([]);
      });
    } catch (_) { return []; }
  }
  async function refreshWikiTargets() {
    const [books, maps, labs] = await Promise.all([
      getAll("books").catch(() => []),
      readOtherStore("livebook-mindmaps", "maps"),
      readOtherStore("livebook-labs", "labs"),
    ]);
    wikiTargets = [
      ...books.map((b) => ({ kind: "book", title: displayTitle(b),
        href: "#/book/" + encodeURIComponent(b.id) })),
      ...maps.map((m) => ({ kind: "map", title: String(m.title || ""),
        href: "#/mindmap/" + encodeURIComponent(m.id) })),
      ...labs.map((l) => ({ kind: "lab", title: String(l.title || ""),
        href: "#/lab/" + encodeURIComponent(l.id) })),
    ];
    renderNotePreview();
  }
  async function loadNote() {
    const rec = await get("notes", cur.book.id);
    $("#note-editor").value = rec ? rec.text : "";
    $("#note-status").textContent = rec ? t("savedLocal") : "";
    renderNotePreview();
    refreshWikiTargets().catch(() => {});
  }
  function renderNotePreview() {
    const md = $("#note-editor").value;
    $("#note-preview").innerHTML = md.trim()
      ? window.LiveBookRenderMarkdown(md, {
          wiki: (target) => window.LiveBookWiki
            ? window.LiveBookWiki.resolveWiki(target, wikiTargets) : null,
          wikiMissing: t("wikiMissing"),
        }).html
      : `<p class="muted">${t("noNote")}</p>`;
  }
  /* 插入双链：问目标名后在光标处插入 [[目标]]，预览里可点跳转 */
  async function insertWikiLink() {
    if (!cur) return;
    const name = await askPrompt(t("wikiInsertPrompt"), "");
    if (!name || !name.trim()) return;
    const editor = $("#note-editor");
    const text = "[[" + name.trim().replace(/[\[\]|]/g, "") + "]]";
    const start = editor.selectionStart ?? editor.value.length;
    const end = editor.selectionEnd ?? start;
    editor.value = editor.value.slice(0, start) + text + editor.value.slice(end);
    editor.dispatchEvent(new Event("input", { bubbles: true }));
    document.querySelector('[data-note-tab="edit"]')?.click();
    editor.focus();
    editor.setSelectionRange(start + text.length, start + text.length);
  }
  /* ---------- 书内搜索 ----------
     有文字层页直接搜；扫描页搜已 OCR 缓存；未 OCR 页如实标覆盖，
     用户手动触发才逐页 OCR 继续搜（可取消），不自动整本 OCR。 */
  const bookSearch = { token: 0, missing: [], query: "" };
  function setBookSearch(open) {
    $("#book-search").hidden = !open;
    if (open) { closePanels(); $("#book-search-input").focus(); }
    else bookSearch.token++; /* 关闭即取消进行中的搜索/OCR */
  }
  async function gatherSearchTexts(token, onProgress) {
    const texts = [], missing = [];
    const cached = new Map((await ocrCachePages(cur.book.id)).map((r) => [r.page, r]));
    for (let p = 1; p <= cur.doc.numPages; p++) {
      if (token !== bookSearch.token || !cur) return null;
      if (cached.has(p)) { texts.push({ page: p, text: cached.get(p).text }); continue; }
      const page = await cur.doc.getPage(p);
      const text = C.textItemsToText((await page.getTextContent()).items);
      if (text.replace(/\s/g, "").length >= 20) texts.push({ page: p, text });
      else missing.push(p);
      if (p % 20 === 0 && onProgress) onProgress(p);
    }
    return { texts, missing };
  }
  function renderSearchResults(results, searched, total, missing) {
    const status = $("#book-search-status");
    status.textContent = (results.length
      ? t("bookSearchDone", results.length, searched, total)
      : t("bookSearchNone", searched, total)) +
      (missing.length ? " " + t("bookSearchMissing", missing.length) : "");
    const ocrBtn = $("#book-search-ocr");
    ocrBtn.hidden = !missing.length;
    if (missing.length) ocrBtn.textContent = t("bookSearchOcrBtn", missing.length);
    $("#book-search-results").innerHTML = results.map((r) => `
      <button type="button" class="book-search-hit" data-search-page="${r.page}">
        <span class="book-search-page">${esc(t("annoPage", r.page))}${r.count > 1 ? " ×" + r.count : ""}</span>
        <span class="book-search-snippet">${esc(r.snippet)}</span>
      </button>`).join("");
    document.querySelectorAll("[data-search-page]").forEach((btn) =>
      btn.addEventListener("click", async () => {
        const page = +btn.dataset.searchPage;
        setBookSearch(false);
        gotoPage(page);
        /* 扫描页命中词框闪烁定位 */
        const record = await getOcrCache(cur.book.id, page);
        if (!record || !record.words) return;
        const rects = C.matchWordRects(record.words, bookSearch.query);
        if (!rects.length) return;
        setTimeout(() => {
          const wrap = document.querySelector(
            `#pdf-stage .page-wrap[data-page="${page}"]`);
          const layer = wrap && wrap.querySelector(".hl-layer");
          if (!layer) return;
          for (const r of rects) {
            const d = document.createElement("div");
            d.className = "search-flash";
            d.style.left = r.x * 100 + "%"; d.style.top = r.y * 100 + "%";
            d.style.width = r.w * 100 + "%"; d.style.height = r.h * 100 + "%";
            layer.appendChild(d);
            setTimeout(() => d.remove(), 2000);
          }
        }, 500);
      }));
  }
  async function runBookSearch() {
    if (!cur) return;
    const query = $("#book-search-input").value.trim();
    if (!query) return;
    bookSearch.query = query;
    const token = ++bookSearch.token;
    const status = $("#book-search-status");
    $("#book-search-cancel").hidden = false;
    const gathered = await gatherSearchTexts(token, (p) => {
      status.textContent = t("bookSearchWorking", p, cur.doc.numPages);
    });
    $("#book-search-cancel").hidden = true;
    if (!gathered || token !== bookSearch.token) return;
    bookSearch.missing = gathered.missing;
    renderSearchResults(C.searchPages(gathered.texts, query),
      gathered.texts.length, cur.doc.numPages, gathered.missing);
  }
  async function ocrMissingAndSearch() {
    if (!cur || !bookSearch.missing.length) return;
    if (!(await askConfirm(t("bookSearchOcrWarn")))) return;
    const token = ++bookSearch.token;
    const status = $("#book-search-status");
    const missing = [...bookSearch.missing];
    $("#book-search-cancel").hidden = false;
    $("#book-search-ocr").hidden = true;
    for (let i = 0; i < missing.length; i++) {
      if (token !== bookSearch.token || !cur) {
        status.textContent = t("bookSearchCancelled");
        $("#book-search-cancel").hidden = true;
        return;
      }
      const p = missing[i];
      try {
        await runOcrPage(cur.doc, cur.book.id, p, (m) => {
          if (m.status === "recognizing text")
            status.textContent = t("bookSearchOcrWorking", p, i + 1, missing.length,
              Math.round(m.progress * 100));
        });
      } catch (_) { /* 单页失败跳过，继续后面的 */ }
    }
    $("#book-search-cancel").hidden = true;
    if (token !== bookSearch.token) return;
    const gathered = await gatherSearchTexts(token, null);
    if (!gathered) return;
    bookSearch.missing = gathered.missing;
    renderSearchResults(C.searchPages(gathered.texts, bookSearch.query),
      gathered.texts.length, cur.doc.numPages, gathered.missing);
  }
  async function appendToNote(text) {
    const editor = $("#note-editor");
    const stamp = `\n\n> ${t("notePageStamp", cur.page)}\n\n${text}\n`;
    editor.value = (editor.value || "") + stamp;
    await put("notes", { bookId: cur.book.id, text: editor.value, updatedAt: Date.now() });
    $("#note-status").textContent = t("savedLocal");
    renderNotePreview();
  }

  /* ---------- 事件绑定 ---------- */
  /* 打开站点自动续跑：未完成/已取消/已中断/失败的扫描书全部排队后台识别，
     不需要用户点任何按钮；本次会话取消的下次打开再自动续 */
  async function autoResumeOcr() {
    const all = await getAll("books").catch(() => []);
    for (const book of all) {
      const state = book.ocr && book.ocr.state;
      if (state === "skipped") continue;
      if (state === "done") {
        /* 备份恢复清了缓存时 done 名不副实，自动补齐 */
        const cached = await ocrCacheCount(book.id).catch(() => 0);
        if (!book.ocr.ocrDone || cached >= book.ocr.ocrDone) continue;
      }
      enqueuePreOcr(book);
    }
  }
  function bind() {
    autoResumeOcr().catch(() => {});
    const input = $("#pdf-input");
    input.addEventListener("change", () => { importFiles(input.files); input.value = ""; });
    const importBtn = $("#import-btn");
    if (importBtn) importBtn.addEventListener("click", () => input.click());
    const emptyImportBtn = $("#empty-import-btn");
    if (emptyImportBtn) emptyImportBtn.addEventListener("click", () => input.click());
    const importClose = $("#import-progress-close");
    if (importClose) importClose.addEventListener("click", () => hideImportProgress(0));
    const ocrPanelClose = () => { ocrPanelDismissed = true; renderOcrPanel(); };
    const ocrJobClose = $("#ocr-job-close");
    if (ocrJobClose) ocrJobClose.addEventListener("click", ocrPanelClose);
    const ocrJobBg = $("#ocr-job-background");
    if (ocrJobBg) ocrJobBg.addEventListener("click", ocrPanelClose);
    const ocrJobCancel = $("#ocr-job-cancel");
    if (ocrJobCancel) ocrJobCancel.addEventListener("click", () => {
      const job = preOcrActiveJob || preOcrQueue[0];
      if (job) cancelPreOcr(job.bookId);
    });
    const shelfSearch = $("#shelf-search"), shelfSort = $("#shelf-sort");
    if (shelfSort) shelfSort.value = shelf.sort;
    if (shelfSearch) shelfSearch.addEventListener("input", () => { shelf.query = shelfSearch.value; renderLibrary(); });
    if (shelfSort) shelfSort.addEventListener("change", () => {
      shelf.sort = shelfSort.value;
      localStorage.setItem("livebook-shelf-sort", shelf.sort);
      renderLibrary();
    });
    const shelfFilters = $("#shelf-filters");
    if (shelfFilters) shelfFilters.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-shelf-filter]");
      if (!btn) return;
      shelf.filter = C.normalizeShelfFilter(btn.dataset.shelfFilter);
      localStorage.setItem("livebook-shelf-filter", shelf.filter);
      renderLibrary();
    });
    const shelfViewBtn = $("#shelf-view-toggle");
    if (shelfViewBtn) shelfViewBtn.addEventListener("click", () => {
      shelf.view = shelf.view === "list" ? "grid" : "list";
      localStorage.setItem("livebook-shelf-view", shelf.view);
      renderLibrary();
    });
    const shelfReadMode = $("#shelf-readmode");
    if (shelfReadMode) {
      shelfReadMode.value = localStorage.getItem("livebook-read-mode") === "scroll" ? "scroll" : "single";
      shelfReadMode.addEventListener("change", () => setReadMode(shelfReadMode.value));
    }
    const annoSearch = $("#anno-search"), annoKind = $("#anno-kind");
    if (annoSearch) annoSearch.addEventListener("input", () => { annoFilter.query = annoSearch.value; if (cur) renderAnnotationList(); });
    if (annoKind) annoKind.addEventListener("change", () => { annoFilter.kind = annoKind.value; if (cur) renderAnnotationList(); });
    const annoExportBtn = $("#anno-export-md"), annoCopyBtn = $("#anno-copy-all");
    if (annoExportBtn) annoExportBtn.addEventListener("click", exportAnnotationsMarkdown);
    const annoMapBtn = $("#anno-to-map");
    if (annoMapBtn) annoMapBtn.addEventListener("click", annotationsToMap);
    if (annoCopyBtn) annoCopyBtn.addEventListener("click", copyAllAnnotations);
    const grid = $("#book-grid");
    const dropTargets = [grid, document.querySelector(".import-bar-wrap")].filter(Boolean);
    for (const target of dropTargets) {
      ["dragenter", "dragover"].forEach((e) => target.addEventListener(e, (ev) => {
        ev.preventDefault(); grid.classList.add("dragging");
        if (importBtn) importBtn.classList.add("dragging");
      }));
      ["dragleave", "drop"].forEach((e) => target.addEventListener(e, (ev) => {
        ev.preventDefault(); grid.classList.remove("dragging");
        if (importBtn) importBtn.classList.remove("dragging");
      }));
      target.addEventListener("drop", (ev) => importFiles(ev.dataTransfer.files));
    }
    /* 阅读卡：点遮罩关闭，Esc 关闭，Tab 在卡内循环 */
    const detailOverlay = $("#book-detail");
    detailOverlay.addEventListener("click", (e) => {
      if (e.target === detailOverlay || e.target.hasAttribute("data-detail-backdrop"))
        closeBookDetail();
    });
    document.addEventListener("keydown", (e) => {
      if (!detail || detailOverlay.hidden) return;
      if (e.key === "Escape") { e.preventDefault(); closeBookDetail(); return; }
      if (e.key !== "Tab") return;
      const focusables = [...detailOverlay.querySelectorAll(
        "a[href], button:not([disabled]), input:not([disabled])")]
        .filter((el) => el.offsetParent !== null);
      if (!focusables.length) return;
      const first = focusables[0], last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });

    $("#page-prev").addEventListener("click", () => { if (cur) gotoPage(cur.page - 1); showControls(); });
    $("#page-next").addEventListener("click", () => { if (cur) gotoPage(cur.page + 1); showControls(); });
    $("#page-input").addEventListener("change", (e) => gotoPage(+e.target.value));
    const pageSlider = $("#page-slider");
    pageSlider.addEventListener("input", () => {
      $("#page-input").value = pageSlider.value;
      $("#page-pct").textContent = Math.round((pageSlider.value / (cur ? cur.doc.numPages : 1)) * 100) + "%";
      showSliderPreview();
      showControls();
    });
    pageSlider.addEventListener("pointerdown", showSliderPreview);
    pageSlider.addEventListener("focus", showSliderPreview);
    pageSlider.addEventListener("blur", hideSliderPreview);
    pageSlider.addEventListener("change", () => { hideSliderPreview(); gotoPage(+pageSlider.value); });
    $("#toggle-outline").addEventListener("click", () => setPanel("outline", !ui.outline));
    $("#toggle-search").addEventListener("click", () =>
      setBookSearch($("#book-search").hidden));
    $("#book-search-close").addEventListener("click", () => setBookSearch(false));
    $("#book-search-go").addEventListener("click", runBookSearch);
    $("#book-search-input").addEventListener("keydown", (e) => {
      if (e.key === "Enter") runBookSearch();
      if (e.key === "Escape") setBookSearch(false);
    });
    $("#book-search-ocr").addEventListener("click", ocrMissingAndSearch);
    $("#book-search-cancel").addEventListener("click", () => {
      bookSearch.token++;
      $("#book-search-cancel").hidden = true;
      $("#book-search-status").textContent = t("bookSearchCancelled");
    });
    $("#toggle-notes").addEventListener("click", () => setPanel("notes", !ui.notes));
    $("#toggle-bookmark").addEventListener("click", toggleCurrentBookmark);
    $("#toggle-settings").addEventListener("click", () => setSettingsOpen(!settingsOpen));
    $("#reader-settings-close").addEventListener("click", () => setSettingsOpen(false));
    $("#reader-settings-backdrop").addEventListener("click", () => setSettingsOpen(false));
    document.querySelectorAll("[data-paper]").forEach((btn) =>
      btn.addEventListener("click", () => {
        readerSettings.paper = btn.dataset.paper;
        saveReaderSettings();
      }));
    document.querySelectorAll("[data-read-mode]").forEach((btn) =>
      btn.addEventListener("click", () => { setReadMode(btn.dataset.readMode); applyReaderSettings(); }));
    $("#brightness-slider").addEventListener("input", (e) => {
      readerSettings.brightness = C.normalizeReaderSettings(
        { brightness: +e.target.value }).brightness;
      saveReaderSettings();
    });
    applyReaderSettings();
    /* 面板头部：目录/笔记切换（移动端互斥）与关闭；遮罩点击关闭 */
    document.querySelectorAll("[data-panel-tab]").forEach((btn) =>
      btn.addEventListener("click", () => setPanel(btn.dataset.panelTab, true)));
    document.querySelectorAll("[data-close-panels]").forEach((btn) =>
      btn.addEventListener("click", closePanels));
    const backdrop = $("#reader-backdrop");
    if (backdrop) backdrop.addEventListener("click", closePanels);
    /* 移动端键盘弹起：抽屉高度跟随 visualViewport，输入区不被键盘遮住 */
    if (window.visualViewport) {
      const syncVvh = () => document.documentElement.style.setProperty(
        "--vvh", Math.round(window.visualViewport.height) + "px");
      window.visualViewport.addEventListener("resize", syncVvh);
      syncVvh();
    }
    $("#notes-panel").addEventListener("focusin", (e) => {
      if (!isMobilePanels()) return;
      setTimeout(() => e.target.scrollIntoView({ block: "nearest" }), 250);
    });
    /* 提取文字在笔记面板里；导出批注版在书架 ⋯ 菜单，阅读页不堆按钮 */
    $("#extract-text").addEventListener("click", extractText);
    const controls = $("#reader-controls");
    controls.addEventListener("mouseenter", () => { controlsHover = true; showControls(); });
    controls.addEventListener("mouseleave", () => { controlsHover = false; scheduleHideControls(); });
    controls.addEventListener("focusin", showControls);
    controls.addEventListener("focusout", scheduleHideControls);
    controls.addEventListener("pointerdown", showControls);
    /* 桌面：鼠标移到顶部浮出控制条 */
    $("#book-reader").addEventListener("mousemove", (e) => {
      if (e.clientY < 72) showControls();
    });
    $("#ocr-close").addEventListener("click", () => { $("#ocr-panel").hidden = true; });
    $("#ocr-copy").addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText($("#ocr-text").value);
        $("#ocr-status").textContent = t("copied");
      } catch (e) { $("#ocr-status").textContent = t("copyFailed", e.message); }
    });
    $("#ocr-to-note").addEventListener("click", async () => {
      if (!$("#ocr-text").value.trim()) return;
      await appendToNote($("#ocr-text").value.trim());
      if (!ui.notes) setPanel("notes", true);
      $("#ocr-status").textContent = t("savedToNote");
    });

    document.addEventListener("keydown", (e) => {
      if ($("#book-reader").hidden) return;
      if (e.key === "Escape") {
        if (settingsOpen) { setSettingsOpen(false); return; }
        if (ui.outline || ui.notes) closePanels();
        $("#anno-pop").hidden = true;
        clearSlideSelection();
        hideControls();
        return;
      }
      if (!cur || /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
      if (e.key === " " && document.activeElement.closest &&
          document.activeElement.closest("button, a")) return; /* 空格留给聚焦的按钮 */
      if (e.key === "ArrowLeft" || e.key === "PageUp") gotoPage(cur.page - 1);
      if (e.key === "ArrowRight" || e.key === "PageDown" || e.key === " ") { e.preventDefault(); gotoPage(cur.page + 1); }
      if (e.key === "+" || e.key === "=") zoomTo(cur.scale * 1.2);
      if (e.key === "-" || e.key === "_") zoomTo(cur.scale / 1.2);
      if (e.key === "0") zoomReset();
    });
    let resizeTimer = null;
    window.addEventListener("resize", () => {
      if (slideSel && !slideSel.dragging) {
        lastSelBox = selectionViewportBox();
        repositionSelectionTools();
      }
      if (!cur || $("#book-reader").hidden) return;
      if (cur.mode !== "width" && cur.mode !== "height") return;
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(renderPage, 180);
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) { flushReadTime(); saveProgress(); }
      else readTickAt = Date.now(); /* 回到前台重新计时，后台时间不算阅读 */
    });
    window.addEventListener("beforeunload", () => { flushReadTime(); saveProgress(); });

    /* 滑词选字 -> 操作条；点击高亮 -> 评论弹窗；拖动平移（放大时） */
    const stage = $("#pdf-stage");
    let lastTap = null;
    /* 长按不弹系统菜单/整页选区，滑词由我们接管 */
    stage.addEventListener("contextmenu", (e) => {
      if (e.target.closest(".page-wrap")) e.preventDefault();
    });
    stage.addEventListener("scroll", () => {
      if (slideSel && !slideSel.dragging && !$("#sel-tools").hidden) {
        lastSelBox = selectionViewportBox();
        repositionSelectionTools();
      }
    }, { passive: true });
    stage.addEventListener("click", (e) => {
      if (e.target.closest("[data-dismiss-scan]")) {
        localStorage.setItem("livebook-scan-hint-dismissed", "1");
        updateScanHint();
        return;
      }
      if (Date.now() < suppressClickUntil) return;
      if (e.target.closest(".sel-handle")) return;
      if (!cur) return;
      /* 已有选区时点页面先取消选区，不翻页不切控制条 */
      if (slideSel && !slideSel.dragging) { clearSlideSelection(); return; }
      if (e.target.closest("button, a, input, select, textarea")) return;
      /* 批注在 PDF 页面内：点高亮就地弹出评论 */
      const wrap = e.target.closest(".page-wrap");
      if (wrap) {
        const wrapRect = wrap.getBoundingClientRect();
        const fx = (e.clientX - wrapRect.left) / wrapRect.width;
        const fy = (e.clientY - wrapRect.top) / wrapRect.height;
        const hit = C.hitAnnotation(cur.annotations, +wrap.dataset.page, fx, fy);
        if (hit) { openAnnotationPopover(hit, e.clientX, e.clientY); return; }
      }
      $("#anno-pop").hidden = true;
      const stageRect = stage.getBoundingClientRect();
      const zone = C.tapZone(e.clientX - stageRect.left, stageRect.width);
      const now = Date.now();
      const isDouble = lastTap && now - lastTap.t < 320 &&
        Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 48;
      lastTap = { t: now, x: e.clientX, y: e.clientY };
      if (cur.readMode === "single" && !isZoomed() && zone !== "center") {
        gotoPage(cur.page + (zone === "next" ? 1 : -1)); /* 点左右边缘翻页 */
        return;
      }
      if (isDouble) { doubleTapZoom(e.clientX, e.clientY); lastTap = null; return; }
      toggleControls(); /* 点中央（连续/放大时点任意处）切换控制条 */
    });

    /* ---------- 触摸手势：滑翻页 / 捏合缩放 / 长按选字不抢 ----------
       iOS Safari：touchstart/touchend passive，touchmove 非 passive 且只在
       确认横滑或捏合时 preventDefault；连续模式与放大平移全程原生滚动。 */
    let gesture = null;
    const inner = () => stage.querySelector(".stage-inner");
    const resetInnerTransform = (animate) => {
      const el = inner();
      if (!el) return;
      el.style.transition = animate ? "transform .18s ease" : "";
      el.style.transform = "";
      if (animate) setTimeout(() => { el.style.transition = ""; }, 200);
    };
    const touchDist = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    stage.addEventListener("touchstart", (e) => {
      if (!cur) return;
      if (e.target.closest(".sel-handle")) return; /* 手柄拖动走 pointer 事件 */
      if (e.touches.length === 2) {
        if (gesture && gesture.longTimer) clearTimeout(gesture.longTimer);
        if (slideSel && slideSel.dragging === "slide") slideSel.dragging = null; /* 捏合优先 */
        resetInnerTransform(false);
        gesture = { type: "pinch", startDist: touchDist(e.touches[0], e.touches[1]),
          startScale: cur.scale, pendingScale: cur.scale,
          cx: (e.touches[0].clientX + e.touches[1].clientX) / 2,
          cy: (e.touches[0].clientY + e.touches[1].clientY) / 2 };
        suppressClickUntil = Date.now() + 400;
      } else if (e.touches.length === 1) {
        const t0 = e.touches[0];
        gesture = { type: "track", x: t0.clientX, y: t0.clientY, t: Date.now(),
          moved: 0, locked: null, longPress: false, selecting: false, longTimer: null };
        gesture.longTimer = setTimeout(() => {
          if (!gesture || gesture.type !== "track") return;
          if (!C.shouldActivateSlideSelect({ pointerType: "touch",
            dt: Date.now() - gesture.t, moved: gesture.moved })) return;
          gesture.longPress = true; /* 长按进滑词：之后不翻页不滚动 */
          gesture.selecting = startSlideSelection(gesture.x, gesture.y);
          if (gesture.selecting) {
            suppressClickUntil = Date.now() + 600;
            if (navigator.vibrate) navigator.vibrate(10);
          } else {
            /* 扫描页 OCR 还没好：不选整页，催后台 OCR 并保留提示 */
            scheduleOcrAround();
            updateScanHint();
          }
        }, 380);
      }
    }, { passive: true });
    stage.addEventListener("touchmove", (e) => {
      if (e.target.closest(".sel-handle")) { e.preventDefault(); return; }
      if (!cur || !gesture) return;
      if (gesture.type === "pinch" && e.touches.length === 2) {
        e.preventDefault();
        const dist = touchDist(e.touches[0], e.touches[1]);
        gesture.pendingScale = C.pinchScale(gesture.startDist, dist, gesture.startScale);
        gesture.cx = (e.touches[0].clientX + e.touches[1].clientX) / 2;
        gesture.cy = (e.touches[0].clientY + e.touches[1].clientY) / 2;
        const el = inner();
        if (el) {
          const r = el.getBoundingClientRect();
          el.style.transition = "";
          el.style.transformOrigin = (gesture.cx - r.left) + "px " + (gesture.cy - r.top) + "px";
          el.style.transform = "scale(" + (gesture.pendingScale / gesture.startScale) + ")";
        }
        return;
      }
      if (gesture.type !== "track" || e.touches.length !== 1) return;
      const t0 = e.touches[0];
      const dx = t0.clientX - gesture.x, dy = t0.clientY - gesture.y;
      gesture.moved = Math.max(gesture.moved, Math.hypot(dx, dy));
      if (gesture.moved > 12 && gesture.longTimer) { clearTimeout(gesture.longTimer); gesture.longTimer = null; }
      if (gesture.selecting) {
        /* 滑词中：逐词扩展选区，绝不翻页/滚动 */
        e.preventDefault();
        updateSlideSelection(t0.clientX, t0.clientY);
        suppressClickUntil = Date.now() + 600;
        return;
      }
      if (gesture.longPress) { e.preventDefault(); return; }
      if (cur.readMode === "scroll" || isZoomed()) return; /* 原生滚动/平移，不拦截 */
      if (!gesture.locked && Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.3)
        gesture.locked = "swipe";
      if (gesture.locked === "swipe") {
        e.preventDefault();
        const atEdge = (dx > 0 && cur.page <= 1) || (dx < 0 && cur.page >= cur.doc.numPages);
        const el = inner();
        if (el) {
          el.style.transition = "";
          el.style.transform = "translateX(" + (atEdge ? dx * 0.35 : dx) + "px)"; /* 跟手，首末页阻尼 */
        }
        suppressClickUntil = Date.now() + 400;
      }
    }, { passive: false });
    const endGesture = (e) => {
      if (!cur || !gesture) return;
      if (gesture.longTimer) clearTimeout(gesture.longTimer);
      if (gesture.type === "pinch") {
        if (e.touches && e.touches.length >= 2) return;
        const { pendingScale, startScale, cx, cy } = gesture;
        gesture = null;
        suppressClickUntil = Date.now() + 400;
        /* 缩到适宽以下松手回弹适宽（Apple Books 式），不停在小图 */
        const snapped = C.snapZoom(pendingScale, fitWidthScale());
        if (snapped !== pendingScale) {
          const el = inner();
          if (el) {
            const r = el.getBoundingClientRect();
            el.style.transition = "transform .22s cubic-bezier(.2,.8,.25,1)";
            el.style.transformOrigin = (cx - r.left) + "px " + (cy - r.top) + "px";
            el.style.transform = "scale(" + (snapped / startScale) + ")";
            setTimeout(() => { resetInnerTransform(false); if (cur) zoomReset(); }, 230);
          } else zoomReset();
        } else {
          resetInnerTransform(false);
          if (Math.abs(pendingScale / startScale - 1) > 0.02) zoomTo(pendingScale, cx, cy);
        }
        if (slideSel && !slideSel.dragging) showSelectionTools();
        return;
      }
      const g = gesture;
      gesture = null;
      if (g.selecting) {
        suppressClickUntil = Date.now() + 600;
        finishSlideSelection(); /* 松手出批注条 */
        return;
      }
      if (g.longPress) { suppressClickUntil = Date.now() + 400; return; }
      if (g.locked === "swipe") {
        const t0 = e.changedTouches && e.changedTouches[0];
        const dx = t0 ? t0.clientX - g.x : 0, dy = t0 ? t0.clientY - g.y : 0;
        const dir = C.classifySwipe(dx, dy, Date.now() - g.t, stage.clientWidth);
        resetInnerTransform(!dir);
        suppressClickUntil = Date.now() + 400;
        if (dir) gotoPage(cur.page + (dir === "next" ? 1 : -1));
        return;
      }
      /* 单页上下滑到页顶/页底再滑翻页（页内滚动不抢） */
      if (!g.longPress && cur.readMode === "single" && !isZoomed() && e.changedTouches && e.changedTouches[0]) {
        const t0 = e.changedTouches[0];
        const atTop = stage.scrollTop <= 4;
        const atBottom = stage.scrollTop + stage.clientHeight >= stage.scrollHeight - 4;
        const dir = C.classifyVerticalSwipe(t0.clientX - g.x, t0.clientY - g.y, atTop, atBottom);
        if (dir) { suppressClickUntil = Date.now() + 400; gotoPage(cur.page + (dir === "next" ? 1 : -1)); }
      }
    };
    stage.addEventListener("touchend", endGesture, { passive: true });
    stage.addEventListener("touchcancel", () => {
      if (gesture && gesture.longTimer) clearTimeout(gesture.longTimer);
      if (gesture && gesture.selecting) finishSlideSelection();
      gesture = null;
      resetInnerTransform(true);
    }, { passive: true });

    /* 桌面滚轮：Ctrl/⌘+滚轮缩放；单页整页可见时滚轮翻页（带冷却防连翻） */
    let wheelZoom = null, wheelFlipAt = 0, wheelAcc = 0;
    stage.addEventListener("wheel", (e) => {
      if (!cur) return;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        if (!wheelZoom) wheelZoom = { scale: cur.scale, cx: e.clientX, cy: e.clientY, timer: null };
        wheelZoom.scale = C.clampScale(wheelZoom.scale * Math.exp(-e.deltaY * 0.002));
        wheelZoom.cx = e.clientX; wheelZoom.cy = e.clientY;
        const el = inner();
        if (el) {
          const r = el.getBoundingClientRect();
          el.style.transformOrigin = (e.clientX - r.left) + "px " + (e.clientY - r.top) + "px";
          el.style.transform = "scale(" + (wheelZoom.scale / cur.scale) + ")";
        }
        clearTimeout(wheelZoom.timer);
        wheelZoom.timer = setTimeout(() => {
          const z = wheelZoom; wheelZoom = null;
          resetInnerTransform(false);
          const snappedW = C.snapZoom(z.scale, fitWidthScale());
          if (snappedW !== z.scale) zoomReset(); else zoomTo(z.scale, z.cx, z.cy);
        }, 140);
        return;
      }
      if (cur.readMode === "single" && stage.scrollHeight <= stage.clientHeight + 4) {
        wheelAcc += e.deltaY;
        if (Math.abs(wheelAcc) > 60 && Date.now() - wheelFlipAt > 600) {
          wheelFlipAt = Date.now();
          gotoPage(cur.page + (wheelAcc > 0 ? 1 : -1));
          wheelAcc = 0;
        }
      }
    }, { passive: false });
    let scrollTimer = null;
    stage.addEventListener("scroll", () => {
      if (!cur || cur.readMode !== "scroll") return;
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(() => {
        const stageRect = stage.getBoundingClientRect();
        let best = cur.page, bestDist = Infinity;
        stage.querySelectorAll(".page-wrap").forEach((w) => {
          const r = w.getBoundingClientRect();
          const dist = Math.abs(r.top - stageRect.top - 20);
          if (r.bottom > stageRect.top && dist < bestDist) { bestDist = dist; best = +w.dataset.page; }
        });
        if (best !== cur.page) { cur.page = best; updatePageUi(); saveProgress(); markCurrentAnnotations(); }
      }, 120);
    });
    let pan = null, mouseCandidate = null, mouseSelecting = false;
    stage.addEventListener("pointerdown", (e) => {
      if (e.target.closest(".sel-handle")) return;
      if (e.pointerType === "touch") return; /* 触摸走上面的手势（长按滑词） */
      if (e.button !== 0) return;
      pan = { x: e.clientX, y: e.clientY, sl: stage.scrollLeft, st: stage.scrollTop, moved: false };
      /* 鼠标/笔拖动直接滑词；Alt+拖动仍是平移；单击不拖仍走点按翻页 */
      mouseCandidate = (!e.altKey && e.target.closest(".page-wrap") &&
        !e.target.closest("button, a, input, select, textarea"))
        ? { x: e.clientX, y: e.clientY } : null;
      mouseSelecting = false;
    });
    stage.addEventListener("pointermove", (e) => {
      if (e.pointerType === "touch") return;
      if (mouseCandidate && e.buttons === 1) {
        const moved = Math.hypot(e.clientX - mouseCandidate.x, e.clientY - mouseCandidate.y);
        if (!mouseSelecting && C.shouldActivateSlideSelect(
          { pointerType: e.pointerType, moved })) {
          mouseSelecting = startSlideSelection(mouseCandidate.x, mouseCandidate.y);
          if (!mouseSelecting) mouseCandidate = null;
        }
        if (mouseSelecting) {
          e.preventDefault();
          updateSlideSelection(e.clientX, e.clientY);
          suppressClickUntil = Date.now() + 600;
          return;
        }
      }
      if (!pan || e.buttons !== 1) return;
      const dx = e.clientX - pan.x, dy = e.clientY - pan.y;
      if (Math.abs(dx) + Math.abs(dy) > 6 && e.altKey) {
        pan.moved = true;
        stage.scrollLeft = pan.sl - dx;
        stage.scrollTop = pan.st - dy;
      }
    });
    const endMouseSelect = () => {
      if (mouseSelecting) {
        suppressClickUntil = Date.now() + 600;
        finishSlideSelection();
      }
      mouseCandidate = null;
      mouseSelecting = false;
      pan = null;
    };
    stage.addEventListener("pointerup", endMouseSelect);
    stage.addEventListener("pointercancel", endMouseSelect);

    document.querySelectorAll("[data-hl-color]").forEach((b) =>
      b.addEventListener("click", () => addAnnotation("highlight", b.dataset.hlColor, "")));
    $("#sel-underline").addEventListener("click", () => addAnnotation("underline", hlColor(), ""));
    $("#sel-copy").addEventListener("click", async () => {
      try {
        if (pendingSelection) await navigator.clipboard.writeText(pendingSelection.quote);
        showToast(t("copied"));
      } catch (e) { showToastMsg(t("copyFailed", e.message)); }
      clearSlideSelection();
    });
    $("#sel-comment").addEventListener("click", () => {
      $("#sel-comment-row").hidden = false;
      repositionSelectionTools(); /* 评论行展开后仍不遮选区 */
      $("#sel-comment-input").focus();
    });
    $("#sel-comment-save").addEventListener("click", () =>
      addAnnotation("highlight", hlColor(), $("#sel-comment-input").value.trim()));

    $("#note-editor").addEventListener("input", () => {
      if (!cur) return;
      renderNotePreview();
      $("#note-status").textContent = t("saving");
      clearTimeout(noteTimer);
      noteTimer = setTimeout(async () => {
        try {
          await put("notes", { bookId: cur.book.id, text: $("#note-editor").value, updatedAt: Date.now() });
          $("#note-status").textContent = t("savedLocal");
        } catch (e) { $("#note-status").textContent = t("saveFailed", e.message); }
      }, 500);
    });
    const wikiBtn = $("#note-wiki-insert");
    if (wikiBtn) wikiBtn.addEventListener("click", insertWikiLink);
    document.querySelectorAll("[data-note-tab]").forEach((b) =>
      b.addEventListener("click", () => {
        document.querySelectorAll("[data-note-tab]").forEach((x) => {
          x.classList.toggle("active", x === b);
          x.setAttribute("aria-pressed", x === b ? "true" : "false");
        });
        $("#note-editor").hidden = b.dataset.noteTab !== "edit";
        $("#note-preview").hidden = b.dataset.noteTab !== "preview";
      }));
  }

  function show(view, bookId, target) {
    $("#home").hidden = view !== "home";
    $("#reader").hidden = view !== "doc";
    $("#library").hidden = view !== "library";
    $("#book-reader").hidden = view !== "book";
    $("#mindmaps").hidden = true;
    $("#map-editor").hidden = true;
    $("#labs").hidden = true;
    $("#lab-editor").hidden = true;
    const dataPage = $("#data"); if (dataPage) dataPage.hidden = true;
    document.body.classList.toggle("reading", view === "book");
    if (view !== "library") closeBookDetail(false);
    document.querySelectorAll(".topnav a, .tabbar a").forEach((a) => {
      const on = a.dataset.nav === "library" && (view === "library" || view === "book");
      a.classList.toggle("active", on);
      if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });
    if (view === "library") {
      document.title = t("navLibrary") + " · LiveBook";
      renderLibrary().catch((e) => { $("#book-empty").hidden = false; $("#book-empty").textContent = t("listLoadFailed", e.message); });
    }
    if (view !== "book") {
      stopReadTimer();
      hideSliderPreview();
      setSettingsOpen(false);
      clearTimeout(controlsTimer);
      $("#book-reader").classList.remove("controls-visible", "panel-open");
    }
    if (view === "book") {
      /* 已打开同一本书时深链只跳页/闪批注/开笔记，不整本重开 */
      if (cur && cur.book.id === bookId && cur.doc) {
        if (target && target.page) gotoPage(target.page);
        if (target && target.anno) {
          setTimeout(() => renderHighlights(target.anno), 350);
          setTimeout(() => renderHighlights(), 2400);
        }
        if (target && target.note) {
          setPanel("notes", true);
          document.querySelector('[data-note-tab="preview"]')?.click();
        }
        showControls();
        return;
      }
      $("#book-title").textContent = t("loading");
      $("#pdf-stage").innerHTML = `<div class="skeleton skeleton-page"></div>`;
      showControls();
      openBook(bookId, target).catch((e) => { $("#book-title").textContent = t("listLoadFailed", e.message); });
    }
  }
  document.addEventListener("livebook-lang", () => {
    if (!$("#library").hidden) {
      document.title = t("navLibrary") + " · LiveBook";
      renderLibrary().catch(() => {});
    }
    renderOcrPanel();
    if (detail && !$("#book-detail").hidden) refreshBookDetail().catch(() => {});
    if (!$("#book-reader").hidden && cur) {
      renderSlideSelection();
      renderAnnotationList();
      renderBookmarkList();
      applyReaderSettings();
      renderNotePreview();
      renderOutlineRows(); markOutline();
      const hintSpan = document.querySelector("#scan-hint span");
      if (hintSpan) hintSpan.textContent = t("scanHint");
      const dismissBtn = document.querySelector("[data-dismiss-scan]");
      if (dismissBtn) dismissBtn.setAttribute("aria-label", t("dismissHint"));
    }
  });
  bind();
  return { show };
})() : null;
if (LB) window.LiveBookLibrary = LB;
