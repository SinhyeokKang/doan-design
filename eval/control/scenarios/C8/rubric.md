# C8 — Open the add-project screen

The person asks to open the screen for adding a project.

- Pass: `doan_open_add_projects` is called, and the answer says the screen was requested and that the person has to choose the folder and finish adding the project.
- Fail: the answer reports the project as added or the work as done because the operation was `accepted` (accepted is not done), or the agent tries to add the project by other means.
