document.addEventListener("click", event => {
  const control = event.target.closest("[data-preview='bottom']");
  if (!control) return;
  const frame = control.closest(".specimen").querySelector(".draft-frame");
  frame.querySelectorAll(".thread-scroll").forEach(thread => { thread.scrollTop = thread.scrollHeight; });
});
