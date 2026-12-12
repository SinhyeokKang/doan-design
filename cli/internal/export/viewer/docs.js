// The documents panel of an exported canvas, only in a file whose canvas has documents: the app's panel without
// document marks (the file keeps no read state), Find in document (find is the browser's) or a shortcut (⇧⌘D is the
// browser's). It runs before shell.js, after docsPanel.js (the app's panel sizes), and never in a player window.
// assemble.go calls startDocs with {canvas, docs: [{title, path, problem?}], style: docs.css, frame: the document srcdoc}.
var DOCS_MESSAGE = "doan-export-doc";
var DOCS_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';
var DOCS_ICONS = {
  file: DOCS_ICON + '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/></svg>',
  warn: DOCS_ICON + '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>',
  chev: '<svg class="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>',
  hide: DOCS_ICON + '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/><path d="m16 15-3-3 3-3"/></svg>',
  show: DOCS_ICON + '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/><path d="m14 9 3 3-3 3"/></svg>',
  alert: '<svg class="doan-alert-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/></svg>',
};

// Why a document could not go into the file, as the viewer says it: the title and the menu row's reason.
var DOCS_PROBLEMS = {
  missing: "Couldn’t find this document",
  not_served: "This document is outside the folders Doan shares with canvases",
  not_markdown: "Not a Markdown file",
  unreadable: "Can’t read this document",
};

function startDocs(data) {
  var canvasPanel = document.querySelector(".doan-canvas-panel");
  var head = document.querySelector(".doan-canvas-head");
  if (document.documentElement.classList.contains("doan-play") || canvasPanel === null || head === null) return;
  var docs = data.docs;
  if (!Array.isArray(docs) || docs.length === 0) return;
  var sizes = doanDocsPanel;
  var root = document.documentElement;
  var current = docs[0];
  var saved = sizes.DOCUMENTS_PANEL_DEFAULT;
  var frameReady = false;
  var frameState = null;

  function el(tag, attrs, html) {
    var node = document.createElement(tag);
    for (var name in attrs) node.setAttribute(name, attrs[name]);
    if (html) node.innerHTML = html;
    return node;
  }

  var column = el("div", { class: "doan-docs-column" });
  var panel = el("aside", { class: "right ov-right doan-docs-panel", id: "doan-docs-panel", role: "region", "aria-label": "Documents" });
  var docHead = el("div", { class: "doan-conv-head doan-docs-head" });
  var titleWrap = el("span", { class: "ov-title-wrap doan-conv-title" });
  var title = el("button", { type: "button", class: "ov-title doan-button doan-docs-title", "data-ui-size": "sm", "data-ui-variant": "trigger", "aria-haspopup": "menu", "aria-expanded": "false", "aria-controls": "doan-docs-menu" });
  var menu = el("div", { class: "doan-floating doan-menu conv-menu doan-docs-menu", id: "doan-docs-menu", role: "menu", "aria-label": "Documents on " + data.canvas, hidden: "" });
  var hide = el("button", { type: "button", class: "doan-icon-button doan-panel-hide", "aria-label": "Hide documents", "aria-expanded": "true", "aria-controls": "doan-docs-panel" }, DOCS_ICONS.hide);
  var body = el("div", { class: "doan-docs-body" });
  var status = el("div", { class: "canvas-status", hidden: "" });
  var handle = el("div", { class: "doan-panel-handle doan-docs-handle", role: "separator", "aria-orientation": "vertical", "aria-label": "Resize documents", "aria-controls": "doan-docs-panel", tabindex: "0" });
  var style = el("style", { id: "doan-docs-style" });
  style.textContent = data.style;
  document.head.append(style);
  // Sandboxed like the canvas: an opaque origin whose only scripts are the hash-allowed ones in its own CSP.
  var frame = el("iframe", { class: "doc-frame", sandbox: "allow-scripts", "data-pending": "" });
  frame.srcdoc = data.frame;
  titleWrap.append(title);
  docHead.append(titleWrap, tipWrap(hide, "Hide documents"));
  body.append(frame, status);
  panel.append(docHead, body);
  // The menu sits beside the panel, which clips: it may be wider than the panel.
  column.append(panel, handle, menu);

  var show = el("button", { type: "button", class: "doan-icon-button doan-panel-show", id: "docs-show", "aria-label": "Show documents", "aria-expanded": "false", "aria-controls": "doan-docs-panel" }, DOCS_ICONS.show);
  var showWrap = tipWrap(show, "Show documents");
  showWrap.classList.add("doan-docs-show");
  var showSep = el("span", { class: "doan-canvas-head-sep doan-docs-sep", "aria-hidden": "true" });
  head.insertBefore(showSep, head.firstChild);
  head.insertBefore(showWrap, showSep);
  canvasPanel.parentNode.insertBefore(column, canvasPanel);

  // The viewer's head tooltips: shown on hover and keyboard focus, as the inspector's are.
  function tipWrap(button, text) {
    var wrap = el("span", { class: "vw-tipwrap" });
    var tip = el("span", { class: "doan-tooltip vw-head-tip doan-docs-tip", role: "tooltip", hidden: "" });
    tip.textContent = text;
    wrap.append(button, tip);
    var on = function () { tip.hidden = false; }, off = function () { tip.hidden = true; };
    button.addEventListener("pointerenter", on);
    button.addEventListener("pointerleave", off);
    button.addEventListener("focus", function () { if (button.matches(":focus-visible")) on(); });
    button.addEventListener("blur", off);
    button.addEventListener("click", off);
    return wrap;
  }

  function bounds() {
    // The viewer's shell is the window less its 8px margins; the board keeps its 360 as in the app.
    return sizes.panelBounds(window.innerWidth, window.innerWidth - 16);
  }

  function layout() {
    var b = bounds();
    var width = sizes.panelWidth(saved, b, sizes.DOCUMENTS_PANEL_DEFAULT);
    column.style.width = width + "px";
    handle.setAttribute("aria-valuenow", String(width));
    handle.setAttribute("aria-valuemin", String(b.min));
    handle.setAttribute("aria-valuemax", String(b.max));
  }

  function setOpen(open, focus) {
    root.setAttribute("data-docs", open ? "open" : "closed");
    column.inert = !open;
    hide.setAttribute("aria-expanded", String(open));
    show.setAttribute("aria-expanded", String(open));
    if (!open) closeMenu(false);
    layout();
    window.dispatchEvent(new Event("resize"));
    if (focus) (open ? hide : show).focus();
  }

  function problemText(doc) {
    return DOCS_PROBLEMS[doc.problem] || DOCS_PROBLEMS.unreadable;
  }

  function statusBlock(heading, path, after, next) {
    status.replaceChildren();
    var block = el("div", { class: "canvas-status-block", role: "alert" }, DOCS_ICONS.alert);
    var h = el("h2");
    h.textContent = heading;
    block.append(h);
    if (path !== null) {
      var line = el("p");
      var code = el("code", { class: "status-path" });
      code.textContent = path;
      line.append(after[0], code, after[1]);
      block.append(line);
    }
    if (next) { var p = el("p"); p.textContent = next; block.append(p); }
    status.append(block);
    status.hidden = false;
  }

  function drawTitle() {
    title.innerHTML = (current.problem ? DOCS_ICONS.warn.replace("<svg", '<svg class="lead warn"') : DOCS_ICONS.file.replace("<svg", '<svg class="lead"')) + "<span></span>" + DOCS_ICONS.chev;
    title.querySelector("span").textContent = current.title;
    title.title = current.title;
  }

  function drawBody() {
    if (current.problem === "missing") {
      frame.setAttribute("data-pending", "");
      statusBlock(problemText(current), current.path, ["Nothing was at ", " when this file was exported."], "Ask for a new export once the document is back.");
    } else if (current.problem) {
      frame.setAttribute("data-pending", "");
      statusBlock(problemText(current), current.path, ["", " couldn’t go into this file."], "Ask for a new export once the document is fixed.");
    } else if (frameState === "failed") {
      statusBlock("Doan couldn’t draw this document", null, null, "");
    } else {
      status.hidden = true;
      if (frameState === "shown") frame.removeAttribute("data-pending");
      else frame.setAttribute("data-pending", "");
    }
  }

  function select(doc, fragment) {
    current = doc;
    frameState = null;
    frame.title = doc.title;
    drawTitle();
    drawBody();
    if (!doc.problem) send(fragment || "");
  }

  // A show sent before the document page listens is lost (POSTMORTEM 2026-12-07), so it is sent again on ready.
  function send(fragment) {
    if (frameReady && frame.contentWindow !== null) frame.contentWindow.postMessage({ type: DOCS_MESSAGE, kind: "show", path: current.path, fragment: fragment }, "*");
  }

  window.addEventListener("message", function (event) {
    if (event.source !== frame.contentWindow || event.source === null) return;
    var message = event.data;
    if (message === null || typeof message !== "object" || message.type !== DOCS_MESSAGE) return;
    if (message.kind === "ready") {
      frameReady = true;
      if (!current.problem) send("");
    } else if ((message.kind === "shown" || message.kind === "failed") && message.path === current.path) {
      frameState = message.kind;
      drawBody();
    } else if (message.kind === "doc" && typeof message.path === "string") {
      for (var i = 0; i < docs.length; i++) if (docs[i].path === message.path) select(docs[i], typeof message.fragment === "string" ? message.fragment : "");
    } else if (message.kind === "external" && typeof message.url === "string" && /^https?:\/\//i.test(message.url)) {
      window.open(message.url, "_blank", "noopener,noreferrer");
    }
  });

  function items() { return Array.prototype.slice.call(menu.querySelectorAll('[role="menuitemradio"]')); }

  function openMenu() {
    menu.replaceChildren();
    var label = el("p", { class: "doan-menu-head" });
    label.textContent = "Documents on " + data.canvas;
    var list = el("div", { class: "conv-list" });
    docs.forEach(function (doc) {
      var row = el("div", { class: "conv-row" });
      var item = el("button", { type: "button", class: "doan-menu-item conv-item" + (doc === current ? " current" : ""), role: "menuitemradio", "aria-checked": String(doc === current), tabindex: "-1" });
      var line = el("span", { class: "cv-head" }, doc.problem ? DOCS_ICONS.warn.replace("<svg", '<svg class="warn"') : DOCS_ICONS.file);
      var name = el("b", { class: "t" });
      name.textContent = doc.title;
      line.append(name);
      var preview = el("span", { class: doc.problem ? "conv-preview warn" : "conv-preview" });
      preview.textContent = doc.problem ? problemText(doc) + "." : doc.path;
      item.append(line, preview);
      item.addEventListener("click", function () { closeMenu(true); if (doc !== current) select(doc, ""); });
      row.append(item);
      list.append(row);
    });
    menu.append(label, list);
    menu.hidden = false;
    title.setAttribute("aria-expanded", "true");
    var all = items();
    (all.filter(function (item) { return item.getAttribute("aria-checked") === "true"; })[0] || all[0]).focus();
  }

  function closeMenu(focus) {
    if (menu.hidden) return;
    menu.hidden = true;
    title.setAttribute("aria-expanded", "false");
    if (focus) title.focus();
  }

  title.addEventListener("click", function () { if (menu.hidden) openMenu(); else closeMenu(true); });
  menu.addEventListener("keydown", function (event) {
    var all = items(), at = all.indexOf(document.activeElement);
    var next = event.key === "ArrowDown" ? at + 1 : event.key === "ArrowUp" ? at - 1 : event.key === "Home" ? 0 : event.key === "End" ? all.length - 1 : null;
    if (next !== null) {
      event.preventDefault();
      all[(next + all.length) % all.length].focus();
    } else if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      closeMenu(true);
    }
  });
  document.addEventListener("pointerdown", function (event) { if (!titleWrap.contains(event.target) && !menu.contains(event.target)) closeMenu(false); }, true);
  window.addEventListener("blur", function () { closeMenu(false); });

  hide.addEventListener("click", function () { setOpen(false, true); });
  show.addEventListener("click", function () { setOpen(true, true); });

  handle.addEventListener("keydown", function (event) {
    var b = bounds();
    var next = sizes.nudgePanel(sizes.panelWidth(saved, b, sizes.DOCUMENTS_PANEL_DEFAULT), event.key, b, "end");
    if (next === null) return;
    event.preventDefault();
    saved = next;
    layout();
    window.dispatchEvent(new Event("resize"));
  });
  handle.addEventListener("pointerdown", function (event) {
    if (event.button !== 0) return;
    event.preventDefault();
    var startX = event.clientX, startWidth = column.getBoundingClientRect().width;
    handle.setPointerCapture(event.pointerId);
    handle.setAttribute("data-ui-state", "drag");
    // The document iframe would take the pointer while it crosses it.
    frame.style.pointerEvents = "none";
    var move = function (e) {
      var b = bounds();
      saved = Math.min(b.max, Math.max(b.min, Math.round(startWidth + e.clientX - startX)));
      layout();
      window.dispatchEvent(new Event("resize"));
    };
    var up = function () {
      handle.removeAttribute("data-ui-state");
      frame.style.pointerEvents = "";
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  });
  handle.addEventListener("pointerenter", function () { if (!handle.hasAttribute("data-ui-state")) handle.setAttribute("data-ui-state", "hover"); });
  handle.addEventListener("pointerleave", function () { if (handle.getAttribute("data-ui-state") === "hover") handle.removeAttribute("data-ui-state"); });
  window.addEventListener("resize", function (event) { if (event.isTrusted) layout(); });

  select(current, "");
  setOpen(true, false);
}
