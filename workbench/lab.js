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

  const SAMPLES_EN = {
    js: [
      "// JavaScript sample: console.log output shows on the right",
      "const books = [",
      "  { title: \"Computer Systems\", pages: 702 },",
      '  { title: "Introduction to Algorithms", pages: 1312 },',
      "];",
      "for (const b of books) console.log(b.title, b.pages + \" pages\");",
      "console.log(\"Total pages\", books.reduce((n, b) => n + b.pages, 0));",
    ].join("\n"),
    python: [
      "# Python sample: print output shows on the right",
      "books = [",
      '    ("Computer Systems", 702),',
      '    ("Introduction to Algorithms", 1312),',
      "]",
      "for title, pages in books:",
      '    print(title, pages, "pages")',
      'print("Total pages", sum(p for _, p in books))',
    ].join("\n"),
    sql: [
      "-- SQL sample: create, insert, query; the database is saved with the lab",
      "CREATE TABLE IF NOT EXISTS books (",
      "  id INTEGER PRIMARY KEY,",
      "  title TEXT NOT NULL,",
      "  pages INTEGER",
      ");",
      "INSERT INTO books (title, pages) VALUES",
      "  ('Computer Systems', 702),",
      "  ('Introduction to Algorithms', 1312);",
      "SELECT title, pages FROM books ORDER BY pages DESC;",
    ].join("\n"),
  };
  const DEFAULT_LABELS = { functionLabel: "[函数 {a}]", anonymous: "匿名",
    errorPrefix: "错误：", workerFailed: "Worker 执行失败",
    timeoutMsg: "运行超过 {a} 秒，已终止（可能是死循环）" };

  function formatValue(v, depth, labels) {
    labels = labels || DEFAULT_LABELS;
    depth = depth || 0;
    if (v === null) return "null";
    if (v === undefined) return "undefined";
    if (typeof v === "string") return depth ? JSON.stringify(v) : v;
    if (typeof v === "number" || typeof v === "boolean" || typeof v === "bigint") return String(v);
    if (typeof v === "function") return labels.functionLabel.replace("{a}", v.name || labels.anonymous);
    if (v instanceof Error) return v.name + ": " + v.message;
    if (depth > 3) return Array.isArray(v) ? "[…]" : "{…}";
    try {
      if (Array.isArray(v)) return "[" + v.map((x) => formatValue(x, depth + 1, labels)).join(", ") + "]";
      const parts = Object.keys(v).slice(0, 30).map((k) => k + ": " + formatValue(v[k], depth + 1, labels));
      return "{ " + parts.join(", ") + (Object.keys(v).length > 30 ? ", …" : "") + " }";
    } catch (_) {
      return String(v);
    }
  }

  /* JS 实验在 Worker 里执行：隔离页面、能超时终止 */
  function jsWorkerSource(labels) {
    labels = labels || DEFAULT_LABELS;
    return [
      "const LABELS = " + JSON.stringify(labels) + ";",
      "const formatValue = " + formatValue.toString() + ";",
      "const send = (type, text) => postMessage({ type, text });",
      "for (const level of ['log', 'info', 'warn', 'error', 'debug']) {",
      "  console[level] = (...args) => send(level === 'error' ? 'error' : 'log',",
      "    args.map((a) => formatValue(a, 0, LABELS)).join(' '));",
      "}",
      "onmessage = async (e) => {",
      "  try {",
      "    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;",
      "    const result = await new AsyncFunction(e.data)();",
      "    if (result !== undefined) send('log', '=> ' + formatValue(result, 0, LABELS));",
      "    send('done', '');",
      "  } catch (err) {",
      "    send('error', formatValue(err, 0, LABELS));",
      "    send('done', '');",
      "  }",
      "};",
    ].join("\n");
  }

  function runJs(code, opts) {
    opts = opts || {};
    const labels = opts.labels || DEFAULT_LABELS;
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
        url = URL.createObjectURL(new Blob([jsWorkerSource(labels)], { type: "text/javascript" }));
        worker = new WorkerImpl(url);
      } catch (err) {
        resolve({ lines: [formatValue(err, 0, labels)], ok: false, timedOut: false, durationMs: Date.now() - started });
        return;
      }
      const timer = setTimeout(() => {
        lines.push(labels.timeoutMsg.replace("{a}", timeoutMs / 1000));
        finish({ ok: false, timedOut: true });
      }, timeoutMs);
      worker.onmessage = (e) => {
        const { type, text } = e.data || {};
        if (type === "done") finish({ ok: !lines.some((l) => l.startsWith(labels.errorPrefix)) });
        else if (type === "error") lines.push(labels.errorPrefix + text);
        else if (type === "log") lines.push(text);
      };
      worker.onerror = (e) => {
        lines.push(labels.errorPrefix + (e.message || labels.workerFailed));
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

  return { LANGS, SAMPLES, SAMPLES_EN, DEFAULT_LABELS, formatValue, jsWorkerSource, runJs, runSql, isLang, pruneRuns };
})();
if (typeof module !== "undefined" && module.exports) module.exports = LabCore;

/* ---------- 页面 ---------- */
if (typeof document !== "undefined") (() => {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const t = (k, ...a) => (window.LiveBookI18N ? window.LiveBookI18N.t(k, ...a) : k);
  const locale = () => (window.LiveBookI18N ? window.LiveBookI18N.locale() : "zh-CN");
  const fmtTime = (v) => new Date(v).toLocaleString(locale(), { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
  const quoteBook = (title) => (window.LiveBookI18N && window.LiveBookI18N.lang === "en" ? "“" + title + "”" : "《" + title + "》");
  const sampleFor = (lang) => (window.LiveBookI18N && window.LiveBookI18N.lang === "en" ? C.SAMPLES_EN[lang] : C.SAMPLES[lang]);
  const runLabels = () => ({ functionLabel: t("functionLabel", "{a}"), anonymous: t("anonymous"),
    errorPrefix: t("errorPrefix"), workerFailed: t("workerFailed"), timeoutMsg: t("timeoutMsg", "{a}") });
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
          <span class="map-card-meta">${C.LANGS[l.lang].label}${l.bookTitle ? " · " + esc(quoteBook(l.bookTitle)) : ""} · ${esc(t("updatedAt", fmtTime(l.updatedAt)))}</span>
        </a>
        <div class="map-card-actions">
          <button type="button" class="mini" data-rename="${l.id}">${t("rename")}</button>
          <button type="button" class="mini" data-del="${l.id}">${t("delete")}</button>
        </div>
      </article>`).join("");
    $("#lab-grid").querySelectorAll("[data-rename]").forEach((b) =>
      b.addEventListener("click", async () => {
        const lab = labs.find((x) => x.id === b.dataset.rename);
        const title = prompt(t("labNamePrompt"), lab.title);
        if (title && title.trim()) { lab.title = title.trim(); lab.updatedAt = Date.now(); await put("labs", lab); renderList(); }
      }));
    $("#lab-grid").querySelectorAll("[data-del]").forEach((b) =>
      b.addEventListener("click", async () => {
        const lab = labs.find((x) => x.id === b.dataset.del);
        if (!confirm(t("deleteLabConfirm", lab.title))) return;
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
    $("#lab-status").textContent = t("saving");
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      cur.code = $("#lab-code").value;
      cur.updatedAt = Date.now();
      await put("labs", cur);
      $("#lab-status").textContent = t("savedLocal");
    }, 500);
  }
  function setOutput(html) { $("#lab-output").innerHTML = html; }
  function linesHtml(lines) {
    return lines.length
      ? `<pre class="lab-out-text">${esc(lines.join("\n"))}</pre>`
      : `<p class="muted">${t("noOutput")}</p>`;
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
      <p class="muted">${esc(t("rowsCount", r.values.length))}</p>`).join("");
  }

  async function renderBookOptions() {
    if (!cur) return;
    const books = await libraryBooks();
    $("#lab-book").innerHTML = `<option value="">${t("noLinkBook")}</option>` +
      books.map((b) => `<option value="${b.id}" ${b.id === cur.bookId ? "selected" : ""}>${esc(quoteBook(b.title))}</option>`).join("");
  }
  let outputIsHint = false;
  function showRunHint() {
    outputIsHint = true;
    setOutput(`<p class="muted">${t(cur.lang === "python" ? "runHintPython" : "runHint")}</p>`);
  }
  async function openLab(id) {
    const lab = await get("labs", id);
    if (!lab) { $("#lab-title").textContent = t("labNotFound"); return; }
    cur = lab;
    $("#lab-title").textContent = lab.title;
    document.title = lab.title + " · LiveBook";
    $("#lab-lang-badge").textContent = C.LANGS[lab.lang].label;
    $("#lab-lang-badge").className = "lab-badge lab-" + lab.lang;
    $("#lab-sql-tools").hidden = lab.lang !== "sql";
    setCode(lab.code || "");
    showRunHint();
    await renderBookOptions();
    renderRuns();
  }

  async function renderRuns() {
    const runs = await runsOf(cur.id);
    $("#lab-runs").innerHTML = runs.length ? runs.map((r) => `
      <button type="button" class="lab-run-row" data-run="${r.id}">
        <span class="${r.ok ? "lab-ok" : "lab-fail"}">${r.ok ? t("success") : t("failure")}</span>
        <span>${fmtTime(r.at)}</span><span class="muted">${r.durationMs} ms</span>
      </button>`).join("") : `<p class="muted">${t("noRuns")}</p>`;
    $("#lab-runs").querySelectorAll("[data-run]").forEach((b) =>
      b.addEventListener("click", () => {
        const r = runs.find((x) => x.id === b.dataset.run);
        outputIsHint = false;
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
      s.onerror = () => rej(new Error(t("loadFailed", src)));
      document.head.appendChild(s);
    });
  }
  function pyodide() {
    if (!pyodideP) pyodideP = (async () => {
      await loadScript(PYODIDE_BASE + "pyodide.js");
      return window.loadPyodide({ indexURL: PYODIDE_BASE });
    })().catch((e) => { pyodideP = null; throw e; });
    return pyodideP;
  }
  let sqljsP = null;
  function sqljs() {
    if (!sqljsP) sqljsP = (async () => {
      await loadScript(SQLJS_BASE + "sql-wasm.js");
      return window.initSqlJs({ locateFile: (f) => SQLJS_BASE + f });
    })().catch((e) => { sqljsP = null; throw e; });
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
    outputIsHint = false;
    const btn = $("#lab-run");
    btn.disabled = true;
    $("#lab-run-label").textContent = t("runningBtn");
    const code = $("#lab-code").value;
    cur.code = code;
    await put("labs", cur);
    const started = Date.now();
    try {
      if (cur.lang === "js") {
        setOutput(`<p class="muted">${t("running")}</p>`);
        const r = await C.runJs(code, { labels: runLabels() });
        const html = linesHtml(r.lines);
        setOutput(html);
        await recordRun(r.ok, r.durationMs, r.lines.join("\n"), html);
      } else if (cur.lang === "python") {
        setOutput(`<p class="muted">${pyodideP ? t("running") : t("downloadingPython")}</p>`);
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
        setOutput(`<p class="muted">${sqljsP ? t("running") : t("loadingSqlite")}</p>`);
        const db = await sqlDbFor(cur);
        let ok = true, html, text;
        try {
          const { results, rowsModified } = C.runSql(db, code);
          html = tablesHtml(results) ||
            `<p class="muted">${rowsModified ? t("sqlDoneRows", rowsModified) : t("sqlDone")}</p>`;
          text = results.map((r) =>
            r.columns.join(" | ") + "\n" + r.values.map((row) => row.join(" | ")).join("\n")).join("\n\n") ||
            t("sqlDoneRows", rowsModified);
        } catch (err) {
          ok = false;
          html = linesHtml([t("errorPrefix") + err.message]);
          text = t("errorPrefix") + err.message;
        }
        await persistSqlDb();
        setOutput(html);
        await recordRun(ok, Date.now() - started, text, html);
      }
    } catch (err) {
      const html = linesHtml([t("errorPrefix") + err.message]);
      setOutput(html);
      await recordRun(false, Date.now() - started, t("errorPrefix") + err.message, html);
    } finally {
      running = false;
      btn.disabled = false;
      $("#lab-run-label").textContent = t("run");
    }
  }

  /* ---------- 事件绑定 ---------- */
  function bind() {
    $("#lab-new").addEventListener("click", async () => {
      const lang = $("#lab-new-lang").value;
      const lab = { id: uid(), title: t("untitledLab", C.LANGS[lang].label), lang,
        code: sampleFor(lang), bookId: "", bookTitle: "", dbBytes: null,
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
    $("#lab-clear").addEventListener("click", () => { outputIsHint = false; setOutput(`<p class="muted">${t("outputCleared")}</p>`); });
    $("#lab-sample").addEventListener("click", () => {
      if (!cur) return;
      if (ta.value.trim() && !confirm(t("sampleConfirm"))) return;
      setCode(sampleFor(cur.lang));
      scheduleSave();
    });
    $("#lab-rename").addEventListener("click", async () => {
      if (!cur) return;
      const title = prompt(t("labNamePrompt"), cur.title);
      if (title && title.trim()) {
        cur.title = title.trim(); cur.updatedAt = Date.now();
        $("#lab-title").textContent = cur.title;
        await put("labs", cur);
      }
    });
    $("#lab-book").addEventListener("change", async (e) => {
      cur.bookId = e.target.value;
      cur.bookTitle = cur.bookId ? e.target.selectedOptions[0].textContent.replace(/^[《“]|[》”]$/g, "") : "";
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
      if (!confirm(t("importDbConfirm"))) return;
      const bytes = new Uint8Array(await file.arrayBuffer());
      const SQL = await sqljs();
      try {
        const db = new SQL.Database(bytes);
        db.exec("SELECT name FROM sqlite_master LIMIT 1"); // 校验是真 SQLite 文件
        sqlDbs.set(cur.id, db);
        await persistSqlDb();
        outputIsHint = false;
        setOutput(`<p class="muted">${t("dbImported")}</p>`);
      } catch (err) {
        outputIsHint = false;
        setOutput(linesHtml([t("errorPrefix") + t("dbImportFailed", err.message)]));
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
    if (viewName === "list") {
      document.title = t("labsTitle") + " · LiveBook";
      renderList().catch((e) => { $("#lab-empty").hidden = false; $("#lab-empty").textContent = t("listLoadFailed", e.message); });
    }
    if (viewName === "editor") {
      $("#lab-title").textContent = t("loading");
      $("#lab-run-label").textContent = t("run");
      openLab(labId).catch((e) => { $("#lab-title").textContent = t("listLoadFailed", e.message); });
    }
  }
  document.addEventListener("livebook-lang", () => {
    if (!$("#labs").hidden) {
      document.title = t("labsTitle") + " · LiveBook";
      renderList().catch(() => {});
    }
    if (!$("#lab-editor").hidden && cur) {
      if (!running) $("#lab-run-label").textContent = t("run");
      renderBookOptions().catch(() => {});
      renderRuns().catch(() => {});
      if (outputIsHint) showRunHint(); // 只重渲染提示，不动用户输出与代码
    }
  });
  bind();
  window.LiveBookLab = { show };
})();
