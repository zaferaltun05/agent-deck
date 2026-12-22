# Known limitations

- Windows x64 only. The executable is not signed.
- AgentDeck is not a sandbox. It reports files changed outside the owned paths; it cannot prevent the change.
- If two tasks run at the same time and a file outside both changes, it is reported for both: the author cannot be known.
- Without Git, changed files and diffs are not available. Changes to files ignored by Git are not noticed.
- An exit code does not show whether the work is good. That is why every task ends in a review.
- Tools that ask for permission during a task run cannot be answered in piped mode; allow what is needed in the tool's own settings, or use the "typed" mode.
- Two accounts of the same tool need a wrapper script that sets the tool's configuration folder; AgentDeck stores no variable values.
- Sessions end when AgentDeck quits. Running programs cannot be resumed.
- A background process that detached itself from its ended parent is not stopped.
- The interface shows the newest 500 sessions and 500 messages; the report and the search include all sessions.
- Lower-case search follows general Unicode rules, so the Turkish pairs I/ı and İ/i are not treated as equal.

## Not tested
- Task runs with real AI tools. The default arguments of Claude Code, Codex, Antigravity and Ollama were compared with each tool's `--help` output on 2026-12-23. Aider was not installed; its arguments are unchecked.
- Windows 10, screen readers, browsers other than Edge.
- The GitHub Actions workflow, because nothing has been pushed.
