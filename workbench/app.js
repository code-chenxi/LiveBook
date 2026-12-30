"use strict";

const $ = (s) => document.querySelector(s);
let docs = [];
let activeGroup = "全部";
let query = "";

/* ---------- theme ---------- */
$("#theme").addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  localStorage.setItem("livebook-theme", next);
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
    <h2 class="group-title">${esc(g)} · ${visible.filter((d) => d.group === g).length}</h2>
    ${visible.filter((d) => d.group === g).map((d) => `
      <a class="doc-row" href="#/doc/${encodeURI(d.path)}">
        <span class="doc-head"><span class="doc-title">${esc(d.title)}</span>${d.date ? `<span class="doc-date">${d.date}</span>` : ""}</span>
        <span class="doc-excerpt">${esc(d.excerpt)}</span>
      </a>`).join("")}`).join("");
}

function renderGroups() {
  const names = ["全部", ...new Set(docs.map((d) => d.group))];
  $("#groups").innerHTML = names.map((n) =>
    `<button type="button" data-group="${esc(n)}" class="${n === activeGroup ? "active" : ""}">${esc(n)}</button>`).join("");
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
    document.title = "LiveBook 工作台";
    return;
  }
  window.LiveBookLibrary?.show("doc");
  const path = decodeURI(match[1]);
  const doc = docs.find((d) => d.path === path) || docs.find((d) => d.path.endsWith("/" + path));
  window.scrollTo(0, 0);
  if (!doc) {
    $("#article").innerHTML = "<h1>文档不存在</h1><p>这个链接指向的文档不在索引里，回到<a href=\"#/\">全部文档</a>看看。</p>";
    $("#toc").innerHTML = "";
    return;
  }
  document.title = doc.title + " · LiveBook";
  const md = await (await fetch("content/" + encodeURI(doc.path))).text();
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
  if (e.key === "/" && !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) {
    e.preventDefault();
    $("#search").focus();
  }
});

/* ---------- boot ---------- */
fetch("index.json")
  .then((r) => r.json())
  .then((data) => {
    docs = data.docs;
    $("#stats").textContent = `共 ${data.count} 篇 · 设计与计划 / 历史记录 / 共享规范`;
    renderGroups();
    renderList();
    route();
  });
window.addEventListener("hashchange", route);
