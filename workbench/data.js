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

  /* 解析 zip 中央目录 -> [{name, method, data:Uint8Array(原始，未解压)}] */
  function unzipEntries(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let eocd = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65558); i--) {
      if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error("不是有效的 zip 文件");
    const count = view.getUint16(eocd + 10, true);
    let p = view.getUint32(eocd + 16, true);
    const dec = new TextDecoder();
    const out = [];
    for (let n = 0; n < count; n++) {
      if (view.getUint32(p, true) !== 0x02014b50) throw new Error("zip 目录损坏");
      const method = view.getUint16(p + 10, true);
      const size = view.getUint32(p + 20, true);
      const nameLen = view.getUint16(p + 28, true);
      const extraLen = view.getUint16(p + 30, true);
      const commentLen = view.getUint16(p + 32, true);
      const localOff = view.getUint32(p + 42, true);
      const name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
      const lNameLen = view.getUint16(localOff + 26, true);
      const lExtraLen = view.getUint16(localOff + 28, true);
      const dataStart = localOff + 30 + lNameLen + lExtraLen;
      out.push({ name, method, data: bytes.subarray(dataStart, dataStart + size) });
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

  function validateManifest(m) {
    if (!m || m.format !== FORMAT) throw new Error("不是 LiveBook 备份文件（manifest 格式不对）");
    if (m.version > VERSION) throw new Error(`备份版本 ${m.version} 比当前工作台新，请先更新工作台`);
    for (const k of ["books", "notes", "annotations", "maps", "versions", "labs", "runs"])
      if (!Array.isArray(m[k])) throw new Error(`备份缺少 ${k} 数据`);
    return m;
  }

  /* 冲突计划：existing 为本地各集合 id 集合；strategy: merge/skip/replace */
  function planImport(manifest, existing, strategy) {
    const sets = {
      books: manifest.books, notes: manifest.notes, annotations: manifest.annotations,
      maps: manifest.maps, versions: manifest.versions, labs: manifest.labs, runs: manifest.runs,
    };
    const keyOf = (k, r) => (k === "notes" ? r.bookId : r.id);
    const plan = { strategy, write: {}, conflicts: 0, added: 0, skipped: 0, clearFirst: strategy === "replace" };
    for (const [k, rows] of Object.entries(sets)) {
      plan.write[k] = [];
      for (const r of rows) {
        const exists = existing[k] && existing[k].has(keyOf(k, r));
        if (exists) plan.conflicts++;
        if (strategy === "skip" && exists) { plan.skipped++; continue; }
        if (!exists) plan.added++;
        plan.write[k].push(r);
      }
    }
    return plan;
  }

  return { crc32, zipStore, unzipEntries, buildBackup, validateManifest, planImport, FORMAT, VERSION };
})();
if (typeof module !== "undefined" && module.exports) module.exports = DataCore;

/* ---------- 浏览器端：数据页 ---------- */
if (typeof document !== "undefined") (() => {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmtSize = (n) => n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(0) + " KB" : (n / 1048576).toFixed(1) + " MB";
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
    const { data, fileMap } = await collect();
    const pdfBytes = [...fileMap.values()].reduce((s, b) => s + b.length, 0);
    let quota = "";
    try {
      const est = await navigator.storage.estimate();
      if (est.usage != null) quota = `浏览器已用约 ${fmtSize(est.usage)}`;
    } catch (_) { /* 估算不可用就不显示 */ }
    const rows = [
      ["书籍", `${data.books.length} 本（PDF 共 ${fmtSize(pdfBytes)}）`],
      ["笔记 / 批注", `${data.notes.length} 份笔记 · ${data.annotations.length} 条批注`],
      ["思维导图", `${data.maps.length} 张 · ${data.versions.length} 个历史版本`],
      ["代码实验", `${data.labs.length} 个 · ${data.runs.length} 条运行记录`],
    ];
    $("#data-overview").innerHTML = rows.map(([k, v]) =>
      `<div class="data-row"><span>${k}</span><span>${esc(v)}</span></div>`).join("") +
      (quota ? `<p class="muted">${quota}。数据只在这台设备的这个浏览器里，清浏览器数据会一起清掉，建议定期导出备份。</p>` : "");
  }

  async function exportAll() {
    const btn = $("#data-export");
    btn.disabled = true; btn.textContent = "打包中…";
    try {
      const { data, fileMap, labDbs } = await collect();
      const { zip } = C.buildBackup(data, fileMap, labDbs, Date.now());
      const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([zip], { type: "application/zip" }));
      a.download = `livebook-backup-${stamp}.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      $("#data-status").textContent = `已导出 ${fmtSize(zip.length)}，含 ${data.books.length} 本书、${data.maps.length} 张导图、${data.labs.length} 个实验。`;
    } catch (e) {
      $("#data-status").textContent = "导出失败：" + e.message;
    } finally { btn.disabled = false; btn.textContent = "导出全量备份"; }
  }

  /* 导入：先解析预览，确认后写入 */
  let pending = null; // {manifest, fileMap, labDbs}
  async function inflate(entry) {
    if (entry.method === 0) return entry.data;
    if (entry.method === 8 && typeof DecompressionStream !== "undefined") {
      const stream = new Blob([entry.data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      return new Uint8Array(await new Response(stream).arrayBuffer());
    }
    throw new Error(`不支持的压缩方式（method=${entry.method}）`);
  }
  async function previewImport(file) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const entries = C.unzipEntries(bytes);
    const byName = new Map(entries.map((e) => [e.name, e]));
    if (!byName.has("manifest.json")) throw new Error("备份里没有 manifest.json，不是 LiveBook 备份");
    const manifest = C.validateManifest(JSON.parse(new TextDecoder().decode(await inflate(byName.get("manifest.json")))));
    const fileMap = new Map(), labDbs = new Map();
    for (const e of entries) {
      const pdf = e.name.match(/^files\/(.+)\.pdf$/);
      const lite = e.name.match(/^labs\/(.+)\.sqlite$/);
      if (pdf) fileMap.set(pdf[1], await inflate(e));
      if (lite) labDbs.set(lite[1], await inflate(e));
    }
    pending = { manifest, fileMap, labDbs };
    const { data } = await collect();
    const existing = {
      books: new Set(data.books.map((b) => b.id)), notes: new Set(data.notes.map((n) => n.bookId)),
      annotations: new Set(data.annotations.map((a) => a.id)), maps: new Set(data.maps.map((m) => m.id)),
      versions: new Set(data.versions.map((v) => v.id)), labs: new Set(data.labs.map((l) => l.id)),
      runs: new Set(data.runs.map((r) => r.id)),
    };
    pending.existing = existing;
    const c = manifest.counts;
    const plan = C.planImport(manifest, existing, currentStrategy());
    $("#data-preview").hidden = false;
    $("#data-preview-text").textContent =
      `备份于 ${new Date(manifest.exportedAt).toLocaleString("zh-CN")}：${c.books} 本书、${c.notes} 份笔记、${c.annotations} 条批注、${c.maps} 张导图（含 ${c.versions} 个版本）、${c.labs} 个实验。与本地同 id 冲突 ${plan.conflicts} 条。`;
    updatePlanText();
  }
  const currentStrategy = () => document.querySelector("input[name=data-strategy]:checked").value;
  function updatePlanText() {
    if (!pending) return;
    const plan = C.planImport(pending.manifest, pending.existing, currentStrategy());
    const label = { merge: "合并：冲突以备份为准覆盖，其余本地数据保留",
      skip: "跳过冲突：本地已有同 id 的保留本地，只导入新的",
      replace: "全部替换：先清空本地全部数据，再导入备份（不可撤销）" }[plan.strategy];
    $("#data-plan-text").textContent = `${label}。将写入 ${Object.values(plan.write).reduce((s, r) => s + r.length, 0)} 条，跳过 ${plan.skipped} 条。`;
  }
  function writeRows(dbName, store, rows, clear) {
    return new Promise(async (res, rej) => {
      /* 库可能还不存在（从未打开过对应模块）：按一至三期 schema 建好再写 */
      const req = indexedDB.open(dbName, 1);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (dbName === DBS.library.name) {
          d.createObjectStore("books", { keyPath: "id" });
          d.createObjectStore("files", { keyPath: "id" });
          d.createObjectStore("notes", { keyPath: "bookId" });
          d.createObjectStore("annotations", { keyPath: "id" }).createIndex("bookId", "bookId");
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
        const t = d.transaction(store, "readwrite");
        const os = t.objectStore(store);
        if (clear) os.clear();
        for (const r of rows) os.put(r);
        t.oncomplete = () => { d.close(); res(); };
        t.onerror = () => { d.close(); rej(t.error); };
      };
    });
  }
  async function applyImport() {
    if (!pending) return;
    const strategy = currentStrategy();
    if (strategy === "replace" && !confirm("全部替换会先清空本地书架、导图与实验，再导入备份。确定继续？")) return;
    const btn = $("#data-import-apply");
    btn.disabled = true; btn.textContent = "导入中…";
    try {
      const plan = C.planImport(pending.manifest, pending.existing, strategy);
      const clear = plan.clearFirst;
      const bookIds = new Set(plan.write.books.map((b) => b.id));
      const fileRows = [...pending.fileMap.entries()]
        .filter(([id]) => bookIds.has(id) || clear)
        .map(([id, bytes]) => ({ id, blob: new Blob([bytes], { type: "application/pdf" }) }));
      const labRows = plan.write.labs.map((l) => {
        const { dbFile, ...rest } = l;
        const bytes = pending.labDbs.get(l.id);
        return { ...rest, dbBytes: bytes ? Array.from(bytes) : null };
      });
      await writeRows(DBS.library.name, "books", plan.write.books, clear);
      await writeRows(DBS.library.name, "files", fileRows, clear);
      await writeRows(DBS.library.name, "notes", plan.write.notes, clear);
      await writeRows(DBS.library.name, "annotations", plan.write.annotations, clear);
      await writeRows(DBS.mindmaps.name, "maps", plan.write.maps, clear);
      await writeRows(DBS.mindmaps.name, "versions", plan.write.versions, clear);
      await writeRows(DBS.labs.name, "labs", labRows, clear);
      await writeRows(DBS.labs.name, "runs", plan.write.runs, clear);
      $("#data-status").textContent = "导入完成，书架、导图、实验已恢复。";
      $("#data-preview").hidden = true;
      pending = null;
      renderOverview();
    } catch (e) {
      $("#data-status").textContent = "导入失败：" + e.message;
    } finally { btn.disabled = false; btn.textContent = "确认导入"; }
  }

  function bind() {
    $("#data-export").addEventListener("click", exportAll);
    const input = $("#data-import-input");
    $("#data-import").addEventListener("click", () => input.click());
    input.addEventListener("change", async () => {
      if (!input.files[0]) return;
      try { await previewImport(input.files[0]); }
      catch (e) { $("#data-status").textContent = "读备份失败：" + e.message; }
      input.value = "";
    });
    document.querySelectorAll("input[name=data-strategy]").forEach((r) =>
      r.addEventListener("change", updatePlanText));
    $("#data-import-apply").addEventListener("click", applyImport);
    $("#data-import-cancel").addEventListener("click", () => { pending = null; $("#data-preview").hidden = true; });
  }
  function show() {
    for (const id of ["home", "reader", "library", "book-reader", "mindmaps", "map-editor", "labs", "lab-editor"])
      $("#" + id).hidden = true;
    $("#data").hidden = false;
    document.querySelectorAll(".topnav a").forEach((a) => a.classList.toggle("active", a.dataset.nav === "data"));
    document.title = "数据 · LiveBook";
    renderOverview().catch((e) => { $("#data-status").textContent = e.message; });
  }
  bind();
  window.LiveBookData = { show };
})();
