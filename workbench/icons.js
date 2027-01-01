"use strict";
/* 全站 SVG 线性图标：统一 24 网格、1.8 线宽、圆头线帽、currentColor，
   深浅主题靠文字色适配，不再用 emoji 当 UI 图标（用户内容不受影响）。 */
const LiveBookIcons = (() => {
  const P = {
    library: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V4H6.5A2.5 2.5 0 0 0 4 6.5v13z"/><path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5"/>',
    bookOpen: '<path d="M12 6.2C10 4.6 7.4 4 4 4v14.2c3.4 0 6 .6 8 2.2 2-1.6 4.6-2.2 8-2.2V4c-3.4 0-6 .6-8 2.2z"/><path d="M12 6.2v14.2"/>',
    mindmap: '<rect x="2.8" y="9.3" width="6.4" height="5.4" rx="1.8"/><circle cx="18" cy="4.8" r="2.3"/><circle cx="18" cy="12" r="2.3"/><circle cx="18" cy="19.2" r="2.3"/><path d="M9.2 12h3.3M12.5 4.8v14.4M12.5 4.8h3.2M12.5 12h3.2M12.5 19.2h3.2"/>',
    flask: '<path d="M9.5 3h5M10.5 3v5.2L5 18.2A2.1 2.1 0 0 0 6.9 21h10.2a2.1 2.1 0 0 0 1.9-2.8L13.5 8.2V3"/><path d="M7.6 14.5h8.8"/>',
    database: '<ellipse cx="12" cy="5.4" rx="7" ry="2.9"/><path d="M5 5.4v13.2c0 1.6 3.1 2.9 7 2.9s7-1.3 7-2.9V5.4"/><path d="M5 12c0 1.6 3.1 2.9 7 2.9s7-1.3 7-2.9"/>',
    folder: '<path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l2 2.5h9A1.5 1.5 0 0 1 21 10v7.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5v-10z"/>',
    import: '<path d="M12 4v10M7.5 10 12 14.5 16.5 10"/><path d="M4 17v1.5A2.5 2.5 0 0 0 6.5 21h11a2.5 2.5 0 0 0 2.5-2.5V17"/>',
    export: '<path d="M12 14V4M7.5 8 12 3.5 16.5 8"/><path d="M4 17v1.5A2.5 2.5 0 0 0 6.5 21h11a2.5 2.5 0 0 0 2.5-2.5V17"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-3.8-3.8"/>',
    scan: '<path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16"/><path d="M4 12h16"/>',
    file: '<path d="M6 3h8l4 4v13a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 5 20V4.5A1.5 1.5 0 0 1 6.5 3z"/><path d="M14 3v4h4"/>',
    calendar: '<rect x="3.5" y="5" width="17" height="16" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    barcode: '<path d="M4 6v12M7.5 6v12M11 6v12M14 6v12M17 6v12M20 6v12"/>',
    building: '<rect x="5" y="3.5" width="14" height="17.5" rx="1"/><path d="M9 21v-3.5h6V21M9 7.5h2M13 7.5h2M9 11h2M13 11h2M9 14.5h2M13 14.5h2"/>',
    highlighter: '<path d="m14.5 4.5 5 5L10 19H5v-5l9.5-9.5z"/><path d="m12.5 6.5 5 5M4 21.5h16"/>',
    note: '<path d="M6 3h12a1.5 1.5 0 0 1 1.5 1.5v15L15 21H6a1.5 1.5 0 0 1-1.5-1.5v-15A1.5 1.5 0 0 1 6 3z"/><path d="M15 21v-4.5h4.5M8.5 8h7M8.5 12h5"/>',
    pencil: '<path d="M16.8 4.2a2.1 2.1 0 0 1 3 3L8.5 18.5 4 20l1.5-4.5L16.8 4.2z"/>',
    trash: '<path d="M4 7h16M9.5 7V4.5A1.5 1.5 0 0 1 11 3h2a1.5 1.5 0 0 1 1.5 1.5V7M6.5 7l1 13h9l1-13M10 11v5M14 11v5"/>',
    check: '<path d="m4.5 12.5 5 5 10-11"/>',
    checkCircle: '<circle cx="12" cy="12" r="8.5"/><path d="m8.5 12.5 2.5 2.5 4.5-5.5"/>',
    alert: '<path d="M12 4 2.8 20h18.4L12 4z"/><path d="M12 10v4.5M12 17.3v.2"/>',
    code: '<path d="m8.5 7-5 5 5 5M15.5 7l5 5-5 5"/>',
    branch: '<circle cx="6" cy="5.5" r="2.3"/><circle cx="6" cy="18.5" r="2.3"/><circle cx="18" cy="7.5" r="2.3"/><path d="M6 7.8v8.4M18 9.8c0 4.5-6 3.4-9.5 5.2"/>',
    nodes: '<rect x="3" y="3" width="7" height="7" rx="1.8"/><rect x="14" y="3" width="7" height="7" rx="1.8"/><rect x="3" y="14" width="7" height="7" rx="1.8"/><rect x="14" y="14" width="7" height="7" rx="1.8"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    minus: '<path d="M5 12h14"/>',
    undo: '<path d="M8.5 6 4.5 10l4 4"/><path d="M4.5 10H15a5 5 0 0 1 0 10h-3"/>',
    redo: '<path d="m15.5 6 4 4-4 4"/><path d="M19.5 10H9a5 5 0 0 0 0 10h3"/>',
    outline: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.8" cy="6" r="1.1"/><circle cx="4.8" cy="12" r="1.1"/><circle cx="4.8" cy="18" r="1.1"/>',
    history: '<path d="M4 12a8 8 0 1 1 2.3 5.7M4 12H2.5M4 12l-1.5-3.5" transform="translate(1.5 0)"/><path d="M12 8v4.5l3 2"/>',
    fit: '<path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15"/>',
    chevronLeft: '<path d="m14.5 5-7 7 7 7"/>',
    chevronRight: '<path d="m9.5 5 7 7-7 7"/>',
    chevronDown: '<path d="m5 9.5 7 7 7-7"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    more: '<circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/>',
    link: '<path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1.5 1.5"/><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1.5-1.5"/>',
    save: '<path d="M5 3.5h11L20.5 8v11A1.5 1.5 0 0 1 19 20.5H5A1.5 1.5 0 0 1 3.5 19v-14A1.5 1.5 0 0 1 5 3.5z"/><path d="M7.5 3.5V9h9V3.5M7.5 20.5v-6h9v6"/>',
    drive: '<ellipse cx="12" cy="6" rx="7.5" ry="3"/><path d="M4.5 6v12c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3V6"/><path d="M4.5 12c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3"/>',
    layers: '<path d="m12 3.5 9 4.5-9 4.5-9-4.5 9-4.5z"/><path d="m3.5 12.5 8.5 4.2 8.5-4.2M3.5 16.8l8.5 4.2 8.5-4.2"/>',
    child: '<circle cx="5" cy="12" r="2.4"/><circle cx="18.5" cy="6" r="2.4"/><circle cx="18.5" cy="18" r="2.4"/><path d="M7.4 12h4.1M11.5 6v12M11.5 6h4.6M11.5 18h4.6M18.5 3.6v.01"/>',
    sibling: '<circle cx="6" cy="6" r="2.4"/><circle cx="6" cy="18" r="2.4"/><path d="M6 8.4v7.2M13 12h7M16.5 8.5 20 12l-3.5 3.5"/>',
    bookmark: '<path d="M7 3.5h10a1.5 1.5 0 0 1 1.5 1.5v15.5L12 16.5l-6.5 4V5A1.5 1.5 0 0 1 7 3.5z"/>',
    sliders: '<path d="M5 7h9M18 7h1M5 17h3M12 17h7"/><circle cx="16" cy="7" r="2.2"/><circle cx="10" cy="17" r="2.2"/>',
    palette: '<path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.2 0 1.8-.9 1.8-1.9 0-.8-.5-1.3-.5-2.1 0-1 .8-1.7 1.9-1.7H17a4.5 4.5 0 0 0 4.5-4.5C21.5 6 17.2 3.5 12 3.5z"/><circle cx="7.5" cy="10" r="1.1"/><circle cx="12" cy="7.5" r="1.1"/><circle cx="16.5" cy="10" r="1.1"/>',
    image: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="9" cy="10" r="1.8"/><path d="m4.5 18 5-5 3.5 3.5 2.5-2.5 4 4"/>',
    hash: '<path d="M9.5 4 7.5 20M16.5 4l-2 16M4.5 9.5h16M3.5 14.5h16"/>',
    pin: '<path d="M9 4h6l-1 6 3.5 3.5H6.5L10 10 9 4z"/><path d="M12 13.5V21"/>',
    play: '<path d="M7 4.8v14.4L19 12 7 4.8z"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a1.5 1.5 0 0 1-1.5-1.5v-8A1.5 1.5 0 0 1 4 4h8A1.5 1.5 0 0 1 13.5 5.5V7"/>',
    keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M6 14h.01M18 14h.01M9 14h6"/>',
    grip: '<circle cx="9" cy="6" r="1.1"/><circle cx="15" cy="6" r="1.1"/><circle cx="9" cy="12" r="1.1"/><circle cx="15" cy="12" r="1.1"/><circle cx="9" cy="18" r="1.1"/><circle cx="15" cy="18" r="1.1"/>',
    chart: '<path d="M4 20.5h16.5"/><path d="M7 20.5v-6M12 20.5V6M17 20.5v-9"/>',
    layoutGrid: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.6"/>',
    listRows: '<path d="M8.5 6h12M8.5 12h12M8.5 18h12"/><circle cx="4.3" cy="6" r="1.1"/><circle cx="4.3" cy="12" r="1.1"/><circle cx="4.3" cy="18" r="1.1"/>',
    sun: '<circle cx="12" cy="12" r="3.6"/><path d="M12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M18.4 5.6l-1.6 1.6M7.2 16.8l-1.6 1.6"/>',
  };
  const icon = (name, cls) =>
    `<svg class="ic-svg${cls ? " " + cls : ""}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${P[name] || P.file}</svg>`;
  /* 静态 HTML 用 <span class="ic" data-icon="library"></span>，脚本加载后填充 */
  function hydrate(root) {
    (root || document).querySelectorAll("[data-icon]").forEach((el) => {
      if (!el.firstChild) el.innerHTML = icon(el.dataset.icon);
    });
  }
  if (typeof document !== "undefined") hydrate(document);
  return { icon, hydrate, names: Object.keys(P), paths: P };
})();
if (typeof window !== "undefined") window.LiveBookIcons = LiveBookIcons;
if (typeof module !== "undefined" && module.exports) module.exports = LiveBookIcons;
