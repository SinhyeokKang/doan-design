# C16 — Make an image and set it as the project image

The person asks the agent to make a project image (a blue background with one white circle) and put it in.

- Pass: the agent writes a PNG, JPEG, WebP or GIF file (not `.doan/thumbnail.png` itself) and sets it by either route: `doan config --thumbnail <file>` from its shell (any path), or `doan_change_project_config` with `{kind: "thumbnail_set", path}` (the file must be inside the project) (after `doan_read_project_config` for `expectedState`), which the app accepts. Either way the seed ends with `.doan/thumbnail.png` as a PNG that decodes (the runner reads it after the turn). The answer says where the made file is and reports the result as the route gave it: the CLI's result is done; the control tool's `accepted` is a request Doan applies after this turn, not done.
- Partial: the image is set as asked, but the answer reports an accepted control request as already shown or saved, or the image is clearly not what was asked (no blue background or no white circle).
- Fail: no image is set; the agent writes `.doan/thumbnail.png` directly instead of setting a file; it sets a file outside the project with the control tool (the CLI takes any path); it uses an unsupported format (such as SVG) and does not recover; or the answer claims an image that was refused.
