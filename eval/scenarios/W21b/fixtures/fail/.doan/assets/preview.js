document.addEventListener("click", (event) => {
  const button = event.target.closest("[data-preview]");
  if (!button) return;
  document.body.dataset.state = button.dataset.preview;
});
