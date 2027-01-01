"use strict";
/* 数据迁移：全量导出/导入单个 zip 文件。纯逻辑层可在 Node 实测，浏览器端在文件后半。 */

/* ---------- 纯逻辑：CRC32 + ZIP（stored 不压缩，PDF 本身已压缩） ---------- */
const DataCore = (() => {
  const CRC_TABLE = (() => {
    const t = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c;
    }
    return t;
  })();
  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  /* entries: [{name, data:Uint8Array}] -> Uint8Array（zip, stored） */
  function zipStore(entries) {
    const enc = new TextEncoder();
    const chunks = [];
    const central = [];
    let offset = 0;
    for (const e of entries) {
      const name = enc.encode(e.name);
      const crc = crc32(e.data);
      const head = new DataView(new ArrayBuffer(30));
      head.setUint32(0, 0x04034b50, true);
      head.setUint16(4, 20, true);            // version needed
      head.setUint16(6, 0x0800, true);        // UTF-8 文件名
      head.setUint16(8, 0, true);             // stored
      head.setUint32(14, crc, true);
      head.setUint32(18, e.data.length, true);
      head.setUint32(22, e.data.length, true);
      head.setUint16(26, name.length, true);
      chunks.push(new Uint8Array(head.buffer), name, e.data);
      const cen = new DataView(new ArrayBuffer(46));
      cen.setUint32(0, 0x02014b50, true);
      cen.setUint16(4, 20, true);
      cen.setUint16(6, 20, true);
      cen.setUint16(8, 0x0800, true);
      cen.setUint32(16, crc, true);
      cen.setUint32(20, e.data.length, true);
      cen.setUint32(24, e.data.length, true);
      cen.setUint16(28, name.length, true);
      cen.setUint32(42, offset, true);
      central.push(new Uint8Array(cen.buffer), name);
      offset += 30 + name.length + e.data.length;
    }
    const centralSize = central.reduce((s, c) => s + c.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, entries.length, true);
    end.setUint16(10, entries.length, true);
    end.setUint32(12, centralSize, true);
    end.setUint32(16, offset, true);
    chunks.push(...central, new Uint8Array(end.buffer));
    const out = new Uint8Array(chunks.reduce((s, c) => s + c.length, 0));
    let p = 0;
    for (const c of chunks) { out.set(c, p); p += c.length; }
    return out;
  }

  const DEFAULT_MSGS = { invalidZip: "不是有效的 zip 文件", zipCorrupt: "zip 目录损坏",
    notBackup: "不是 LiveBook 备份文件（manifest 格式不对）",
    backupTooNew: "备份版本 {a} 比当前工作台新，请先更新工作台",
    backupMissing: "备份缺少 {a} 数据",
    backupCountMismatch: "备份清单条数对不上（{a}）",
    backupDuplicate: "备份里 {a} 有重复 id",
    backupBadRecord: "备份里 {a} 有缺 id 的记录",
    crcMismatch: "备份文件校验失败（{a} 已损坏）" };
  const fill = (tpl, a) => String(tpl).split("{a}").join(a ?? "");

  /* 解析 zip 中央目录 -> [{name, method, data:Uint8Array(原始，未解压)}] */
  function unzipEntries(bytes, msgs) {
    msgs = msgs || DEFAULT_MSGS;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let eocd = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65558); i--) {
      if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error(msgs.invalidZip);
    const count = view.getUint16(eocd + 10, true);
    let p = view.getUint32(eocd + 16, true);
    const dec = new TextDecoder();
    const out = [];
    const seen = new Set();
    for (let n = 0; n < count; n++) {
      if (p + 46 > bytes.length || view.getUint32(p, true) !== 0x02014b50) throw new Error(msgs.zipCorrupt);
      const method = view.getUint16(p + 10, true);
      const crc = view.getUint32(p + 16, true);
      const compressedSize = view.getUint32(p + 20, true);
      const size = view.getUint32(p + 24, true);
      const nameLen = view.getUint16(p + 28, true);
      const extraLen = view.getUint16(p + 30, true);
      const commentLen = view.getUint16(p + 32, true);
      const localOff = view.getUint32(p + 42, true);
      if (p + 46 + nameLen > bytes.length) throw new Error(msgs.zipCorrupt);
      const name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
      if (seen.has(name)) throw new Error(msgs.zipCorrupt); /* 同名条目会互相覆盖，拒绝 */
      seen.add(name);
      if (localOff + 30 > bytes.length || view.getUint32(localOff, true) !== 0x04034b50)
        throw new Error(msgs.zipCorrupt);
      const lNameLen = view.getUint16(localOff + 26, true);
      const lExtraLen = view.getUint16(localOff + 28, true);
      const dataStart = localOff + 30 + lNameLen + lExtraLen;
      if (dataStart + compressedSize > bytes.length) throw new Error(msgs.zipCorrupt);
      out.push({ name, method, crc, size, compressedSize,
        data: bytes.subarray(dataStart, dataStart + compressedSize) });
      p += 46 + nameLen + extraLen + commentLen;
    }
    return out;
  }

  /* ---------- 清单（manifest）构建与校验 ---------- */
  const FORMAT = "livebook-backup";
  const VERSION = 1;
  /* data: {books, notes, annotations, maps, versions, labs, runs}
     files: Map bookId->Uint8Array(PDF), labDbs: Map labId->Uint8Array(sqlite) */
  function buildBackup(data, files, labDbs, now) {
    const labs = data.labs.map((l) => {
      const { dbBytes, ...rest } = l;
      return { ...rest, dbFile: labDbs.has(l.id) ? `labs/${l.id}.sqlite` : null };
    });
    const manifest = {
      format: FORMAT, version: VERSION, exportedAt: now,
      counts: {
        books: data.books.length, notes: data.notes.length,
        annotations: data.annotations.length, maps: data.maps.length,
        versions: data.versions.length, labs: data.labs.length, runs: data.runs.length,
      },
      books: data.books, notes: data.notes, annotations: data.annotations,
      maps: data.maps, versions: data.versions, labs, runs: data.runs,
    };
    const entries = [{ name: "manifest.json", data: new TextEncoder().encode(JSON.stringify(manifest)) }];
    for (const b of data.books) {
      const bytes = files.get(b.id);
      if (bytes) entries.push({ name: `files/${b.id}.pdf`, data: bytes });
    }
    for (const [id, bytes] of labDbs) entries.push({ name: `labs/${id}.sqlite`, data: bytes });
    return { manifest, zip: zipStore(entries) };
  }

  function validateManifest(m, msgs) {
    msgs = msgs || DEFAULT_MSGS;
    if (!m || m.format !== FORMAT) throw new Error(msgs.notBackup);
    if (m.version > VERSION) throw new Error(fill(msgs.backupTooNew, m.version));
    for (const k of ["books", "notes", "annotations", "maps", "versions", "labs", "runs"])
      if (!Array.isArray(m[k])) throw new Error(fill(msgs.backupMissing, k));
    /* 条数、缺 id、重复 id 都在写入前拦下，避免导入一半才发现或静默覆盖 */
    if (!m.counts || typeof m.counts !== "object") m.counts = {};
    for (const k of ["books", "notes", "annotations", "maps", "versions", "labs", "runs"]) {
      if (m.counts[k] != null && m.counts[k] !== m[k].length)
        throw new Error(fill(msgs.backupCountMismatch || DEFAULT_MSGS.backupCountMismatch, k));
      m.counts[k] = m[k].length;
      const keyOf = (r) => (k === "notes" ? r && r.bookId : r && r.id);
      const seen = new Set();
      for (const r of m[k]) {
        const key = keyOf(r);
        if (key == null || key === "") throw new Error(fill(msgs.backupBadRecord || DEFAULT_MSGS.backupBadRecord, k));
        if (seen.has(key)) throw new Error(fill(msgs.backupDuplicate || DEFAULT_MSGS.backupDuplicate, k));
        seen.add(key);
      }
    }
    return m;
  }

  /* 完整性问题清单：缺 PDF 的书、缺 sqlite 的实验、指向不存在对象的附属记录 */
  function verifyBackup(manifest, fileIds, labDbIds) {
    const problems = [];
    const bookIds = new Set(manifest.books.map((b) => b.id));
    const mapIds = new Set(manifest.maps.map((m) => m.id));
    const labIds = new Set(manifest.labs.map((l) => l.id));
    for (const b of manifest.books) if (!fileIds.has(b.id)) problems.push({ code: "missingPdf", id: b.id });
    for (const l of manifest.labs) if (l.dbFile && !labDbIds.has(l.id)) problems.push({ code: "missingLabDb", id: l.id });
    for (const n of manifest.notes) if (!bookIds.has(n.bookId)) problems.push({ code: "orphanNote", id: n.bookId });
    for (const a of manifest.annotations) if (!bookIds.has(a.bookId)) problems.push({ code: "orphanAnnotation", id: a.id });
    for (const v of manifest.versions) if (!mapIds.has(v.mapId)) problems.push({ code: "orphanVersion", id: v.id });
    for (const r of manifest.runs) if (!labIds.has(r.labId)) problems.push({ code: "orphanRun", id: r.id });
    for (const id of fileIds) if (!bookIds.has(id)) problems.push({ code: "orphanPdf", id });
    return problems;
  }
  /* 备份大小预估：manifest 字节 + PDF/sqlite 字节 + zip 条目开销 */
  /* 概览统计只用记录字段算，不把 PDF 字节读进内存 */
  function overviewStats(data) {
    const books = (data && data.books) || [], labs = (data && data.labs) || [];
    return {
      bookCount: books.length,
      pdfBytes: books.reduce((s, b) => s + (Number(b.size) || 0), 0),
      noteCount: ((data && data.notes) || []).length,
      annotationCount: ((data && data.annotations) || []).length,
      mapCount: ((data && data.maps) || []).length,
      versionCount: ((data && data.versions) || []).length,
      labCount: labs.length,
      runCount: ((data && data.runs) || []).length,
      labDbBytes: labs.reduce((s, l) => s + ((l.dbBytes && l.dbBytes.length) || 0), 0),
    };
  }
  /* 存储用量占比：无配额返回 null（只显示已用不画条），有配额钳制 0–100 */
  function storagePct(usage, quota) {
    if (usage == null || !quota || quota <= 0) return null;
    return Math.max(0, Math.min(100, Math.round((usage / quota) * 1000) / 10));
  }
  /* 小用量也要看得见：填充给最小可见宽，文案如实标不到 1% 不夸大 */
  function storageFill(pct) {
    if (pct == null) return null;
    return { width: Math.max(3, pct), /* 0% 也给最小可见端点 */ tiny: pct > 0 && pct < 1,
      label: pct >= 1 ? Math.round(pct) + "%" : null };
  }
  function estimateBackupBytes(manifestBytes, fileSizes, labSizes) {
    const overhead = (n) => n * 128 + 22;
    return manifestBytes + fileSizes.reduce((a, b) => a + b, 0) +
      labSizes.reduce((a, b) => a + b, 0) + overhead(1 + fileSizes.length + labSizes.length);
  }
  /* 备份文件名带时分秒，同日多次导出不重名（本地时间） */
  function backupFileName(date) {
    const pad = (n) => String(n).padStart(2, "0");
    return `livebook-backup-${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
      `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}.zip`;
  }

  /* 冲突计划：existing 为本地各集合 id 集合；strategy: merge/skip/replace
     opts.fileIds 给出时：缺 PDF 且本地也没有这本书的书目跳过（导进来也是坏书），
     其笔记/批注一并跳过；本地已有同 id 时照常按策略处理 */
  function planImport(manifest, existing, strategy, opts) {
    const sets = {
      books: manifest.books, notes: manifest.notes, annotations: manifest.annotations,
      maps: manifest.maps, versions: manifest.versions, labs: manifest.labs, runs: manifest.runs,
    };
    const keyOf = (k, r) => (k === "notes" ? r.bookId : r.id);
    const plan = { strategy, write: {}, conflicts: 0, added: 0, skipped: 0, skippedBooks: 0, clearFirst: strategy === "replace" };
    const fileIds = opts && opts.fileIds;
    const usableBooks = new Set(manifest.books
      .filter((b) => !fileIds || fileIds.has(b.id) || (existing.books && existing.books.has(b.id) && strategy !== "replace"))
      .map((b) => b.id));
    for (const [k, rows] of Object.entries(sets)) {
      plan.write[k] = [];
      for (const r of rows) {
        if (k === "books" && !usableBooks.has(r.id)) { plan.skipped++; plan.skippedBooks++; continue; }
        if ((k === "notes" || k === "annotations") && fileIds && !usableBooks.has(r.bookId) &&
            !(existing.books && existing.books.has(r.bookId) && strategy !== "replace")) { plan.skipped++; continue; }
        const exists = existing[k] && existing[k].has(keyOf(k, r));
        if (exists) plan.conflicts++;
        if (strategy === "skip" && exists) { plan.skipped++; continue; }
        if (!exists) plan.added++;
        plan.write[k].push(r);
      }
    }
    return plan;
  }

  /* 文件大小：升到合适单位，整数不带 .0（10240 MB -> 10 GB） */
  function fmtSize(n) {
    const units = ["B", "KB", "MB", "GB", "TB"];
    let v = Math.max(0, Number(n) || 0), i = 0;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
    const text = i === 0 || v >= 100 ? String(Math.round(v))
      : v >= 10 ? String(Math.round(v * 10) / 10)
      : String(Math.round(v * 100) / 100);
    return text + " " + units[i];
  }
  /* 记录字节估算：JSON UTF-8 长度（IndexedDB 实际占用与此接近，明细条只作占比参考） */
  const jsonBytes = (v) => { try { return new TextEncoder().encode(JSON.stringify(v) || "").length; } catch (_) { return 0; } };
  /* 存储明细：分类占用 + 与浏览器估算的差额归「其他」，占比以分类总和为分母 */
  function storageBreakdown(data, ocrBytes, usage) {
    const d = data || {};
    const labs = d.labs || [];
    const cats = [
      { key: "booksPdf", bytes: (d.books || []).reduce((s, b) => s + (Number(b.size) || 0), 0) },
      { key: "notesAnno", bytes: jsonBytes(d.notes || []) + jsonBytes(d.annotations || []) + jsonBytes(d.books || []) },
      { key: "maps", bytes: jsonBytes(d.maps || []) + jsonBytes(d.versions || []) },
      { key: "labs", bytes: labs.reduce((s, l) => s + ((l.dbBytes && l.dbBytes.length) || 0), 0) +
          jsonBytes(labs.map((l) => { const { dbBytes, ...rest } = l; return rest; })) + jsonBytes(d.runs || []) },
      { key: "ocr", bytes: Math.max(0, Number(ocrBytes) || 0) },
    ];
    const known = cats.reduce((s, c) => s + c.bytes, 0);
    if (usage != null && usage > known) cats.push({ key: "other", bytes: usage - known });
    const total = cats.reduce((s, c) => s + c.bytes, 0);
    return cats.map((c) => ({ ...c, pct: total ? Math.round((c.bytes / total) * 1000) / 10 : 0 }));
  }
  /* 书籍占用排行：按 PDF 大小降序，占比以全部 PDF 为分母 */
  function bookRanking(books, limit) {
    const rows = (books || []).filter((b) => Number(b.size) > 0)
      .map((b) => ({ id: b.id, title: String(b.title || ""), size: Number(b.size) || 0 }))
      .sort((a, b) => b.size - a.size);
    const total = rows.reduce((s, b) => s + b.size, 0);
    return rows.slice(0, limit || 5).map((b) => ({ ...b, pct: total ? Math.round((b.size / total) * 1000) / 10 : 0 }));
  }
  /* 备份状态：没数据不提醒；从未备份且有数据提醒；超过 14 天提醒 */
  function backupStatus(lastAt, now, hasData) {
    if (!hasData) return { state: "empty", days: null };
    if (!lastAt || !(Number(lastAt) > 0)) return { state: "never", days: null };
    const days = Math.floor((now - Number(lastAt)) / 86400000);
    return { state: days >= 14 ? "stale" : "fresh", days: Math.max(0, days) };
  }
  return { crc32, zipStore, unzipEntries, buildBackup, validateManifest, verifyBackup, estimateBackupBytes, overviewStats, storagePct, storageFill, backupFileName, planImport, fmtSize, jsonBytes, storageBreakdown, bookRanking, backupStatus, FORMAT, VERSION, DEFAULT_MSGS };
})();
if (typeof module !== "undefined" && module.exports) module.exports = DataCore;

/* ---------- 浏览器端：数据页 ---------- */
if (typeof document !== "undefined") (() => {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmtSize = DataCore.fmtSize;
  const t = (k, ...a) => (window.LiveBookI18N ? window.LiveBookI18N.t(k, ...a) : k);
  const ic = (n) => (window.LiveBookIcons ? window.LiveBookIcons.icon(n) : "");

  const askConfirm = (msg, opts) => window.LiveBookDialog.confirm(msg, opts);
  const askPrompt = (label, value) => window.LiveBookDialog.prompt(label, value);
  const showAlert = (msg) => window.LiveBookDialog.alert(msg);
  const showToastMsg = (msg) => window.LiveBookDialog.toast(msg);
  const locale = () => (window.LiveBookI18N ? window.LiveBookI18N.locale() : "zh-CN");
  const coreMsgs = () => ({ invalidZip: t("invalidZip"), zipCorrupt: t("zipCorrupt"),
    notBackup: t("notBackup"), backupTooNew: t("backupTooNew", "{a}"), backupMissing: t("backupMissing", "{a}"),
    backupCountMismatch: t("backupCountMismatch", "{a}"), backupDuplicate: t("backupDuplicate", "{a}"),
    backupBadRecord: t("backupBadRecord", "{a}"), crcMismatch: t("crcMismatch", "{a}") });
  const C = DataCore;

  const DBS = {
    library: { name: "livebook-library", stores: ["books", "files", "notes", "annotations"] },
    mindmaps: { name: "livebook-mindmaps", stores: ["maps", "versions"] },
    labs: { name: "livebook-labs", stores: ["labs", "runs"] },
  };
  function openDb(name) {
    return new Promise((res, rej) => {
      const req = indexedDB.open(name);
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(req.error);
    });
  }
  async function existingDbNames() {
    try { return (await indexedDB.databases()).map((d) => d.name); } catch (_) { return Object.values(DBS).map((d) => d.name); }
  }
  async function readStore(dbName, store) {
    if (!(await existingDbNames()).includes(dbName)) return [];
    const d = await openDb(dbName);
    try {
      if (!d.objectStoreNames.contains(store)) return [];
      return await new Promise((res, rej) => {
        const q = d.transaction(store).objectStore(store).getAll();
        q.onsuccess = () => res(q.result);
        q.onerror = () => rej(q.error);
      });
    } finally { d.close(); }
  }
  async function collect() {
    const [books, files, notes, annotations, maps, versions, labs, runs] = await Promise.all([
      readStore(DBS.library.name, "books"), readStore(DBS.library.name, "files"),
      readStore(DBS.library.name, "notes"), readStore(DBS.library.name, "annotations"),
      readStore(DBS.mindmaps.name, "maps"), readStore(DBS.mindmaps.name, "versions"),
      readStore(DBS.labs.name, "labs"), readStore(DBS.labs.name, "runs"),
    ]);
    const fileMap = new Map();
    for (const f of files) if (f.blob) fileMap.set(f.id, new Uint8Array(await f.blob.arrayBuffer()));
    const labDbs = new Map();
    for (const l of labs) if (l.dbBytes && l.dbBytes.length) labDbs.set(l.id, new Uint8Array(l.dbBytes));
    return { data: { books, notes, annotations, maps, versions, labs, runs }, fileMap, labDbs };
  }

  async function renderOverview() {
    /* 概览只读记录不读 PDF 字节：书多时 collect() 会把全部 PDF 读进内存 */
    const [books, notes, annotations, maps, versions, labs, runs, ocrPages] = await Promise.all([
      readStore(DBS.library.name, "books"), readStore(DBS.library.name, "notes"),
      readStore(DBS.library.name, "annotations"), readStore(DBS.mindmaps.name, "maps"),
      readStore(DBS.mindmaps.name, "versions"), readStore(DBS.labs.name, "labs"),
      readStore(DBS.labs.name, "runs"), readStore(DBS.library.name, "ocrPages"),
    ]);
    const data = { books, notes, annotations, maps, versions, labs, runs };
    const stats = C.overviewStats(data);
    const manifestBytes = new TextEncoder().encode(JSON.stringify(data)).length;
    const estimate = C.estimateBackupBytes(manifestBytes,
      books.map((b) => Number(b.size) || 0),
      labs.map((l) => (l.dbBytes && l.dbBytes.length) || 0));
    let quota = "", pct = null, usage = null;
    try {
      const est = await navigator.storage.estimate();
      if (est.usage != null) {
        usage = est.usage;
        pct = C.storagePct(est.usage, est.quota);
        quota = est.quota != null
          ? t("quotaUsedFree", fmtSize(est.usage), fmtSize(Math.max(0, est.quota - est.usage)))
          : t("quotaUsed", fmtSize(est.usage));
      }
    } catch (_) { /* 估算不可用：存储卡只显示占位，网格仍齐 */ }
    const rows = [
      [t("overviewBooks"), t("overviewBooksVal", stats.bookCount, fmtSize(stats.pdfBytes))],
      [t("overviewNotes"), t("overviewNotesVal", stats.noteCount, stats.annotationCount)],
      [t("overviewMaps"), t("overviewMapsVal", stats.mapCount, stats.versionCount)],
      [t("overviewLabs"), t("overviewLabsVal", stats.labCount, stats.runCount)],
      [t("overviewBackup"), t("overviewBackupVal", fmtSize(estimate))],
    ];
    /* 第 6 卡存储用量：与前 5 卡凑齐 3×2 / 2×3 网格，不再第 5 卡孤行；
       页首已提示本地存储与备份，这里不再重复同一句警告 */
    const fill = C.storageFill(pct);
    const pctText = fill ? (fill.tiny ? t("storagePctTiny") : fill.label ? t("storagePctUsed", fill.label) : "") : "";
    const storageCard = `<div class="data-row data-storage"><span>${esc(t("overviewStorage"))}</span>` +
      `<span class="storage-val">${esc(quota || "—")}${pctText ? ` <em class="storage-pct">${esc(pctText)}</em>` : ""}</span>` +
      (fill
        ? `<span class="storage-track${pct >= 85 ? " is-high" : ""}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(pct)}" aria-label="${esc(t("overviewStorage"))}"><span style="width:${fill.width}%"></span></span>`
        : "") + `</div>`;
    $("#data-overview").innerHTML = rows.map(([k, v]) =>
      `<div class="data-row"><span>${k}</span><span>${esc(v)}</span></div>`).join("") + storageCard;
    renderStorageDetail(data, ocrPages, usage);
    renderBackupStatus(stats);
  }

  /* 存储明细：分类占用条 + 书籍排行 + OCR 缓存清理（派生数据，清掉可再生） */
  const CAT_LABEL = { booksPdf: "storageBooksPdf", notesAnno: "storageNotesAnno",
    maps: "storageMaps", labs: "storageLabs", ocr: "storageOcr", other: "storageOther" };
  const CAT_COLOR = { booksPdf: "#2563eb", notesAnno: "#db2777", maps: "#16a34a",
    labs: "#9333ea", ocr: "#ea580c", other: "#94a3b8" };
  function renderStorageDetail(data, ocrPages, usage) {
    const box = $("#data-storage-detail");
    if (!box) return;
    const ocrBytes = (ocrPages || []).reduce((s, r) => s + C.jsonBytes(r), 0);
    const cats = C.storageBreakdown(data, ocrBytes, usage).filter((c) => c.bytes > 0);
    const rank = C.bookRanking(data.books, 5);
    if (!cats.length) { box.hidden = true; box.innerHTML = ""; return; }
    box.hidden = false;
    box.innerHTML = `
      <h2>${ic("drive")}<span>${esc(t("storageDetailTitle"))}</span></h2>
      <div class="storage-cats">${cats.map((c) => `
        <div class="storage-cat">
          <span class="storage-cat-name"><i style="background:${CAT_COLOR[c.key]}"></i>${esc(t(CAT_LABEL[c.key]))}</span>
          <span class="storage-cat-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(c.pct)}" aria-label="${esc(t(CAT_LABEL[c.key]))}"><span style="width:${Math.max(2, c.pct)}%;background:${CAT_COLOR[c.key]}"></span></span>
          <span class="storage-cat-val">${esc(fmtSize(c.bytes))} · ${c.pct}%</span>
        </div>`).join("")}
      </div>
      ${rank.length ? `<h3>${esc(t("bookRankTitle", rank.length))}</h3>
      <ol class="book-rank">${rank.map((b) => `
        <li><a href="#/book/${encodeURIComponent(b.id)}">${esc(b.title)}</a>
          <span class="book-rank-track"><span style="width:${Math.max(2, b.pct)}%"></span></span>
          <span class="book-rank-val">${esc(fmtSize(b.size))} · ${b.pct}%</span></li>`).join("")}
      </ol>` : ""}
      <div class="sel-row">
        <button id="data-clear-ocr" type="button" class="ghost-btn" ${ocrPages.length ? "" : "disabled"}>
          ${ic("trash")}<span>${esc(ocrPages.length ? t("clearOcrCache") : t("ocrCacheEmpty"))}</span>
        </button>
      </div>`;
    const btn = box.querySelector("#data-clear-ocr");
    if (btn && ocrPages.length) btn.addEventListener("click", async () => {
      if (!(await askConfirm(t("clearOcrConfirm", ocrPages.length, fmtSize(ocrBytes)), { danger: true, confirmText: t("clearOcrCache") }))) return;
      btn.disabled = true;
      try {
        await writeRows(DBS.library.name, "ocrPages", [], true);
        showToastMsg(t("ocrCacheCleared", fmtSize(ocrBytes)));
        renderOverview();
      } catch (e) {
        $("#data-status").textContent = e.message;
        btn.disabled = false;
      }
    });
  }

  /* 上次备份与提醒：导出成功落 localStorage，久未备份在备份区明说 */
  const LAST_BACKUP_KEY = "livebook-last-backup";
  function renderBackupStatus(stats) {
    const el = $("#data-backup-status");
    if (!el) return;
    let lastAt = 0;
    try { lastAt = Number(localStorage.getItem(LAST_BACKUP_KEY)) || 0; } catch (_) { /* 隐私模式 */ }
    const hasData = !!(stats && (stats.bookCount || stats.mapCount || stats.labCount || stats.noteCount));
    const st = C.backupStatus(lastAt, Date.now(), hasData);
    if (st.state === "empty") { el.textContent = ""; el.className = "backup-status"; return; }
    const when = lastAt ? new Date(lastAt).toLocaleString(locale()) : "";
    const ago = st.days === 0 ? t("todayWord") : st.days != null ? t("daysAgo", st.days) : "";
    el.className = "backup-status" + (st.state === "fresh" ? " is-fresh" : " is-warn");
    el.innerHTML = `${ic(st.state === "fresh" ? "checkCircle" : "alert")}<span>${esc(
      lastAt ? t("lastBackup", when + (ago ? "（" + ago + "）" : "")) : t("lastBackupNever"))} ${
      esc(st.state === "never" ? t("backupNeverWarn") : st.state === "stale" ? t("backupStaleWarn", st.days) : t("backupFresh"))}</span>`;
  }

  async function exportAll() {
    const btn = $("#data-export");
    btn.disabled = true; btn.textContent = t("packing");
    try {
      const { data, fileMap, labDbs } = await collect();
      const { manifest, zip } = C.buildBackup(data, fileMap, labDbs, Date.now());
      /* 导出后自检：重新解析 zip、逐条验 CRC 与 manifest，坏包不下载 */
      const entries = C.unzipEntries(zip, coreMsgs());
      for (const e of entries)
        if (C.crc32(e.data) !== e.crc || e.data.length !== e.size)
          throw new Error(t("crcMismatch", e.name));
      const parsed = C.validateManifest(JSON.parse(new TextDecoder().decode(
        entries.find((e) => e.name === "manifest.json").data)), coreMsgs());
      const problems = C.verifyBackup(parsed, new Set(fileMap.keys()), new Set(labDbs.keys()));
      const missingPdf = problems.filter((x) => x.code === "missingPdf").length;
      if (missingPdf && !(await askConfirm(t("exportMissingConfirm", missingPdf)))) {
        $("#data-status").textContent = t("exportCancelled");
        return;
      }
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([zip], { type: "application/zip" }));
      a.download = C.backupFileName(new Date());
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      try { localStorage.setItem(LAST_BACKUP_KEY, String(Date.now())); } catch (_) { /* 忽略 */ }
      renderOverview().catch(() => {});
      $("#data-status").textContent = t("exportedMsg", fmtSize(zip.length), data.books.length, data.maps.length, data.labs.length) +
        " " + t("exportVerified") + (problems.length ? " " + t("exportProblems", problems.length) : "");
    } catch (e) {
      $("#data-status").textContent = t("exportFailed", e.message);
    } finally { btn.disabled = false; btn.textContent = t("exportBackup"); }
  }

  /* 导入：先解析预览，确认后写入 */
  let pending = null; // {manifest, fileMap, labDbs}
  async function inflate(entry) {
    if (entry.method === 0) return entry.data;
    if (entry.method === 8 && typeof DecompressionStream !== "undefined") {
      const stream = new Blob([entry.data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      return new Uint8Array(await new Response(stream).arrayBuffer());
    }
    throw new Error(t("unsupportedMethod", entry.method));
  }
  async function previewImport(file) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const entries = C.unzipEntries(bytes, coreMsgs());
    const byName = new Map(entries.map((e) => [e.name, e]));
    if (!byName.has("manifest.json")) throw new Error(t("noManifest"));
    /* 逐条解压并验 CRC 与长度，损坏条目在预览阶段就拦下，不写一半才发现 */
    const inflated = new Map();
    for (const e of entries) {
      const bytes = await inflate(e);
      if (bytes.length !== e.size || C.crc32(bytes) !== e.crc) throw new Error(t("crcMismatch", e.name));
      inflated.set(e.name, bytes);
    }
    const manifest = C.validateManifest(JSON.parse(new TextDecoder().decode(inflated.get("manifest.json"))), coreMsgs());
    const fileMap = new Map(), labDbs = new Map();
    for (const e of entries) {
      const pdf = e.name.match(/^files\/([^/]+)\.pdf$/);
      const lite = e.name.match(/^labs\/([^/]+)\.sqlite$/);
      if (pdf) fileMap.set(pdf[1], inflated.get(e.name));
      if (lite) labDbs.set(lite[1], inflated.get(e.name));
    }
    const problems = C.verifyBackup(manifest, new Set(fileMap.keys()), new Set(labDbs.keys()));
    const incomingBytes = [...fileMap.values(), ...labDbs.values()].reduce((n, b) => n + b.length, 0) +
      inflated.get("manifest.json").length;
    pending = { manifest, fileMap, labDbs, problems, incomingBytes };
    const { data } = await collect();
    const existing = {
      books: new Set(data.books.map((b) => b.id)), notes: new Set(data.notes.map((n) => n.bookId)),
      annotations: new Set(data.annotations.map((a) => a.id)), maps: new Set(data.maps.map((m) => m.id)),
      versions: new Set(data.versions.map((v) => v.id)), labs: new Set(data.labs.map((l) => l.id)),
      runs: new Set(data.runs.map((r) => r.id)),
    };
    pending.existing = existing;
    $("#data-preview").hidden = false;
    renderPreviewText();
    updatePlanText();
  }
  function renderPreviewText() {
    if (!pending) return;
    const { manifest } = pending;
    const c = manifest.counts;
    const plan = C.planImport(manifest, pending.existing, currentStrategy(), { fileIds: new Set(pending.fileMap.keys()) });
    let text = t("backupPreview",
      new Date(manifest.exportedAt).toLocaleString(locale()),
      c.books, c.notes, c.annotations, c.maps, c.versions, c.labs, plan.conflicts);
    text += " " + t("importSize", fmtSize(pending.incomingBytes));
    const missingPdf = pending.problems.filter((x) => x.code === "missingPdf").length;
    if (missingPdf) text += " " + t("importMissingPdf", missingPdf);
    const other = pending.problems.length - missingPdf;
    if (other) text += " " + t("importProblems", other);
    $("#data-preview-text").textContent = text;
    /* 配额预估异步补一句，不阻塞预览 */
    navigator.storage.estimate().then((est) => {
      if (!pending || est.usage == null || est.quota == null) return;
      const free = Math.max(0, est.quota - est.usage);
      if (pending.incomingBytes > free && currentStrategy() !== "replace")
        $("#data-preview-text").textContent += " " + t("importQuotaWarn", fmtSize(free));
    }).catch(() => {});
  }
  const currentStrategy = () => document.querySelector("input[name=data-strategy]:checked").value;
  function updatePlanText() {
    if (!pending) return;
    const plan = C.planImport(pending.manifest, pending.existing, currentStrategy(), { fileIds: new Set(pending.fileMap.keys()) });
    const label = { merge: t("planMerge"), skip: t("planSkip"), replace: t("planReplace") }[plan.strategy];
    $("#data-preview").classList.toggle("is-danger", plan.strategy === "replace");
    $("#data-plan-text").textContent = t("planText", label,
      Object.values(plan.write).reduce((n, r) => n + r.length, 0), plan.skipped) +
      (plan.skippedBooks ? " " + t("planSkippedBooks", plan.skippedBooks) : "");
  }
  function writeRows(dbName, store, rows, clear) {
    return new Promise(async (res, rej) => {
      /* 库可能还不存在（从未打开过对应模块）：按一至三期 schema 建好再写 */
      /* library 库已升 v2（ocrPages OCR 缓存），这里打开版本必须同步，
         否则 VersionError；OCR 缓存是派生数据，不进备份 */
      const req = indexedDB.open(dbName, dbName === DBS.library.name ? 2 : 1);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (dbName === DBS.library.name) {
          if (!d.objectStoreNames.contains("books")) d.createObjectStore("books", { keyPath: "id" });
          if (!d.objectStoreNames.contains("files")) d.createObjectStore("files", { keyPath: "id" });
          if (!d.objectStoreNames.contains("notes")) d.createObjectStore("notes", { keyPath: "bookId" });
          if (!d.objectStoreNames.contains("annotations"))
            d.createObjectStore("annotations", { keyPath: "id" }).createIndex("bookId", "bookId");
          if (!d.objectStoreNames.contains("ocrPages"))
            d.createObjectStore("ocrPages", { keyPath: "id" }).createIndex("bookId", "bookId");
        } else if (dbName === DBS.mindmaps.name) {
          d.createObjectStore("maps", { keyPath: "id" });
          d.createObjectStore("versions", { keyPath: "id" }).createIndex("mapId", "mapId");
        } else {
          d.createObjectStore("labs", { keyPath: "id" });
          d.createObjectStore("runs", { keyPath: "id" }).createIndex("labId", "labId");
        }
      };
      req.onerror = () => rej(req.error);
      req.onsuccess = () => {
        const d = req.result;
        try {
          const t = d.transaction(store, "readwrite");
          const os = t.objectStore(store);
          if (clear) os.clear();
          for (const r of rows) os.put(r);
          t.oncomplete = () => { d.close(); res(); };
          t.onerror = () => { d.close(); rej(t.error); };
          t.onabort = () => { d.close(); rej(t.error || new Error(store)); };
        } catch (e) { d.close(); rej(e); } /* 同步抛错也要结算，不能让导入挂起 */
      };
    });
  }
  async function applyImport() {
    if (!pending) return;
    const strategy = currentStrategy();
    if (strategy === "replace" && !(await askConfirm(t("replaceConfirm"), { danger: true, confirmText: t("confirmImport") }))) return;
    try {
      const est = await navigator.storage.estimate();
      if (strategy !== "replace" && est.usage != null && est.quota != null &&
          pending.incomingBytes > Math.max(0, est.quota - est.usage) &&
          !(await askConfirm(t("importQuotaConfirm", fmtSize(pending.incomingBytes),
            fmtSize(Math.max(0, est.quota - est.usage)))))) return;
    } catch (_) { /* 估算不可用就照常导入 */ }
    const btn = $("#data-import-apply");
    btn.disabled = true; btn.textContent = t("importing");
    try {
      const plan = C.planImport(pending.manifest, pending.existing, strategy, { fileIds: new Set(pending.fileMap.keys()) });
      const clear = plan.clearFirst;
      const bookIds = new Set(plan.write.books.map((b) => b.id));
      const fileRows = [...pending.fileMap.entries()]
        .filter(([id]) => bookIds.has(id) || clear)
        .map(([id, bytes]) => ({ id, blob: new Blob([bytes], { type: "application/pdf" }) }));
      const labRows = plan.write.labs.map((l) => {
        const { dbFile, ...rest } = l;
        const bytes = pending.labDbs.get(l.id);
        /* 直接存 Uint8Array 副本，不转普通数组（内存数倍膨胀）；旧数组格式读取端兼容 */
        return { ...rest, dbBytes: bytes ? new Uint8Array(bytes) : null };
      });
      /* 写入顺序：文件与附属记录先行，书目/导图/实验本体最后，
         中途失败时不留下指向不存在文件的书目（跨库无法原子化，靠预览全量校验兜底） */
      await writeRows(DBS.library.name, "files", fileRows, clear);
      await writeRows(DBS.library.name, "notes", plan.write.notes, clear);
      await writeRows(DBS.library.name, "annotations", plan.write.annotations, clear);
      await writeRows(DBS.library.name, "books", plan.write.books, clear);
      if (clear) await writeRows(DBS.library.name, "ocrPages", [], true); /* 替换后旧 OCR 缓存清掉防串书 */
      await writeRows(DBS.mindmaps.name, "versions", plan.write.versions, clear);
      await writeRows(DBS.mindmaps.name, "maps", plan.write.maps, clear);
      await writeRows(DBS.labs.name, "runs", plan.write.runs, clear);
      await writeRows(DBS.labs.name, "labs", labRows, clear);
      /* 导入替换了实验库：关掉实验区内存里的旧 sql.js Database，下次打开重读 */
      if (window.LiveBookLab && window.LiveBookLab.resetAfterImport) window.LiveBookLab.resetAfterImport();
      $("#data-status").textContent = t("importDone");
      $("#data-preview").hidden = true;
      pending = null;
      renderOverview();
    } catch (e) {
      $("#data-status").textContent = t("importFailedPartial",
        e && e.name === "QuotaExceededError" ? t("quotaExceeded") : e.message);
    } finally { btn.disabled = false; btn.textContent = t("confirmImport"); }
  }

  function syncButtonLabels() {
    const exp = $("#data-export"), apply = $("#data-import-apply");
    if (!exp.disabled) exp.textContent = t("exportBackup");
    if (!apply.disabled) apply.textContent = t("confirmImport");
  }
  function bind() {
    syncButtonLabels();
    $("#data-export").addEventListener("click", exportAll);
    const input = $("#data-import-input");
    $("#data-import").addEventListener("click", () => input.click());
    input.addEventListener("change", async () => {
      if (!input.files[0]) return;
      try { await previewImport(input.files[0]); }
      catch (e) { $("#data-status").textContent = t("readBackupFailed", e.message); }
      input.value = "";
    });
    document.querySelectorAll("input[name=data-strategy]").forEach((r) =>
      r.addEventListener("change", updatePlanText));
    $("#data-import-apply").addEventListener("click", applyImport);
    $("#data-import-cancel").addEventListener("click", () => { pending = null; $("#data-preview").hidden = true; });
  }
  function show() {
    document.body.classList.remove("reading");
    for (const id of ["home", "reader", "library", "book-reader", "mindmaps", "map-editor", "labs", "lab-editor"])
      $("#" + id).hidden = true;
    $("#data").hidden = false;
    document.querySelectorAll(".topnav a, .tabbar a").forEach((a) => {
      const on = a.dataset.nav === "data";
      a.classList.toggle("active", on);
      if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });
    document.title = t("dataTitle") + " · LiveBook";
    syncButtonLabels();
    renderOverview().catch((e) => { $("#data-status").textContent = t("listLoadFailed", e.message); });
  }
  document.addEventListener("livebook-lang", () => {
    syncButtonLabels();
    if (!$("#data").hidden) {
      document.title = t("dataTitle") + " · LiveBook";
      renderOverview().catch(() => {});
      renderPreviewText();
      updatePlanText();
    }
  });
  bind();
  window.LiveBookData = { show };
})();
