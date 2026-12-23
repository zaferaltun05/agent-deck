# Security

AgentDeck starts powerful programs in your folders. It coordinates them; it is **not a sandbox**. What an agent may do is decided by the agent's own settings and your Windows account.

| Threat | Protection |
|---|---|
| Task text becoming command arguments | Arguments are quoted by the Microsoft C rules. Batch files never receive task text as an argument; quotes, percent signs and line breaks are refused for them |
| Silent change of a command | The approval is a hash of program path, arguments, prompt mode, variable names and folder |
| A project file replacing an agent | Programs are searched only in absolute PATH entries, never in the project folder |
| Other web pages or devices reaching the server | Listens on 127.0.0.1 only; checks Host and Origin; the page signs in with a single-use code; the token stays in that window |
| Terminal output attacking the page | Output is written only to xterm.js; links are off; strict Content-Security-Policy |
| An agent using the page's API | Agents get their own token, valid for one session and only for messages and verdicts |
| Hostile repository settings | Git runs without fsmonitor, external diff, textconv or prompts |
| Leaking secrets | Only basic variables and names you list are passed to agents. Values are never stored |
| Orphan processes | Stopping ends the process tree; a guard process does the same if AgentDeck is killed |

Remaining risks: session logs contain whatever an agent prints. Messages between agents are untrusted text and are marked so in prompts, but a model may still follow them. Git clean filters configured in a repository can run during `git status`. Programs running under your Windows account can read the data folder.

Please report vulnerabilities privately with *Report a vulnerability* in the Security tab of the repository, not in a public issue.
