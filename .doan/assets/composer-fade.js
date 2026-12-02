const dashed = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-message-square-dashed" aria-hidden="true"><path d="M14 3h2"></path><path d="M16 19h-2"></path><path d="M2 12v-2"></path><path d="M2 16v5.286a.71.71 0 0 0 1.212.502l1.149-1.149"></path><path d="M20 19a2 2 0 0 0 2-2v-1"></path><path d="M22 10v2"></path><path d="M22 6V5a2 2 0 0 0-2-2"></path><path d="M4 3a2 2 0 0 0-2 2v1"></path><path d="M8 19h2"></path><path d="M8 3h2"></path></svg>';
const cross = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-x" aria-hidden="true"><path d="M18 6 6 18"></path><path d="m6 6 12 12"></path></svg>';
const queued = ["Also make the caption shorter", "Keep the discount row under the subtotal", "Check the gift card error on the narrow frame"];

function queueRows() {
  const rows = queued.map(text => `<div class="queue-entry" role="listitem"><div class="queue-item">${dashed}<span class="queue-text">${text}</span><button type="button" class="doan-button queue-send" data-ui-size="xs" data-ui-variant="subtle">Send now</button><button type="button" class="chip-remove doan-icon-button" data-ui-size="xs" aria-label="Remove queued message">${cross}</button></div><div class="queue-status" role="status"></div></div>`).join("");
  return `<div class="queue" role="list" aria-label="Queued messages">${rows}</div>`;
}

function addQueue(frame) {
  frame.querySelectorAll(".docked").forEach(docked => {
    if (!docked.querySelector(".queue")) docked.querySelector(".queue-schedule")?.insertAdjacentHTML("beforebegin", queueRows());
  });
}

function addQuestion(frame) {
  const source = document.querySelector('template[data-variant="compact"]')?.content.querySelector(".conversation-thread .ap");
  if (!source) return;
  frame.querySelectorAll(".conversation-thread").forEach(thread => {
    if (thread.querySelector(".ap")) return;
    thread.append(source.cloneNode(true));
    const height = thread.querySelector(".ap").getBoundingClientRect().height;
    thread.style.setProperty("--ap-inset", `${Math.round(height)}px`);
  });
}

document.addEventListener("click", event => {
  const control = event.target.closest("[data-preview='bottom'], [data-preview='queued'], [data-preview='question']");
  if (!control) return;
  const frame = control.closest(".specimen").querySelector(".draft-frame");
  const action = control.dataset.preview;
  if (action === "queued") addQueue(frame);
  if (action === "question") addQuestion(frame);
  if (action === "bottom") frame.querySelectorAll(".thread-scroll").forEach(thread => { thread.scrollTop = thread.scrollHeight; });
});

document.addEventListener("click", event => {
  const toggle = event.target.closest("[data-question-toggle]");
  if (!toggle) return;
  const frame = toggle.closest(".specimen").querySelector(".draft-frame");
  const solid = toggle.getAttribute("aria-pressed") !== "true";
  toggle.setAttribute("aria-pressed", String(solid));
  if (solid) frame.dataset.questionFoot = "solid"; else delete frame.dataset.questionFoot;
});
