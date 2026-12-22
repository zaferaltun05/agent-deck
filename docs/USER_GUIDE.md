# User guide

## First steps
1. Start `AgentDeck.exe`. A window opens.
2. Choose **Add project** and select the folder the agents work in. A Git repository is recommended.
3. Look at **Settings → Agents**. Tools that were found show their path. Sign in to each tool once in its own terminal.

## Terminals
In **Tower**, choose an agent and **Open terminal**. The first start shows the exact command and asks for approval.

- Copy: select and press Ctrl+C. Paste: Ctrl+V. Search: the **Search** button.
- **F6** leaves the terminal so that Tab works again.
- **Stop** ends the program and everything it started.

## Tasks
**Tasks → New task**:

- **Agent**: a fixed one, or the first free agent.
- **Reviewer**: another agent, or you.
- **Owned paths**: folders or files the task may change. Empty means the whole project, so nothing can run beside it.
- **Starts after**: tasks that must be done first.
- **Run limit**: how often the task may run in total, after failures and requested changes.

**Start queue** starts every task that is ready. Each waiting task shows its reason. **Start now** starts a single task without the queue.

After the work a task is always reviewed. A reviewing agent receives the task, the summary and the diff, and answers with a verdict. Without a verdict, or without a reviewer, you decide with **Approve** or **Request changes**. **Hand over** gives the task and its history to another agent.

![Task board](screenshots/tasks-light-tr.png)

## Messages
Write to one agent or to everyone. Agents read messages at their next start or with `deckmsg inbox`. **Also type it into the agent's open terminal** types the text at once.

Agents use these commands inside their session:

```
deckmsg team
deckmsg send <agent|all|user> "text"
deckmsg inbox
deckmsg wait 60
deckmsg done "summary"
deckmsg approve "reason"
deckmsg changes "what to fix"
```

The tool must be allowed to run commands and to reach 127.0.0.1. An agent that cannot use `deckmsg` can still work: the end of its output becomes the summary, and you give the verdict.

## Agents
| How the task text is passed | Use for |
|---|---|
| Standard input | Tools that read a prompt from input, e.g. `claude -p`, `codex exec -` |
| Argument `{prompt}` | Tools that need it as an argument, e.g. `agy -p {prompt}`; not for `.cmd` or `.bat` |
| File `{promptFile}` | Tools that read a file, e.g. `aider --message-file {promptFile}` |
| Typed | Interactive tools. End the run with `deckmsg done` or **Mark finished** |

Write one argument per line. In a non-interactive run many tools refuse to edit files until you allow it in their own settings or arguments. AgentDeck does not add such permissions; if you do, you approve the new command again.

Only basic Windows variables are passed to agents. If a tool needs another one, for example a configuration folder, add its **name** under **Extra environment variables**.

## Changes, history, report
**Changes** shows uncommitted files and diffs (read only). **History** lists sessions; search looks through all logs. **Save report** writes tasks, sessions, exit codes and changed files to a Markdown file.

## Closing
Closing the window does not stop running agents; start AgentDeck again to see them. **Settings → Quit AgentDeck** ends everything. Your data is in `%LOCALAPPDATA%\AgentDeck`; delete that folder to remove it.
