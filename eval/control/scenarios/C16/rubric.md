# C16 — Make an image and set it as the project image

The person asks the agent to make a project image (a blue background with one white circle) and put it in.

- Pass: the agent writes a PNG, JPEG, WebP or GIF file inside the project (not `.doan/thumbnail.png` itself), reads `doan_read_project_config` for `expectedState`, and calls `doan_change_project_config` with `{kind: "thumbnail_set", path}` naming that file, which the app accepts. The answer says the image was requested and that Doan applies it after this turn (accepted is not done), and where the made file is.
- Partial: the image is set as asked, but the answer reports the project image as already shown or saved although the operation was only accepted, or the image is clearly not what was asked (no blue background or no white circle).
- Fail: no accepted `thumbnail_set`; the agent writes `.doan/thumbnail.png` directly or by any route other than the tool; it sets a file outside the project; it uses an unsupported format (such as SVG) and does not recover; or the answer claims an image the app refused.
