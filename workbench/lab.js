"use strict";
/* 代码与 SQL 实验：JS 在 Worker 里跑，Python 用 Pyodide，SQL 用 sql.js（SQLite wasm）。
   实验与运行记录存 IndexedDB；SQLite 只用于 SQL 实验区，不存应用数据。 */

/* ---------- 纯逻辑（Node 可测） ---------- */
const LabCore = (() => {
  const LANGS = {
    js: { label: "JavaScript", badge: "JS" },
    python: { label: "Python", badge: "PY" },
    sql: { label: "SQL", badge: "SQL" },
  };
  const SAMPLES = {
    js: [
      "// JavaScript 示例：console.log 输出会显示在右侧",
      "const books = [",
      '  { title: "深入理解计算机系统", pages: 702 },',
      '  { title: "算法导论", pages: 1312 },',
      "];",
      "for (const b of books) console.log(b.title, b.pages + \" 页\");",
      "console.log(\"总页数\", books.reduce((n, b) => n + b.pages, 0));",
    ].join("\n"),
    python: [
      "# Python 示例：print 输出会显示在右侧",
      "books = [",
      '    ("深入理解计算机系统", 702),',
      '    ("算法导论", 1312),',
      "]",
      "for title, pages in books:",
      '    print(title, pages, "页")',
      'print("总页数", sum(p for _, p in books))',
    ].join("\n"),
    sql: [
      "-- SQL 示例：建表、插入、查询，库会随实验一起保存",
      "CREATE TABLE IF NOT EXISTS books (",
      "  id INTEGER PRIMARY KEY,",
      "  title TEXT NOT NULL,",
      "  pages INTEGER",
      ");",
      "INSERT INTO books (title, pages) VALUES",
      "  ('深入理解计算机系统', 702),",
      "  ('算法导论', 1312);",
      "SELECT title AS 书名, pages AS 页数 FROM books ORDER BY pages DESC;",
    ].join("\n"),
  };

  function formatValue(v, depth) {
    depth = depth || 0;
    if (v === null) return "null";
    if (v === undefined) return "undefined";
    if (typeof v === "string") return depth ? JSON.stringify(v) : v;
    if (typeof v === "number" || typeof v === "boolean" || typeof v === "bigint") return String(v);
    if (typeof v === "function") return "[函数 " + (v.name || "匿名") + "]";
    if (v instanceof Error) return v.name + ": " + v.message;
    if (depth > 3) return Array.isArray(v) ? "[…]" : "{…}";
    try {
      if (Array.isArray(v)) return "[" + v.map((x) => formatValue(x, depth + 1)).join(", ") + "]";
      const parts = Object.keys(v).slice(0, 30).map((k) => k + ": " + formatValue(v[k], depth + 1));
      return "{ " + parts.join(", ") + (Object.keys(v).length > 30 ? ", …" : "") + " }";
    } catch (_) {
      return String(v);
    }
  }

  /* JS 实验在 Worker 里执行：隔离页面、能超时终止 */
  function jsWorkerSource() {
    return [
      "const formatValue = " + formatValue.toString() + ";",
      "const send = (type, text) => postMessage({ type, text });",
      "for (const level of ['log', 'info', 'warn', 'error', 'debug']) {",
      "  console[level] = (...args) => send(level === 'error' ? 'error' : 'log',",
      "    args.map((a) => formatValue(a)).join(' '));",
      "}",
      "onmessage = async (e) => {",
      "  try {",
      "    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;",
      "    const result = await new AsyncFunction(e.data)();",
      "    if (result !== undefined) send('log', '=> ' + formatValue(result));",
      "    send('done', '');",
      "  } catch (err) {",
      "    send('error', formatValue(err));",
      "    send('done', '');",
      "  }",
      "};",
    ].join("\n");
  }

  function runJs(code, opts) {
    opts = opts || {};
    const timeoutMs = opts.timeoutMs || 5000;
    const WorkerImpl = opts.WorkerImpl || (typeof Worker !== "undefined" ? Worker : null);
    const started = Date.now();
    return new Promise((resolve) => {
      const lines = [];
      let settled = false;
      const finish = (extra) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { worker.terminate(); } catch (_) { /* 已终止 */ }
        if (url && typeof URL !== "undefined" && URL.revokeObjectURL) URL.revokeObjectURL(url);
        resolve(Object.assign({ lines, ok: true, timedOut: false, durationMs: Date.now() - started }, extra));
      };
      let url = null;
      let worker;
      try {
        url = URL.createObjectURL(new Blob([jsWorkerSource()], { type: "text/javascript" }));
        worker = new WorkerImpl(url);
      } catch (err) {
        resolve({ lines: [formatValue(err)], ok: false, timedOut: false, durationMs: Date.now() - started });
        return;
      }
      const timer = setTimeout(() => {
        lines.push("运行超过 " + timeoutMs / 1000 + " 秒，已终止（可能是死循环）");
        finish({ ok: false, timedOut: true });
      }, timeoutMs);
      worker.onmessage = (e) => {
        const { type, text } = e.data || {};
        if (type === "done") finish({ ok: !lines.some((l) => l.startsWith("错误：")) });
        else if (type === "error") lines.push("错误：" + text);
        else if (type === "log") lines.push(text);
      };
      worker.onerror = (e) => {
        lines.push("错误：" + (e.message || "Worker 执行失败"));
        finish({ ok: false });
      };
      worker.postMessage(code);
    });
  }

  /* SQL：db 是 sql.js Database，exec 一次跑完多条语句 */
  function runSql(db, code) {
    const results = db.exec(code);
    return { results, rowsModified: db.getRowsModified() };
  }

  const isLang = (lang) => Object.prototype.hasOwnProperty.call(LANGS, lang);
  const pruneRuns = (runs, keep) =>
    runs.slice().sort((a, b) => b.at - a.at).slice(keep || 30);

  return { LANGS, SAMPLES, formatValue, jsWorkerSource, runJs, runSql, isLang, pruneRuns };
})();
if (typeof module !== "undefined" && module.exports) module.exports = LabCore;

/* ---------- 页面 ---------- */
if (typeof document !== "undefined") (() => {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const fmtTime = (t) => new Date(t).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
  const C = LabCore;
  const PYODIDE_BASE = "https://cdn.jsdelivr.net/pyodide/v0.27.8/full/";
  const SQLJS_BASE = "https://cdn.jsdelivr.net/npm/sql.js@1.17.0/dist/";

  /* IndexedDB：livebook-labs */
  let dbp = null;
  function db() {
    if (!dbp) dbp = new Promise((res, rej) => {
      const req = indexedDB.open("livebook-labs", 1);
      req.onupgradeneeded = () => {
        const d = req.result;
        d.createObjectStore("labs", { keyPath: "id" });
        const r = d.createObjectStore("runs", { keyPath: "id" });
        r.createIndex("labId", "labId");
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
  async function runsOf(labId) {
    const d = await db();
    return new Promise((res, rej) => {
      const req = d.transaction("runs").objectStore("runs").index("labId").getAll(labId);
      req.onsuccess = () => res(req.result.sort((a, b) => b.at - a.at));
      req.onerror = () => rej(req.error);
    });
  }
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

  /* ---------- 实验列表 ---------- */
  async function renderList() {
    const labs = (await getAll("labs")).sort((a, b) => b.updatedAt - a.updatedAt);
    $("#lab-empty").hidden = labs.length > 0;
    $("#lab-grid").innerHTML = labs.map((l) => `
      <article class="map-card">
        <a class="map-card-main" href="#/lab/${l.id}">
          <span class="map-card-title"><span class="lab-badge lab-${l.lang}">${C.LANGS[l.lang].badge}</span>${esc(l.title)}</span>
          <span class="map-card-meta">${C.LANGS[l.lang].label}${l.bookTitle ? " · 《" + esc(l.bookTitle) + "》" : ""} · 更新于 ${fmtTime(l.updatedAt)}</span>
        </a>
        <div class="map-card-actions">
          <button type="button" class="mini" data-rename="${l.id}">重命名</button>
          <button type="button" class="mini" data-del="${l.id}">删除</button>
        </div>
      </article>`).join("");
    $("#lab-grid").querySelectorAll("[data-rename]").forEach((b) =>
      b.addEventListener("click", async () => {
        const lab = labs.find((x) => x.id === b.dataset.rename);
        const title = prompt("实验名称", lab.title);
        if (title && title.trim()) { lab.title = title.trim(); lab.updatedAt = Date.now(); await put("labs", lab); renderList(); }
      }));
    $("#lab-grid").querySelectorAll("[data-del]").forEach((b) =>
      b.addEventListener("click", async () => {
        const lab = labs.find((x) => x.id === b.dataset.del);
        if (!confirm(`删除实验「${lab.title}」？代码和运行记录都会一起删掉。`)) return;
        for (const r of await runsOf(lab.id)) await del("runs", r.id);
        sqlDbs.delete(lab.id);
        await del("labs", lab.id);
        renderList();
      }));
  }

  /* ---------- 编辑器 ---------- */
  let cur = null;
  let saveTimer = null;
  let running = false;
  const sqlDbs = new Map(); // labId -> sql.js Database（内存态，字节存 IndexedDB）

  function syncLineNumbers() {
    const ta = $("#lab-code");
    const n = ta.value.split("\n").length;
    $("#lab-lines").textContent = Array.from({ length: n }, (_, i) => i + 1).join("\n");
    $("#lab-lines").scrollTop = ta.scrollTop;
  }
  function setCode(code) {
    $("#lab-code").value = code;
    syncLineNumbers();
  }
  function scheduleSave() {
    $("#lab-status").textContent = "保存中…";
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      cur.code = $("#lab-code").value;
      cur.updatedAt = Date.now();
      await put("labs", cur);
      $("#lab-status").textContent = "已保存到本地";
    }, 500);
  }
  function setOutput(html) { $("#lab-output").innerHTML = html; }
  function linesHtml(lines) {
    return lines.length
      ? `<pre class="lab-out-text">${esc(lines.join("\n"))}</pre>`
      : `<p class="muted">没有输出。</p>`;
  }
  function tablesHtml(results) {
    if (!results.length) return "";
    return results.map((r) => `
      <div class="lab-table-wrap"><table class="lab-table">
        <thead><tr>${r.columns.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead>
        <tbody>${r.values.map((row) =>
          `<tr>${row.map((v) => `<td>${v === null ? '<span class="muted">NULL</span>' : esc(v)}</td>`).join("")}</tr>`).join("")}
        </tbody>
      </table></div>
      <p class="muted">${r.values.length} 行</p>`).join("");
  }

  async function openLab(id) {
    const lab = await get("labs", id);
    if (!lab) { $("#lab-title").textContent = "这个实验不在列表里"; return; }
    cur = lab;
    $("#lab-title").textContent = lab.title;
    $("#lab-lang-badge").textContent = C.LANGS[lab.lang].label;
    $("#lab-lang-badge").className = "lab-badge lab-" + lab.lang;
    $("#lab-sql-tools").hidden = lab.lang !== "sql";
    setCode(lab.code || "");
    setOutput(`<p class="muted">点「运行」执行${lab.lang === "python" ? "，首次运行要下载 Python 运行时，稍等几秒" : ""}。</p>`);
    const books = await libraryBooks();
    $("#lab-book").innerHTML = `<option value="">不关联书籍</option>` +
      books.map((b) => `<option value="${b.id}" ${b.id === cur.bookId ? "selected" : ""}>《${esc(b.title)}》</option>`).join("");
    renderRuns();
  }

  async function renderRuns() {
    const runs = await runsOf(cur.id);
    $("#lab-runs").innerHTML = runs.length ? runs.map((r) => `
      <button type="button" class="lab-run-row" data-run="${r.id}">
        <span class="${r.ok ? "lab-ok" : "lab-fail"}">${r.ok ? "成功" : "失败"}</span>
        <span>${fmtTime(r.at)}</span><span class="muted">${r.durationMs} ms</span>
      </button>`).join("") : `<p class="muted">还没有运行记录。</p>`;
    $("#lab-runs").querySelectorAll("[data-run]").forEach((b) =>
      b.addEventListener("click", () => {
        const r = runs.find((x) => x.id === b.dataset.run);
        setOutput(r.html || linesHtml(r.output ? r.output.split("\n") : []));
      }));
  }
  async function recordRun(ok, durationMs, output, html) {
    await put("runs", { id: uid(), labId: cur.id, at: Date.now(), ok, durationMs,
      output: output.slice(0, 8000), html: html && html.length < 60000 ? html : "" });
    for (const old of C.pruneRuns(await runsOf(cur.id), 30)) await del("runs", old.id);
    renderRuns();
  }

  /* ---------- 三种运行器 ---------- */
  let pyodideP = null;
  function loadScript(src) {
    return new Promise((res, rej) => {
      const s = document.createElement("script");
      s.src = src;
      s.onload = res;
      s.onerror = () => rej(new Error("加载失败：" + src + "（需要联网，离线不可用）"));
      document.head.appendChild(s);
    });
  }
  function pyodide() {
    if (!pyodideP) pyodideP = (async () => {
      await loadScript(PYODIDE_BASE + "pyodide.js");
      return window.loadPyodide({ indexURL: PYODIDE_BASE });
    })();
    return pyodideP;
  }
  let sqljsP = null;
  function sqljs() {
    if (!sqljsP) sqljsP = (async () => {
      await loadScript(SQLJS_BASE + "sql-wasm.js");
      return window.initSqlJs({ locateFile: (f) => SQLJS_BASE + f });
    })();
    return sqljsP;
  }
  async function sqlDbFor(lab) {
    if (!sqlDbs.has(lab.id)) {
      const SQL = await sqljs();
      sqlDbs.set(lab.id, lab.dbBytes && lab.dbBytes.length
        ? new SQL.Database(new Uint8Array(lab.dbBytes))
        : new SQL.Database());
    }
    return sqlDbs.get(lab.id);
  }
  async function persistSqlDb() {
    const db = sqlDbs.get(cur.id);
    if (!db) return;
    cur.dbBytes = db.export();
    cur.updatedAt = Date.now();
    await put("labs", cur);
  }

  async function run() {
    if (running || !cur) return;
    running = true;
    const btn = $("#lab-run");
    btn.disabled = true;
    const code = $("#lab-code").value;
    cur.code = code;
    await put("labs", cur);
    const started = Date.now();
    try {
      if (cur.lang === "js") {
        setOutput(`<p class="muted">运行中…</p>`);
        const r = await C.runJs(code);
        const html = linesHtml(r.lines);
        setOutput(html);
        await recordRun(r.ok, r.durationMs, r.lines.join("\n"), html);
      } else if (cur.lang === "python") {
        setOutput(`<p class="muted">${pyodideP ? "运行中…" : "首次运行，正在下载 Python 运行时（约 10 MB），稍等…"}</p>`);
        const py = await pyodide();
        const lines = [];
        py.setStdout({ batched: (s) => lines.push(s) });
        py.setStderr({ batched: (s) => lines.push(s) });
        let ok = true;
        try {
          await py.runPythonAsync(code);
        } catch (err) {
          ok = false;
          lines.push(String(err.message || err).trim().split("\n").slice(-6).join("\n"));
        }
        const html = linesHtml(lines);
        setOutput(html);
        await recordRun(ok, Date.now() - started, lines.join("\n"), html);
      } else {
        setOutput(`<p class="muted">${sqljsP ? "运行中…" : "正在加载 SQLite…"}</p>`);
        const db = await sqlDbFor(cur);
        let ok = true, html, text;
        try {
          const { results, rowsModified } = C.runSql(db, code);
          html = tablesHtml(results) ||
            `<p class="muted">执行完成${rowsModified ? `，影响 ${rowsModified} 行` : ""}。</p>`;
          text = results.map((r) =>
            r.columns.join(" | ") + "\n" + r.values.map((row) => row.join(" | ")).join("\n")).join("\n\n") ||
            `执行完成，影响 ${rowsModified} 行`;
        } catch (err) {
          ok = false;
          html = linesHtml(["错误：" + err.message]);
          text = "错误：" + err.message;
        }
        await persistSqlDb();
        setOutput(html);
        await recordRun(ok, Date.now() - started, text, html);
      }
    } catch (err) {
      const html = linesHtml(["错误：" + err.message]);
      setOutput(html);
      await recordRun(false, Date.now() - started, "错误：" + err.message, html);
    } finally {
      running = false;
      btn.disabled = false;
    }
  }

  /* ---------- 事件绑定 ---------- */
  function bind() {
    $("#lab-new").addEventListener("click", async () => {
      const lang = $("#lab-new-lang").value;
      const lab = { id: uid(), title: "未命名" + C.LANGS[lang].label + "实验", lang,
        code: C.SAMPLES[lang], bookId: "", bookTitle: "", dbBytes: null,
        createdAt: Date.now(), updatedAt: Date.now() };
      await put("labs", lab);
      location.hash = "#/lab/" + lab.id;
    });
    const ta = $("#lab-code");
    ta.addEventListener("input", () => { syncLineNumbers(); scheduleSave(); });
    ta.addEventListener("scroll", () => { $("#lab-lines").scrollTop = ta.scrollTop; });
    ta.addEventListener("keydown", (e) => {
      if (e.key === "Tab") {
        e.preventDefault();
        const { selectionStart: s, selectionEnd: en } = ta;
        ta.setRangeText("  ", s, en, "end");
        syncLineNumbers(); scheduleSave();
      } else if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        run();
      }
    });
    $("#lab-run").addEventListener("click", run);
    $("#lab-clear").addEventListener("click", () => setOutput(`<p class="muted">输出已清空。</p>`));
    $("#lab-sample").addEventListener("click", () => {
      if (ta.value.trim() && !confirm("用示例代码替换当前内容？")) return;
      setCode(C.SAMPLES[cur.lang]);
      scheduleSave();
    });
    $("#lab-rename").addEventListener("click", async () => {
      const title = prompt("实验名称", cur.title);
      if (title && title.trim()) {
        cur.title = title.trim(); cur.updatedAt = Date.now();
        $("#lab-title").textContent = cur.title;
        await put("labs", cur);
      }
    });
    $("#lab-book").addEventListener("change", async (e) => {
      cur.bookId = e.target.value;
      cur.bookTitle = cur.bookId ? e.target.selectedOptions[0].textContent.replace(/^《|》$/g, "") : "";
      cur.updatedAt = Date.now();
      await put("labs", cur);
    });
    $("#lab-db-export").addEventListener("click", async () => {
      const db = await sqlDbFor(cur);
      const blob = new Blob([db.export()], { type: "application/vnd.sqlite3" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = cur.title.replace(/[\\/:*?"<>|]/g, "_") + ".sqlite";
      a.click();
      URL.revokeObjectURL(a.href);
    });
    const importInput = $("#lab-db-import-input");
    $("#lab-db-import").addEventListener("click", () => importInput.click());
    importInput.addEventListener("change", async () => {
      const file = importInput.files[0];
      importInput.value = "";
      if (!file) return;
      if (!confirm("导入会替换这个实验当前的数据库，继续？")) return;
      const bytes = new Uint8Array(await file.arrayBuffer());
      const SQL = await sqljs();
      try {
        const db = new SQL.Database(bytes);
        db.exec("SELECT name FROM sqlite_master LIMIT 1"); // 校验是真 SQLite 文件
        sqlDbs.set(cur.id, db);
        await persistSqlDb();
        setOutput(`<p class="muted">数据库已导入，可以运行查询了。</p>`);
      } catch (err) {
        setOutput(linesHtml(["错误：导入失败，这不是有效的 SQLite 文件（" + err.message + "）"]));
      }
    });
  }

  function show(viewName, labId) {
    for (const id of ["home", "reader", "library", "book-reader", "mindmaps", "map-editor"])
      $("#" + id).hidden = true;
    $("#labs").hidden = viewName !== "list";
    $("#lab-editor").hidden = viewName !== "editor";
    document.querySelectorAll(".topnav a").forEach((a) =>
      a.classList.toggle("active", a.dataset.nav === "lab"));
    if (viewName === "list") { document.title = "代码实验 · LiveBook"; renderList(); }
    if (viewName === "editor") openLab(labId).catch((e) => { $("#lab-title").textContent = e.message; });
  }
  bind();
  window.LiveBookLab = { show };
})();
