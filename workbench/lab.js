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

  /* Notion 式实验模板：新建时可选，选了就以模板标题与代码建实验。
     每套模板自带中英标题/说明/代码（同 SAMPLES 先例），代码都能直接运行、反复运行。 */
  const TEMPLATES = [
    { id: "js-array", lang: "js",
      zh: { title: "JS 数组方法速练", desc: "map / filter / reduce / sort 一套练完", code: [
        "// 数组方法速练：改数字再运行，看输出怎么变",
        "const scores = [88, 59, 92, 73, 100, 64];",
        "console.log(\"及格的\", scores.filter((n) => n >= 60));",
        "console.log(\"加 5 分\", scores.map((n) => Math.min(100, n + 5)));",
        "console.log(\"平均分\", scores.reduce((a, b) => a + b, 0) / scores.length);",
        "console.log(\"从高到低\", [...scores].sort((a, b) => b - a));",
        "console.log(\"最高分\", Math.max(...scores));",
      ].join("\n") },
      en: { title: "JS array methods drill", desc: "map / filter / reduce / sort in one go", code: [
        "// Array methods drill: tweak the numbers and run again",
        "const scores = [88, 59, 92, 73, 100, 64];",
        "console.log(\"passing\", scores.filter((n) => n >= 60));",
        "console.log(\"plus 5\", scores.map((n) => Math.min(100, n + 5)));",
        "console.log(\"average\", scores.reduce((a, b) => a + b, 0) / scores.length);",
        "console.log(\"high to low\", [...scores].sort((a, b) => b - a));",
        "console.log(\"best\", Math.max(...scores));",
      ].join("\n") } },
    { id: "js-json", lang: "js",
      zh: { title: "JS 对象与 JSON", desc: "解构、展开、JSON 互转与深拷贝", code: [
        "// 对象与 JSON：接口数据处理最常用的几招",
        "const book = { title: \"算法导论\", pages: 1312, tags: [\"算法\", \"教材\"] };",
        "const { title, pages } = book;",
        "console.log(title, pages + \" 页\");",
        "const updated = { ...book, pages: 1400, read: true };",
        "console.log(\"更新后\", updated);",
        "const text = JSON.stringify(updated);",
        "console.log(\"JSON 字符串\", text);",
        "console.log(\"解析回来\", JSON.parse(text).tags);",
      ].join("\n") },
      en: { title: "JS objects & JSON", desc: "Destructuring, spread, JSON round-trip", code: [
        "// Objects & JSON: the moves you use on API data every day",
        "const book = { title: \"Algorithms\", pages: 1312, tags: [\"algo\", \"textbook\"] };",
        "const { title, pages } = book;",
        "console.log(title, pages + \" pages\");",
        "const updated = { ...book, pages: 1400, read: true };",
        "console.log(\"updated\", updated);",
        "const text = JSON.stringify(updated);",
        "console.log(\"JSON string\", text);",
        "console.log(\"parsed back\", JSON.parse(text).tags);",
      ].join("\n") } },
    { id: "js-async", lang: "js",
      zh: { title: "JS 异步与 Promise", desc: "async/await、延时、并发等待", code: [
        "// 异步：await 等一件事做完，Promise.all 一起等几件",
        "const wait = (ms, value) => new Promise((r) => setTimeout(() => r(value), ms));",
        "console.log(\"开始\");",
        "const one = await wait(300, \"第一件完成\");",
        "console.log(one);",
        "const both = await Promise.all([wait(200, \"A\"), wait(100, \"B\")]);",
        "console.log(\"并发结果（顺序不变）\", both);",
        "console.log(\"全部完成\");",
      ].join("\n") },
      en: { title: "JS async & Promise", desc: "async/await, delays, waiting in parallel", code: [
        "// Async: await one thing, Promise.all waits for several",
        "const wait = (ms, value) => new Promise((r) => setTimeout(() => r(value), ms));",
        "console.log(\"start\");",
        "const one = await wait(300, \"first done\");",
        "console.log(one);",
        "const both = await Promise.all([wait(200, \"A\"), wait(100, \"B\")]);",
        "console.log(\"parallel result (order kept)\", both);",
        "console.log(\"all done\");",
      ].join("\n") } },
    { id: "python-data", lang: "python",
      zh: { title: "Python 数据处理", desc: "列表套字典：筛选、分组、求和", code: [
        "# 数据处理：把一堆记录筛一筛、分组算一算",
        "orders = [",
        "    {\"item\": \"书\", \"price\": 59, \"count\": 2},",
        "    {\"item\": \"笔\", \"price\": 5, \"count\": 10},",
        "    {\"item\": \"书\", \"price\": 89, \"count\": 1},",
        "    {\"item\": \"本子\", \"price\": 12, \"count\": 3},",
        "]",
        "total = sum(o[\"price\"] * o[\"count\"] for o in orders)",
        "print(\"总金额\", total)",
        "by_item = {}",
        "for o in orders:",
        "    by_item[o[\"item\"]] = by_item.get(o[\"item\"], 0) + o[\"price\"] * o[\"count\"]",
        "for item, amount in sorted(by_item.items(), key=lambda x: -x[1]):",
        "    print(item, amount)",
        "print(\"单价超过 20 的\", [o[\"item\"] for o in orders if o[\"price\"] > 20])",
      ].join("\n") },
      en: { title: "Python data processing", desc: "List of dicts: filter, group, sum", code: [
        "# Data processing: filter records, group them, add them up",
        "orders = [",
        "    {\"item\": \"book\", \"price\": 59, \"count\": 2},",
        "    {\"item\": \"pen\", \"price\": 5, \"count\": 10},",
        "    {\"item\": \"book\", \"price\": 89, \"count\": 1},",
        "    {\"item\": \"notebook\", \"price\": 12, \"count\": 3},",
        "]",
        "total = sum(o[\"price\"] * o[\"count\"] for o in orders)",
        "print(\"total\", total)",
        "by_item = {}",
        "for o in orders:",
        "    by_item[o[\"item\"]] = by_item.get(o[\"item\"], 0) + o[\"price\"] * o[\"count\"]",
        "for item, amount in sorted(by_item.items(), key=lambda x: -x[1]):",
        "    print(item, amount)",
        "print(\"priced over 20\", [o[\"item\"] for o in orders if o[\"price\"] > 20])",
      ].join("\n") } },
    { id: "python-text", lang: "python",
      zh: { title: "Python 文本统计", desc: "词频、去重、格式化输出", code: [
        "# 文本统计：数一数每个词出现几次",
        "from collections import Counter",
        "",
        "text = \"code read code write read test code read\"",
        "words = text.split()",
        "counts = Counter(words)",
        "print(\"总词数\", len(words), \"不重复\", len(counts))",
        "for word, n in counts.most_common(3):",
        "    print(f\"{word}: {n} 次\")",
        "print(\"按字母排序\", sorted(counts))",
      ].join("\n") },
      en: { title: "Python text stats", desc: "Word counts, dedupe, formatted output", code: [
        "# Text stats: count how often each word appears",
        "from collections import Counter",
        "",
        "text = \"code read code write read test code read\"",
        "words = text.split()",
        "counts = Counter(words)",
        "print(\"words\", len(words), \"unique\", len(counts))",
        "for word, n in counts.most_common(3):",
        "    print(f\"{word}: {n} times\")",
        "print(\"alphabetical\", sorted(counts))",
      ].join("\n") } },
    { id: "python-func", lang: "python",
      zh: { title: "Python 函数与推导式", desc: "定义函数、列表推导、默认值", code: [
        "# 函数与推导式：把重复逻辑收成一个函数",
        "def grade(score, passing=60):",
        "    if score >= 90:",
        "        return \"优秀\"",
        "    return \"及格\" if score >= passing else \"不及格\"",
        "",
        "scores = [88, 59, 92, 73, 100, 64]",
        "for s in scores:",
        "    print(s, grade(s))",
        "print(\"及格的平方\", [s * s for s in scores if s >= 60])",
        "print(\"分数到等级\", {s: grade(s) for s in scores})",
      ].join("\n") },
      en: { title: "Python functions & comprehensions", desc: "Functions, list comprehensions, defaults", code: [
        "# Functions & comprehensions: fold repeated logic into one function",
        "def grade(score, passing=60):",
        "    if score >= 90:",
        "        return \"excellent\"",
        "    return \"pass\" if score >= passing else \"fail\"",
        "",
        "scores = [88, 59, 92, 73, 100, 64]",
        "for s in scores:",
        "    print(s, grade(s))",
        "print(\"squares of passing\", [s * s for s in scores if s >= 60])",
        "print(\"score to grade\", {s: grade(s) for s in scores})",
      ].join("\n") } },
    { id: "sql-query", lang: "sql",
      zh: { title: "SQL 查询入门", desc: "建表、插入、条件查询与排序", code: [
        "-- 查询入门：反复运行不会重复插入（先删旧表）",
        "DROP TABLE IF EXISTS books;",
        "CREATE TABLE books (",
        "  id INTEGER PRIMARY KEY,",
        "  title TEXT NOT NULL,",
        "  pages INTEGER,",
        "  year INTEGER",
        ");",
        "INSERT INTO books (title, pages, year) VALUES",
        "  ('深入理解计算机系统', 702, 2016),",
        "  ('算法导论', 1312, 2022),",
        "  ('代码大全', 960, 2006);",
        "SELECT title AS 书名, pages AS 页数 FROM books",
        "WHERE pages > 800 ORDER BY pages DESC;",
      ].join("\n") },
      en: { title: "SQL query basics", desc: "Create, insert, filter and sort", code: [
        "-- Query basics: safe to re-run (old table dropped first)",
        "DROP TABLE IF EXISTS books;",
        "CREATE TABLE books (",
        "  id INTEGER PRIMARY KEY,",
        "  title TEXT NOT NULL,",
        "  pages INTEGER,",
        "  year INTEGER",
        ");",
        "INSERT INTO books (title, pages, year) VALUES",
        "  ('Computer Systems', 702, 2016),",
        "  ('Introduction to Algorithms', 1312, 2022),",
        "  ('Code Complete', 960, 2006);",
        "SELECT title, pages FROM books",
        "WHERE pages > 800 ORDER BY pages DESC;",
      ].join("\n") } },
    { id: "sql-group", lang: "sql",
      zh: { title: "SQL 分组统计", desc: "GROUP BY、聚合函数、HAVING", code: [
        "-- 分组统计：每个分类有多少本、平均多少页",
        "DROP TABLE IF EXISTS books;",
        "CREATE TABLE books (title TEXT, category TEXT, pages INTEGER);",
        "INSERT INTO books VALUES",
        "  ('算法导论', '计算机', 1312),",
        "  ('深入理解计算机系统', '计算机', 702),",
        "  ('三体', '小说', 302),",
        "  ('活着', '小说', 191),",
        "  ('时间简史', '科普', 256);",
        "SELECT category AS 分类, COUNT(*) AS 本数,",
        "       ROUND(AVG(pages)) AS 平均页数, SUM(pages) AS 总页数",
        "FROM books GROUP BY category",
        "HAVING COUNT(*) >= 2 ORDER BY 总页数 DESC;",
      ].join("\n") },
      en: { title: "SQL group & aggregate", desc: "GROUP BY, aggregates, HAVING", code: [
        "-- Group & aggregate: count and average pages per category",
        "DROP TABLE IF EXISTS books;",
        "CREATE TABLE books (title TEXT, category TEXT, pages INTEGER);",
        "INSERT INTO books VALUES",
        "  ('Algorithms', 'computing', 1312),",
        "  ('Computer Systems', 'computing', 702),",
        "  ('Three-Body', 'fiction', 302),",
        "  ('To Live', 'fiction', 191),",
        "  ('A Brief History of Time', 'science', 256);",
        "SELECT category, COUNT(*) AS books,",
        "       ROUND(AVG(pages)) AS avg_pages, SUM(pages) AS total_pages",
        "FROM books GROUP BY category",
        "HAVING COUNT(*) >= 2 ORDER BY total_pages DESC;",
      ].join("\n") } },
    { id: "sql-join", lang: "sql",
      zh: { title: "SQL 多表连接", desc: "两张表 JOIN 查借阅记录", code: [
        "-- 多表连接：书和借阅记录分两张表存，查询时拼起来",
        "DROP TABLE IF EXISTS loans;",
        "DROP TABLE IF EXISTS books;",
        "CREATE TABLE books (id INTEGER PRIMARY KEY, title TEXT);",
        "CREATE TABLE loans (book_id INTEGER, borrower TEXT, days INTEGER);",
        "INSERT INTO books VALUES (1, '算法导论'), (2, '三体'), (3, '活着');",
        "INSERT INTO loans VALUES (1, '小明', 14), (2, '小红', 7), (1, '小刚', 21);",
        "SELECT b.title AS 书名, l.borrower AS 借阅人, l.days AS 天数",
        "FROM loans l JOIN books b ON b.id = l.book_id",
        "ORDER BY l.days DESC;",
      ].join("\n") },
      en: { title: "SQL joins", desc: "JOIN two tables for loan records", code: [
        "-- Joins: books and loans in two tables, stitched at query time",
        "DROP TABLE IF EXISTS loans;",
        "DROP TABLE IF EXISTS books;",
        "CREATE TABLE books (id INTEGER PRIMARY KEY, title TEXT);",
        "CREATE TABLE loans (book_id INTEGER, borrower TEXT, days INTEGER);",
        "INSERT INTO books VALUES (1, 'Algorithms'), (2, 'Three-Body'), (3, 'To Live');",
        "INSERT INTO loans VALUES (1, 'Ming', 14), (2, 'Hong', 7), (1, 'Gang', 21);",
        "SELECT b.title, l.borrower, l.days",
        "FROM loans l JOIN books b ON b.id = l.book_id",
        "ORDER BY l.days DESC;",
      ].join("\n") } },
  ];
  const templateById = (id) => TEMPLATES.find((x) => x.id === id) || null;
  /* 空白实验的起始代码：只有一行注释，示例在菜单「填充示例」里 */
  const BLANK_CODE = {
    js: "// 在这里写 JavaScript，点「运行」执行\n",
    python: "# 在这里写 Python，点「运行」执行\n",
    sql: "-- 在这里写 SQL，点「运行」执行\n",
  };
  const BLANK_CODE_EN = {
    js: "// Write JavaScript here, press Run\n",
    python: "# Write Python here, press Run\n",
    sql: "-- Write SQL here, press Run\n",
  };
  /* 置顶排前，其余按最近更新；旧数据无 pinned 字段按未置顶 */
  const sortLabs = (labs) => labs.slice().sort((a, b) =>
    (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (b.updatedAt || 0) - (a.updatedAt || 0));
  /* 复制实验：代码/语言/关联书籍/SQL 库一并复制（库字节深拷贝），
     运行记录不复制，副本不置顶，标题加后缀 */
  function duplicateLab(lab, newId, now, suffix) {
    const bytes = dbBytesToUint8(lab.dbBytes);
    return {
      id: newId,
      title: String(lab.title || "") + (suffix || ""),
      lang: lab.lang,
      code: lab.code || "",
      bookId: lab.bookId || "",
      bookTitle: lab.bookTitle || "",
      dbBytes: bytes ? new Uint8Array(bytes) : null,
      pinned: false,
      createdAt: now,
      updatedAt: now,
    };
  }
  const FILE_TABS = { js: "main.js", python: "main.py", sql: "main.sql" };
  const fileTabName = (lang) => FILE_TABS[lang] || "main.txt";

  const DEFAULT_LABELS = { functionLabel: "[函数 {a}]", anonymous: "匿名",
    errorPrefix: "错误：", workerFailed: "Worker 执行失败",
    timeoutMsg: "运行超过 {a} 秒，已终止（可能是死循环）",
    outputTruncated: "输出太长，已截断（只保留前 {a} 行）",
    blobValue: "<BLOB {a} 字节>" };
  /* 输出与结果上限：死循环刷屏 / 大查询不能撑爆内存与 DOM */
  const LIMITS = { jsLines: 1000, jsChars: 100000, pythonLines: 1000,
    sqlRows: 500, sqliteBytes: 32 * 1024 * 1024, runOutputChars: 8000, runHtmlChars: 60000 };

  /* 行数上限收集器：超限后只留一条截断提示，后续输出丢弃 */
  function createLineLimiter(maxLines, truncMsg) {
    const lines = [];
    let truncated = false;
    return {
      lines,
      get truncated() { return truncated; },
      push(line) {
        if (truncated) return false;
        if (lines.length >= maxLines) { this.truncate(); return false; }
        lines.push(String(line));
        return true;
      },
      truncate() {
        if (truncated) return;
        truncated = true;
        if (truncMsg) lines.push(truncMsg.replace("{a}", maxLines));
      },
    };
  }
  /* SQL 值显示：BLOB 是 Uint8Array，直接拼会成逗号数字串，友好显示字节数 */
  function sqlValueText(v, labels) {
    labels = labels || DEFAULT_LABELS;
    if (v === null || v === undefined) return null;
    if (v instanceof Uint8Array) return (labels.blobValue || DEFAULT_LABELS.blobValue).replace("{a}", v.length);
    if (Array.isArray(v) && v.every((x) => Number.isInteger(x) && x >= 0 && x <= 255))
      return (labels.blobValue || DEFAULT_LABELS.blobValue).replace("{a}", v.length);
    return String(v);
  }
  /* SQL 结果截断：每张结果表最多保留 maxRows 行，报告总数 */
  function truncateSqlResults(results, maxRows) {
    maxRows = maxRows || LIMITS.sqlRows;
    return results.map((r) => ({
      columns: r.columns,
      values: r.values.slice(0, maxRows),
      totalRows: r.values.length,
      truncated: r.values.length > maxRows,
    }));
  }
  /* 未知 lang（备份导入脏数据）不整页抛错：给兜底徽标与名称 */
  const langInfo = (lang) => LANGS[lang] || { label: String(lang || "?"), badge: "?", unknown: true };
  /* 自动保存快照：触发时就捕获目标实验与代码，不等定时器再读当前实验 */
  const makeSaveSnapshot = (lab, code, now) => ({ id: lab.id, code: String(code ?? ""), at: now || Date.now() });
  /* dbBytes 兼容旧普通数组与新 Uint8Array / ArrayBuffer */
  function dbBytesToUint8(v) {
    if (!v) return null;
    if (v instanceof Uint8Array) return v;
    if (v instanceof ArrayBuffer) return new Uint8Array(v);
    if (Array.isArray(v)) return new Uint8Array(v);
    return null;
  }
  /* SQL 库是否真的变了：schema_version + total_changes 没变就不用全量 export 落库 */
  function sqlChangeStamp(db) {
    try {
      const sv = db.exec("PRAGMA schema_version");
      const tc = db.exec("SELECT total_changes()");
      return (sv[0]?.values[0][0] ?? 0) + ":" + (tc[0]?.values[0][0] ?? 0);
    } catch (_) { return null; }
  }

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
  function jsWorkerSource(labels, limits) {
    labels = labels || DEFAULT_LABELS;
    limits = limits || LIMITS;
    return [
      "const LABELS = " + JSON.stringify(labels) + ";",
      "const MAX_LINES = " + limits.jsLines + ", MAX_CHARS = " + limits.jsChars + ";",
      "let sentLines = 0, sentChars = 0, truncated = false;",
      "const formatValue = " + formatValue.toString() + ";",
      "const send = (type, text, ok) => {",
      "  if (type !== 'done') {",
      "    if (truncated) return;",
      "    sentLines++; sentChars += text.length;",
      "    if (sentLines > MAX_LINES || sentChars > MAX_CHARS) {",
      "      truncated = true;",
      "      postMessage({ type: 'log', text: LABELS.outputTruncated.replace('{a}', MAX_LINES) });",
      "      return;",
      "    }",
      "  }",
      "  postMessage({ type, text, ok });",
      "};",
      "for (const level of ['log', 'info', 'warn', 'error', 'debug']) {",
      "  console[level] = (...args) => send(level === 'error' ? 'console-error' : 'log',",
      "    args.map((a) => formatValue(a, 0, LABELS)).join(' '));",
      "}",
      "onmessage = async (e) => {",
      "  try {",
      "    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;",
      "    const result = await new AsyncFunction(e.data)();",
      "    if (result !== undefined) send('log', '=> ' + formatValue(result, 0, LABELS));",
      "    send('done', '', true);",
      "  } catch (err) {",
      "    send('exception', formatValue(err, 0, LABELS));",
      "    send('done', '', false);",
      "  }",
      "};",
    ].join("\n");
  }

  function runJs(code, opts) {
    opts = opts || {};
    const labels = Object.assign({}, DEFAULT_LABELS, opts.labels || {});
    const limits = Object.assign({}, LIMITS, opts.limits || {});
    const timeoutMs = opts.timeoutMs || 5000;
    const WorkerImpl = opts.WorkerImpl || (typeof Worker !== "undefined" ? Worker : null);
    const started = Date.now();
    return new Promise((resolve) => {
      const limiter = createLineLimiter(limits.jsLines, labels.outputTruncated);
      const lines = limiter.lines;
      let settled = false, url = null, worker = null, timer = null, chars = 0;
      const finish = (extra) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { if (worker) worker.terminate(); } catch (_) { /* 已终止 */ }
        if (url && typeof URL !== "undefined" && URL.revokeObjectURL) URL.revokeObjectURL(url);
        resolve(Object.assign({ lines, ok: true, timedOut: false, truncated: limiter.truncated,
          durationMs: Date.now() - started }, extra));
      };
      const pushLine = (text) => {
        chars += text.length;
        if (chars > limits.jsChars) limiter.truncate();
        else limiter.push(text);
      };
      try {
        url = URL.createObjectURL(new Blob([jsWorkerSource(labels, limits)], { type: "text/javascript" }));
        worker = new WorkerImpl(url);
      } catch (err) {
        /* Worker 构造失败也要回收 Blob URL */
        if (url && typeof URL !== "undefined" && URL.revokeObjectURL) URL.revokeObjectURL(url);
        resolve({ lines: [formatValue(err, 0, labels)], ok: false, timedOut: false,
          truncated: false, durationMs: Date.now() - started });
        return;
      }
      timer = setTimeout(() => {
        lines.push(labels.timeoutMsg.replace("{a}", timeoutMs / 1000));
        finish({ ok: false, timedOut: true });
      }, timeoutMs);
      worker.onmessage = (e) => {
        const { type, text, ok } = e.data || {};
        /* 成功判定用结构化 ok，不看日志前缀：用户自己 log「错误：…」不算失败，
           console.error 也只是日志，抛异常才算失败 */
        if (type === "done") finish({ ok: ok !== false });
        else if (type === "exception") pushLine(labels.errorPrefix + text);
        else if (type === "console-error") pushLine(labels.errorPrefix + text);
        else if (type === "log") pushLine(text);
      };
      worker.onerror = (e) => {
        pushLine(labels.errorPrefix + (e.message || labels.workerFailed));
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


  /* 轻量语法高亮（不引重库）：基础分词 注释/字符串/数字/关键字/函数名，
     输出已转义 HTML，叠在透明文字 textarea 下层。非完整语法解析，
     分词错位只影响颜色不影响代码本身。 */
  const KEYWORDS = {
    js: new Set("const let var function return if else for while do switch case break continue new class extends import from export default async await try catch finally throw typeof instanceof in of null undefined true false this void delete yield static get set".split(" ")),
    python: new Set("def return if elif else for while import from as class try except finally with lambda pass break continue and or not in is None True False yield raise global nonlocal assert del async await print".split(" ")),
    sql: new Set("SELECT FROM WHERE INSERT INTO VALUES UPDATE SET DELETE CREATE TABLE IF NOT EXISTS PRIMARY KEY ORDER BY GROUP HAVING LIMIT OFFSET JOIN LEFT RIGHT INNER OUTER ON AS AND OR NULL IS IN LIKE BETWEEN DISTINCT COUNT SUM AVG MAX MIN DESC ASC ALTER DROP INDEX VIEW UNION ALL CASE WHEN THEN ELSE END".split(" ")),
  };
  const escHtml = (x) => String(x).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  function highlight(code, lang) {
    const src = String(code ?? "");
    const kw = KEYWORDS[lang] || KEYWORDS.js;
    const comment = lang === "python" ? /#[^\n]*/ : lang === "sql" ? /--[^\n]*|\/\*[\s\S]*?\*\// : /\/\/[^\n]*|\/\*[\s\S]*?\*\//;
    const str = lang === "python"
      ? /"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/
      : lang === "sql" ? /'(?:''|[^'])*'|"(?:[^"])*"/
      : /`(?:\\.|[^`\\])*`|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/;
    const re = new RegExp(`(${comment.source})|(${str.source})|(\\b\\d+(?:\\.\\d+)?\\b)|([A-Za-z_$][\\w$]*)`, "g");
    let out = "", last = 0, m;
    while ((m = re.exec(src))) {
      out += escHtml(src.slice(last, m.index));
      const tok = m[0], com = m[1], st = m[2], num = m[3], word = m[4];
      if (com) out += `<span class="tok-com">${escHtml(tok)}</span>`;
      else if (st) out += `<span class="tok-str">${escHtml(tok)}</span>`;
      else if (num) out += `<span class="tok-num">${escHtml(tok)}</span>`;
      else if (word && (kw.has(word) || (lang === "sql" && kw.has(word.toUpperCase()))))
        out += `<span class="tok-kw">${escHtml(tok)}</span>`;
      else if (word && /^\s*\(/.test(src.slice(re.lastIndex)))
        out += `<span class="tok-fn">${escHtml(tok)}</span>`;
      else out += escHtml(tok);
      last = re.lastIndex;
    }
    return out + escHtml(src.slice(last)) + "\n";
  }
  /* 代码框高度按内容：行高 13.5*1.65≈22.3 + 上下内边距，下限保编辑区、上限保首屏 */
  const editorHeight = (lineCount) =>
    Math.max(190, Math.min(760, Math.ceil(Math.max(1, lineCount || 1) * 22.3) + 30));

  /* 列表代码预览摘要：跳过空行取前几行有内容代码 + 总行数，卡片一眼看清写了什么 */
  function codePreview(code, maxLines) {
    const all = String(code ?? "").split("\n");
    const lines = all.filter((l) => l.trim()).slice(0, maxLines || 3);
    return { lines, total: all.filter((l) => l.trim()).length };
  }
  const isLang = (lang) => Object.prototype.hasOwnProperty.call(LANGS, lang);
  const pruneRuns = (runs, keep) =>
    runs.slice().sort((a, b) => b.at - a.at).slice(keep || 30);

  return { LANGS, SAMPLES, SAMPLES_EN, TEMPLATES, templateById, BLANK_CODE, BLANK_CODE_EN, sortLabs, duplicateLab, fileTabName, DEFAULT_LABELS, LIMITS, formatValue, jsWorkerSource, runJs, runSql, isLang, langInfo, pruneRuns, createLineLimiter, sqlValueText, truncateSqlResults, makeSaveSnapshot, dbBytesToUint8, sqlChangeStamp, highlight, editorHeight, codePreview };
})();
if (typeof module !== "undefined" && module.exports) module.exports = LabCore;

/* ---------- 页面 ---------- */
if (typeof document !== "undefined") (() => {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const t = (k, ...a) => (window.LiveBookI18N ? window.LiveBookI18N.t(k, ...a) : k);
  const ic = (n) => (window.LiveBookIcons ? window.LiveBookIcons.icon(n) : "");

  const askConfirm = (msg, opts) => window.LiveBookDialog.confirm(msg, opts);
  const askPrompt = (label, value) => window.LiveBookDialog.prompt(label, value);
  const showAlert = (msg) => window.LiveBookDialog.alert(msg);
  const showToastMsg = (msg) => window.LiveBookDialog.toast(msg);
  const locale = () => (window.LiveBookI18N ? window.LiveBookI18N.locale() : "zh-CN");
  const fmtTime = (v) => new Date(v).toLocaleString(locale(), { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
  /* 运行记录带完整日期（年月日 + 时分），跨天跨年也分得清 */
  const fmtRunDate = (v) => new Date(v).toLocaleString(locale(),
    { year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
  const fmtBytes = (n) => { const u = ["B", "KB", "MB", "GB"]; let v = Math.max(0, n || 0), i = 0;
    while (v >= 1024 && i < 3) { v /= 1024; i++; }
    return (i === 0 || v >= 100 ? Math.round(v) : Math.round(v * 10) / 10) + " " + u[i]; };
  const quoteBook = (title) => (window.LiveBookI18N && window.LiveBookI18N.lang === "en" ? "“" + title + "”" : "《" + title + "》");
  const sampleFor = (lang) => (window.LiveBookI18N && window.LiveBookI18N.lang === "en" ? C.SAMPLES_EN[lang] : C.SAMPLES[lang]);
  const runLabels = () => ({ functionLabel: t("functionLabel", "{a}"), anonymous: t("anonymous"),
    errorPrefix: t("errorPrefix"), workerFailed: t("workerFailed"), timeoutMsg: t("timeoutMsg", "{a}"),
    outputTruncated: t("outputTruncated", "{a}"), blobValue: t("blobValue", "{a}") });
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
  let labsCache = null, labQuery = "";
  function renderLabGrid() {
    if (!labsCache) return;
    const labs = labsCache;
    const q = labQuery.trim().toLowerCase();
    const visible = labs.filter((l) => !q ||
      String(l.title || "").toLowerCase().includes(q) ||
      C.langInfo(l.lang).label.toLowerCase().includes(q) ||
      String(l.bookTitle || "").toLowerCase().includes(q));
    $("#lab-error").hidden = true;
    $("#lab-empty").hidden = labs.length > 0;
    const labSearchEl = $("#lab-search");
    if (labSearchEl) labSearchEl.disabled = labs.length === 0;
    const labTools = document.querySelector("#labs .shelf-tools");
    if (labTools) labTools.hidden = labs.length === 0;
    $("#lab-no-match").hidden = !(labs.length && !visible.length);
    $("#lab-grid").innerHTML = visible.map((l) => {
      const info = C.langInfo(l.lang);
      const pv = C.codePreview(l.code, 3);
      const preview = pv.lines.length
        ? `<span class="lab-preview" aria-hidden="true"><code>${C.highlight(pv.lines.join("\n"), C.isLang(l.lang) ? l.lang : "js").trimEnd()}</code><span class="lab-preview-meta">${esc(t("codeLines", pv.total))}</span></span>`
        : "";
      return `
      <article class="map-card lab-card${l.pinned ? " is-pinned" : ""}">
        <a class="map-card-main" href="#/lab/${l.id}">
          <span class="map-card-title"><span class="lab-badge lab-${C.isLang(l.lang) ? l.lang : "unknown"}">${esc(info.badge)}</span>${esc(l.title)}${l.pinned ? `<span class="lab-pin-badge">${ic("pin")}${esc(t("pinnedLab"))}</span>` : ""}</span>
          <span class="map-card-meta">${esc(info.unknown ? t("unknownLang", info.label) : info.label)}${l.bookTitle ? " · " + esc(quoteBook(l.bookTitle)) : ""} · ${esc(t("updatedAt", fmtTime(l.updatedAt)))}</span>
          ${preview}
        </a>
        <div class="map-card-actions">
          <button type="button" class="mini" data-pin="${l.id}" aria-pressed="${l.pinned ? "true" : "false"}">${l.pinned ? t("unpinLab") : t("pinLab")}</button>
          <button type="button" class="mini" data-dup="${l.id}">${t("duplicateLab")}</button>
          <button type="button" class="mini" data-rename="${l.id}">${t("rename")}</button>
          <button type="button" class="mini danger" data-del="${l.id}">${t("delete")}</button>
        </div>
      </article>`;
    }).join("");
    $("#lab-grid").querySelectorAll("[data-pin]").forEach((b) =>
      b.addEventListener("click", async () => {
        const lab = labs.find((x) => x.id === b.dataset.pin);
        lab.pinned = !lab.pinned;
        await put("labs", lab);
        showToastMsg(t(lab.pinned ? "labPinnedToast" : "labUnpinnedToast"));
        renderList();
      }));
    $("#lab-grid").querySelectorAll("[data-dup]").forEach((b) =>
      b.addEventListener("click", async () => {
        const lab = labs.find((x) => x.id === b.dataset.dup);
        const copy = C.duplicateLab(lab, uid(), Date.now(), t("labCopySuffix"));
        await put("labs", copy);
        showToastMsg(t("labDuplicated", copy.title));
        renderList();
      }));
    $("#lab-grid").querySelectorAll("[data-rename]").forEach((b) =>
      b.addEventListener("click", async () => {
        const lab = labs.find((x) => x.id === b.dataset.rename);
        const title = await askPrompt(t("labNamePrompt"), lab.title);
        if (title && title.trim()) { lab.title = title.trim(); lab.updatedAt = Date.now(); await put("labs", lab); renderList(); }
      }));
    $("#lab-grid").querySelectorAll("[data-del]").forEach((b) =>
      b.addEventListener("click", async () => {
        const lab = labs.find((x) => x.id === b.dataset.del);
        if (!(await askConfirm(t("deleteLabConfirm", lab.title), { danger: true, confirmText: t("delete") }))) return;
        for (const r of await runsOf(lab.id)) await del("runs", r.id);
        closeSqlDb(lab.id);
        await del("labs", lab.id);
        showToastMsg(t("deletedToast", lab.title));
        renderList();
      }));
  }
  async function renderList() {
    labsCache = C.sortLabs(await getAll("labs"));
    renderLabGrid();
  }

  /* ---------- 编辑器 ---------- */
  let cur = null;
  let saveTimer = null;
  let pendingSave = null; // makeSaveSnapshot 捕获的 {id, code}，切实验不丢
  let running = false;
  let openSeq = 0;
  const sqlDbs = new Map(); // labId -> sql.js Database（内存态，字节存 IndexedDB）
  function closeSqlDb(id) {
    const db = sqlDbs.get(id);
    if (db) { try { db.close(); } catch (_) { /* 已关闭 */ } sqlDbs.delete(id); }
  }
  function closeAllSqlDbs() { for (const id of [...sqlDbs.keys()]) closeSqlDb(id); }

  /* 行号：行数没变就不写 DOM（多数按键不换行）；变了也只增删尾部行号，
     并用 rAF 合并同一帧内的多次输入 */
  let lineCount = 0, lineRaf = 0;
  function syncLineNumbers() {
    const ta = $("#lab-code");
    let n = 1;
    for (let i = 0; i < ta.value.length; i++) if (ta.value.charCodeAt(i) === 10) n++;
    if (n !== lineCount) {
      const el = $("#lab-lines");
      if (n > lineCount && lineCount > 0) {
        let add = "";
        for (let i = lineCount + 1; i <= n; i++) add += "\n" + i;
        el.textContent += add;
      } else if (n < lineCount) {
        el.textContent = el.textContent.split("\n").slice(0, n).join("\n");
      } else {
        el.textContent = Array.from({ length: n }, (_, i) => i + 1).join("\n");
      }
      lineCount = n;
    }
    $("#lab-lines").scrollTop = ta.scrollTop;
    const meta = $("#lab-code-meta");
    if (meta) meta.textContent = t("codeLines", lineCount || 1);
    syncHighlight();
  }
  /* 高亮层与 textarea 同步：内容、滚动位置、框高按行数 */
  function syncHighlight() {
    const ta = $("#lab-code"), hl = $("#lab-highlight");
    if (!ta || !hl) return;
    hl.innerHTML = ta.value.length > 100000 ? ta.value.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c])) + "\n" : C.highlight(ta.value, cur ? cur.lang : "js");
    hl.scrollTop = ta.scrollTop; hl.scrollLeft = ta.scrollLeft;
    const lines = ta.value ? ta.value.split("\n").length : 1;
    const wrap = document.querySelector(".lab-code-wrap");
    if (wrap) wrap.style.setProperty("--lab-code-h", C.editorHeight(lines) + "px");
  }
  function scheduleLineNumbers() {
    if (lineRaf) return;
    lineRaf = requestAnimationFrame(() => { lineRaf = 0; syncLineNumbers(); });
  }
  function setCode(code) {
    $("#lab-code").value = code;
    syncLineNumbers();
  }
  /* 自动保存：输入当下捕获目标实验 id 与代码快照；定时器只负责落盘，
     期间切实验也不会把新实验内容存回新实验、丢掉旧改动。
     落盘时以库里最新记录为底合并代码，保住期间更新的标题/SQL 库字节。 */
  function scheduleSave() {
    if (!cur) return;
    pendingSave = C.makeSaveSnapshot(cur, $("#lab-code").value);
    $("#lab-status").textContent = t("saving");
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { flushSave(); }, 500);
  }
  async function flushSave() {
    clearTimeout(saveTimer);
    const snap = pendingSave;
    if (!snap) return true;
    try {
      const stored = await get("labs", snap.id);
      if (!stored) { if (pendingSave === snap) pendingSave = null; return true; } // 已删除不复活
      const base = stored;
      const merged = Object.assign({}, base, { code: snap.code, updatedAt: Date.now() });
      await put("labs", merged);
      if (cur && cur.id === snap.id) { cur.code = snap.code; cur.updatedAt = merged.updatedAt; }
      if (pendingSave === snap) pendingSave = null;
      if (cur && cur.id === snap.id) $("#lab-status").textContent = t("savedLocal");
      return true;
    } catch (err) {
      /* 保存失败有提示且状态不卡「保存中」；快照保留，下次 flush 重试 */
      if (cur && cur.id === snap.id) $("#lab-status").textContent = t("saveFailed", err.message || err);
      return false;
    }
  }
  /* 输出/运行记录面板折叠：无大空盒，点标题收起展开 */
  function setPanelCollapsed(which, collapsed) {
    const body = $(which === "output" ? "#lab-output" : "#lab-runs");
    const toggle = $(which === "output" ? "#lab-output-toggle" : "#lab-runs-toggle");
    if (!body || !toggle) return;
    body.hidden = collapsed;
    toggle.setAttribute("aria-expanded", String(!collapsed));
    toggle.closest(".lab-panel").classList.toggle("is-collapsed", collapsed);
  }
  function syncPinUi() {
    const pinned = !!(cur && cur.pinned);
    $("#lab-pin-badge").hidden = !pinned;
    $("#lab-pin-label").textContent = t(pinned ? "unpinLab" : "pinLab");
  }
  function closeLabMenu() {
    const menu = $("#lab-menu");
    if (menu) menu.hidden = true;
    const more = $("#lab-more");
    if (more) more.setAttribute("aria-expanded", "false");
  }
  function setOutput(html) {
    $("#lab-output").innerHTML = html;
    setPanelCollapsed("output", false); // 有新输出就展开，不藏结果
  }
  function linesHtml(lines) {
    return lines.length
      ? `<pre class="lab-out-text">${esc(lines.join("\n"))}</pre>`
      : `<p class="muted">${t("noOutput")}</p>`;
  }
  function tablesHtml(results) {
    if (!results.length) return "";
    const labels = runLabels();
    return C.truncateSqlResults(results).map((r) => `
      <div class="lab-table-wrap"><table class="lab-table">
        <thead><tr>${r.columns.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead>
        <tbody>${r.values.map((row) =>
          `<tr>${row.map((v) => {
            const text = C.sqlValueText(v, labels);
            return `<td>${text === null ? '<span class="muted">NULL</span>' : esc(text)}</td>`;
          }).join("")}</tr>`).join("")}
        </tbody>
      </table></div>
      <p class="muted">${esc(r.truncated ? t("sqlRowsTruncated", r.totalRows, r.values.length) : t("rowsCount", r.totalRows))}</p>`).join("");
  }

  async function renderBookOptions() {
    if (!cur) return;
    const forId = cur.id;
    const books = await libraryBooks();
    if (!cur || cur.id !== forId) return;
    $("#lab-book").innerHTML = `<option value="">${t("noLinkBook")}</option>` +
      books.map((b) => `<option value="${b.id}" ${b.id === cur.bookId ? "selected" : ""}>${esc(quoteBook(b.title))}</option>`).join("");
  }
  let outputIsHint = false;
  function showRunHint() {
    outputIsHint = true;
    setOutput(`<p class="muted">${t(cur.lang === "python" ? "runHintPython" : "runHint")}</p>`);
  }
  async function openLab(id) {
    const seq = ++openSeq;
    await flushSave(); // 切实验前先把旧实验改动落盘
    const lab = await get("labs", id);
    if (seq !== openSeq) return; // 快速切换：慢的旧打开不覆盖后打开的
    if (!lab) { $("#lab-title").textContent = t("labNotFound"); return; }
    cur = lab;
    const info = C.langInfo(lab.lang);
    $("#lab-title").textContent = lab.title;
    document.title = lab.title + " · LiveBook";
    $("#lab-lang-badge").textContent = info.badge;
    $("#lab-lang-badge").title = info.unknown ? t("unknownLang", info.label) : info.label;
    $("#lab-lang-badge").className = "lab-badge lab-" + (C.isLang(lab.lang) ? lab.lang : "unknown");
    $("#lab-file-tab").textContent = C.fileTabName(lab.lang);
    syncPinUi();
    closeLabMenu();
    setPanelCollapsed("output", false);
    setPanelCollapsed("runs", false);
    $("#lab-sql-tools").hidden = lab.lang !== "sql";
    lineCount = 0;
    setCode(lab.code || "");
    showRunHint();
    await renderBookOptions();
    if (seq !== openSeq) return;
    renderRuns();
  }

  async function renderRuns() {
    if (!cur) return;
    const forId = cur.id;
    const runs = await runsOf(forId);
    if (!cur || cur.id !== forId) return;
    $("#lab-runs-clear").hidden = !runs.length;
    $("#lab-runs").innerHTML = runs.length ? runs.map((r) => `
      <button type="button" class="lab-run-row" data-run="${r.id}">
        <span class="${r.ok ? "lab-ok" : "lab-fail"}">${r.ok ? t("success") : t("failure")}</span>
        <span>${fmtRunDate(r.at)}</span><span class="muted">${r.durationMs} ms</span>
      </button>`).join("") : `<p class="muted">${t("noRuns")}</p>`;
    $("#lab-runs").querySelectorAll("[data-run]").forEach((b) =>
      b.addEventListener("click", () => {
        const r = runs.find((x) => x.id === b.dataset.run);
        outputIsHint = false;
        setOutput(r.html || linesHtml(r.output ? r.output.split("\n") : []));
      }));
  }
  async function recordRun(ok, durationMs, output, html, labId) {
    labId = labId || cur.id;
    await put("runs", { id: uid(), labId, at: Date.now(), ok, durationMs,
      output: output.slice(0, C.LIMITS.runOutputChars),
      html: html && html.length < C.LIMITS.runHtmlChars ? html : "" });
    for (const old of C.pruneRuns(await runsOf(labId), 30)) await del("runs", old.id);
    if (cur && cur.id === labId) renderRuns();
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
      const bytes = C.dbBytesToUint8(lab.dbBytes); // 兼容旧普通数组与新 Uint8Array
      sqlDbs.set(lab.id, bytes && bytes.length ? new SQL.Database(bytes) : new SQL.Database());
    }
    return sqlDbs.get(lab.id);
  }
  /* dbBytes 直接存 Uint8Array（IndexedDB 结构化克隆支持），不转普通数组 */
  async function persistSqlDb(lab) {
    lab = lab || cur;
    const db = sqlDbs.get(lab.id);
    if (!db) return;
    lab.dbBytes = db.export();
    lab.updatedAt = Date.now();
    const stored = await get("labs", lab.id);
    await put("labs", Object.assign({}, stored || lab, { dbBytes: lab.dbBytes, updatedAt: lab.updatedAt }));
  }

  async function run() {
    if (running || !cur) return;
    const lab = cur;
    const here = () => cur && cur.id === lab.id;
    if (!C.isLang(lab.lang)) {
      outputIsHint = false;
      setOutput(linesHtml([t("labUnknownLangRun", C.langInfo(lab.lang).label)]));
      return;
    }
    running = true;
    outputIsHint = false;
    const btn = $("#lab-run");
    btn.disabled = true;
    $("#lab-run-label").textContent = t("runningBtn");
    const code = $("#lab-code").value;
    await flushSave();
    lab.code = code;
    lab.updatedAt = Date.now();
    await put("labs", lab);
    const started = Date.now();
    let elapsedTimer = null;
    try {
      if (lab.lang === "js") {
        setOutput(`<p class="muted">${t("running")}</p>`);
        const r = await C.runJs(code, { labels: runLabels() });
        const html = linesHtml(r.lines);
        if (here()) setOutput(html);
        await recordRun(r.ok, r.durationMs, r.lines.join("\n"), html, lab.id);
      } else if (lab.lang === "python") {
        setOutput(`<p class="muted">${pyodideP ? t("running") : t("downloadingPython")}</p>`);
        /* 长运行提示：超过 3 秒起每秒报已运行秒数，不让用户以为卡死 */
        elapsedTimer = setInterval(() => {
          const sec = Math.floor((Date.now() - started) / 1000);
          if (sec >= 3 && here()) setOutput(`<p class="muted">${esc(t("pythonRunningElapsed", sec))}</p>`);
        }, 1000);
        const py = await pyodide();
        const limiter = C.createLineLimiter(C.LIMITS.pythonLines, t("outputTruncated", "{a}"));
        py.setStdout({ batched: (str) => limiter.push(str) });
        py.setStderr({ batched: (str) => limiter.push(str) });
        let ok = true;
        try {
          await py.runPythonAsync(code);
        } catch (err) {
          ok = false;
          limiter.push(String(err.message || err).trim().split("\n").slice(-6).join("\n"));
        }
        const html = linesHtml(limiter.lines);
        if (here()) setOutput(html);
        await recordRun(ok, Date.now() - started, limiter.lines.join("\n"), html, lab.id);
      } else {
        setOutput(`<p class="muted">${sqljsP ? t("running") : t("loadingSqlite")}</p>`);
        const db = await sqlDbFor(lab);
        const stampBefore = C.sqlChangeStamp(db);
        let ok = true, html, text;
        try {
          const { results, rowsModified } = C.runSql(db, code);
          html = tablesHtml(results) ||
            `<p class="muted">${rowsModified ? t("sqlDoneRows", rowsModified) : t("sqlDone")}</p>`;
          const labels = runLabels();
          text = C.truncateSqlResults(results).map((r) =>
            r.columns.join(" | ") + "\n" +
            r.values.map((row) => row.map((v) => C.sqlValueText(v, labels) ?? "NULL").join(" | ")).join("\n") +
            (r.truncated ? "\n" + t("sqlRowsTruncated", r.totalRows, r.values.length) : "")).join("\n\n") ||
            t("sqlDoneRows", rowsModified);
        } catch (err) {
          ok = false;
          html = linesHtml([t("errorPrefix") + err.message]);
          text = t("errorPrefix") + err.message;
        }
        /* 只查不改就不全量 export 落库；改了表结构或数据才导出保存 */
        if (C.sqlChangeStamp(db) !== stampBefore || !C.dbBytesToUint8(lab.dbBytes)) await persistSqlDb(lab);
        if (here()) setOutput(html);
        await recordRun(ok, Date.now() - started, text, html, lab.id);
      }
    } catch (err) {
      const html = linesHtml([t("errorPrefix") + err.message]);
      if (here()) setOutput(html);
      await recordRun(false, Date.now() - started, t("errorPrefix") + err.message, html, lab.id);
    } finally {
      if (elapsedTimer) clearInterval(elapsedTimer);
      running = false;
      btn.disabled = false;
      $("#lab-run-label").textContent = t("run");
    }
  }

  /* ---------- 事件绑定 ---------- */
  function bind() {
    /* Notion 式新建：先选模板（空白三语言 + 现成模板），选了直接建并打开 */
    const isEn = () => window.LiveBookI18N && window.LiveBookI18N.lang === "en";
    function renderTemplateList() {
      const blank = Object.keys(C.LANGS).map((lang) => `
        <button type="button" class="lab-template-card" data-blank="${lang}">
          <span class="lab-badge lab-${lang}">${C.LANGS[lang].badge}</span>
          <span class="lab-template-name">${esc(t("blankLab", C.LANGS[lang].label))}</span>
          <span class="lab-template-desc">${esc(t("blankLabDesc"))}</span>
        </button>`).join("");
      const groups = Object.keys(C.LANGS).map((lang) => `
        <h3 class="lab-template-group">${esc(C.LANGS[lang].label)}</h3>
        <div class="lab-template-grid">${C.TEMPLATES.filter((x) => x.lang === lang).map((x) => {
          const v = isEn() ? x.en : x.zh;
          return `<button type="button" class="lab-template-card" data-template="${x.id}">
            <span class="lab-badge lab-${lang}">${C.LANGS[lang].badge}</span>
            <span class="lab-template-name">${esc(v.title)}</span>
            <span class="lab-template-desc">${esc(v.desc)}</span>
          </button>`;
        }).join("")}</div>`).join("");
      $("#lab-template-list").innerHTML =
        `<div class="lab-template-grid">${blank}</div>` + groups;
      $("#lab-template-list").querySelectorAll("[data-blank]").forEach((b) =>
        b.addEventListener("click", () => createLab(b.dataset.blank, null)));
      $("#lab-template-list").querySelectorAll("[data-template]").forEach((b) =>
        b.addEventListener("click", () => {
          const tpl = C.templateById(b.dataset.template);
          if (tpl) createLab(tpl.lang, tpl);
        }));
    }
    async function createLab(lang, tpl) {
      const v = tpl ? (isEn() ? tpl.en : tpl.zh) : null;
      const lab = { id: uid(),
        title: v ? v.title : t("untitledLab", C.LANGS[lang].label), lang,
        code: v ? v.code : (isEn() ? C.BLANK_CODE_EN[lang] : C.BLANK_CODE[lang]),
        bookId: "", bookTitle: "", dbBytes: null, pinned: false,
        createdAt: Date.now(), updatedAt: Date.now() };
      await put("labs", lab);
      closeTemplatePicker();
      location.hash = "#/lab/" + lab.id;
    }
    function openTemplatePicker() {
      renderTemplateList();
      $("#lab-template-wrap").hidden = false;
      document.body.classList.add("lab-template-open");
    }
    function closeTemplatePicker() {
      $("#lab-template-wrap").hidden = true;
      document.body.classList.remove("lab-template-open");
    }
    $("#lab-new").addEventListener("click", openTemplatePicker);
    document.querySelectorAll("[data-template-close]").forEach((el) =>
      el.addEventListener("click", closeTemplatePicker));
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      if (!$("#lab-template-wrap").hidden) closeTemplatePicker();
      closeLabMenu();
    });
    /* 编辑页更多菜单：次操作全收这里，点外面/Esc/选完一项就关 */
    $("#lab-more").addEventListener("click", (e) => {
      e.stopPropagation();
      const menu = $("#lab-menu");
      const open = menu.hidden;
      menu.hidden = !open;
      $("#lab-more").setAttribute("aria-expanded", String(open));
    });
    document.addEventListener("click", (e) => {
      if (!e.target.closest(".lab-menu-wrap")) closeLabMenu();
    });
    $("#lab-menu").addEventListener("click", (e) => {
      if (e.target.closest("button")) closeLabMenu();
    });
    $("#lab-output-toggle").addEventListener("click", () =>
      setPanelCollapsed("output", $("#lab-output-toggle").getAttribute("aria-expanded") === "true"));
    $("#lab-runs-toggle").addEventListener("click", () =>
      setPanelCollapsed("runs", $("#lab-runs-toggle").getAttribute("aria-expanded") === "true"));
    $("#lab-pin").addEventListener("click", async () => {
      if (!cur) return;
      cur.pinned = !cur.pinned;
      await put("labs", cur);
      syncPinUi();
      showToastMsg(t(cur.pinned ? "labPinnedToast" : "labUnpinnedToast"));
    });
    $("#lab-duplicate").addEventListener("click", async () => {
      if (!cur) return;
      await flushSave(); // 副本带最新代码
      const stored = await get("labs", cur.id) || cur;
      const copy = C.duplicateLab(stored, uid(), Date.now(), t("labCopySuffix"));
      await put("labs", copy);
      showToastMsg(t("labDuplicated", copy.title));
      location.hash = "#/lab/" + copy.id;
    });
    $("#lab-delete").addEventListener("click", async () => {
      if (!cur) return;
      const lab = cur;
      if (!(await askConfirm(t("deleteLabConfirm", lab.title), { danger: true, confirmText: t("delete") }))) return;
      pendingSave = null; // 防自动保存把已删实验复活
      for (const r of await runsOf(lab.id)) await del("runs", r.id);
      closeSqlDb(lab.id);
      await del("labs", lab.id);
      cur = null;
      showToastMsg(t("deletedToast", lab.title));
      location.hash = "#/labs";
    });
    $("#lab-search").addEventListener("input", (e) => { labQuery = e.target.value; renderLabGrid(); });
    $("#lab-runs-clear").addEventListener("click", async () => {
      if (!cur || !(await askConfirm(t("clearRunsConfirm"), { danger: true, confirmText: t("clearRuns") }))) return;
      for (const r of await runsOf(cur.id)) await del("runs", r.id);
      renderRuns();
      outputIsHint = false;
      setOutput(`<p class="muted">${t("runsCleared")}</p>`);
    });
    /* 关页 / 切后台时 flush 未落盘的自动保存 */
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushSave(); });
    window.addEventListener("pagehide", () => { flushSave(); });
    const ta = $("#lab-code");
    ta.addEventListener("input", () => { syncHighlight(); scheduleLineNumbers(); scheduleSave(); });
    ta.addEventListener("scroll", () => {
      $("#lab-lines").scrollTop = ta.scrollTop;
      const hl = $("#lab-highlight");
      if (hl) { hl.scrollTop = ta.scrollTop; hl.scrollLeft = ta.scrollLeft; }
    });
    ta.addEventListener("keydown", (e) => {
      if (e.key === "Tab") {
        e.preventDefault();
        const { selectionStart: s, selectionEnd: en } = ta;
        ta.setRangeText("  ", s, en, "end");
        scheduleLineNumbers(); scheduleSave();
      } else if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        run();
      }
    });
    $("#lab-run").addEventListener("click", run);
    $("#lab-clear").addEventListener("click", () => { outputIsHint = false; setOutput(`<p class="muted">${t("outputCleared")}</p>`); });
    $("#lab-sample").addEventListener("click", async () => {
      if (!cur) return;
      if (!C.isLang(cur.lang)) return;
      if (ta.value.trim() && !(await askConfirm(t("sampleConfirm")))) return;
      setCode(sampleFor(cur.lang));
      scheduleSave();
    });
    $("#lab-title").addEventListener("click", () => $("#lab-rename").click());
    $("#lab-rename").addEventListener("click", async () => {
      if (!cur) return;
      const title = await askPrompt(t("labNamePrompt"), cur.title);
      if (title && title.trim()) {
        cur.title = title.trim(); cur.updatedAt = Date.now();
        $("#lab-title").textContent = cur.title;
        document.title = cur.title + " · LiveBook";
        await put("labs", cur);
      }
    });
    $("#lab-book").addEventListener("change", async (e) => {
      if (!cur) return;
      cur.bookId = e.target.value;
      cur.bookTitle = cur.bookId ? e.target.selectedOptions[0].textContent.replace(/^[《“]|[》”]$/g, "") : "";
      cur.updatedAt = Date.now();
      await put("labs", cur);
      closeLabMenu();
    });
    $("#lab-db-export").addEventListener("click", async () => {
      if (!cur) return;
      const lab = cur;
      try {
        const db = await sqlDbFor(lab);
        const blob = new Blob([db.export()], { type: "application/vnd.sqlite3" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = lab.title.replace(/[\\/:*?"<>|]/g, "_") + ".sqlite";
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      } catch (err) {
        outputIsHint = false;
        setOutput(linesHtml([t("errorPrefix") + err.message]));
      }
    });
    const importInput = $("#lab-db-import-input");
    $("#lab-db-import").addEventListener("click", () => importInput.click());
    importInput.addEventListener("change", async () => {
      if (!cur) { importInput.value = ""; return; }
      const lab = cur;
      const file = importInput.files[0];
      importInput.value = "";
      if (!file) return;
      if (file.size > C.LIMITS.sqliteBytes) {
        outputIsHint = false;
        setOutput(linesHtml([t("dbTooLarge",
          fmtBytes(file.size), fmtBytes(C.LIMITS.sqliteBytes))]));
        return;
      }
      if (!(await askConfirm(t("importDbConfirm"), { danger: true }))) return;
      const bytes = new Uint8Array(await file.arrayBuffer());
      const SQL = await sqljs();
      try {
        const db = new SQL.Database(bytes);
        db.exec("SELECT name FROM sqlite_master LIMIT 1"); // 校验是真 SQLite 文件
        closeSqlDb(lab.id); // 替换前关掉旧 Database，释放 wasm 内存
        sqlDbs.set(lab.id, db);
        await persistSqlDb(lab);
        outputIsHint = false;
        setOutput(`<p class="muted">${t("dbImported")}</p>`);
      } catch (err) {
        outputIsHint = false;
        setOutput(linesHtml([t("errorPrefix") + t("dbImportFailed", err.message)]));
      }
    });
  }

  function show(viewName, labId) {
    document.body.classList.remove("reading");
    closeLabMenu();
    if (viewName !== "list") {
      $("#lab-template-wrap").hidden = true;
      document.body.classList.remove("lab-template-open");
    }
    if (viewName !== "editor") flushSave();
    for (const id of ["home", "reader", "library", "book-reader", "mindmaps", "map-editor", "data"])
      $("#" + id).hidden = true;
    $("#labs").hidden = viewName !== "list";
    $("#lab-editor").hidden = viewName !== "editor";
    document.querySelectorAll(".topnav a, .tabbar a").forEach((a) => {
      const on = a.dataset.nav === "lab";
      a.classList.toggle("active", on);
      if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });
    if (viewName === "list") {
      document.title = t("labsTitle") + " · LiveBook";
      renderList().catch((e) => {
        $("#lab-empty").hidden = true;
        $("#lab-no-match").hidden = true;
        $("#lab-error").hidden = false;
        $("#lab-error").textContent = t("listLoadFailed", e.message);
      });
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
      if (labsCache) renderLabGrid(); else renderList().catch(() => {});
      if (!$("#lab-template-wrap").hidden) $("#lab-new").click();
    }
    if (!$("#lab-editor").hidden && cur) {
      if (!running) $("#lab-run-label").textContent = t("run");
      renderBookOptions().catch(() => {});
      renderRuns().catch(() => {});
      syncPinUi();
      syncLineNumbers();
      if (outputIsHint) showRunHint(); // 只重渲染提示，不动用户输出与代码
    }
  });
  bind();
  /* 数据备份导入替换后：关掉内存里的旧 SQL 库并失效当前实验，下次打开重新读库 */
  window.LiveBookLab = { show, resetAfterImport() { closeAllSqlDbs(); cur = null; pendingSave = null; labsCache = null; } };
})();
