import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { sanitizeTyped, stripAnsi } from "../../src/core/ansi.ts";
import { assertTransition, type BoardContext, decide, findCycle, retryDelay } from "../../src/core/board.ts";
import { applyPrompt, approvalHash, buildEnvironment, buildLaunch, quoteArgument, validateAgent } from "../../src/core/command.ts";
import { normalizeOwnedPath, normalizeOwnedPaths, overlaps, isOwned } from "../../src/core/paths.ts";
import { reviewPrompt, workPrompt } from "../../src/core/prompt.ts";
import { buildReport } from "../../src/core/report.ts";
import { DEFAULT_AGENTS, resolveProgram } from "../../src/server/agents.ts";
import { parseStatus } from "../../src/server/git.ts";
import type { Agent, Session, Task } from "../../src/shared/types.ts";

const agent = (id: string, changes: Partial<Agent> = {}): Agent => ({ id, name: id, command: id, interactiveArgs: [], taskArgs: [], promptMode: "stdin", envNames: [], enabled: true, ...changes });
const task = (number: number, changes: Partial<Task> = {}): Task => ({
  id: `t${number}`, projectId: "p", number, title: `Task ${number}`, prompt: "x", agentId: "a", reviewerId: null, paths: [`dir${number}`], dependsOn: [],
  status: "todo", attempts: 0, maxAttempts: 2, summary: "", retryAt: null, createdAt: "", updatedAt: "", ...changes,
});
const context = (tasks: Task[], changes: Partial<BoardContext> = {}): BoardContext => ({
  tasks, agents: [agent("a"), agent("b"), agent("c")], busyAgents: new Set(), freeSlots: 4, undecided: new Set(), now: 1000, approved: () => true, ...changes,
});
const code = (expected: string) => (error: any) => error.code === expected;

test("owned paths are normalised and cannot leave the project", () => {
  assert.equal(normalizeOwnedPath(".\\src\\ui/"), "src/ui");
  assert.equal(normalizeOwnedPath("src./a "), "src/a");
  for (const bad of ["../x", "a/../../b", "C:\\x", "c:x", "/etc", "\\\\server\\x", "a/.. /b", "a:stream", "..."]) {
    assert.throws(() => normalizeOwnedPath(bad), code("PATH_OUTSIDE"), bad);
  }
  assert.deepEqual(normalizeOwnedPaths(["src", "SRC/", "", "docs"]), ["SRC", "docs"]);
  assert.deepEqual(normalizeOwnedPaths(["src", "."]), []);
});

test("overlap compares whole path parts and ignores case", () => {
  assert.ok(overlaps(["src"], ["SRC/ui"]));
  assert.ok(overlaps(["a/b/c"], ["a/b"]));
  assert.ok(!overlaps(["src"], ["src2"]));
  assert.ok(overlaps([], ["x"]));
  assert.ok(isOwned(["Çalışma"], "çalışma/a.txt"));
  assert.ok(!isOwned(["docs"], "src/docs/a"));
});

test("quoted arguments arrive unchanged, also through a batch file", () => {
  const dir = mkdtempSync(join(tmpdir(), "agentdeck quote "));
  try {
    const script = join(dir, "print.cjs");
    writeFileSync(script, "console.log(JSON.stringify(process.argv.slice(2)))");
    const batch = join(dir, "shim.cmd");
    writeFileSync(batch, `@"${process.execPath}" "%~dp0print.cjs" %*\r\n`);
    const start = (program: string, args: string[]) => {
      const launch = buildLaunch(program, args, process.env.ComSpec!);
      return JSON.parse(String(execFileSync(launch.file, [launch.args], { windowsVerbatimArguments: true, argv0: quoteArgument(launch.file) } as object)));
    };
    const hostile = ["", "a b", "\"", "\\\"", "c:\\x y\\", "a\\\\\"b", "& calc", "%PATH%", "line\nbreak", "^&|<>", "ğüş", "--flag=\"x y\""];
    assert.deepEqual(start(process.execPath, [script, ...hostile]), hostile);
    const allowed = ["a b", "& calc", "^|<>()", "c:\\x y\\", "!x!", "ğ", ""];
    assert.deepEqual(start(batch, allowed), allowed);
    for (const bad of ["\"", "%PATH%", "a\nb"]) assert.throws(() => buildLaunch(batch, [bad], "cmd.exe"), code("BATCH_ARGUMENT"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a prompt never becomes an argument of a batch file", () => {
  const plan = { taskArgs: ["-p", "{prompt}"], promptMode: "argument" as const };
  assert.throws(() => applyPrompt(plan, "C:\\x\\tool.CMD", "hi", "f"), code("BATCH_PROMPT"));
  assert.deepEqual(applyPrompt(plan, "C:\\x\\tool.exe", "$& {prompt}", "f").args, ["-p", "$& {prompt}"]);
  assert.throws(() => applyPrompt(plan, "tool.exe", "x".repeat(30_000), "f"), code("PROMPT_TOO_LONG"));
  assert.deepEqual(applyPrompt({ taskArgs: ["exec", "-"], promptMode: "stdin" }, "tool.cmd", "hi", "f"), { args: ["exec", "-"], stdin: "hi", type: null });
});

test("approval is bound to program, arguments, prompt mode, variables and folder", () => {
  const base = { program: "C:\\a.exe", args: ["-p"], promptMode: "stdin" as const, envNames: ["A"], folder: "C:\\x" };
  const hash = approvalHash(base);
  assert.equal(approvalHash({ ...base, program: "c:\\A.exe" }), hash);
  for (const change of [{ program: "C:\\b.exe" }, { args: ["-p", "--yolo"] }, { args: [] }, { promptMode: "file" as const }, { envNames: ["B"] }, { folder: "C:\\y" }]) {
    assert.notEqual(approvalHash({ ...base, ...change }), hash);
  }
});

test("only base variables and named variables are passed on", () => {
  const env = buildEnvironment({ Path: "p", SECRET_KEY: "s", MY_KEY: "m" }, ["my_key"], { EXTRA: "e" });
  assert.deepEqual(env, { Path: "p", MY_KEY: "m", EXTRA: "e" });
});

test("default agents are valid and contain no permission bypass", () => {
  for (const item of DEFAULT_AGENTS) {
    assert.deepEqual(validateAgent(item), item);
    assert.doesNotMatch([...item.taskArgs, ...item.interactiveArgs].join(" "), /dangerous|bypass|yolo|yes-always|full-auto|skip|never/i);
  }
});

test("agent validation", () => {
  for (const bad of [agent("user"), agent("Üst"), agent("x", { command: " " }), agent("x", { envNames: ["A=B"] }), agent("x", { taskArgs: ["a\nb"] }), agent("x", { promptMode: "argument" }), agent("x", { promptMode: "file", taskArgs: ["{prompt}"] })]) {
    assert.throws(() => validateAgent(bad), code("BAD_AGENT"));
  }
});

test("programs are found on PATH but not in the current folder", () => {
  const dir = mkdtempSync(join(tmpdir(), "agentdeck-path-"));
  try {
    writeFileSync(join(dir, "tool.cmd"), "");
    writeFileSync(join(dir, "tool"), "");
    const env = { PATHEXT: ".EXE;.CMD", PATH: `.;relative;"${dir}"` };
    assert.equal(resolveProgram("tool", env)?.toLowerCase(), join(dir, "tool.cmd").toLowerCase());
    assert.equal(resolveProgram("tool", { ...env, PATH: ".;" }), null);
    assert.equal(resolveProgram(".\\tool.cmd", env), null);
    assert.equal(resolveProgram(join(dir, "tool.cmd"), {}), join(dir, "tool.cmd"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("dependency cycles are found", () => {
  const tasks = [task(1), task(2, { dependsOn: ["t1"] }), task(3, { dependsOn: ["t2"] })];
  assert.deepEqual(findCycle(tasks, "t1", ["t3"]), ["t1", "t3", "t2", "t1"]);
  assert.deepEqual(findCycle(tasks, "t1", ["t1"]), ["t1", "t1"]);
  assert.equal(findCycle(tasks, "t3", ["t1", "t2"]), null);
});

test("invalid transitions are rejected", () => {
  assertTransition("todo", "running");
  for (const [from, to] of [["todo", "done"], ["done", "running"], ["running", "done"], ["cancelled", "done"], ["failed", "running"]] as const) {
    assert.throws(() => assertTransition(from, to), code("BAD_TRANSITION"));
  }
});

test("a task waits for dependencies, paths, retry time, approval and free agents", () => {
  const one = task(1, { status: "running" });
  assert.deepEqual(decide(task(2, { dependsOn: ["t1"] }), context([one])), { wait: { kind: "dependency", tasks: [1] } });
  assert.deepEqual(decide(task(2, { paths: ["dir1/x"] }), context([one])), { wait: { kind: "conflict", tasks: [1] } });
  assert.deepEqual(decide(task(2, { paths: ["dir1/x"] }), context([{ ...one, status: "review" }])), { wait: { kind: "conflict", tasks: [1] } });
  assert.deepEqual(decide(task(2, { attempts: 2 }), context([one])), { wait: { kind: "attempts" } });
  const at = new Date(5000).toISOString();
  assert.deepEqual(decide(task(2, { retryAt: at }), context([one])), { wait: { kind: "retry", at } });
  assert.deepEqual(decide(task(2), context([one], { approved: () => false })), { wait: { kind: "approval", agentId: "a" } });
  assert.deepEqual(decide(task(2), context([one], { busyAgents: new Set(["a"]) })), { wait: { kind: "busy" } });
  assert.deepEqual(decide(task(2), context([one], { freeSlots: 0 })), { wait: { kind: "busy" } });
  assert.deepEqual(decide(task(2, { agentId: "zz" }), context([one])), { wait: { kind: "noAgent" } });
  assert.deepEqual(decide(task(2), context([one])), { start: "work", agentId: "a" });
  assert.equal(decide(one, context([one])), null);
});

test("an unassigned task goes to the least used free agent, never to its reviewer", () => {
  const tasks = [task(1, { agentId: "a", status: "done", attempts: 2 }), task(2, { agentId: null, reviewerId: "b" })];
  assert.deepEqual(decide(tasks[1]!, context(tasks)), { start: "work", agentId: "c" });
  assert.deepEqual(decide(tasks[1]!, context(tasks, { busyAgents: new Set(["c"]) })), { start: "work", agentId: "a" });
  assert.deepEqual(decide(tasks[1]!, context(tasks, { busyAgents: new Set(["a", "c"]) })), { wait: { kind: "busy" } });
});

test("a review starts with the reviewer and waits for the user without a verdict", () => {
  const item = task(1, { status: "review", reviewerId: "b" });
  assert.deepEqual(decide(item, context([item])), { start: "review", agentId: "b" });
  assert.deepEqual(decide(item, context([item], { undecided: new Set(["t1"]) })), { wait: { kind: "reviewer" } });
  assert.deepEqual(decide({ ...item, reviewerId: null }, context([item])), { wait: { kind: "reviewer" } });
});

test("retry delay doubles and is limited", () => {
  assert.deepEqual([retryDelay(10, 1), retryDelay(10, 3), retryDelay(10, 30)], [10_000, 40_000, 3_600_000]);
});

test("terminal codes are removed from text", () => {
  assert.equal(stripAnsi("\u001b]0;title\u0007\u001b[1;31mred\u001b[0m\u001b[3Cx\u001b(B\r\nnext"), "red   x\nnext");
  assert.equal(stripAnsi("10%\r50%\r100%\ndone"), "100%\ndone");
  assert.equal(sanitizeTyped("a\u001b[31m\u0003b\r\nc"), "a [31m b\nc");
});

test("git status output with renames, conflicts and Turkish names", () => {
  assert.deepEqual(parseStatus("R  yeni ad.txt\0eski.txt\0?? ğüş/ı.txt\0 M a\0D  b\0UU c\0A  d\0").map((file) => [file.state, file.path, file.oldPath, file.staged]), [
    ["renamed", "yeni ad.txt", "eski.txt", true], ["untracked", "ğüş/ı.txt", null, false], ["modified", "a", null, false],
    ["deleted", "b", null, true], ["conflicted", "c", null, true], ["added", "d", null, true],
  ]);
});

test("prompts contain rules, history, messages and the diff", () => {
  const input = {
    project: { id: "p", name: "P", folder: "C:\\p", createdAt: "" }, task: task(4, { prompt: "Build it", paths: ["src"] }), agentName: "A", agentId: "a",
    team: [{ id: "a", name: "A" }, { id: "b", name: "Bee" }],
    events: [{ id: 1, taskId: "t4", kind: "changesRequested" as const, actor: "b", note: "Fix the title", createdAt: "" }],
    messages: [{ id: 1, projectId: "p", from: "b", to: "a", taskId: null, body: "Hello", createdAt: "" }], moreMessages: 0,
  };
  const work = workPrompt(input);
  for (const part of ["Task #4", "Build it", "- src", "Fix the title", "From b: Hello", "deckmsg done", "b (Bee)"]) assert.ok(work.includes(part), part);
  assert.ok(reviewPrompt(input, "+line").includes("```diff\n+line"));
  assert.ok(reviewPrompt(input, null).includes("No Git diff"));
});

test("the report uses stored values and names unknown ones", () => {
  const session: Session = { id: "s", projectId: "p", taskId: "t1", agentId: "a", kind: "work", command: "", startedAt: "2026-01-01T10:00:00.000Z", endedAt: "2026-01-01T10:01:05.000Z", exitCode: 0, status: "exited", changedFiles: ["src/a|b.ts"], logBytes: 1 };
  const base = {
    project: { id: "p", name: "P|<b>", folder: "C:\\p", createdAt: "" }, tasks: [task(1, { status: "done" }), task(2), task(3, { status: "cancelled" })],
    sessions: [session, { ...session, id: "s2", endedAt: null, exitCode: null, status: "interrupted" as const, changedFiles: null }], events: [], agents: [agent("a", { name: "Ada" })], createdAt: "now",
  };
  const en = buildReport({ ...base, language: "en" });
  assert.match(en, /Progress: 1 of 2 tasks done/);
  assert.match(en, /\| Ada \| work \| #1 \| 1:05 \| 0 \| src\/a\\\|b\.ts \|/);
  assert.match(en, /not known \| not known \| not known/);
  assert.match(en, /P\\\|\\<b\\>/);
  assert.match(buildReport({ ...base, language: "tr" }), /Çalışma raporu/);
});
