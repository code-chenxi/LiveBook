"use strict";
/* 书架 / PDF 阅读 / 笔记批注：纯前端，数据存 IndexedDB */
const LB = (() => {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmtSize = (n) => n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(0) + " KB" : (n / 1048576).toFixed(1) + " MB";
  const fmtDate = (t) => t ? new Date(t).toLocaleDateString("zh-CN") : "—";
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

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

  /* ---------- pdf.js (CDN 固定版本) ---------- */
  let pdfjsP = null;
  function pdfjs() {
    if (!pdfjsP) pdfjsP = new Promise((res, rej) => {
      if (window.pdfjsLib) return res(window.pdfjsLib);
      const s = document.createElement("script");
      s.src = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js";
      s.onload = () => {
        window.pdfjsLib.GlobalWorkerOptions.workerSrc =
          "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
        res(window.pdfjsLib);
      };
      s.onerror = () => rej(new Error("pdf.js 加载失败，请检查网络"));
      document.head.appendChild(s);
    });
    return pdfjsP;
  }

  /* ---------- 书架 ---------- */
  async function importFiles(files) {
    const list = [...files].filter((f) => /\.pdf$/i.test(f.name) || f.type === "application/pdf");
    if (!list.length) { alert("请选择 PDF 文件"); return; }
    const lib = await pdfjs();
    for (const file of list) {
      const buf = await file.arrayBuffer();
      const doc = await lib.getDocument({ data: buf.slice(0) }).promise;
      let title = file.name.replace(/\.pdf$/i, "");
      try {
        const meta = await doc.getMetadata();
        if (meta.info && meta.info.Title) title = meta.info.Title;
      } catch (_) { /* 元数据缺失用文件名 */ }
      let cover = "";
      try {
        const page = await doc.getPage(1);
        const vp = page.getViewport({ scale: 0.35 });
        const c = document.createElement("canvas");
        c.width = vp.width; c.height = vp.height;
        await page.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise;
        cover = c.toDataURL("image/jpeg", 0.72);
      } catch (_) { /* 封面失败不阻断导入 */ }
      const id = uid();
      await put("files", { id, blob: new Blob([buf], { type: "application/pdf" }) });
      await put("books", { id, title, fileName: file.name, pages: doc.numPages, size: file.size,
        cover, addedAt: Date.now(), lastReadAt: 0, progressPage: 1 });
      await doc.destroy();
    }
    renderLibrary();
  }

  async function renderLibrary() {
    const books = (await getAll("books")).sort((a, b) => (b.lastReadAt || b.addedAt) - (a.lastReadAt || a.addedAt));
    $("#book-empty").hidden = books.length > 0;
    $("#book-grid").innerHTML = books.map((b) => `
      <article class="book-card">
        <a class="book-cover" href="#/book/${b.id}">
          ${b.cover ? `<img alt="" src="${b.cover}">` : `<span class="book-cover-fallback">${esc(b.title.slice(0, 1))}</span>`}
        </a>
        <div class="book-meta">
          <a class="book-title" href="#/book/${b.id}">${esc(b.title)}</a>
          <p>${b.pages} 页 · ${fmtSize(b.size)}</p>
          <p>${b.lastReadAt ? `读到第 ${b.progressPage} 页 · ${fmtDate(b.lastReadAt)}` : "尚未阅读"}</p>
          <div class="progress"><span style="width:${Math.round((b.progressPage / b.pages) * 100)}%"></span></div>
          <button type="button" class="book-del" data-del="${b.id}">删除</button>
        </div>
      </article>`).join("");
    $("#book-grid").querySelectorAll("[data-del]").forEach((btn) =>
      btn.addEventListener("click", async () => {
        const book = books.find((b) => b.id === btn.dataset.del);
        if (!confirm(`删除《${book.title}》？PDF、笔记和批注都会一起删掉。`)) return;
        await del("books", book.id); await del("files", book.id); await del("notes", book.id);
        for (const a of await annotationsOf(book.id)) await del("annotations", a.id);
        renderLibrary();
      }));
  }

  /* ---------- 阅读器 ---------- */
  let cur = null; // {book, doc, page, scale, rendering}
  async function openBook(id) {
    const book = await get("books", id);
    const fileRec = await get("files", id);
    if (!book || !fileRec) { $("#book-title").textContent = "这本书不在书架里"; return; }
    const lib = await pdfjs();
    const buf = await fileRec.blob.arrayBuffer();
    const doc = await lib.getDocument({ data: buf }).promise;
    cur = { book, doc, page: Math.min(book.progressPage || 1, doc.numPages), scale: 1.4, rendering: false };
    $("#book-title").textContent = book.title;
    $("#page-total").textContent = doc.numPages;
    book.lastReadAt = Date.now();
    await put("books", book);
    await renderOutline();
    await renderPage();
    await loadNote();
    await renderAnnotations();
  }

  async function renderOutline() {
    const box = $("#outline");
    try {
      const outline = await cur.doc.getOutline();
      if (!outline || !outline.length) { box.innerHTML = "<p class='muted'>这本书没有目录</p>"; return; }
      const flat = [];
      const walk = (items, depth) => items.forEach((it) => { flat.push({ ...it, depth }); if (it.items) walk(it.items, depth + 1); });
      walk(outline, 0);
      box.innerHTML = flat.map((it, i) =>
        `<button type="button" class="outline-item" data-i="${i}" style="padding-left:${8 + it.depth * 14}px">${esc(it.title)}</button>`).join("");
      box.querySelectorAll(".outline-item").forEach((btn) =>
        btn.addEventListener("click", async () => {
          const dest = flat[+btn.dataset.i].dest;
          const target = typeof dest === "string" ? await cur.doc.getDestination(dest) : dest;
          if (target) {
            const idx = await cur.doc.getPageIndex(target[0]);
            gotoPage(idx + 1);
          }
        }));
    } catch (_) { box.innerHTML = "<p class='muted'>目录读取失败</p>"; }
  }

  async function renderPage() {
    if (!cur || cur.rendering) return;
    cur.rendering = true;
    try {
      const page = await cur.doc.getPage(cur.page);
      const vp = page.getViewport({ scale: cur.scale });
      const canvas = $("#pdf-canvas");
      canvas.width = vp.width; canvas.height = vp.height;
      await page.render({ canvasContext: canvas.getContext("2d"), viewport: vp }).promise;
      $("#page-input").value = cur.page;
      cur.book.progressPage = cur.page;
      cur.book.lastReadAt = Date.now();
      await put("books", cur.book);
      markCurrentAnnotations();
    } finally { cur.rendering = false; }
  }
  function gotoPage(n) {
    if (!cur) return;
    cur.page = Math.max(1, Math.min(cur.doc.numPages, n | 0));
    renderPage();
  }

  /* ---------- 笔记与批注 ---------- */
  let noteTimer = null;
  async function loadNote() {
    const rec = await get("notes", cur.book.id);
    $("#note-editor").value = rec ? rec.text : "";
    $("#note-status").textContent = rec ? "已保存到本地" : "";
    renderNotePreview();
  }
  function renderNotePreview() {
    const md = $("#note-editor").value;
    $("#note-preview").innerHTML = md.trim()
      ? window.LiveBookRenderMarkdown(md).html
      : "<p class='muted'>还没有笔记，在编辑框里写 Markdown。</p>";
  }
  const TYPE_LABEL = { highlight: "重点", favorite: "收藏", question: "疑问" };
  async function renderAnnotations() {
    const list = await annotationsOf(cur.book.id);
    $("#annotation-list").innerHTML = list.length ? list.map((a) => `
      <div class="annotation ${a.page === cur.page ? "current" : ""}" data-page="${a.page}">
        <button type="button" class="annotation-main" data-goto="${a.page}">
          <span class="annotation-type t-${a.type}">${TYPE_LABEL[a.type] || a.type}${a.type === "question" ? (a.resolved ? " · 已理解" : " · 待理解") : ""}</span>
          <span class="annotation-page">第 ${a.page} 页</span>
          <span class="annotation-text">${esc(a.text)}</span>
        </button>
        ${a.type === "question" ? `<button type="button" class="mini" data-toggle="${a.id}">${a.resolved ? "标为待理解" : "标为已理解"}</button>` : ""}
        <button type="button" class="mini" data-del-annotation="${a.id}">删除</button>
      </div>`).join("") : "<p class='muted'>还没有批注。读到想标记的页，在上面加一条。</p>";
    $("#annotation-list").querySelectorAll("[data-goto]").forEach((b) =>
      b.addEventListener("click", () => gotoPage(+b.dataset.goto)));
    $("#annotation-list").querySelectorAll("[data-del-annotation]").forEach((b) =>
      b.addEventListener("click", async () => { await del("annotations", b.dataset.delAnnotation); renderAnnotations(); }));
    $("#annotation-list").querySelectorAll("[data-toggle]").forEach((b) =>
      b.addEventListener("click", async () => {
        const all = await annotationsOf(cur.book.id);
        const a = all.find((x) => x.id === b.dataset.toggle);
        a.resolved = !a.resolved;
        await put("annotations", a);
        renderAnnotations();
      }));
  }
  function markCurrentAnnotations() {
    document.querySelectorAll("#annotation-list .annotation").forEach((el) =>
      el.classList.toggle("current", +el.dataset.page === cur.page));
  }

  /* ---------- 事件绑定 ---------- */
  function bind() {
    const input = $("#pdf-input");
    $("#import-btn").addEventListener("click", () => input.click());
    input.addEventListener("change", () => { importFiles(input.files); input.value = ""; });
    const drop = $("#dropzone");
    ["dragenter", "dragover"].forEach((e) => drop.addEventListener(e, (ev) => { ev.preventDefault(); drop.classList.add("dragging"); }));
    ["dragleave", "drop"].forEach((e) => drop.addEventListener(e, (ev) => { ev.preventDefault(); drop.classList.remove("dragging"); }));
    drop.addEventListener("drop", (ev) => importFiles(ev.dataTransfer.files));
    $("#page-prev").addEventListener("click", () => gotoPage(cur.page - 1));
    $("#page-next").addEventListener("click", () => gotoPage(cur.page + 1));
    $("#page-input").addEventListener("change", (e) => gotoPage(+e.target.value));
    $("#zoom-out").addEventListener("click", () => { cur.scale = Math.max(0.6, cur.scale - 0.2); renderPage(); });
    $("#zoom-in").addEventListener("click", () => { cur.scale = Math.min(3, cur.scale + 0.2); renderPage(); });
    document.addEventListener("keydown", (e) => {
      if ($("#book-reader").hidden || /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
      if (e.key === "ArrowLeft" || e.key === "PageUp") gotoPage(cur.page - 1);
      if (e.key === "ArrowRight" || e.key === "PageDown" || e.key === " ") { e.preventDefault(); gotoPage(cur.page + 1); }
    });
    $("#note-editor").addEventListener("input", () => {
      renderNotePreview();
      $("#note-status").textContent = "保存中…";
      clearTimeout(noteTimer);
      noteTimer = setTimeout(async () => {
        await put("notes", { bookId: cur.book.id, text: $("#note-editor").value, updatedAt: Date.now() });
        $("#note-status").textContent = "已保存到本地";
      }, 500);
    });
    document.querySelectorAll("[data-note-tab]").forEach((b) =>
      b.addEventListener("click", () => {
        document.querySelectorAll("[data-note-tab]").forEach((x) => x.classList.toggle("active", x === b));
        $("#note-editor").hidden = b.dataset.noteTab !== "edit";
        $("#note-preview").hidden = b.dataset.noteTab !== "preview";
      }));
    $("#annotation-add").addEventListener("click", async () => {
      const text = $("#annotation-text").value.trim();
      if (!text) return;
      await put("annotations", { id: uid(), bookId: cur.book.id, page: cur.page,
        type: $("#annotation-type").value, text, resolved: false, createdAt: Date.now() });
      $("#annotation-text").value = "";
      renderAnnotations();
    });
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
    document.querySelectorAll(".topnav a").forEach((a) =>
      a.classList.toggle("active", a.dataset.nav === (view === "library" || view === "book" ? "library" : "docs")));
    if (view === "library") { document.title = "书架 · LiveBook"; renderLibrary(); }
    if (view === "book") openBook(bookId).catch((e) => { $("#book-title").textContent = e.message; });
  }
  bind();
  return { show, _test: { db, put, get, getAll, annotationsOf } };
})();
window.LiveBookLibrary = LB;
