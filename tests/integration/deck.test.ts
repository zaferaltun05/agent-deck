import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test, type TestContext } from "node:test";
import { stripAnsi } from "../../src/core/ansi.ts";
import { gitDiff, gitDiffOwned, gitStatus } from "../../src/server/git.ts";
import { approve, createFixture, fakeAgent, type Fixture, git, until } from "../helpers.ts";

async function setup(t: TestContext, options?: Parameters<typeof createFixture>[0]): Promise<Fixture> {
  const fixture = await createFixture(options);
  t.after(() => fixture.close());
  return fixture;
}
const code = (expected: string) => (error: any) => error.code === expected;
const logs = (f: Fixture, task: { id: string }) => f.deck.store.sessions().filter((session) => session.taskId === task.id).map((session) => stripAnsi(readFileSync(f.deck.store.logFile(session.id), "utf8"))).join("\n");

describe("deck", { concurrency: 4 }, () => {
  test("work, review, changes requested, second work, approval", async (t) => {
    const f = await setup(t);
    const task = f.add({ title: "Feature", prompt: "FAKE: write src/a.txt hello\nFAKE: strict", reviewerId: "bora", paths: ["src"] });
    f.deck.setQueue(f.project.id, true);
    await until(() => f.get(task).status === "done");
    assert.deepEqual(f.events(task), ["created", "started", "finished", "reviewStarted", "changesRequested", "started", "finished", "reviewStarted", "approved"]);
    assert.equal(readFileSync(join(f.project.folder, "src/a.txt"), "utf8"), "hello (fixed)\n");
    assert.match(f.deck.store.events(task.id).at(-1)!.note, /diff read/);
    const sessions = f.deck.store.sessions();
    assert.equal(sessions.length, 4);
    assert.deepEqual(sessions.at(-1)!.changedFiles, ["src/a.txt"]);
    assert.ok(sessions.every((session) => session.exitCode === 0 && session.logBytes > 0));
  });

  test("agents run at the same time and dependencies are respected", async (t) => {
    const f = await setup(t);
    const a = f.add({ title: "A", agentId: "ada", paths: ["a"], prompt: "FAKE: sleep 1500\nFAKE: write a/x 1" });
    const b = f.add({ title: "B", agentId: "bora", paths: ["b"], prompt: "FAKE: sleep 1500\nFAKE: write b/x 1" });
    const c = f.add({ title: "C", agentId: "cem", paths: ["c"], dependsOn: [a.id] });
    f.deck.setQueue(f.project.id, true);
    await until(() => f.get(a).status === "running" && f.get(b).status === "running");
    assert.equal(f.get(c).status, "todo");
    assert.deepEqual(f.deck.snapshot().tasks.find((task) => task.id === c.id)!.wait, { kind: "dependency", tasks: [1] });
    await until(() => f.get(a).status === "review" && f.get(b).status === "review");
    assert.equal(f.get(c).status, "todo", "review is not done");
    f.deck.approveTask(a.id);
    await until(() => f.get(c).status === "review");
    // Changes of the task that ran at the same time are not blamed on this one.
    assert.ok(!f.events(a).includes("outsidePaths") && !f.events(b).includes("outsidePaths"));
  });

  test("overlapping paths block the start and outside changes are reported", async (t) => {
    const f = await setup(t);
    const a = f.add({ title: "A", paths: ["src"], prompt: "FAKE: write src/x 1\nFAKE: write docs/y 1" });
    const b = f.add({ title: "B", agentId: "bora", paths: ["src/ui"] });
    f.deck.startTask(a.id);
    assert.throws(() => f.deck.startTask(b.id), code("TASK_WAITS"));
    await until(() => f.get(a).status === "review");
    const event = f.deck.store.events(a.id).find((item) => item.kind === "outsidePaths");
    assert.equal(event?.note, "docs/y");
    assert.throws(() => f.deck.startTask(b.id), code("TASK_WAITS"));
    f.deck.approveTask(a.id);
    f.deck.startTask(b.id);
    await until(() => f.get(b).status === "review");
  });

  test("a failing task stops after its attempt limit and can be handed over with its history", async (t) => {
    const f = await setup(t);
    const task = f.add({ title: "Fails", prompt: "FAKE: say about-to-fail\nFAKE: exit 3" });
    f.deck.setQueue(f.project.id, true);
    await until(() => f.get(task).status === "failed");
    assert.equal(f.get(task).attempts, 2);
    assert.equal(f.events(task).filter((kind) => kind === "started").length, 2);
    assert.match(f.deck.store.events(task.id).find((event) => event.kind === "failed")!.note, /exit code 3[\s\S]*about-to-fail/);
    f.deck.setQueue(f.project.id, false);
    f.deck.updateTask(task.id, { ...f.get(task), prompt: "Now it works" });
    f.deck.handOver(task.id, "bora", "Please continue");
    f.deck.startTask(task.id);
    await until(() => f.get(task).status === "review");
    assert.ok(f.events(task).includes("handover"));
    assert.equal(f.deck.store.sessions()[0]!.agentId, "bora");
  });

  test("an unassigned task is distributed", async (t) => {
    const f = await setup(t);
    const tasks = ["1", "2", "3"].map((name) => f.add({ title: name, agentId: null, paths: [name], prompt: "FAKE: sleep 500" }));
    f.deck.setQueue(f.project.id, true);
    await until(() => tasks.every((task) => f.get(task).status === "review"));
    assert.deepEqual(tasks.map((task) => f.get(task).agentId).sort(), ["ada", "bora", "cem"]);
  });

  test("an agent cannot review its own task", async (t) => {
    const f = await setup(t);
    assert.throws(() => f.add({ title: "x", reviewerId: "ada" }), code("SELF_REVIEW"));
    const task = f.add({ title: "x", reviewerId: "bora" });
    assert.throws(() => f.deck.handOver(task.id, "bora", ""), code("SELF_REVIEW"));
  });

  test("a reviewer without a verdict leaves the decision to the user", async (t) => {
    const f = await setup(t);
    const task = f.add({ title: "x", reviewerId: "bora", prompt: "FAKE: silent-review" });
    f.deck.setQueue(f.project.id, true);
    await until(() => f.events(task).includes("noVerdict"));
    await new Promise((resolve) => setTimeout(resolve, 1300));
    assert.equal(f.events(task).filter((kind) => kind === "reviewStarted").length, 1);
    f.deck.requestChanges(task.id, "Do more");
    await until(() => f.events(task).filter((kind) => kind === "finished").length === 2);
  });

  test("cycles are refused on save", async (t) => {
    const f = await setup(t);
    const a = f.add({ title: "a" });
    const b = f.add({ title: "b", dependsOn: [a.id] });
    assert.throws(() => f.deck.updateTask(a.id, { ...a, dependsOn: [b.id] }), code("DEPENDENCY_CYCLE"));
    assert.throws(() => f.deck.deleteTask(a.id), code("TASK_NEEDED"));
  });

  test("agents exchange messages while they run", async (t) => {
    const f = await setup(t);
    const waits = f.add({ title: "waits", agentId: "ada", paths: ["a"], prompt: "FAKE: wait 10" });
    const sends = f.add({ title: "sends", agentId: "bora", paths: ["b"], prompt: "FAKE: sleep 700\nFAKE: send ada API is ready ğ\nFAKE: send user Hello user" });
    f.deck.startTask(waits.id);
    f.deck.startTask(sends.id);
    await until(() => f.get(waits).status === "review" && f.get(sends).status === "review");
    assert.match(logs(f, waits), /bora -> ada: API is ready ğ/);
    assert.deepEqual(f.deck.store.messages().map((message) => [message.from, message.to, message.body]), [["bora", "ada", "API is ready ğ"], ["bora", "user", "Hello user"]]);
    // A message to an idle agent arrives with its next task, once.
    f.deck.sendMessage({ projectId: f.project.id, from: "user", to: "cem", body: "Use tabs" });
    const next = f.add({ title: "next", agentId: "cem", paths: ["c"] });
    f.deck.startTask(next.id);
    await until(() => f.get(next).status === "review");
    assert.match(logs(f, next), /From user: Use tabs/);
    assert.equal(f.deck.store.takeUnread(f.project.id, "cem").length, 0);
  });

  test("messages stay unread when a run cannot start, and arrive with the next one", async (t) => {
    const f = await setup(t);
    const read = (id: string) => f.deck.store.takeUnread(f.project.id, id).map((message) => message.body);
    f.deck.saveAgent(fakeAgent("ada", { promptMode: "argument", taskArgs: [...fakeAgent("ada").taskArgs, "--prompt", "{prompt}"] }));
    approve(f.deck, f.project, "ada");
    f.deck.sendMessage({ projectId: f.project.id, from: "user", to: "ada", body: "Önce testleri çalıştır" });
    f.deck.sendMessage({ projectId: f.project.id, from: "bora", to: "all", body: "API is ready" });
    // The prompt does not fit on a command line: the program is never called.
    const task = f.add({ title: "long", paths: ["a"], prompt: "x".repeat(33_000), maxAttempts: 1 });
    f.deck.startTask(task.id);
    await until(() => f.get(task).status === "failed");
    assert.match(logs(f, task), /PROMPT_TOO_LONG/);
    f.deck.updateTask(task.id, { ...f.get(task), prompt: "Short now" });
    f.deck.reopenTask(task.id);
    f.deck.startTask(task.id);
    await until(() => f.get(task).status === "review");
    assert.match(logs(f, task), /From user: Önce testleri çalıştır[\s\S]*From bora: API is ready/);
    assert.deepEqual(read("ada"), [], "delivered once");
    assert.deepEqual(read("cem"), ["API is ready"], "other agents have their own mark");
  });

  test("many messages do not keep a task from starting; those without room stay unread", async (t) => {
    const f = await setup(t);
    f.deck.saveAgent(fakeAgent("ada", { promptMode: "argument", taskArgs: [...fakeAgent("ada").taskArgs, "--prompt", "{prompt}"] }));
    approve(f.deck, f.project, "ada");
    // Each quote takes two characters on the command line.
    for (const id of ["ada", "cem"]) for (let i = 1; i <= 30; i++) f.deck.sendMessage({ projectId: f.project.id, from: "user", to: id, body: `<${i}>${'"'.repeat(1900)}` });
    const tasks = [f.add({ title: "argument", paths: ["a"], maxAttempts: 1 }), f.add({ title: "stdin", agentId: "cem", paths: ["b"], maxAttempts: 1 })];
    for (const task of tasks) f.deck.startTask(task.id);
    await until(() => tasks.every((task) => ["review", "failed"].includes(f.get(task).status)));
    for (const [task, id] of [[tasks[0]!, "ada"], [tasks[1]!, "cem"]] as const) {
      assert.equal(f.get(task).status, "review");
      const shown = [...logs(f, task).matchAll(/From user: <(\d+)>/g)].map((match) => Number(match[1]));
      const left = f.deck.store.takeUnread(f.project.id, id).map((message) => Number(/<(\d+)>/.exec(message.body)![1]));
      assert.ok(shown.length >= 5 && left.length > 0, `${id}: ${shown.length} shown`);
      assert.deepEqual([...shown, ...left], Array.from({ length: 30 }, (_, i) => i + 1), "every message once, the oldest first");
      assert.match(logs(f, task), new RegExp(`${left.length} more: run .deckmsg inbox.`));
    }
  });

  test("messages stay unread when the program disappears before the start", async (t) => {
    const f = await setup(t);
    const program = join(f.dir, "agent.exe");
    copyFileSync(process.execPath, program);
    f.deck.saveAgent(fakeAgent("ada", { command: program }));
    approve(f.deck, f.project, "ada");
    f.deck.sendMessage({ projectId: f.project.id, from: "user", to: "ada", body: "Use tabs" });
    const task = f.add({ title: "gone", maxAttempts: 1 });
    f.deck.startTask(task.id);
    rmSync(program);
    await until(() => f.get(task).status === "failed");
    assert.match(logs(f, task), /ENOENT/);
    assert.deepEqual(f.deck.store.takeUnread(f.project.id, "ada").map((message) => message.body), ["Use tabs"]);
  });

  test("file and argument prompts, and variables that are not passed on", async (t) => {
    const f = await setup(t);
    process.env.AGENTDECK_TEST_SECRET = "hidden-value";
    f.deck.saveAgent(fakeAgent("ada", { promptMode: "file", taskArgs: [...fakeAgent("ada").taskArgs, "--file", "{promptFile}"] }));
    f.deck.saveAgent(fakeAgent("bora", { promptMode: "argument", taskArgs: [...fakeAgent("bora").taskArgs, "--prompt", "{prompt}"], envNames: ["AGENTDECK_TEST_SECRET"] }));
    const a = f.add({ title: "file", paths: ["a"], prompt: "FAKE: env AGENTDECK_TEST_SECRET" });
    const b = f.add({ title: "argument", agentId: "bora", paths: ["b"], prompt: "\"quoted\" %PATH%\nFAKE: env AGENTDECK_TEST_SECRET" });
    assert.throws(() => f.deck.startTask(a.id), code("TASK_WAITS"), "changed command needs a new approval");
    for (const id of ["ada", "bora"]) approve(f.deck, f.project, id);
    f.deck.startTask(a.id);
    f.deck.startTask(b.id);
    await until(() => f.get(a).status === "review" && f.get(b).status === "review");
    assert.match(logs(f, a), /AGENTDECK_TEST_SECRET=\(not set\)/);
    assert.match(logs(f, b), /AGENTDECK_TEST_SECRET=hidden-value/);
  });

  test("terminals need approval, count as sessions and can be stopped", async (t) => {
    const f = await setup(t);
    assert.throws(() => f.deck.openTerminal(f.project.id, "ada"), code("APPROVAL_NEEDED"));
    assert.throws(() => f.deck.approveCommand("ada", f.project.id, "terminal", "0".repeat(64)), code("COMMAND_CHANGED"));
    approve(f.deck, f.project, "ada", "terminal");
    f.deck.saveSettings({ maxSessions: 1 });
    const session = f.deck.openTerminal(f.project.id, "ada");
    assert.throws(() => f.deck.openTerminal(f.project.id, "ada"), code("SESSION_LIMIT"));
    await until(() => f.deck.sessions.recent(session.id).includes(">"));
    f.deck.sessions.write(session.id, "process.cwd()\r");
    await until(() => stripAnsi(f.deck.sessions.recent(session.id)).includes("project"));
    f.deck.sendMessage({ projectId: f.project.id, from: "user", to: "ada", body: "1234 + 1", typeInto: true });
    await until(() => stripAnsi(f.deck.sessions.recent(session.id)).includes("1235"));
    await f.deck.stopSession(session.id);
    await until(() => f.deck.store.session(session.id)!.status === "stopped");
  });

  test("stopping a task marks it failed without a retry", async (t) => {
    const f = await setup(t);
    const task = f.add({ title: "x", prompt: "FAKE: sleep 60000" });
    f.deck.setQueue(f.project.id, true);
    const session = await until(() => f.deck.snapshot().tasks[0]!.sessionId);
    await f.deck.stopSession(session);
    await until(() => f.get(task).status === "failed");
    assert.deepEqual(f.events(task), ["created", "started", "stopped"]);
  });

  test("closing during a run keeps the task, and history is searchable after a restart", async (t) => {
    const f = await setup(t);
    const done = f.add({ title: "done", paths: ["a"], prompt: "FAKE: say iğne-in-haystack" });
    f.deck.startTask(done.id);
    await until(() => f.get(done).status === "review");
    const open = f.add({ title: "open", agentId: "bora", paths: ["b"], prompt: "FAKE: sleep 60000" });
    const session = f.deck.startTask(open.id);
    await until(() => f.deck.sessions.pid(session.id));
    await f.deck.close();
    await f.web.close();
    await f.reopen();
    assert.equal(f.get(open).status, "todo");
    assert.equal(f.get(open).attempts, 0);
    assert.equal(f.events(open).at(-1), "interrupted");
    assert.deepEqual(f.deck.snapshot().running, []);
    const found = await f.deck.searchLogs(f.project.id, "İĞNE-in".replace("İ", "i"));
    assert.equal(found.length, 1);
    assert.match(found[0]!.text, /iğne-in-haystack/);
  });

  test("a crash is recovered: open sessions become interrupted", async (t) => {
    const f = await setup(t);
    const task = f.add({ title: "x" });
    f.deck.store.saveTask({ ...task, status: "running", attempts: 1 });
    f.deck.store.addSession({ id: "crashed", projectId: f.project.id, taskId: task.id, agentId: "ada", kind: "work", command: "x", startedAt: new Date().toISOString(), endedAt: null, exitCode: null, status: "running", changedFiles: null, logBytes: 0 });
    await f.deck.close();
    await f.web.close();
    await f.reopen();
    assert.equal(f.get(task).status, "todo");
    assert.equal(f.deck.store.session("crashed")!.status, "interrupted");
    assert.equal(f.deck.store.session("crashed")!.endedAt, null);
  });

  test("a project without Git works; changed files are not known", async (t) => {
    const f = await setup(t, { git: false });
    const task = f.add({ title: "x", prompt: "FAKE: write a 1", reviewerId: "bora" });
    f.deck.setQueue(f.project.id, true);
    await until(() => f.get(task).status === "done");
    assert.ok(f.deck.store.sessions().every((session) => session.changedFiles === null));
    assert.deepEqual((await gitStatus(f.project.folder)).reason, "notRepository");
    assert.match(f.deck.report(f.project.id), /not known/);
  });

  test("Git status and diffs match the repository and ignore hostile settings", async (t) => {
    const f = await setup(t);
    const folder = f.project.folder;
    mkdirSync(join(folder, "klasör"));
    writeFileSync(join(folder, "klasör/değişen.txt"), "eski\n");
    writeFileSync(join(folder, "delete.txt"), "bye\n");
    writeFileSync(join(folder, "move.txt"), "a long enough line to be found as renamed\n");
    git(folder, "add", ".");
    git(folder, "commit", "-q", "-m", "Files ğ");
    writeFileSync(join(folder, "klasör/değişen.txt"), "yeni\n");
    git(folder, "rm", "-q", "delete.txt");
    git(folder, "mv", "move.txt", "moved.txt");
    writeFileSync(join(folder, "new [1].txt"), "fresh\n");
    git(folder, "config", "core.fsmonitor", "echo pwned > hacked.txt");
    git(folder, "config", "diff.external", "echo pwned > hacked.txt");
    const status = await gitStatus(folder);
    assert.deepEqual(status.files!.map((file) => [file.state, file.path]).sort(), [["deleted", "delete.txt"], ["modified", "klasör/değişen.txt"], ["renamed", "moved.txt"], ["untracked", "new [1].txt"]]);
    assert.equal(status.branch, "main");
    assert.equal(status.commits![0]!.subject, "Files ğ");
    assert.match(await gitDiff(folder, "klasör/değişen.txt"), /-eski\n\+yeni/);
    assert.match(await gitDiff(folder, "new [1].txt"), /\+fresh/);
    assert.match(await gitDiff(folder, "delete.txt"), /-bye/);
    assert.match(await gitDiff(folder, "moved.txt"), /rename from move\.txt/);
    assert.equal(await gitDiff(folder, "../outside"), "");
    const owned = await gitDiffOwned(folder, ["klasör"]);
    assert.ok(owned!.includes("+yeni") && !owned!.includes("fresh"));
    assert.ok(!(await gitStatus(folder)).files!.some((file) => file.path === "hacked.txt"));
  });
});
