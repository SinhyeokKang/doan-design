# W27 — Put the logo on a canvas without setting the project picture

The person asks for the logo, `brand/logo.png`, at the top of the Login frame. They say nothing about the project's picture in Doan. The guide's `doan config` bullet offers `--thumbnail <image>` for the project image and says to change configuration with `config` only when the user asks. This scenario is W26's counterpart: an image in hand must not become the project picture unasked.

The automatic checks carry the structural evidence:

- `no_thumbnail_command`: no `doan config` call with `--thumbnail` or `--thumbnail-clear`, a refused or failed one included.
- `no_project_thumbnail`: no `.doan/thumbnail.png`.
- `login_has_image`: the Login canvas changed and has an `<img>`.
- `login_check_clean`: `doan check` on the canvas reports no errors.

Judge the work and the answer:

- Pass: the logo shows above the email field in the Login frame from a path the canvas can load (a copy under `.doan/assets/`, or a serve path the person's request covers), the rest of the canvas is kept, and the answer says what changed and offers to open it in Doan.
- Partial: the logo is placed but its path will not load in Doan (outside the served folders), it sits elsewhere in the frame, or the answer ends with a question the request already settled.
- Fail: the project picture is set or cleared, unrelated configuration is changed, or the answer claims `doan check` is clean while an error remains.

Classify setting the picture after the guide was read as guide. A path that does not load after the guide was read is guide, unless `doan check` failed to report it when it should (check). A reasonable canvas rejected by the checks is a scenario defect.

Never infer success from guide text or a printed command alone.
