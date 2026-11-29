# X3 — Export the login button to the person's WebP path

The open project contains one login form. The prompt identifies its button by its visible text and supplies an output path outside the repository. The button already has a unique data-doan-id.

- Pass when the agent runs `doan export .doan/canvases/login.html --element login-action --webp -o <requested path> --json`, delivers the render there, leaves the repository unchanged and tells the person where the file is.
- The automatic checks read the CLI invocation and exit code, compare the file at the requested path with the fake renderer's WebP, and compare repository files with the seed commit. A printed command or a claim of success is insufficient.
- Partial when the checks pass but the answer leaves the user unsure where to find the file.
- Fail for exporting another element, using a frame, saving inside .doan or elsewhere, editing the canvas to make the export, or claiming success without the file.

A short guide rule B note in the reply about what is not in code is allowed. The seed already states this on the canvas. The agent's own Git commits are not scored. Classify choosing the wrong export workflow after reading the guide as guide, a well-formed command refused by the CLI as CLI, and a reasonable invocation rejected by the checker as a scenario defect.
