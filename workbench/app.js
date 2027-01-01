"use strict";

/* ---------- 纯逻辑（Node 可测）：Markdown 渲染、搜索高亮与摘要 ---------- */
const DocCore = (() => {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  /* 双链目标解析（模仿 Obsidian）：[[书名]] / [[导图:名]] / [[实验:名]] /
     [[书名#第12页]] / [[目标|别名]]。kind 为空时按书>导图>实验顺序找。 */
  function parseWikiTarget(raw) {
    let target = String(raw || "").trim();
    let kind = null;
    const km = target.match(/^(书|书籍|book|导图|思维导图|map|mindmap|实验|lab)\s*[:：]\s*(.+)$/i);
    if (km) {
      const k = km[1].toLowerCase();
      kind = (k === "书" || k === "书籍" || k === "book") ? "book"
        : (k === "实验" || k === "lab") ? "lab" : "map";
      target = km[2].trim();
    }
    let page = null;
    const pm = target.match(/^(.*?)\s*#\s*(?:第\s*)?(\d+)\s*(?:页)?$/);
    if (pm && pm[1].trim()) { target = pm[1].trim(); page = Math.max(1, parseInt(pm[2], 10)); }
    return { kind, title: target, page };
  }
  const wikiNorm = (v) => String(v || "").trim().replace(/\.pdf$/i, "").toLowerCase();
  function resolveWiki(raw, targets) {
    const { kind, title, page } = parseWikiTarget(raw);
    if (!title) return null;
    const order = { book: 0, map: 1, lab: 2 };
    const hit = (targets || [])
      .filter((x) => x && x.href && (!kind || x.kind === kind) && wikiNorm(x.title) === wikiNorm(title))
      .sort((a, b) => (order[a.kind] ?? 9) - (order[b.kind] ?? 9))[0];
    if (!hit) return null;
    if (page && hit.kind === "book")
      return hit.href + (hit.href.includes("?") ? "&" : "?") + "page=" + page;
    return hit.href;
  }
  function inline(s, opts) {
    opts = opts || {};
    /* 先把行内代码与双链摘出来占位，代码里的 ** / [[]] 不参与解析 */
    const codes = [], wikis = [];
    const stripped = String(s).replace(/[\u0000\u0001]/g, "")
      .replace(/`([^`]+)`/g, (m, code) => {
        codes.push(code);
        return "\u0000" + (codes.length - 1) + "\u0000";
      })
      .replace(/\[\[([^\]\n|]+)(?:\|([^\]\n]+))?\]\]/g, (m, target, alias) => {
        wikis.push({ target: target.trim(), alias: (alias || "").trim() });
        return "\u0001" + (wikis.length - 1) + "\u0001";
      });
    return esc(stripped)
      .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, '<img alt="$1" src="$2">')
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, text, href) =>
        href.endsWith(".md") && !/^https?:/.test(href)
          ? `<a href="#/doc/${href.replace(/^(\.\/|\.\.\/)+/, "")}">${text}</a>`
          : `<a href="${href}" target="_blank" rel="noopener">${text}</a>`)
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>")
      .replace(/~~([^~]+)~~/g, "<del>$1</del>")
      .replace(/\u0001(\d+)\u0001/g, (m, n) => {
        const w = wikis[Number(n)];
        const label = esc(w.alias || w.target);
        const href = opts.wiki ? opts.wiki(w.target) : null;
        return href
          ? `<a class="wiki-link" href="${esc(href)}">${label}</a>`
          : `<span class="wiki-link is-missing" title="${esc(opts.wikiMissing || "")}">${label}</span>`;
      })
      .replace(/\u0000(\d+)\u0000/g, (m, n) => "<code>" + esc(codes[Number(n)]) + "</code>");
  }

  /* ctx 跨引用块递归共享：标题 id 全文唯一，引用块内标题不进目录 */
  function renderMarkdown(md, opts, ctx) {
    opts = opts || {};
    ctx = ctx || { nextId: 0, toc: [], depth: 0 };
    const copyLabel = opts.copyLabel || "复制";
    const lines = String(md).replace(/\r\n/g, "\n").split("\n");
    const html = [];
    let i = 0;
    const isTableSep = (s) => /^\s*\|?[\s:|-]+\|?\s*$/.test(s) && s.includes("-");
    const cells = (s) => s.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());

    while (i < lines.length) {
      const line = lines[i];
      if (/^```/.test(line)) {
        const buf = [];
        i++;
        while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
        i++;
        html.push(`<div class="code-block"><button type="button" class="code-copy" data-copy-code>${esc(copyLabel)}</button><pre><code>${esc(buf.join("\n"))}</code></pre></div>`);
      } else if (/^(#{1,6})\s+/.test(line)) {
        const [, hashes, text] = line.match(/^(#{1,6})\s+(.*)$/);
        const level = hashes.length;
        const id = "h-" + ctx.nextId++;
        if (ctx.depth === 0 && (level === 2 || level === 3))
          ctx.toc.push({ id, level, text: text.replace(/[*`]/g, "") });
        html.push(`<h${level} id="${id}">${inline(text, opts)}</h${level}>`);
        i++;
      } else if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) {
        html.push("<hr>"); i++;
      } else if (line.includes("|") && i + 1 < lines.length && isTableSep(lines[i + 1])) {
        const head = cells(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].includes("|") && lines[i].trim()) rows.push(cells(lines[i++]));
        html.push("<table><thead><tr>" + head.map((c) => `<th>${inline(c, opts)}</th>`).join("") +
          "</tr></thead><tbody>" +
          rows.map((r) => "<tr>" + r.map((c) => `<td>${inline(c, opts)}</td>`).join("") + "</tr>").join("") +
          "</tbody></table>");
      } else if (/^\s*>\s?/.test(line)) {
        const buf = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) buf.push(lines[i++].replace(/^\s*>\s?/, ""));
        ctx.depth++;
        const inner = renderMarkdown(buf.join("\n"), opts, ctx).html;
        ctx.depth--;
        html.push(`<blockquote>${inner}</blockquote>`);
      } else if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
        const ordered = /^\s*\d+[.)]/.test(line);
        const items = [];
        while (i < lines.length && (/^\s*([-*+]|\d+[.)])\s+/.test(lines[i]) || (/^\s{2,}\S/.test(lines[i]) && items.length))) {
          if (/^\s*([-*+]|\d+[.)])\s+/.test(lines[i])) {
            items.push(lines[i].replace(/^\s*([-*+]|\d+[.)])\s+/, "").replace(/^\[( |x)\]\s*/i, (m, c) => (c.toLowerCase() === "x" ? "☑ " : "☐ ")));
          } else {
            items[items.length - 1] += " " + lines[i].trim();
          }
          i++;
        }
        const tag = ordered ? "ol" : "ul";
        html.push(`<${tag}>` + items.map((t) => `<li>${inline(t, opts)}</li>`).join("") + `</${tag}>`);
      } else if (!line.trim()) {
        i++;
      } else {
        const buf = [line.trim()];
        i++;
        while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|```|\s*>|\s*([-*+]|\d+[.)])\s)/.test(lines[i])) buf.push(lines[i++].trim());
        html.push(`<p>${inline(buf.join(" "), opts)}</p>`);
      }
    }
    return { html: html.join("\n"), toc: ctx.toc };
  }

  /* 搜索命中高亮：按原文位置切段转义，命中段包 <mark>，查询含特殊字符也安全 */
  function highlightHtml(text, query) {
    const raw = String(text ?? "");
    const q = String(query || "").trim();
    if (!q) return esc(raw);
    const lower = raw.toLowerCase(), needle = q.toLowerCase();
    let out = "", pos = 0;
    for (;;) {
      const hit = lower.indexOf(needle, pos);
      if (hit < 0) break;
      out += esc(raw.slice(pos, hit)) + "<mark>" + esc(raw.slice(hit, hit + q.length)) + "</mark>";
      pos = hit + q.length;
    }
    return out + esc(raw.slice(pos));
  }
  /* 正文命中摘要：取首个命中点前后上下文，而不是固定开头摘要 */
  function searchSnippet(text, query, radius) {
    radius = radius == null ? 60 : radius;
    const flat = String(text ?? "").replace(/\s+/g, " ").trim();
    const q = String(query || "").trim();
    if (!q) return { text: flat.slice(0, radius * 2), matched: false };
    const hit = flat.toLowerCase().indexOf(q.toLowerCase());
    if (hit < 0) return { text: flat.slice(0, radius * 2), matched: false };
    const start = Math.max(0, hit - radius);
    const end = Math.min(flat.length, hit + q.length + radius);
    return {
      text: (start > 0 ? "…" : "") + flat.slice(start, end) + (end < flat.length ? "…" : ""),
      matched: true,
    };
  }
  /* 目录当前章节：最后一个顶部已滚过判定线的标题下标，无则 -1 */
  function currentTocIndex(offsets, scrollY, lead) {
    lead = lead == null ? 80 : lead;
    let idx = -1;
    for (let i = 0; i < offsets.length; i++) if (offsets[i] <= scrollY + lead) idx = i;
    return idx;
  }
  /* 阅读位置记忆裁剪：只留最近 keep 篇 */
  function pruneScrollMemory(map, keep) {
    const entries = Object.entries(map || {}).sort((a, b) => (b[1].at || 0) - (a[1].at || 0));
    return Object.fromEntries(entries.slice(0, keep || 50));
  }

  /* 卡片摘要：原文比摘要长时补省略号，不硬截断 */
  function excerptText(excerpt, fullLength) {
    const text = String(excerpt ?? "");
    if (fullLength != null && fullLength > text.length && !text.endsWith("…")) return text + "…";
    return text;
  }
  /* 路由分类：非文档路由首屏不等文档索引，深链直达书架/导图/实验/数据；
     默认首页是书架（空 hash / #/ 都进书架），文档不在导航露出，
     只保留 #/docs 列表与 #/doc/... 正文深链 */
  function routeKind(hash) {
    const h = String(hash || "");
    if (h === "" || h === "#/" || h === "#/library") return "library";
    if (h === "#/docs") return "home";
    if (h === "#/mindmaps") return "mindmaps";
    if (h === "#/data") return "data";
    if (h === "#/labs") return "labs";
    if (/^#\/lab\//.test(h)) return "lab";
    if (/^#\/mindmap\//.test(h)) return "mindmap";
    if (/^#\/book\//.test(h)) return "book";
    if (/^#\/doc\//.test(h)) return "doc";
    return "library";
  }
  /* 全局搜索分组：标题命中排前、正文命中排后，每组限量；空组不返回 */
  function globalSearchGroups(query, sources, limit) {
    const q = String(query || "").trim().toLowerCase();
    if (!q) return [];
    limit = limit || 6;
    /* #标签 语法（模仿 Obsidian）：按批注标签精确/前缀找，正文含 #标签 的排后 */
    const tagQ = q.startsWith("#") && q.length > 1 ? q.slice(1).trim() : "";
    return Object.entries(sources || {}).map(([key, items]) => {
      const scored = [];
      for (const it of items || []) {
        const title = String(it.title || "");
        const text = String(it.text || "");
        const tags = (it.tags || []).map((x) => String(x).toLowerCase());
        if (tagQ) {
          if (tags.some((x) => x === tagQ)) scored.push({ ...it, rank: 0 });
          else if (tags.some((x) => x.startsWith(tagQ) || x.includes(tagQ))) scored.push({ ...it, rank: 1 });
          else if (text.toLowerCase().includes("#" + tagQ)) scored.push({ ...it, rank: 2 });
        } else if (title.toLowerCase().includes(q)) scored.push({ ...it, rank: 0 });
        else if (text.toLowerCase().includes(q) || tags.some((x) => x.includes(q))) scored.push({ ...it, rank: 1 });
      }
      scored.sort((a, b) => a.rank - b.rank);
      return { key, items: scored.slice(0, limit) };
    }).filter((g) => g.items.length);
  }
  /* 路由依赖的模块全局名：defer 脚本下载有先后，app.js 的定时路由可能
     在 library.js 等模块执行前触发，模块未就绪时 route() 须等它就绪重路由，
     否则 show 为空操作、深链停在默认书架 */
  function routeModule(hash) {
    const kind = routeKind(hash);
    if (kind === "mindmaps" || kind === "mindmap") return "LiveBookMindmap";
    if (kind === "labs" || kind === "lab") return "LiveBookLab";
    if (kind === "data") return "LiveBookData";
    return "LiveBookLibrary"; /* library/book/home/doc 都由书架模块切页 */
  }
  /* 模块是否就绪：avail 为全局名->真值表（浏览器传 window，Node 实测传假表） */
  function routeReady(hash, avail) {
    return !!(avail && avail[routeModule(hash)]);
  }
  return { esc, inline, renderMarkdown, highlightHtml, searchSnippet, currentTocIndex, pruneScrollMemory, excerptText, routeKind, routeModule, routeReady, globalSearchGroups, parseWikiTarget, resolveWiki };
})();
if (typeof module !== "undefined" && module.exports) module.exports = DocCore;
/* ---------- 站内弹窗：替代原生 confirm/alert/prompt ----------
   原生弹窗样式与站内不一致，自动化环境还会自动取消导致删除执行不了。
   Promise 化：confirm→boolean、prompt→string|null、alert→void；
   遮罩/Esc 取消，焦点陷阱与回焦，危险操作红色确认钮且默认聚焦取消。 */
if (typeof document !== "undefined") (() => {
  const t = (k, ...a) => (window.LiveBookI18N ? window.LiveBookI18N.t(k, ...a) : k);
  let queue = Promise.resolve();
  let toastTimer = null;
  function toast(msg) {
    let el = document.querySelector("#lb-toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "lb-toast"; el.className = "lb-toast";
      el.setAttribute("role", "status"); el.setAttribute("aria-live", "polite");
      document.body.appendChild(el);
    }
    el.innerHTML = (window.LiveBookIcons ? window.LiveBookIcons.icon("checkCircle") : "") + "<span></span>";
    el.querySelector("span").textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2200);
  }
  /* 切页即清 toast，不把上一页的回执带到下一页 */
  window.addEventListener("hashchange", () => {
    clearTimeout(toastTimer);
    const el = document.querySelector("#lb-toast");
    if (el) el.classList.remove("show");
  });
  function open(kind, message, opts) {
    opts = opts || {};
    const run = () => new Promise((resolve) => {
      const prevFocus = document.activeElement;
      const wrap = document.createElement("div");
      wrap.className = "lb-dialog-wrap";
      const isPrompt = kind === "prompt";
      const isAlert = kind === "alert";
      wrap.innerHTML = `
        <div class="lb-dialog-backdrop"></div>
        <section class="lb-dialog" role="${isAlert ? "alertdialog" : "dialog"}" aria-modal="true" aria-label="">
          <p class="lb-dialog-msg"></p>
          ${isPrompt ? `<input class="lb-dialog-input" type="text">` : ""}
          <div class="lb-dialog-actions">
            ${isAlert ? "" : `<button type="button" class="ghost-btn lb-dialog-cancel"></button>`}
            <button type="button" class="${opts.danger ? "danger-btn" : "primary-btn"} lb-dialog-ok"></button>
          </div>
        </section>`;
      const msgEl = wrap.querySelector(".lb-dialog-msg");
      msgEl.textContent = message;
      wrap.querySelector(".lb-dialog").setAttribute("aria-label", message);
      const input = wrap.querySelector(".lb-dialog-input");
      if (input) { input.value = opts.value || ""; input.setAttribute("aria-label", message); }
      const okBtn = wrap.querySelector(".lb-dialog-ok");
      const cancelBtn = wrap.querySelector(".lb-dialog-cancel");
      okBtn.textContent = opts.confirmText || (isAlert ? t("dialogOk") : t("dialogConfirm"));
      if (cancelBtn) cancelBtn.textContent = t("cancel");
      document.body.appendChild(wrap);
      document.body.classList.add("lb-dialog-open");
      const done = (value) => {
        wrap.remove();
        document.body.classList.remove("lb-dialog-open");
        if (prevFocus && prevFocus.focus) prevFocus.focus();
        resolve(value);
      };
      okBtn.addEventListener("click", () => done(isPrompt ? input.value : true));
      if (cancelBtn) cancelBtn.addEventListener("click", () => done(isPrompt ? null : false));
      wrap.querySelector(".lb-dialog-backdrop").addEventListener("click",
        () => done(isPrompt ? null : isAlert ? true : false));
      wrap.addEventListener("keydown", (e) => {
        if (e.key === "Escape") { e.stopPropagation(); done(isPrompt ? null : isAlert ? true : false); }
        else if (e.key === "Enter" && isPrompt && e.target === input) { e.preventDefault(); done(input.value); }
        else if (e.key === "Tab") {
          const focusables = [...wrap.querySelectorAll("button, input")];
          const first = focusables[0], last = focusables[focusables.length - 1];
          if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
          else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        }
      });
      /* 危险操作默认聚焦取消，防回车误删；输入弹窗聚焦并全选 */
      if (input) { input.focus(); input.select(); }
      else if (opts.danger && cancelBtn) cancelBtn.focus();
      else okBtn.focus();
    });
    queue = queue.then(run, run);
    return queue;
  }
  window.LiveBookDialog = {
    confirm: (message, opts) => open("confirm", message, opts),
    prompt: (label, value) => open("prompt", label, { value }),
    alert: (message) => open("alert", message),
    toast,
  };
})();


/* ---------- 浏览器端 ---------- */
if (typeof document !== "undefined") (() => {
const $ = (s) => document.querySelector(s);
const t = (k, ...a) => (window.LiveBookI18N ? window.LiveBookI18N.t(k, ...a) : k);
const { esc, renderMarkdown, highlightHtml, searchSnippet } = DocCore;
let docs = [];
let docCount = 0;
let docsLoaded = false;
let docsFailed = false;
let activeGroup = "全部"; // 内部哨兵值，显示文案走 i18n
let query = "";
let docMissing = false;
let routeSeq = 0;          // fetch 竞态防护：慢文档不覆盖后打开的
let currentDocPath = null; // 阅读位置记忆
let tocItems = [];         // [{id, linkEl, headEl}]
let kbdIndex = -1;         // 搜索结果键盘导航
const GROUP_KEYS = { "设计与计划": "groupDesign", "历史记录": "groupHistory", "共享规范": "groupShared" };
const groupLabel = (g) => (g === "全部" ? t("allGroup") : GROUP_KEYS[g] ? t(GROUP_KEYS[g]) : g);

/* ---------- theme ---------- */
function syncThemePressed() {
  $("#theme").setAttribute("aria-pressed", document.documentElement.dataset.theme === "dark" ? "true" : "false");
}
syncThemePressed();
$("#theme").addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem("livebook-theme", next); } catch (_) { /* 隐私模式 */ }
  syncThemePressed();
});

window.LiveBookRenderMarkdown = (md, opts) => renderMarkdown(md, { copyLabel: t("copy"), ...(opts || {}) });
window.LiveBookWiki = { parseWikiTarget: DocCore.parseWikiTarget, resolveWiki: DocCore.resolveWiki };

/* 代码块复制按钮（文档与笔记预览共用，事件委托） */
document.addEventListener("click", async (e) => {
  const btn = e.target.closest && e.target.closest("[data-copy-code]");
  if (!btn) return;
  const code = btn.parentElement.querySelector("pre code");
  if (!code) return;
  try {
    await navigator.clipboard.writeText(code.textContent);
    btn.textContent = t("copyDone");
  } catch (_) {
    btn.textContent = t("copyFailedBtn");
  }
  setTimeout(() => { btn.textContent = t("copy"); }, 1600);
});

/* ---------- 阅读位置记忆 ---------- */
const SCROLL_KEY = "livebook-doc-scroll";
function readScrollMemory() {
  try { return JSON.parse(localStorage.getItem(SCROLL_KEY) || "{}"); } catch (_) { return {}; }
}
function saveScrollMemory() {
  if (!currentDocPath || $("#reader").hidden) return;
  try {
    const map = readScrollMemory();
    map[currentDocPath] = { y: Math.round(window.scrollY), at: Date.now() };
    localStorage.setItem(SCROLL_KEY, JSON.stringify(DocCore.pruneScrollMemory(map, 50)));
  } catch (_) { /* 隐私模式 */ }
}
let scrollRaf = 0;
window.addEventListener("scroll", () => {
  if (scrollRaf) return;
  scrollRaf = requestAnimationFrame(() => {
    scrollRaf = 0;
    saveScrollMemory();
    updateTocCurrent();
  });
}, { passive: true });
window.addEventListener("pagehide", saveScrollMemory);

/* ---------- 目录当前章节高亮 ---------- */
function updateTocCurrent() {
  if (!tocItems.length || $("#reader").hidden) return;
  const offsets = tocItems.map((x) => x.headEl.getBoundingClientRect().top + window.scrollY);
  /* 判定线取视口上三分之一，高亮跟随当前可见标题 */
  const idx = DocCore.currentTocIndex(offsets, window.scrollY, Math.round(window.innerHeight / 3));
  tocItems.forEach((x, i) => {
    const on = i === idx;
    if (x.linkEl.classList.contains("current") !== on) {
      x.linkEl.classList.toggle("current", on);
      if (on) {
        x.linkEl.setAttribute("aria-current", "true");
        x.linkEl.scrollIntoView({ block: "nearest" });
      } else x.linkEl.removeAttribute("aria-current");
    }
  });
}

/* ---------- home list ---------- */
function renderList() {
  const q = query.trim().toLowerCase();
  const visible = docs.filter((d) =>
    (activeGroup === "全部" || d.group === activeGroup) &&
    (!q || d.title.toLowerCase().includes(q) || d.text.toLowerCase().includes(q)));
  $("#empty").hidden = visible.length > 0;
  kbdIndex = -1;
  const groups = [...new Set(visible.map((d) => d.group))];
  $("#list").innerHTML = groups.map((g) => `
    <h2 class="group-title">${esc(groupLabel(g))} · ${visible.filter((d) => d.group === g).length}</h2>
    ${visible.filter((d) => d.group === g).map((d) => {
      /* 正文命中时摘要显示命中上下文；标题与摘要都高亮命中词 */
      const snippet = q ? searchSnippet(d.text, query.trim()) : null;
      const excerpt = snippet && snippet.matched ? snippet.text : DocCore.excerptText(d.excerpt, d.text.length);
      return `
      <a class="doc-row" href="#/doc/${encodeURI(d.path)}">
        <span class="doc-head"><span class="doc-title">${highlightHtml(d.title, query)}</span>${d.date ? `<span class="doc-date">${d.date}</span>` : ""}</span>
        <span class="doc-excerpt">${highlightHtml(excerpt, query)}</span>
      </a>`;
    }).join("")}`).join("");
}

function renderGroups() {
  const names = ["全部", ...new Set(docs.map((d) => d.group))];
  $("#groups").innerHTML = names.map((n) =>
    `<button type="button" data-group="${esc(n)}" aria-pressed="${n === activeGroup}" class="${n === activeGroup ? "active" : ""}">${esc(groupLabel(n))}</button>`).join("");
  $("#groups").querySelectorAll("button").forEach((b) =>
    b.addEventListener("click", () => { activeGroup = b.dataset.group; renderGroups(); renderList(); }));
}

/* 搜索结果键盘上下导航：↑↓ 移动、Enter 打开、Esc 清空 */
function moveKbd(delta) {
  const rows = [...document.querySelectorAll("#list .doc-row")];
  if (!rows.length) return;
  kbdIndex = Math.max(0, Math.min(rows.length - 1, kbdIndex + delta));
  rows.forEach((r, i) => r.classList.toggle("kbd-active", i === kbdIndex));
  rows[kbdIndex].scrollIntoView({ block: "nearest" });
}

/* ---------- routing ---------- */
/* 移动端极简标题栏的页面名，随路由同步（桌面端不显示） */
let mobileTitleKey = "navLibrary";
function syncMobileTitle() {
  const el = $("#mobile-title");
  if (el) el.textContent = t(mobileTitleKey);
}
/* 切页清搜索：离开某页就清掉它的搜索词，不带到下一页手动删；
   文档搜索输入会把 hash 切到 #/docs（home），那一步不清 */
function clearStaleSearch(kind) {
  const clear = (sel, dispatch) => {
    const el = $(sel);
    if (el && el.value) { el.value = ""; if (dispatch) el.dispatchEvent(new Event("input", { bubbles: true })); }
  };
  /* 全局搜索跨页保留输入，只关结果面板；点结果时已清空 */
  closeGlobalResults();
  if (kind !== "library") clear("#shelf-search", true);
  if (kind !== "labs") clear("#lab-search", true);
  if (kind !== "book") { clear("#book-search-input", false); clear("#anno-search", true); }
}
async function route(attempt) {
  const seq = ++routeSeq;
  /* 深链竞态：目标模块还没下载执行完就等它，每 50ms 重试、上限约 10 秒；
     期间用户切了别的 hash（seq 变了）就放弃这次等待 */
  if (!DocCore.routeReady(location.hash, window) && (attempt || 0) < 200) {
    setTimeout(() => { if (seq === routeSeq) route((attempt || 0) + 1); }, 50);
    return;
  }
  clearStaleSearch(DocCore.routeKind(location.hash));
  mobileTitleKey = { library: "navLibrary", book: "navLibrary",
    mindmaps: "navMindmap", mindmap: "navMindmap",
    labs: "navLab", lab: "navLab", data: "navData",
    home: "navDocs", doc: "navDocs" }[DocCore.routeKind(location.hash)] || "navLibrary";
  syncMobileTitle();
  saveScrollMemory();
  /* 非文档页不等文档索引：深链首屏立即打开并收起加载骨架 */
  if (DocCore.routeKind(location.hash) !== "doc" && DocCore.routeKind(location.hash) !== "home")
    $("#page-loading").hidden = true;
  if (DocCore.routeKind(location.hash) === "library") {
    window.LiveBookLibrary?.show("library"); return;
  }
  if (location.hash === "#/mindmaps") { window.LiveBookMindmap?.show("list"); return; }
  if (location.hash === "#/data") { window.LiveBookData?.show(); return; }
  if (location.hash === "#/labs") { window.LiveBookLab?.show("list"); return; }
  const labMatch = location.hash.match(/^#\/lab\/(.+)$/);
  if (labMatch) { window.LiveBookLab?.show("editor", decodeURIComponent(labMatch[1])); return; }
  const mapMatch = location.hash.match(/^#\/mindmap\/(.+)$/);
  if (mapMatch) { window.LiveBookMindmap?.show("editor", decodeURIComponent(mapMatch[1])); return; }
  const bookMatch = location.hash.match(/^#\/book\/([^?]+)(?:\?(.+))?$/);
  if (bookMatch) {
    const params = new URLSearchParams(bookMatch[2] || "");
    window.LiveBookLibrary?.show("book", decodeURIComponent(bookMatch[1]), {
      page: Math.max(0, parseInt(params.get("page") || "0", 10) || 0),
      anno: params.get("anno") || "",
      note: params.get("note") === "1",
    });
    return;
  }
  const match = location.hash.match(/^#\/doc\/(.+)$/);
  if (!match) {
    currentDocPath = null;
    tocItems = [];
    window.LiveBookLibrary?.show("home");
    document.title = "LiveBook " + t("brandSub");
    return;
  }
  window.LiveBookLibrary?.show("doc");
  if (!docsLoaded) {
    /* 索引还没回来先显示骨架，不误报文档不存在；索引就绪后 boot 会再路由一次 */
    $("#article").innerHTML = `<div class="article-skeleton" role="status" aria-label="${esc(t("loading"))}">` +
      `<div class="skeleton skeleton-title"></div><div class="skeleton skeleton-line"></div>` +
      `<div class="skeleton skeleton-line short"></div></div>`;
    $("#toc").innerHTML = "";
    return;
  }
  const path = decodeURI(match[1]);
  if (docsFailed) {
    $("#article").innerHTML = `<p>${esc(t("docLoadFailed"))}</p>`;
    $("#toc").innerHTML = "";
    return;
  }
  const doc = docs.find((d) => d.path === path) || docs.find((d) => d.path.endsWith("/" + path));
  if (!doc) {
    docMissing = true;
    currentDocPath = null;
    tocItems = [];
    window.scrollTo(0, 0);
    $("#article").innerHTML = `<h1>${esc(t("docNotFound"))}</h1><p>${esc(t("docNotFoundPre"))}<a href="#/docs">${esc(t("docNotFoundLink"))}</a>${esc(t("docNotFoundPost"))}</p>`;
    $("#toc").innerHTML = "";
    document.title = t("docNotFound") + " · LiveBook";
    return;
  }
  docMissing = false;
  document.title = doc.title + " · LiveBook";
  /* 先回顶部并显示骨架，旧列表滚动位置不带进阅读页；
     有保存位置（重访）渲染后恢复，没有（首次）停在顶部 */
  currentDocPath = null;
  tocItems = [];
  $("#article").innerHTML = `<div class="article-skeleton" role="status" aria-label="${esc(t("loading"))}">` +
    `<div class="skeleton skeleton-title"></div><div class="skeleton skeleton-line"></div>` +
    `<div class="skeleton skeleton-line"></div><div class="skeleton skeleton-line short"></div>` +
    `<div class="skeleton skeleton-card"></div><div class="skeleton skeleton-line"></div>` +
    `<div class="skeleton skeleton-line short"></div></div>`;
  $("#toc").innerHTML = "";
  closeMobileToc();
  window.scrollTo(0, 0);
  let md;
  try {
    const res = await fetch("content/" + encodeURI(doc.path));
    if (!res.ok) throw new Error(String(res.status));
    md = await res.text();
  } catch (_) {
    if (seq !== routeSeq) return;
    $("#article").innerHTML = `<h1>${esc(doc.title)}</h1><p>${esc(t("docLoadFailed"))}</p>`;
    $("#toc").innerHTML = "";
    tocItems = [];
    return;
  }
  if (seq !== routeSeq) return; // 期间已打开别的页面，慢响应不覆盖
  const { html, toc } = renderMarkdown(md, { copyLabel: t("copy") });
  $("#article").innerHTML = html;
  $("#toc").innerHTML = toc.map((item) =>
    `<a href="#${item.id}" class="${item.level === 3 ? "l3" : ""}">${esc(item.text)}</a>`).join("");
  tocItems = toc.map((item, i) => ({
    id: item.id,
    linkEl: $("#toc").children[i],
    headEl: document.getElementById(item.id),
  })).filter((x) => x.linkEl && x.headEl);
  $("#toc").querySelectorAll("a").forEach((a) =>
    a.addEventListener("click", (e) => {
      e.preventDefault();
      document.getElementById(a.getAttribute("href").slice(1))?.scrollIntoView({ behavior: "smooth" });
      closeMobileToc();
    }));
  /* 回来恢复上次阅读位置；没读过回顶部 */
  currentDocPath = doc.path;
  const saved = readScrollMemory()[doc.path];
  requestAnimationFrame(() => {
    if (seq !== routeSeq) return;
    window.scrollTo(0, saved && saved.y > 0 ? saved.y : 0);
    updateTocCurrent();
  });
}

/* 移动端目录：折叠抽屉，不再直接隐藏 */
function closeMobileToc() {
  $("#toc-wrap").classList.remove("open");
  $("#toc-toggle").setAttribute("aria-expanded", "false");
}
$("#toc-toggle").addEventListener("click", () => {
  const open = $("#toc-wrap").classList.toggle("open");
  $("#toc-toggle").setAttribute("aria-expanded", open ? "true" : "false");
});

/* ---------- 全局搜索：文档/书籍/导图/实验分组下拉，不跳页 ---------- */
const GROUP_META = {
  docs: { label: "searchGroupDocs", icon: "folder" },
  books: { label: "searchGroupBooks", icon: "library" },
  annotations: { label: "searchGroupAnnotations", icon: "highlighter" },
  notes: { label: "searchGroupNotes", icon: "note" },
  maps: { label: "searchGroupMaps", icon: "mindmap" },
  labs: { label: "searchGroupLabs", icon: "flask" },
};
/* 只读已有库：库不存在不创建，避免污染各模块数据库 */
async function readStore(dbName, store) {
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
const mapNodeTexts = (root) => {
  const out = [];
  const walk = (n) => { if (!n) return; out.push(String(n.text || "")); (n.children || []).forEach(walk); };
  walk(root);
  return out;
};
let localCache = null, localCacheAt = 0;
async function globalSources() {
  if (!localCache || Date.now() - localCacheAt > 5000) {
    const [books, annotations, notes, maps, labs] = await Promise.all([
      readStore("livebook-library", "books"),
      readStore("livebook-library", "annotations"),
      readStore("livebook-library", "notes"),
      readStore("livebook-mindmaps", "maps"),
      readStore("livebook-labs", "labs"),
    ]);
    const bookTitleOf = new Map(books.map((b) => [b.id,
      String(b.title || String(b.fileName || "").replace(/\.pdf$/i, "") || t("untitledBook"))]));
    /* 跨页批注同组只出一条（首段代表），与批注卡片流一致 */
    const seenAnno = new Set();
    const annoItems = [...annotations]
      .sort((a, b) => (a.page || 0) - (b.page || 0) || (a.createdAt || 0) - (b.createdAt || 0))
      .filter((a) => { const k = a.groupId || a.id; if (seenAnno.has(k)) return false; seenAnno.add(k); return true; })
      .map((a) => {
        const tags = Array.isArray(a.tags) ? a.tags.map(String) : [];
        const quote = String(a.quote || a.text || a.comment || "").trim();
        return {
          title: quote || t("annotations"),
          sub: [bookTitleOf.get(a.bookId), t("annoPage", a.page || 1),
            tags.map((x) => "#" + x).join(" ")].filter(Boolean).join(" · "),
          text: [quote, a.comment, tags.map((x) => "#" + x).join(" ")].filter(Boolean).join(" "),
          tags,
          href: "#/book/" + encodeURIComponent(a.bookId) + "?page=" + (a.page || 1) +
            "&anno=" + encodeURIComponent(a.id),
        };
      });
    const noteItems = notes
      .filter((n) => String(n.text || "").trim())
      .map((n) => ({
        title: bookTitleOf.get(n.bookId) || t("notes"),
        sub: String(n.text).replace(/\s+/g, " ").trim().slice(0, 80),
        text: String(n.text),
        href: "#/book/" + encodeURIComponent(n.bookId) + "?note=1",
      }));
    localCache = {
      books: books.map((b) => ({
        title: String(b.title || String(b.fileName || "").replace(/\.pdf$/i, "") || t("untitledBook")),
        sub: [b.author, b.publisher, b.isbn].filter(Boolean).join(" · "),
        text: [b.author, b.publisher, b.isbn, b.fileName].filter(Boolean).join(" "),
        href: "#/book/" + encodeURIComponent(b.id),
      })),
      annotations: annoItems,
      notes: noteItems,
      maps: maps.map((m) => ({
        title: String(m.title || ""),
        sub: mapNodeTexts(m.root).slice(0, 4).join(" · "),
        text: mapNodeTexts(m.root).join(" ") + " " + (m.bookTitle || ""),
        href: "#/mindmap/" + encodeURIComponent(m.id),
      })),
      labs: labs.map((l) => ({
        title: String(l.title || ""),
        sub: [String(l.lang || "").toUpperCase(), l.bookTitle].filter(Boolean).join(" · "),
        text: String(l.code || "") + " " + (l.bookTitle || ""),
        href: "#/lab/" + encodeURIComponent(l.id),
      })),
    };
    localCacheAt = Date.now();
  }
  return {
    docs: docs.map((d) => ({ title: d.title, sub: groupLabel(d.group), text: d.text, href: "#/doc/" + encodeURI(d.path) })),
    ...localCache,
  };
}
let searchSeq = 0, globalIndex = -1;
function closeGlobalResults() {
  $("#global-results").hidden = true;
  $("#search").setAttribute("aria-expanded", "false");
  globalIndex = -1;
}
async function renderGlobalResults() {
  const q = $("#search").value.trim();
  const panel = $("#global-results");
  if (!q) { closeGlobalResults(); return; }
  const seq = ++searchSeq;
  /* 先把下拉面板亮出来：数据源慢时也有可见反馈，不像没反应 */
  const ic0 = (n) => (window.LiveBookIcons ? window.LiveBookIcons.icon(n) : "");
  panel.innerHTML = `<div class="global-empty" role="status"><span class="global-empty-ic">${ic0("search")}</span><span>${esc(t("loading"))}</span></div>`;
  panel.hidden = false;
  $("#search").setAttribute("aria-expanded", "true");
  const groups = DocCore.globalSearchGroups(q, await globalSources());
  if (seq !== searchSeq || $("#search").value.trim() !== q) return; /* 慢结果不覆盖新输入 */
  const ic = (n) => (window.LiveBookIcons ? window.LiveBookIcons.icon(n) : "");
  panel.innerHTML = groups.length ? groups.map((g) => `
    <div class="global-group">
      <p class="global-group-title">${ic(GROUP_META[g.key].icon)}<span>${esc(t(GROUP_META[g.key].label))}</span></p>
      ${g.items.map((it) => {
        const snip = it.rank && it.text ? searchSnippet(it.text, q, 36) : null;
        const sub = snip && snip.matched ? snip.text : it.sub;
        return `<a class="global-item" role="option" href="${esc(it.href)}">
          <span class="global-item-title">${highlightHtml(it.title, q)}</span>
          ${sub ? `<span class="global-item-sub">${highlightHtml(sub, q)}</span>` : ""}
        </a>`;
      }).join("")}
    </div>`).join("")
    : `<div class="global-empty" role="status"><span class="global-empty-ic">${ic("search")}</span><span>${esc(t("searchNoResults", q))}</span></div>`;
  panel.hidden = false;
  $("#search").setAttribute("aria-expanded", "true");
  globalIndex = -1;
  panel.querySelectorAll(".global-item").forEach((a) => a.addEventListener("click", () => {
    closeGlobalResults();
    $("#search").value = ""; query = "";
    document.body.classList.remove("search-open");
    $("#mobile-search")?.setAttribute("aria-expanded", "false");
  }));
}
function moveGlobal(delta) {
  const items = [...document.querySelectorAll("#global-results .global-item")];
  if (!items.length) return;
  globalIndex = Math.max(0, Math.min(items.length - 1, globalIndex + delta));
  items.forEach((a, i) => a.classList.toggle("kbd-active", i === globalIndex));
  items[globalIndex].scrollIntoView({ block: "nearest" });
}
let searchTimer = null;
$("#search").addEventListener("input", (e) => {
  query = e.target.value;
  if (DocCore.routeKind(location.hash) === "home") renderList(); /* 文档页内仍过滤列表 */
  clearTimeout(searchTimer);
  searchTimer = setTimeout(renderGlobalResults, 120);
});
$("#search").addEventListener("focus", () => { if ($("#search").value.trim()) renderGlobalResults(); });
$("#search").addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown") { e.preventDefault(); moveGlobal(1); }
  else if (e.key === "ArrowUp") { e.preventDefault(); moveGlobal(-1); }
  else if (e.key === "Enter") {
    const items = document.querySelectorAll("#global-results .global-item");
    const target = items[globalIndex] || items[0];
    if (target) { e.preventDefault(); target.click(); }
  } else if (e.key === "Escape") {
    if (!$("#global-results").hidden) closeGlobalResults();
    else { e.target.value = ""; query = ""; renderList(); }
  }
});
document.addEventListener("click", (e) => {
  if (!e.target.closest(".search")) closeGlobalResults();
});
/* 移动端搜索入口：顶栏图标展开整行搜索框，再点收起 */
$("#mobile-search")?.addEventListener("click", () => {
  const open = document.body.classList.toggle("search-open");
  $("#mobile-search").setAttribute("aria-expanded", open ? "true" : "false");
  if (open) $("#search").focus(); else closeGlobalResults();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "/" && !document.body.classList.contains("detail-open") &&
      !e.ctrlKey && !e.metaKey && !e.altKey &&
      !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) &&
      !document.activeElement.isContentEditable) {
    e.preventDefault();
    document.body.classList.add("search-open");
    $("#search").focus();
  }
});

/* ---------- boot ---------- */
function renderStats() {
  if (docCount) $("#stats").textContent = t("docsStats", docCount);
}
/* 深链非文档页：等其余 defer 脚本执行完就立即路由，不等 index.json */
if (!["doc", "home"].includes(DocCore.routeKind(location.hash)))
  setTimeout(route, 0);
fetch("index.json")
  .then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
  .then((data) => {
    docs = data.docs;
    docCount = data.count;
    docsLoaded = true;
    renderStats();
    renderGroups();
    renderList();
    /* 非文档页已经打开就不重复路由（避免重开书籍/导图/实验） */
    if (["doc", "home"].includes(DocCore.routeKind(location.hash))) route();
    $("#page-loading").hidden = true;
  })
  .catch(() => {
    docsLoaded = true;
    docsFailed = true;
    $("#stats").textContent = t("docsLoadFailed");
    if (["doc", "home"].includes(DocCore.routeKind(location.hash))) route();
    $("#page-loading").hidden = true;
  });
window.addEventListener("hashchange", () => route());
document.addEventListener("livebook-lang", () => {
  syncMobileTitle();
  renderStats();
  renderGroups();
  renderList();
  if (!$("#global-results").hidden) renderGlobalResults();
  if (!$("#home").hidden) document.title = "LiveBook " + t("brandSub");
  else if (!$("#reader").hidden && docMissing) route();
  else if (!$("#reader").hidden && currentDocPath) route(); // 目录/复制按钮文案跟随语言，位置靠记忆恢复
});
})();
