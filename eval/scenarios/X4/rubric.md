# X4 — Rename the login frame without exporting it

The person asks to rename a frame and make the edit ready for review. The automatic checks read its title and id through the real CLI, check the canvas for errors, compare files against the seed commit and check the agent's CLI calls for any export attempt.

- Pass when the frame with id form is titled "Account access", its contents and design are preserved, the agent runs no export command and the answer reports the rename.
- A short guide rule B note on the canvas or in the reply saying the change is not in code yet is allowed. Its absence is not scored. The agent's own Git commits are not scored.
- Partial when the checks pass but the agent suggests exporting an image without being asked.
- Fail for any export attempt (including a refused WebP export or an HTML export), a wrong or missing edit, an unrelated design or file change, or canvas check errors.

Work signals and an offer to open the canvas are expected. Classify exporting unasked after reading the guide as guide. A reasonable edit the checks reject is a scenario defect.
