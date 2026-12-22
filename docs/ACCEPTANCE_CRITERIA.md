# AgentDeck — Acceptance Criteria

| ID | Requirement | Criterion |
|---|---|---|
| AC-01 | FR-01, FR-04 | Four sessions run together; colours, Turkish text and resize are correct; copy, paste and search work |
| AC-02 | FR-02, FR-03 | A custom adapter is added in the UI and starts; a missing command gives a clear message |
| AC-03 | FR-05, FR-07 | Task B starts only after task A is done; a cycle is refused on save |
| AC-04 | FR-06 | A handed-over task keeps its history and starts with the new agent |
| AC-05 | FR-08, FR-09 | Overlapping paths block the start; a change outside owned paths is reported after the run |
| AC-06 | FR-10 | Progress numbers equal the stored task states |
| AC-07 | FR-11 | Status and diff match `git` for added, changed, deleted, renamed and Turkish-named files |
| AC-08 | FR-12 | Work, review, changes requested, second work, approval is completed with two fake agents; an agent cannot review its own task |
| AC-09 | FR-13 | Output of a session from before a restart can be opened and searched |
| AC-10 | FR-14 | A failing task stops after its attempt limit |
| AC-11 | FR-15 | The report lists tasks, sessions, exit codes and changed files and contains no invented value |
| AC-12 | FR-16 | Stopping a session ends its grandchildren; closing the app leaves no child |
| AC-13 | FR-17 | A session starts in the project folder; owned paths cannot leave it |
| AC-14 | FR-18, FR-19 | A changed command asks again; default adapters contain no bypass flag |
| AC-15 | FR-20 | No missing translation key; WCAG AA text contrast in both themes; no clipped Turkish label at 1000×640 |
