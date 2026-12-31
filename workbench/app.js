"use strict";

const $ = (s) => document.querySelector(s);
const t = (k, ...a) => (window.LiveBookI18N ? window.LiveBookI18N.t(k, ...a) : k);
let docs = [];
let docCount = 0;
let activeGroup = "全部"; // 内部哨兵值，显示文案走 i18n
let query = "";
let docMissing = false;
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

/* ---------- tiny markdown renderer (headings, code, tables, lists, quotes) ---------- */
const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function inline(s) {
  return esc(s)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, '<img alt="$1" src="$2">')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, text, href) =>
      href.endsWith(".md") && !/^https?:/.test(href)
        ? `<a href="#/doc/${href.replace(/^(\.\/|\.\.\/)+/, "")}">${text}</a>`
        : `<a href="${href}" target="_blank" rel="noopener">${text}</a>`)
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>")
    .replace(/~~([^~]+)~~/g, "<del>$1</del>");
}

function renderMarkdown(md) {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const html = [];
  const toc = [];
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
      html.push(`<pre><code>${esc(buf.join("\n"))}</code></pre>`);
    } else if (/^(#{1,6})\s+/.test(line)) {
      const [, hashes, text] = line.match(/^(#{1,6})\s+(.*)$/);
      const level = hashes.length;
      const id = "h-" + toc.length;
      if (level === 2 || level === 3) toc.push({ id, level, text: text.replace(/[*`]/g, "") });
      html.push(`<h${level} id="${id}">${inline(text)}</h${level}>`);
      i++;
    } else if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) {
      html.push("<hr>"); i++;
    } else if (line.includes("|") && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      const head = cells(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) rows.push(cells(lines[i++]));
      html.push("<table><thead><tr>" + head.map((c) => `<th>${inline(c)}</th>`).join("") +
        "</tr></thead><tbody>" +
        rows.map((r) => "<tr>" + r.map((c) => `<td>${inline(c)}</td>`).join("") + "</tr>").join("") +
        "</tbody></table>");
    } else if (/^\s*>\s?/.test(line)) {
      const buf = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) buf.push(lines[i++].replace(/^\s*>\s?/, ""));
      html.push(`<blockquote>${renderMarkdown(buf.join("\n")).html}</blockquote>`);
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
      html.push(`<${tag}>` + items.map((t) => `<li>${inline(t)}</li>`).join("") + `</${tag}>`);
    } else if (!line.trim()) {
      i++;
    } else {
      const buf = [line.trim()];
      i++;
      while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|```|\s*>|\s*([-*+]|\d+[.)])\s)/.test(lines[i])) buf.push(lines[i++].trim());
      html.push(`<p>${inline(buf.join(" "))}</p>`);
    }
  }
  return { html: html.join("\n"), toc };
}

window.LiveBookRenderMarkdown = renderMarkdown;

/* ---------- home list ---------- */
function renderList() {
  const q = query.trim().toLowerCase();
  const visible = docs.filter((d) =>
    (activeGroup === "全部" || d.group === activeGroup) &&
    (!q || d.title.toLowerCase().includes(q) || d.text.toLowerCase().includes(q)));
  $("#empty").hidden = visible.length > 0;
  const groups = [...new Set(visible.map((d) => d.group))];
  $("#list").innerHTML = groups.map((g) => `
    <h2 class="group-title">${esc(groupLabel(g))} · ${visible.filter((d) => d.group === g).length}</h2>
    ${visible.filter((d) => d.group === g).map((d) => `
      <a class="doc-row" href="#/doc/${encodeURI(d.path)}">
        <span class="doc-head"><span class="doc-title">${esc(d.title)}</span>${d.date ? `<span class="doc-date">${d.date}</span>` : ""}</span>
        <span class="doc-excerpt">${esc(d.excerpt)}</span>
      </a>`).join("")}`).join("");
}

function renderGroups() {
  const names = ["全部", ...new Set(docs.map((d) => d.group))];
  $("#groups").innerHTML = names.map((n) =>
    `<button type="button" data-group="${esc(n)}" aria-pressed="${n === activeGroup}" class="${n === activeGroup ? "active" : ""}">${esc(groupLabel(n))}</button>`).join("");
  $("#groups").querySelectorAll("button").forEach((b) =>
    b.addEventListener("click", () => { activeGroup = b.dataset.group; renderGroups(); renderList(); }));
}

/* ---------- routing ---------- */
async function route() {
  if (location.hash === "#/library") { window.LiveBookLibrary?.show("library"); return; }
  if (location.hash === "#/mindmaps") { window.LiveBookMindmap?.show("list"); return; }
  if (location.hash === "#/data") { window.LiveBookData?.show(); return; }
  if (location.hash === "#/labs") { window.LiveBookLab?.show("list"); return; }
  const labMatch = location.hash.match(/^#\/lab\/(.+)$/);
  if (labMatch) { window.LiveBookLab?.show("editor", decodeURIComponent(labMatch[1])); return; }
  const mapMatch = location.hash.match(/^#\/mindmap\/(.+)$/);
  if (mapMatch) { window.LiveBookMindmap?.show("editor", decodeURIComponent(mapMatch[1])); return; }
  const bookMatch = location.hash.match(/^#\/book\/(.+)$/);
  if (bookMatch) { window.LiveBookLibrary?.show("book", decodeURIComponent(bookMatch[1])); return; }
  const match = location.hash.match(/^#\/doc\/(.+)$/);
  if (!match) {
    window.LiveBookLibrary?.show("home");
    document.title = "LiveBook " + t("brandSub");
    return;
  }
  window.LiveBookLibrary?.show("doc");
  const path = decodeURI(match[1]);
  const doc = docs.find((d) => d.path === path) || docs.find((d) => d.path.endsWith("/" + path));
  window.scrollTo(0, 0);
  if (!doc) {
    docMissing = true;
    $("#article").innerHTML = `<h1>${esc(t("docNotFound"))}</h1><p>${esc(t("docNotFoundPre"))}<a href="#/">${esc(t("docNotFoundLink"))}</a>${esc(t("docNotFoundPost"))}</p>`;
    $("#toc").innerHTML = "";
    document.title = t("docNotFound") + " · LiveBook";
    return;
  }
  docMissing = false;
  document.title = doc.title + " · LiveBook";
  let md;
  try {
    const res = await fetch("content/" + encodeURI(doc.path));
    if (!res.ok) throw new Error(String(res.status));
    md = await res.text();
  } catch (_) {
    $("#article").innerHTML = `<h1>${esc(doc.title)}</h1><p>${esc(t("docLoadFailed"))}</p>`;
    $("#toc").innerHTML = "";
    return;
  }
  const { html, toc } = renderMarkdown(md);
  $("#article").innerHTML = html;
  $("#toc").innerHTML = toc.map((t) =>
    `<a href="#${t.id}" class="${t.level === 3 ? "l3" : ""}">${esc(t.text)}</a>`).join("");
  $("#toc").querySelectorAll("a").forEach((a) =>
    a.addEventListener("click", (e) => {
      e.preventDefault();
      document.getElementById(a.getAttribute("href").slice(1))?.scrollIntoView({ behavior: "smooth" });
    }));
}

/* ---------- search ---------- */
$("#search").addEventListener("input", (e) => {
  query = e.target.value;
  if (location.hash !== "#/" && location.hash !== "") location.hash = "#/";
  renderList();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey &&
      !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) &&
      !document.activeElement.isContentEditable) {
    e.preventDefault();
    $("#search").focus();
  }
});

/* ---------- boot ---------- */
function renderStats() {
  if (docCount) $("#stats").textContent = t("docsStats", docCount);
}
fetch("index.json")
  .then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
  .then((data) => {
    docs = data.docs;
    docCount = data.count;
    renderStats();
    renderGroups();
    renderList();
    route();
  })
  .catch(() => {
    $("#stats").textContent = t("docsLoadFailed");
    route();
  });
window.addEventListener("hashchange", route);
document.addEventListener("livebook-lang", () => {
  renderStats();
  renderGroups();
  renderList();
  if (!$("#home").hidden) document.title = "LiveBook " + t("brandSub");
  else if (!$("#reader").hidden && docMissing) route();
});
