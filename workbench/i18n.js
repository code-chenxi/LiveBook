"use strict";
/* 中英文切换：做法同 agent-starter 工作台（STRINGS 字典 + data-i18n + localStorage 记住）。
   只翻译界面文案，用户内容（书名、笔记、批注、导图节点、文档正文）不翻译。 */
const I18N = (() => {
  const STRINGS = {
    zh: {
      brandSub: "工作台", navDocs: "文档", navLibrary: "书架", navMindmap: "导图",
      navLab: "实验", navData: "数据", searchPh: "搜索文档标题或正文…（ / ）",
      docsTitle: "设计与计划文档", allDocs: "← 全部文档", tocTitle: "本页目录",
      backLibrary: "← 书架", outline: "目录", fitWidth: "适宽", fitHeight: "适高",
      fitActual: "实际", modeSingle: "单页", modeScroll: "连续", extract: "提取文字",
      exportAnnotated: "导出批注版", notes: "笔记", mindmapsTitle: "思维导图",
      labsTitle: "代码实验", dataTitle: "数据",
      importPdf: "导入 PDF", importHint: "点击选择，或把文件拖进来",
      continueReading: "继续阅读", startReading: "开始阅读", unread: "尚未阅读",
      pages: "页", readPct: "已读 {a}%", lastRead: "最近阅读",
      rename: "重命名", delete: "删除", annotations: "批注",
      copy: "复制", underline: "下划线", comment: "批注", save: "保存",
    },
    en: {
      brandSub: "Workbench", navDocs: "Docs", navLibrary: "Library", navMindmap: "Mindmaps",
      navLab: "Labs", navData: "Data", searchPh: "Search docs… ( / )",
      docsTitle: "Design & planning docs", allDocs: "← All docs", tocTitle: "On this page",
      backLibrary: "← Library", outline: "Outline", fitWidth: "Fit width", fitHeight: "Fit height",
      fitActual: "Actual", modeSingle: "Single", modeScroll: "Scroll", extract: "Extract text",
      exportAnnotated: "Export annotated", notes: "Notes", mindmapsTitle: "Mindmaps",
      labsTitle: "Code labs", dataTitle: "Data",
      importPdf: "Import PDF", importHint: "Click to choose, or drop files here",
      continueReading: "Continue", startReading: "Start reading", unread: "Not started",
      pages: "pages", readPct: "{a}% read", lastRead: "Last read",
      rename: "Rename", delete: "Delete", annotations: "Annotations",
      copy: "Copy", underline: "Underline", comment: "Comment", save: "Save",
    },
  };
  let lang = "zh";
  try { lang = localStorage.getItem("livebook-lang") === "en" ? "en" : "zh"; } catch (_) { /* 隐私模式 */ }
  const t = (key, a) => (STRINGS[lang][key] || STRINGS.zh[key] || key).replace("{a}", a ?? "");
  function apply() {
    document.documentElement.lang = lang === "en" ? "en" : "zh-CN";
    document.querySelectorAll("[data-i18n]").forEach((el) => { el.textContent = t(el.dataset.i18n); });
    document.querySelectorAll("[data-i18n-ph]").forEach((el) => { el.placeholder = t(el.dataset.i18nPh); });
    const toggle = document.querySelector("#lang-toggle");
    if (toggle) toggle.textContent = lang === "en" ? "中文" : "EN";
  }
  function bind() {
    const toggle = document.querySelector("#lang-toggle");
    if (toggle) toggle.addEventListener("click", () => {
      lang = lang === "en" ? "zh" : "en";
      try { localStorage.setItem("livebook-lang", lang); } catch (_) { /* 忽略 */ }
      apply();
      document.dispatchEvent(new CustomEvent("livebook-lang", { detail: lang }));
    });
    apply();
  }
  if (typeof document !== "undefined") {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bind);
    else bind();
  }
  return { t, apply, get lang() { return lang; } };
})();
if (typeof window !== "undefined") window.LiveBookI18N = I18N;
if (typeof module !== "undefined" && module.exports) module.exports = I18N;
