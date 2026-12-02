// Static HTML cannot hold a scroll position, queue rows added by the app, or an open popover, so each frame's
// data-state applies them once on load. Nothing here reacts to clicks.
const dashed = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-message-square-dashed" aria-hidden="true"><path d="M14 3h2"></path><path d="M16 19h-2"></path><path d="M2 12v-2"></path><path d="M2 16v5.286a.71.71 0 0 0 1.212.502l1.149-1.149"></path><path d="M20 19a2 2 0 0 0 2-2v-1"></path><path d="M22 10v2"></path><path d="M22 6V5a2 2 0 0 0-2-2"></path><path d="M4 3a2 2 0 0 0-2 2v1"></path><path d="M8 19h2"></path><path d="M8 3h2"></path></svg>';
const cross = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-x" aria-hidden="true"><path d="M18 6 6 18"></path><path d="m6 6 12 12"></path></svg>';
const queued = ["Also make the caption shorter", "Keep the discount row under the subtotal", "Check the gift card error on the narrow frame"];

function queueRows() {
  const rows = queued.map(text => `<div class="queue-entry" role="listitem"><div class="queue-item">${dashed}<span class="queue-text">${text}</span><button type="button" class="doan-button queue-send" data-ui-size="xs" data-ui-variant="subtle">Send now</button><button type="button" class="chip-remove doan-icon-button" data-ui-size="xs" aria-label="Remove queued message">${cross}</button></div><div class="queue-status" role="status"></div></div>`).join("");
  return `<div class="queue" role="list" aria-label="Queued messages">${rows}</div>`;
}

function apply(frame) {
  const state = (frame.dataset.state ?? "").split(" ");
  if (state.includes("queued")) {
    frame.querySelectorAll(".docked").forEach(docked => docked.querySelector(".queue-schedule")?.insertAdjacentHTML("beforebegin", queueRows()));
  }
  if (state.includes("question")) {
    const source = document.getElementById("ap-source").content.firstElementChild;
    frame.querySelectorAll(".conversation-thread").forEach(thread => {
      thread.querySelector(".ap")?.remove();
      thread.append(source.cloneNode(true));
      thread.style.setProperty("--ap-inset", `${Math.round(thread.querySelector(".ap").getBoundingClientRect().height)}px`);
    });
  }
  if (state.includes("scrolled")) {
    // Leaves a message crossing the composer's top edge.
    frame.querySelectorAll(".thread-scroll").forEach(thread => {
      const inset = parseFloat(thread.parentElement.style.getPropertyValue("--ap-inset")) || 0;
      thread.scrollTop = Math.max(0, thread.scrollHeight - thread.clientHeight - inset - 120);
    });
  }
  frame.querySelectorAll(".thread-scroll").forEach(thread => {
    const jump = thread.parentElement.querySelector(".jump-latest");
    if (jump) jump.hidden = thread.scrollHeight - thread.clientHeight - thread.scrollTop < 2;
  });
}

document.querySelectorAll(".draft-frame[data-state]").forEach(apply);
