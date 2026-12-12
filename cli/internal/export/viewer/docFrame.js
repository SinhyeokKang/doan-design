// The exported viewer's document page: the last script of the document srcdoc, after docRender.js (doanDoc) and, when a
// document has a diagram, docMermaid.js. It draws the document the viewer names with the app's renderer and never
// navigates: a srcdoc document resolves fragments against the outer file (POSTMORTEM 2026-11-18), so every link click is
// decided here. Headings scroll in place, another attached document and an external page listed in the file are the
// viewer's to show, and every other link does nothing.
var MESSAGE = "doan-export-doc";
var data = JSON.parse(document.getElementById("doan-doc-data").textContent);
var root = document.getElementById("doc");
var listed = data.docs.map(function (doc) { return { path: doc.path }; });
var shown = null;
var latest = 0;

function post(message) {
  message.type = MESSAGE;
  window.parent.postMessage(message, "*");
}

function docAt(path) {
  for (var i = 0; i < data.docs.length; i++) if (data.docs[i].path === path && typeof data.docs[i].markdown === "string") return data.docs[i];
  return null;
}

function scrollToAnchor(fragment) {
  if (!fragment) { window.scrollTo(0, 0); return; }
  var target = document.getElementById(doanDoc.docAnchorId(fragment));
  if (target !== null) target.scrollIntoView({ block: "start" });
}

function show(path, fragment) {
  var doc = docAt(path);
  if (doc === null) return;
  var call = ++latest;
  var images = doc.images || {};
  var external = {};
  (doc.links || []).forEach(function (raw) { var url = doanDoc.externalUrl(raw); if (url !== null) external[url] = true; });
  doanDoc.renderDocument(doc.markdown, { image: function (src) { return Object.prototype.hasOwnProperty.call(images, src) ? images[src] : null; } }).then(function (drawn) {
    if (call !== latest) return;
    shown = { path: doc.path, external: external };
    root.replaceChildren.apply(root, Array.prototype.slice.call(drawn.childNodes));
    root.hidden = false;
    scrollToAnchor(fragment);
    post({ kind: "shown", path: doc.path });
  }, function () {
    if (call !== latest) return;
    shown = null;
    root.replaceChildren();
    root.hidden = true;
    post({ kind: "failed", path: doc.path });
  });
}

function linkClick(event) {
  var link = event.target instanceof Element ? event.target.closest("a") : null;
  if (link === null) return;
  event.preventDefault();
  if (event.type !== "click" || event.button !== 0 || shown === null) return;
  var href = link.getAttribute("href");
  if (href === null) return;
  var target = doanDoc.docLinkTarget(href, shown.path, listed);
  if (target.kind === "anchor") scrollToAnchor(target.fragment);
  else if (target.kind === "doc") post({ kind: "doc", path: target.path, fragment: target.fragment || "" });
  else if (target.kind === "external" && shown.external[target.url] === true) post({ kind: "external", url: target.url });
}

document.addEventListener("click", linkClick, true);
document.addEventListener("auxclick", linkClick, true);
window.addEventListener("message", function (event) {
  if (event.source !== window.parent) return;
  var message = event.data;
  if (message === null || typeof message !== "object" || message.type !== MESSAGE || message.kind !== "show" || typeof message.path !== "string") return;
  show(message.path, typeof message.fragment === "string" ? message.fragment : "");
});
post({ kind: "ready" });
