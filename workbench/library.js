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
  /* 适宽/适高缩放：pageW/pageH 为 scale=1 时的页尺寸（pt），stage 为可用像素 */
  function fitScale(mode, pageW, pageH, stageW, stageH, pad = 24) {
    if (mode === "width") return Math.max(0.2, (stageW - pad) / pageW);
    if (mode === "height") return Math.max(0.2, (stageH - pad) / pageH);
    return 96 / 72; /* 实际大小：100% = 96dpi */
  }
  const scaleToPercent = (scale) => Math.round((scale / (96 / 72)) * 100);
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
      out.push({
        x: Math.max(0, x), y: Math.max(0, y),
        w: Math.min(1 - Math.max(0, x), w), h: Math.min(1 - Math.max(0, y), h),
      });
    }
    return out;
  }
  /* 相对页坐标 -> PDF 坐标（原点左下，单位 pt） */
  function fractionToPdfRect(r, pageW, pageH) {
    return { x: r.x * pageW, y: pageH - (r.y + r.h) * pageH, width: r.w * pageW, height: r.h * pageH };
  }
  const pointInRects = (fx, fy, rects) =>
    (rects || []).some((r) => fx >= r.x && fx <= r.x + r.w && fy >= r.y && fy <= r.y + r.h);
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
  const COLORS = {
    yellow: { label: "黄", css: "rgba(255,213,79,.45)", rgb: [1, 0.84, 0.31] },
    green: { label: "绿", css: "rgba(129,199,132,.45)", rgb: [0.51, 0.78, 0.52] },
    pink: { label: "粉", css: "rgba(244,143,177,.45)", rgb: [0.96, 0.56, 0.69] },
    blue: { label: "蓝", css: "rgba(100,181,246,.45)", rgb: [0.39, 0.71, 0.96] },
  };
  return { pickTitle, progressInfo, fitScale, scaleToPercent, rectsToFractions, fractionToPdfRect, pointInRects, textItemsToText, COLORS };
})();
if (typeof module !== "undefined" && module.exports) module.exports = LibraryCore;

/* ---------- 浏览器端 ---------- */
const LB = typeof document !== "undefined" ? (() => {
  const $ = (s) => document.querySelector(s);
  const C = LibraryCore;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmtSize = (n) => n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(0) + " KB" : (n / 1048576).toFixed(1) + " MB";
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const t = (k, ...a) => (window.LiveBookI18N ? window.LiveBookI18N.t(k, ...a) : k);
  const locale = () => (window.LiveBookI18N ? window.LiveBookI18N.locale() : "zh-CN");
  const fmtDate = (v) => v ? new Date(v).toLocaleDateString(locale()) : "—";
  /* pickTitle 的中文兜底是存量哨兵值，显示时按当前语言呈现 */
  const displayTitle = (b) => {
    const title = C.pickTitle(b.title, b.fileName);
    return title === "未命名书籍" ? t("untitledBook") : title;
  };

  /* ---------- IndexedDB ---------- */
  let dbp = null;
  function db() {
    if (!dbp) dbp = new Promise((res, rej) => {
      const req = indexedDB.open("livebook-library", 1);
      req.onupgradeneeded = () => {
        const d = req.result;
        d.createObjectStore("books", { keyPath: "id" });
        d.createObjectStore("files", { keyPath: "id" });
        d.createObjectStore("notes", { keyPath: "bookId" });
        const a = d.createObjectStore("annotations", { keyPath: "id" });
        a.createIndex("bookId", "bookId");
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
  async function importFiles(files) {
    const list = [...files].filter((f) => /\.pdf$/i.test(f.name) || f.type === "application/pdf");
    if (!list.length) { alert(t("choosePdf")); return; }
    let lib;
    try { lib = await pdfjs(); } catch (e) { alert(t("importPdfFailed", e.message)); return; }
    const failed = [];
    for (const file of list) {
      try {
      const buf = await file.arrayBuffer();
      const doc = await lib.getDocument({ data: buf.slice(0) }).promise;
      let metaTitle = "";
      try { const meta = await doc.getMetadata(); metaTitle = (meta.info && meta.info.Title) || ""; } catch (_) { /* 无元数据 */ }
      let cover = "";
      try {
        const page = await doc.getPage(1);
        const vp = page.getViewport({ scale: 0.6 });
        const c = document.createElement("canvas");
        c.width = vp.width; c.height = vp.height;
        await page.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise;
        cover = c.toDataURL("image/jpeg", 0.78);
      } catch (_) { /* 封面失败不阻断导入 */ }
      const id = uid();
      await put("files", { id, blob: new Blob([buf], { type: "application/pdf" }) });
      await put("books", { id, title: C.pickTitle(metaTitle, file.name), fileName: file.name,
        pages: doc.numPages, size: file.size, cover,
        addedAt: Date.now(), lastReadAt: 0, progressPage: 1 });
      await doc.destroy();
      } catch (e) { failed.push(file.name + "：" + e.message); }
    }
    if (failed.length) alert(t("importPdfFailed", failed.join("\n")));
    renderLibrary();
  }

  async function renderLibrary() {
    const books = (await getAll("books")).sort((a, b) => (b.lastReadAt || b.addedAt) - (a.lastReadAt || a.addedAt));
    $("#book-empty").hidden = books.length > 0;
    const importCard = `
      <button type="button" id="import-card" class="import-card">
        <span class="import-plus">＋</span><span>${t("importPdf")}</span>
        <span class="import-hint">${t("importHint")}</span>
      </button>`;
    $("#book-grid").innerHTML = importCard + books.map((b) => {
      const p = C.progressInfo(b);
      const title = displayTitle(b);
      return `
      <article class="book-card">
        <a class="book-cover" href="#/book/${b.id}" aria-label="${esc(t(p.started ? "continueReadingTitle" : "startReadingTitle", title))}">
          ${b.cover ? `<img alt="" src="${b.cover}">` : `<span class="book-cover-fallback">${esc(title.slice(0, 1))}</span>`}
          <span class="book-continue">${p.started ? `${t("continueReading")} · ${p.page}` : t("startReading")}</span>
          ${p.started ? `<span class="cover-progress"><span style="width:${p.pct}%"></span></span>` : ""}
        </a>
        <div class="book-meta">
          <a class="book-title" href="#/book/${b.id}" title="${esc(title)}">${esc(title)}</a>
          <p>${b.pages} ${t("pages")} · ${fmtSize(b.size)}${p.started ? ` · ${t("readPct", p.pct)}` : ""}</p>
          <p>${p.started ? `${t("lastRead")} ${fmtDate(b.lastReadAt)}` : t("unread")}</p>
        </div>
        <div class="book-menu-wrap">
          <button type="button" class="icon-btn" data-menu="${b.id}" aria-label="${t("bookMenu")}" aria-haspopup="menu" aria-expanded="false">⋯</button>
          <div class="book-menu" data-menu-for="${b.id}" hidden role="menu">
            <button type="button" data-rename="${b.id}">${t("rename")}</button>
            <button type="button" data-export-annotated="${b.id}">${t("exportAnnotatedPdf")}</button>
            <button type="button" class="danger" data-del="${b.id}">${t("delete")}</button>
          </div>
        </div>
      </article>`;
    }).join("");
    $("#import-card").addEventListener("click", () => $("#pdf-input").click());
    const byId = (id) => books.find((b) => b.id === id);
    $("#book-grid").querySelectorAll("[data-menu]").forEach((btn) =>
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const menu = document.querySelector(`[data-menu-for="${btn.dataset.menu}"]`);
        const wasHidden = menu.hidden;
        closeBookMenus();
        menu.hidden = !wasHidden;
        btn.setAttribute("aria-expanded", menu.hidden ? "false" : "true");
      }));
    $("#book-grid").querySelectorAll("[data-rename]").forEach((btn) =>
      btn.addEventListener("click", async () => {
        const book = byId(btn.dataset.rename);
        const title = prompt(t("bookNamePrompt"), displayTitle(book));
        if (title && title.trim()) { book.title = title.trim(); await put("books", book); renderLibrary(); }
      }));
    $("#book-grid").querySelectorAll("[data-export-annotated]").forEach((btn) =>
      btn.addEventListener("click", () => exportAnnotatedPdf(byId(btn.dataset.exportAnnotated))
        .catch((e) => alert(e.message))));
    $("#book-grid").querySelectorAll("[data-del]").forEach((btn) =>
      btn.addEventListener("click", async () => {
        const book = byId(btn.dataset.del);
        if (!confirm(t("deleteBookConfirm", displayTitle(book)))) return;
        await del("books", book.id); await del("files", book.id); await del("notes", book.id);
        for (const a of await annotationsOf(book.id)) await del("annotations", a.id);
        renderLibrary();
      }));
  }
  function closeBookMenus() {
    document.querySelectorAll(".book-menu").forEach((m) => { m.hidden = true; });
    document.querySelectorAll("[data-menu]").forEach((b) => b.setAttribute("aria-expanded", "false"));
  }
  document.addEventListener("click", closeBookMenus);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeBookMenus(); });

  /* ---------- 阅读器 ---------- */
  let cur = null; // {book, doc, page, scale, mode, rendering, pending, annotations, hasText}
  const ui = {
    outline: localStorage.getItem("livebook-reader-outline") === "1",
    notes: localStorage.getItem("livebook-reader-notes") === "1",
  };
  function applyPanels() {
    $("#outline-panel").hidden = !ui.outline;
    $("#notes-panel").hidden = !ui.notes;
    $("#toggle-outline").classList.toggle("active", ui.outline);
    $("#toggle-notes").classList.toggle("active", ui.notes);
    $("#toggle-outline").setAttribute("aria-pressed", ui.outline ? "true" : "false");
    $("#toggle-notes").setAttribute("aria-pressed", ui.notes ? "true" : "false");
    localStorage.setItem("livebook-reader-outline", ui.outline ? "1" : "0");
    localStorage.setItem("livebook-reader-notes", ui.notes ? "1" : "0");
    if (cur && (cur.mode === "width" || cur.mode === "height")) requestAnimationFrame(() => renderPage());
  }

  async function openBook(id) {
    const book = await get("books", id);
    const fileRec = await get("files", id);
    if (!book || !fileRec) { $("#book-title").textContent = t("bookNotFound"); return; }
    const lib = await pdfjs();
    const buf = await fileRec.blob.arrayBuffer();
    const doc = await lib.getDocument({ data: buf }).promise;
    const baseVp = (await doc.getPage(1)).getViewport({ scale: 1 });
    cur = { book, doc, page: Math.min(book.progressPage || 1, doc.numPages),
      scale: 1.4, mode: "width", rendering: false, pending: false, annotations: [], hasText: true,
      baseW: baseVp.width, baseH: baseVp.height,
      readMode: localStorage.getItem("livebook-read-mode") === "scroll" ? "scroll" : "single",
      rendered: new Map(), observer: null };
    $("#book-title").textContent = displayTitle(book);
    document.title = displayTitle(book) + " · LiveBook";
    $("#page-total").textContent = doc.numPages;
    book.lastReadAt = Date.now();
    await put("books", book);
    cur.annotations = await annotationsOf(book.id);
    applyPanels();
    updateReadModeUi();
    await renderOutline();
    buildStage();
    await renderPage();
    if (cur.readMode === "scroll") gotoPage(cur.page);
    await loadNote();
    renderAnnotationList();
  }

  async function renderOutline() {
    const box = $("#outline");
    try {
      const outline = await cur.doc.getOutline();
      if (!outline || !outline.length) { box.innerHTML = `<p class="muted">${t("noOutline")}</p>`; return; }
      const flat = [];
      const walk = (items, depth) => items.forEach((it) => { flat.push({ ...it, depth }); if (it.items) walk(it.items, depth + 1); });
      walk(outline, 0);
      box.innerHTML = flat.map((it, i) =>
        `<button type="button" class="outline-item" data-i="${i}" style="padding-left:${8 + it.depth * 14}px">${esc(it.title)}</button>`).join("");
      box.querySelectorAll(".outline-item").forEach((btn) =>
        btn.addEventListener("click", async () => {
          const dest = flat[+btn.dataset.i].dest;
          const target = typeof dest === "string" ? await cur.doc.getDestination(dest) : dest;
          if (target) gotoPage((await cur.doc.getPageIndex(target[0])) + 1);
          if (window.innerWidth <= 820) { ui.outline = false; applyPanels(); }
        }));
    } catch (_) { box.innerHTML = `<p class="muted">${t("outlineFailed")}</p>`; }
  }

  function saveProgress() {
    if (!cur) return;
    cur.book.progressPage = cur.page;
    cur.book.lastReadAt = Date.now();
    put("books", cur.book).catch(() => { /* 下次翻页再存 */ });
  }
  function updatePageUi() {
    $("#page-input").value = cur.page;
    $("#page-pct").textContent = Math.round((cur.page / cur.doc.numPages) * 100) + "%";
    $("#zoom-pct").textContent = C.scaleToPercent(cur.scale) + "%";
    document.querySelectorAll("[data-fit]").forEach((b) => {
      b.classList.toggle("active", b.dataset.fit === cur.mode);
      b.setAttribute("aria-pressed", b.dataset.fit === cur.mode ? "true" : "false");
    });
  }

  function wrapHtml(page) {
    return `<div class="page-wrap" data-page="${page}">
      <canvas class="page-canvas"></canvas>
      <div class="hl-layer"></div>
      <div class="textLayer"></div>
    </div>`;
  }
  function stageScale() {
    const stage = $("#pdf-stage");
    if (cur.mode === "width" || cur.mode === "height" || cur.mode === "actual")
      return C.fitScale(cur.mode, cur.baseW, cur.baseH, stage.clientWidth, stage.clientHeight);
    return cur.scale;
  }
  function buildStage() {
    const stage = $("#pdf-stage");
    if (cur.observer) { cur.observer.disconnect(); cur.observer = null; }
    cur.rendered.clear();
    if (cur.readMode === "scroll") {
      stage.innerHTML = Array.from({ length: cur.doc.numPages }, (_, i) => wrapHtml(i + 1)).join("") +
        `<p id="scan-hint" class="scan-hint" hidden>${t("scanHint")}</p>`;
      sizePlaceholders();
      cur.observer = new IntersectionObserver((entries) => {
        for (const e of entries) if (e.isIntersecting) renderInto(+e.target.dataset.page);
      }, { root: stage, rootMargin: "600px 0px" });
      stage.querySelectorAll(".page-wrap").forEach((w) => cur.observer.observe(w));
    } else {
      stage.innerHTML = wrapHtml(cur.page) +
        `<p id="scan-hint" class="scan-hint" hidden>${t("scanHint")}</p>`;
    }
  }
  function sizePlaceholders() {
    const scale = stageScale();
    cur.scale = scale;
    document.querySelectorAll("#pdf-stage .page-wrap").forEach((w) => {
      if (!cur.rendered.has(+w.dataset.page)) {
        w.style.width = cur.baseW * scale + "px";
        w.style.height = cur.baseH * scale + "px";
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
    const page = await cur.doc.getPage(pageNum);
    const vp = page.getViewport({ scale });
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
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    const textLayer = wrap.querySelector(".textLayer");
    textLayer.innerHTML = "";
    textLayer.style.setProperty("--scale-factor", vp.scale);
    const textContent = await page.getTextContent();
    const hasText = textContent.items.some((i) => i.str && i.str.trim());
    if (pageNum === cur.page) {
      cur.hasText = hasText;
      const hint = $("#scan-hint");
      if (hint) hint.hidden = hasText || cur.readMode === "scroll";
    }
    if (hasText && window.pdfjsLib.renderTextLayer) {
      await window.pdfjsLib.renderTextLayer({
        textContentSource: textContent, container: textLayer, viewport: vp, textDivs: [],
      }).promise;
    }
    renderHighlights();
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
    cur.page = Math.max(1, Math.min(cur.doc.numPages, n | 0));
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
    document.querySelectorAll("[data-readmode]").forEach((b) => {
      const active = b.dataset.readmode === (cur ? cur.readMode : "single");
      b.classList.toggle("active", active);
      b.setAttribute("aria-pressed", active ? "true" : "false");
    });
  }
  function setReadMode(mode) {
    if (!cur || cur.readMode === mode) return;
    cur.readMode = mode;
    localStorage.setItem("livebook-read-mode", mode);
    updateReadModeUi();
    buildStage();
    renderPage().then(() => { if (mode === "scroll") gotoPage(cur.page); });
  }

  /* ---------- 划线批注 ---------- */
  function renderHighlights(flashId) {
    if (!cur) return;
    document.querySelectorAll("#pdf-stage .page-wrap").forEach((wrap) => {
      const pageNum = +wrap.dataset.page;
      const list = cur.annotations.filter((a) => a.page === pageNum && a.rects && a.rects.length);
      wrap.querySelector(".hl-layer").innerHTML = list.map((a) => a.rects.map((r) => {
        const color = C.COLORS[a.color] || C.COLORS.yellow;
        const style = `left:${r.x * 100}%;top:${r.y * 100}%;width:${r.w * 100}%;height:${r.h * 100}%`;
        return a.kind === "underline"
          ? `<div class="hl-rect underline ${a.id === flashId ? "flash" : ""}" style="${style};border-bottom-color:${color.css.replace(/[\d.]+\)$/, "1)")}"></div>`
          : `<div class="hl-rect ${a.id === flashId ? "flash" : ""}" style="${style};background:${color.css}"></div>`;
      }).join("")).join("");
    });
  }
  async function addAnnotation(kind, color, comment) {
    const p = pendingSelection;
    if (!p) return;
    const a = { id: uid(), bookId: cur.book.id, page: p.page, kind, color,
      quote: p.quote, rects: p.rects, comment: comment || "",
      createdAt: Date.now(), updatedAt: Date.now() };
    await put("annotations", a);
    cur.annotations = await annotationsOf(cur.book.id);
    hideSelectionTools();
    window.getSelection().removeAllRanges();
    renderHighlights();
    renderAnnotationList();
  }
  let pendingSelection = null;
  function hideSelectionTools() { $("#sel-tools").hidden = true; pendingSelection = null; }
  function onSelectionEnd() {
    const sel = window.getSelection();
    if (!cur || !sel || sel.isCollapsed || !sel.toString().trim()) return;
    const range = sel.getRangeAt(0);
    const wrap = range.commonAncestorContainer.nodeType === 1
      ? range.commonAncestorContainer.closest(".page-wrap")
      : range.commonAncestorContainer.parentElement.closest(".page-wrap");
    if (!wrap) return;
    const rects = C.rectsToFractions(range.getClientRects(), wrap.getBoundingClientRect());
    if (!rects.length) return;
    pendingSelection = { page: +wrap.dataset.page, quote: sel.toString().trim(), rects };
    const box = range.getBoundingClientRect();
    const tools = $("#sel-tools");
    tools.hidden = false;
    $("#sel-comment-row").hidden = true;
    const left = Math.max(8, Math.min(window.innerWidth - 330, box.left + box.width / 2 - 160));
    tools.style.left = left + "px";
    tools.style.top = Math.max(64, box.top - 52) + "px";
  }
  function openAnnotationPopover(a, clientX, clientY) {
    const pop = $("#anno-pop");
    pop.hidden = false;
    pop.style.left = Math.max(8, Math.min(window.innerWidth - 330, clientX - 150)) + "px";
    pop.style.top = Math.min(window.innerHeight - 240, clientY + 12) + "px";
    $("#anno-pop-quote").textContent = a.quote || a.text || "";
    $("#anno-pop-comment").value = a.comment || "";
    $("#anno-pop-save").onclick = async () => {
      a.comment = $("#anno-pop-comment").value.trim();
      a.updatedAt = Date.now();
      await put("annotations", a);
      cur.annotations = await annotationsOf(cur.book.id);
      pop.hidden = true;
      renderAnnotationList();
    };
    $("#anno-pop-delete").onclick = async () => {
      await del("annotations", a.id);
      cur.annotations = await annotationsOf(cur.book.id);
      pop.hidden = true;
      renderHighlights();
      renderAnnotationList();
    };
    $("#anno-pop-close").onclick = () => { pop.hidden = true; };
  }
  function renderAnnotationList() {
    const list = cur.annotations;
    $("#annotation-list").innerHTML = list.length ? list.map((a) => {
      const legacy = !a.rects || !a.rects.length;
      const color = C.COLORS[a.color] || C.COLORS.yellow;
      return `
      <div class="annotation ${a.page === cur.page ? "current" : ""}" data-anno="${a.id}">
        <button type="button" class="annotation-main" data-goto-anno="${a.id}">
          <span class="annotation-page">${esc(t("annoPage", a.page))}${legacy ? " · " + t("legacyAnno") : ""}</span>
          ${legacy ? "" : `<span class="anno-dot" style="background:${color.css}"></span>`}
          <span class="annotation-quote">${esc(a.quote || a.text || "")}</span>
          ${a.comment ? `<span class="annotation-text">${esc(a.comment)}</span>` : ""}
        </button>
        <button type="button" class="mini" data-del-annotation="${a.id}">${t("delete")}</button>
      </div>`;
    }).join("") : `<p class="muted">${t("noAnnotations")}</p>`;
    $("#annotation-list").querySelectorAll("[data-goto-anno]").forEach((b) =>
      b.addEventListener("click", () => {
        const a = cur.annotations.find((x) => x.id === b.dataset.gotoAnno);
        if (!a) return;
        if (a.page !== cur.page) { gotoPage(a.page); setTimeout(() => renderHighlights(a.id), 350); }
        else renderHighlights(a.id);
        setTimeout(() => renderHighlights(), 1800);
      }));
    $("#annotation-list").querySelectorAll("[data-del-annotation]").forEach((b) =>
      b.addEventListener("click", async () => {
        await del("annotations", b.dataset.delAnnotation);
        cur.annotations = await annotationsOf(cur.book.id);
        renderHighlights();
        renderAnnotationList();
      }));
  }
  function markCurrentAnnotations() {
    if (!cur) return;
    document.querySelectorAll("#annotation-list .annotation").forEach((el) => {
      const a = cur.annotations.find((x) => x.id === el.dataset.anno);
      el.classList.toggle("current", !!a && a.page === cur.page);
    });
  }

  /* ---------- 提取文字 / OCR ---------- */
  let ocrWorker = null;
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
      if (text.replace(/\s/g, "").length >= 20) {
        out.value = text;
        status.textContent = t("extractDone", cur.page);
        return;
      }
      status.textContent = t("ocrNoTextLayer");
      const Tesseract = await tesseractLib();
      if (!ocrWorker) {
        ocrWorker = await Tesseract.createWorker("chi_sim+eng", 1, {
          logger: (m) => {
            if (m.status === "recognizing text")
              status.textContent = t("ocrRecognizing", Math.round(m.progress * 100));
            else if (m.status && m.progress != null)
              status.textContent = t("ocrPreparing", m.status, Math.round(m.progress * 100));
          },
        });
      }
      const vp = page.getViewport({ scale: 2.5 });
      const c = document.createElement("canvas");
      c.width = vp.width; c.height = vp.height;
      await page.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise;
      const { data } = await ocrWorker.recognize(c);
      out.value = (data.text || "").trim();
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
          page.drawLine({ start: { x: p.x, y: p.y + 1 }, end: { x: p.x + p.width, y: p.y + 1 },
            thickness: 1.4, color: rgb(r, g, b) });
        } else {
          page.drawRectangle({ x: p.x, y: p.y, width: p.width, height: p.height,
            color: rgb(r, g, b), opacity: 0.38 });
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
  async function loadNote() {
    const rec = await get("notes", cur.book.id);
    $("#note-editor").value = rec ? rec.text : "";
    $("#note-status").textContent = rec ? t("savedLocal") : "";
    renderNotePreview();
  }
  function renderNotePreview() {
    const md = $("#note-editor").value;
    $("#note-preview").innerHTML = md.trim()
      ? window.LiveBookRenderMarkdown(md).html
      : `<p class="muted">${t("noNote")}</p>`;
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
  function bind() {
    const input = $("#pdf-input");
    input.addEventListener("change", () => { importFiles(input.files); input.value = ""; });
    const grid = $("#book-grid");
    ["dragenter", "dragover"].forEach((e) => grid.addEventListener(e, (ev) => { ev.preventDefault(); grid.classList.add("dragging"); }));
    ["dragleave", "drop"].forEach((e) => grid.addEventListener(e, (ev) => { ev.preventDefault(); grid.classList.remove("dragging"); }));
    grid.addEventListener("drop", (ev) => importFiles(ev.dataTransfer.files));

    $("#page-prev").addEventListener("click", () => gotoPage(cur.page - 1));
    $("#page-next").addEventListener("click", () => gotoPage(cur.page + 1));
    $("#page-input").addEventListener("change", (e) => gotoPage(+e.target.value));
    $("#zoom-out").addEventListener("click", () => { cur.mode = "custom"; cur.scale = Math.max(0.3, cur.scale / 1.2); cur.rendered.clear(); renderPage(); });
    $("#zoom-in").addEventListener("click", () => { cur.mode = "custom"; cur.scale = Math.min(5, cur.scale * 1.2); cur.rendered.clear(); renderPage(); });
    document.querySelectorAll("[data-fit]").forEach((b) =>
      b.addEventListener("click", () => { cur.mode = b.dataset.fit; cur.rendered.clear(); renderPage(); }));
    document.querySelectorAll("[data-readmode]").forEach((b) =>
      b.addEventListener("click", () => setReadMode(b.dataset.readmode)));
    $("#toggle-outline").addEventListener("click", () => { ui.outline = !ui.outline; applyPanels(); });
    $("#toggle-notes").addEventListener("click", () => { ui.notes = !ui.notes; applyPanels(); });
    $("#extract-text").addEventListener("click", extractText);
    $("#export-annotated").addEventListener("click", () => {
      if (cur) exportAnnotatedPdf(cur.book).catch((e) => alert(e.message));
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
      if (!ui.notes) { ui.notes = true; applyPanels(); }
      $("#ocr-status").textContent = t("savedToNote");
    });

    document.addEventListener("keydown", (e) => {
      if ($("#book-reader").hidden || /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
      if (e.key === "ArrowLeft" || e.key === "PageUp") gotoPage(cur.page - 1);
      if (e.key === "ArrowRight" || e.key === "PageDown" || e.key === " ") { e.preventDefault(); gotoPage(cur.page + 1); }
    });
    let resizeTimer = null;
    window.addEventListener("resize", () => {
      if (!cur || $("#book-reader").hidden) return;
      if (cur.mode !== "width" && cur.mode !== "height") return;
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(renderPage, 180);
    });
    document.addEventListener("visibilitychange", () => { if (document.hidden) saveProgress(); });
    window.addEventListener("beforeunload", saveProgress);

    /* 选字 -> 操作条；点击高亮 -> 评论弹窗；拖动平移（放大时） */
    const stage = $("#pdf-stage");
    stage.addEventListener("mouseup", () => setTimeout(onSelectionEnd, 10));
    stage.addEventListener("touchend", () => setTimeout(onSelectionEnd, 10));
    stage.addEventListener("click", (e) => {
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed) return;
      if (!cur) return;
      const wrap = e.target.closest(".page-wrap");
      if (!wrap) return;
      const wrapRect = wrap.getBoundingClientRect();
      const fx = (e.clientX - wrapRect.left) / wrapRect.width;
      const fy = (e.clientY - wrapRect.top) / wrapRect.height;
      const hit = cur.annotations.find((a) => a.page === +wrap.dataset.page && C.pointInRects(fx, fy, a.rects));
      if (hit) openAnnotationPopover(hit, e.clientX, e.clientY);
      else { $("#anno-pop").hidden = true; hideSelectionTools(); }
    });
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
    let pan = null;
    stage.addEventListener("pointerdown", (e) => {
      if (e.target.closest(".textLayer") && window.getSelection().toString()) return;
      pan = { x: e.clientX, y: e.clientY, sl: stage.scrollLeft, st: stage.scrollTop, moved: false };
    });
    stage.addEventListener("pointermove", (e) => {
      if (!pan || e.buttons !== 1) return;
      const dx = e.clientX - pan.x, dy = e.clientY - pan.y;
      if (Math.abs(dx) + Math.abs(dy) > 6 && e.altKey) {
        pan.moved = true;
        stage.scrollLeft = pan.sl - dx;
        stage.scrollTop = pan.st - dy;
      }
    });
    stage.addEventListener("pointerup", () => { pan = null; });

    document.querySelectorAll("[data-hl-color]").forEach((b) =>
      b.addEventListener("click", () => addAnnotation("highlight", b.dataset.hlColor, "")));
    $("#sel-underline").addEventListener("click", () => addAnnotation("underline", "yellow", ""));
    $("#sel-copy").addEventListener("click", async () => {
      try {
        if (pendingSelection) await navigator.clipboard.writeText(pendingSelection.quote);
      } catch (e) { alert(t("copyFailed", e.message)); }
      hideSelectionTools();
    });
    $("#sel-comment").addEventListener("click", () => {
      $("#sel-comment-row").hidden = false;
      $("#sel-comment-input").focus();
    });
    $("#sel-comment-save").addEventListener("click", () =>
      addAnnotation("highlight", "yellow", $("#sel-comment-input").value.trim()));

    $("#note-editor").addEventListener("input", () => {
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

  function show(view, bookId) {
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
    document.querySelectorAll(".topnav a").forEach((a) =>
      a.classList.toggle("active", a.dataset.nav === (view === "library" || view === "book" ? "library" : "docs")));
    if (view === "library") {
      document.title = t("navLibrary") + " · LiveBook";
      renderLibrary().catch((e) => { $("#book-empty").hidden = false; $("#book-empty").textContent = t("listLoadFailed", e.message); });
    }
    if (view === "book") {
      $("#book-title").textContent = t("loading");
      openBook(bookId).catch((e) => { $("#book-title").textContent = t("listLoadFailed", e.message); });
    }
  }
  document.addEventListener("livebook-lang", () => {
    if (!$("#library").hidden) {
      document.title = t("navLibrary") + " · LiveBook";
      renderLibrary().catch(() => {});
    }
    if (!$("#book-reader").hidden && cur) {
      renderAnnotationList();
      renderNotePreview();
      renderOutline().catch(() => {});
      const hint = $("#scan-hint");
      if (hint) hint.textContent = t("scanHint");
    }
  });
  bind();
  return { show };
})() : null;
if (LB) window.LiveBookLibrary = LB;
