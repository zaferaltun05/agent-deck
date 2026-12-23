import { randomBytes, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { basename, delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { sanitizeTyped, stripAnsi } from "../core/ansi.ts";
import { assertTransition, type BoardContext, decide, findCycle, retryDelay } from "../core/board.ts";
import { applyPrompt, approvalHash, buildEnvironment, buildLaunch, displayCommand, promptFits, validateAgent } from "../core/command.ts";
import { DeckError } from "../core/errors.ts";
import { isOwned, normalizeOwnedPaths } from "../core/paths.ts";
import { messagesForPrompt, reviewPrompt, workPrompt } from "../core/prompt.ts";
import { buildReport } from "../core/report.ts";
import type {
  Agent, AgentState, CommandPreview, Message, Project, Session, SessionKind, Settings, Snapshot, Task, TaskStatus, TaskView,
} from "../shared/types.ts";
import { DEFAULT_AGENTS, resolveProgram } from "./agents.ts";
import { captureState, changedBetween, type FolderState, gitDiffOwned } from "./git.ts";
import { type SessionEnd, SessionManager } from "./sessions.ts";
import { Store } from "./store.ts";

const MAX_TEXT = 100_000;
const MAX_MESSAGE = 20_000;
const MAX_SESSION_MESSAGES = 200;

interface Run {
  session: Session;
  token: string;
  /** Interactive runs do not end by themselves; `deckmsg done` ends them. */
  interactive: boolean;
  before: FolderState | null;
  /** Paths of other tasks that ran at the same time. */
  neighbours: Map<string, string[]>;
  finished: boolean;
  /** Stop was requested, possibly before the program started. */
  stopped: boolean;
  summary: string;
  verdict: { approved: boolean; note: string } | null;
  sent: number;
}

export interface TaskInput {
  title: string;
  prompt: string;
  agentId: string | null;
  reviewerId: string | null;
  paths: string[];
  dependsOn: string[];
  maxAttempts: number;
}

export interface DeckOptions {
  dataDir: string;
  guardFile: string | null;
  /** Folder with the deckmsg tool. */
  binDir: string;
  version: string;
}

/** The application: projects, agents, tasks, queue, sessions and messages. */
export class Deck extends EventEmitter<{ changed: []; message: [Message] }> {
  readonly store: Store;
  readonly sessions: SessionManager;
  /** Address of the local server, given to agents for the deckmsg tool. */
  url = "";
  private readonly options: DeckOptions;
  private readonly runs = new Map<string, Run>();
  private readonly queues = new Set<string>();
  private readonly programs = new Map<string, { path: string | null; at: number }>();
  private readonly timer: NodeJS.Timeout;
  private closing = false;
  private readonly settling = new Set<Promise<void>>();

  constructor(options: DeckOptions) {
    super();
    this.setMaxListeners(100);
    this.options = options;
    this.store = new Store(options.dataDir);
    if (this.store.agents().length === 0) for (const agent of DEFAULT_AGENTS) this.store.saveAgent(agent);
    this.recover();
    this.sessions = new SessionManager(options.guardFile);
    this.sessions.on("end", (end) => {
      const settled = this.settle(end).catch((error) => console.error("Session end:", error));
      this.settling.add(settled);
      void settled.finally(() => this.settling.delete(settled));
    });
    this.timer = setInterval(() => this.queues.size > 0 && this.tick(), 1000);
    this.timer.unref();
  }

  /** After a crash: open sessions are marked, their tasks wait again. The queue stays off. */
  private recover(): void {
    for (const session of this.store.interruptSessions()) {
      const task = session.taskId === null ? undefined : this.store.task(session.taskId);
      if (task?.status !== "running" && task?.status !== "review") continue;
      this.store.addEvent(task.id, "interrupted", session.agentId);
      if (task.status === "running") this.store.saveTask({ ...task, status: "todo", attempts: Math.max(task.attempts - 1, 0) });
    }
  }

  async close(): Promise<void> {
    if (this.closing) return;
    this.closing = true;
    clearInterval(this.timer);
    this.queues.clear();
    await this.sessions.stopAll();
    await Promise.all(this.settling);
    this.sessions.dispose();
    this.store.close();
  }

  /** True while a session or a queue runs. */
  get busy(): boolean {
    return this.runs.size > 0 || this.queues.size > 0;
  }

  private changed(): void {
    this.emit("changed");
  }

  // Lookups

  private project(id: string): Project {
    return this.store.project(id) ?? fail("NOT_FOUND", "project", 404);
  }
  private task(id: string): Task {
    return this.store.task(id) ?? fail("NOT_FOUND", "task", 404);
  }
  private agent(id: string): Agent {
    return this.store.agent(id) ?? fail("NOT_FOUND", `agent ${id}`, 404);
  }
  private resolve(command: string): string | null {
    const cached = this.programs.get(command);
    if (cached && Date.now() - cached.at < 5000) return cached.path;
    const path = resolveProgram(command);
    this.programs.set(command, { path, at: Date.now() });
    return path;
  }
  private activeRun(taskId: string): Run | undefined {
    return [...this.runs.values()].find((run) => run.session.taskId === taskId);
  }

  snapshot(): Snapshot {
    const contexts = new Map(this.store.projects().map((project) => [project.id, this.context(project)]));
    const tasks = [...contexts.values()].flatMap((context) => context.tasks.map((task): TaskView => {
      const run = this.activeRun(task.id);
      const decision = run ? null : decide(task, context);
      return { ...task, sessionId: run?.session.id ?? null, wait: decision && "wait" in decision ? decision.wait : null };
    }));
    return {
      version: this.options.version,
      settings: this.store.settings(),
      projects: this.store.projects(),
      agents: this.store.agents().map((agent): AgentState => ({ ...agent, resolved: this.resolve(agent.command) })),
      tasks,
      sessions: this.store.sessions(undefined, 500),
      messages: this.store.messages(),
      events: this.store.events(),
      running: [...this.queues],
    };
  }

  // Projects

  saveProject(input: { id?: string; name: string; folder: string }): Project {
    const name = requireText(input.name, "name", 80);
    const folder = requireFolder(input.folder);
    const existing = input.id === undefined ? undefined : this.project(input.id);
    if (this.store.projects().some((other) => other.id !== input.id && other.folder.toLowerCase() === folder.toLowerCase())) throw new DeckError("FOLDER_USED", folder, 409);
    if (existing && existing.folder !== folder && this.projectRuns(existing.id).length > 0) throw new DeckError("PROJECT_BUSY", undefined, 409);
    const project: Project = { id: existing?.id ?? randomUUID(), name, folder, createdAt: existing?.createdAt ?? now() };
    this.store.saveProject(project);
    this.changed();
    return project;
  }

  /** Removes the project from AgentDeck. Files in the project folder are never touched. */
  deleteProject(id: string): void {
    this.project(id);
    if (this.projectRuns(id).length > 0) throw new DeckError("PROJECT_BUSY", undefined, 409);
    this.queues.delete(id);
    this.store.deleteProject(id);
    this.changed();
  }

  private projectRuns(id: string): Run[] {
    return [...this.runs.values()].filter((run) => run.session.projectId === id);
  }

  // Agents and approvals

  saveAgent(input: Agent): Agent {
    const agent = validateAgent(input);
    this.store.saveAgent(agent);
    this.programs.clear();
    this.changed();
    return agent;
  }

  deleteAgent(id: string): void {
    this.agent(id);
    if ([...this.runs.values()].some((run) => run.session.agentId === id)) throw new DeckError("AGENT_BUSY", undefined, 409);
    const used = this.store.tasks().filter((task) => (task.agentId === id || task.reviewerId === id) && task.status !== "done" && task.status !== "cancelled");
    if (used.length > 0) throw new DeckError("AGENT_USED", used.map((task) => `#${task.number}`).join(", "), 409);
    this.store.deleteAgent(id);
    this.changed();
  }

  /** The exact command that would run, and whether the user has approved it for this folder. */
  preview(agentId: string, projectId: string, kind: "terminal" | "task"): CommandPreview {
    const agent = this.agent(agentId);
    const { folder } = this.project(projectId);
    const program = this.resolve(agent.command) ?? fail("PROGRAM_NOT_FOUND", agent.command);
    const args = kind === "terminal" ? agent.interactiveArgs : agent.taskArgs;
    const hash = approvalHash({ program, args, promptMode: kind === "terminal" ? null : agent.promptMode, envNames: agent.envNames, folder });
    return { agentId, folder, program, display: displayCommand(program, args), hash, approved: this.store.isApproved(hash) };
  }

  approveCommand(agentId: string, projectId: string, kind: "terminal" | "task", hash: string): void {
    const preview = this.preview(agentId, projectId, kind);
    // The command was changed after the user saw it.
    if (preview.hash !== hash) throw new DeckError("COMMAND_CHANGED", undefined, 409);
    this.store.approve(hash, preview.display, preview.folder);
    this.changed();
    this.tick();
  }

  revokeApproval(hash: string): void {
    this.store.revoke(hash);
    this.changed();
  }

  // Settings

  saveSettings(input: Partial<Settings>): Settings {
    const next = { ...this.store.settings(), ...input };
    const inRange = (value: unknown, min: number, max: number) => Number.isInteger(value) && (value as number) >= min && (value as number) <= max;
    const valid = ["en", "tr"].includes(next.language) && ["dark", "light"].includes(next.theme) && typeof next.guideSeen === "boolean"
      && inRange(next.maxSessions, 1, 16) && inRange(next.retryDelaySeconds, 0, 3600) && inRange(next.logLimitMb, 1, 200);
    if (!valid) throw new DeckError("BAD_SETTINGS");
    const { language, theme, maxSessions, retryDelaySeconds, logLimitMb, guideSeen } = next;
    const settings = { language, theme, maxSessions, retryDelaySeconds, logLimitMb, guideSeen };
    this.store.saveSettings(settings);
    this.changed();
    return settings;
  }

  // Tasks

  private checkTask(projectId: string, id: string, input: TaskInput): TaskInput {
    const tasks = this.store.tasks(projectId);
    for (const agentId of [input.agentId, input.reviewerId]) if (agentId !== null) this.agent(agentId);
    if (input.agentId !== null && input.agentId === input.reviewerId) throw new DeckError("SELF_REVIEW");
    const dependsOn = [...new Set(input.dependsOn)];
    if (dependsOn.some((other) => !tasks.some((task) => task.id === other))) throw new DeckError("BAD_DEPENDENCY");
    const cycle = findCycle(tasks, id, dependsOn);
    if (cycle) throw new DeckError("DEPENDENCY_CYCLE", cycle.map((step) => `#${tasks.find((task) => task.id === step)?.number ?? "?"}`).join(" → "));
    if (!Number.isInteger(input.maxAttempts) || input.maxAttempts < 1 || input.maxAttempts > 20) throw new DeckError("BAD_TASK", "maxAttempts");
    return {
      title: requireText(input.title, "title", 200), prompt: requireText(input.prompt, "prompt", MAX_TEXT),
      agentId: input.agentId, reviewerId: input.reviewerId, paths: normalizeOwnedPaths(input.paths), dependsOn, maxAttempts: input.maxAttempts,
    };
  }

  createTask(projectId: string, input: TaskInput): Task {
    this.project(projectId);
    const id = randomUUID();
    const at = now();
    const task: Task = {
      ...this.checkTask(projectId, id, input), id, projectId, number: this.store.nextTaskNumber(projectId),
      status: "todo", attempts: 0, summary: "", retryAt: null, createdAt: at, updatedAt: at,
    };
    this.store.saveTask(task);
    this.store.addEvent(id, "created", "user");
    this.changed();
    this.tick();
    return task;
  }

  updateTask(id: string, input: TaskInput): Task {
    const task = this.idleTask(id);
    const checked = this.checkTask(task.projectId, id, input);
    this.store.saveTask({ ...task, ...checked, updatedAt: now() });
    this.changed();
    this.tick();
    return this.task(id);
  }

  deleteTask(id: string): void {
    const task = this.idleTask(id);
    const dependents = this.store.tasks(task.projectId).filter((other) => other.dependsOn.includes(id));
    if (dependents.length > 0) throw new DeckError("TASK_NEEDED", dependents.map((other) => `#${other.number}`).join(", "), 409);
    this.store.deleteTask(id);
    this.changed();
  }

  private idleTask(id: string): Task {
    const task = this.task(id);
    if (this.activeRun(id)) throw new DeckError("TASK_RUNNING", `#${task.number}`, 409);
    return task;
  }

  private move(task: Task, status: TaskStatus, changes: Partial<Task> = {}): Task {
    if (task.status !== status) assertTransition(task.status, status);
    const next = { ...task, ...changes, status, updatedAt: now() };
    this.store.saveTask(next);
    return next;
  }

  /** Starts a task, or its review, now. The queue does not have to run. */
  startTask(id: string): Session {
    const task = this.idleTask(id);
    const context = this.context(this.project(task.projectId));
    const decision = decide({ ...task, retryAt: null }, { ...context, undecided: new Set() });
    if (decision === null) throw new DeckError("BAD_TRANSITION", task.status, 409);
    if ("wait" in decision) throw new DeckError("TASK_WAITS", decision.wait, 409);
    return this.launchTask(task, decision.start, decision.agentId);
  }

  cancelTask(id: string): void {
    this.move(this.idleTask(id), "cancelled");
    this.store.addEvent(id, "cancelled", "user");
    this.changed();
    this.tick();
  }

  reopenTask(id: string): void {
    this.move(this.idleTask(id), "todo", { attempts: 0, retryAt: null });
    this.store.addEvent(id, "reopened", "user");
    this.changed();
    this.tick();
  }

  approveTask(id: string, note = ""): void {
    this.move(this.idleTask(id), "done");
    this.store.addEvent(id, "approved", "user", note.slice(0, MAX_MESSAGE));
    this.changed();
    this.tick();
  }

  requestChanges(id: string, note: string): void {
    const text = requireText(note, "note", MAX_MESSAGE);
    this.move(this.idleTask(id), "changes");
    this.store.addEvent(id, "changesRequested", "user", text);
    this.changed();
    this.tick();
  }

  handOver(id: string, agentId: string, note: string): void {
    const task = this.idleTask(id);
    const agent = this.agent(agentId);
    if (task.reviewerId === agentId) throw new DeckError("SELF_REVIEW");
    if (task.status === "done" || task.status === "cancelled") throw new DeckError("BAD_TRANSITION", task.status, 409);
    this.move(task, "todo", { agentId, attempts: 0, retryAt: null });
    const from = task.agentId === null ? "-" : task.agentId;
    this.store.addEvent(id, "handover", "user", `${from} → ${agent.id}${note.trim() ? `: ${note.trim().slice(0, MAX_MESSAGE)}` : ""}`);
    this.changed();
    this.tick();
  }

  // Queue

  setQueue(projectId: string, on: boolean): void {
    this.project(projectId);
    if (on) this.queues.add(projectId);
    else this.queues.delete(projectId);
    this.changed();
    this.tick();
  }

  private context(project: Project): BoardContext {
    const tasks = this.store.tasks(project.id);
    return {
      tasks,
      agents: this.store.agents().filter((agent) => this.resolve(agent.command) !== null),
      busyAgents: new Set([...this.runs.values()].filter((run) => run.session.kind !== "terminal").map((run) => run.session.agentId)),
      freeSlots: this.store.settings().maxSessions - this.runs.size,
      undecided: this.store.undecidedTasks(),
      now: Date.now(),
      approved: (agentId) => this.preview(agentId, project.id, "task").approved,
    };
  }

  /** Starts every task that can start in projects whose queue runs. */
  tick(): void {
    if (this.closing) return;
    for (const projectId of this.queues) {
      const project = this.store.project(projectId);
      if (!project) continue;
      let context = this.context(project);
      for (const { id } of context.tasks) {
        if (this.activeRun(id)) continue;
        const task = this.task(id);
        const decision = decide(task, context);
        if (!decision || "wait" in decision) continue;
        try {
          this.launchTask(task, decision.start, decision.agentId);
        } catch (error) {
          console.error(`Task #${task.number}:`, (error as Error).message);
        }
        context = this.context(project);
      }
    }
  }

  // Sessions

  openTerminal(projectId: string, agentId: string): Session {
    const project = this.project(projectId);
    const agent = this.agent(agentId);
    const run = this.newRun(project, agent, "terminal", null);
    try {
      this.spawn(run, project, agent, null);
    } catch (error) {
      this.runs.delete(run.session.id);
      this.store.deleteSession(run.session.id);
      this.changed();
      throw error;
    }
    return run.session;
  }

  private newRun(project: Project, agent: Agent, kind: SessionKind, taskId: string | null): Run {
    if (this.closing) throw new DeckError("CLOSING", undefined, 409);
    requireFolder(project.folder);
    if (this.runs.size >= this.store.settings().maxSessions) throw new DeckError("SESSION_LIMIT", this.store.settings().maxSessions, 409);
    const preview = this.preview(agent.id, project.id, kind === "terminal" ? "terminal" : "task");
    if (!preview.approved) throw new DeckError("APPROVAL_NEEDED", agent.id, 409);
    const run: Run = {
      session: {
        id: randomUUID(), projectId: project.id, taskId, agentId: agent.id, kind, command: preview.display,
        startedAt: now(), endedAt: null, exitCode: null, status: "running", changedFiles: null, logBytes: 0,
      },
      token: randomBytes(24).toString("base64url"),
      interactive: kind === "terminal" || agent.promptMode === "type",
      before: null, neighbours: new Map(), finished: false, stopped: false, summary: "", verdict: null, sent: 0,
    };
    this.store.addSession(run.session);
    this.runs.set(run.session.id, run);
    return run;
  }

  private spawn(run: Run, project: Project, agent: Agent, prompt: string | null): void {
    const program = this.resolve(agent.command) ?? fail("PROGRAM_NOT_FOUND", agent.command);
    const promptFile = join(this.store.promptDir, `${run.session.id}.md`);
    let plan = { args: agent.interactiveArgs, stdin: null as string | null, type: null as string | null };
    if (prompt !== null) {
      plan = applyPrompt(agent, program, prompt, promptFile);
      if (plan.type !== null) plan.type = `Read the task in the file "${promptFile}" and carry it out.`;
      if (agent.promptMode === "file" || agent.promptMode === "type") writeFileSync(promptFile, prompt);
    }
    const env = buildEnvironment(process.env, agent.envNames, {
      AGENTDECK_URL: this.url, AGENTDECK_SESSION: run.token, AGENTDECK_NODE: process.execPath,
    });
    const pathName = Object.keys(env).find((name) => name.toUpperCase() === "PATH") ?? "PATH";
    env[pathName] = this.options.binDir + delimiter + (env[pathName] ?? "");
    this.sessions.start({
      id: run.session.id, launch: buildLaunch(program, plan.args, process.env.ComSpec ?? "C:\\Windows\\System32\\cmd.exe"),
      cwd: project.folder, env, stdin: plan.stdin, typed: plan.type,
      logFile: this.store.logFile(run.session.id), logLimit: this.store.settings().logLimitMb * 1024 * 1024,
    });
    this.changed();
  }

  private launchTask(task: Task, start: "work" | "review", agentId: string): Session {
    const project = this.project(task.projectId);
    const agent = this.agent(agentId);
    // From here to the first await everything is synchronous, so two starts cannot overlap.
    const run = this.newRun(project, agent, start, task.id);
    const current = start === "work"
      ? this.move(task, "running", { agentId, attempts: task.attempts + 1, retryAt: null, summary: "" })
      : task;
    this.store.addEvent(task.id, start === "work" ? "started" : "reviewStarted", agentId);
    for (const other of this.projectRuns(project.id)) {
      const otherTask = other.session.taskId === null || other === run ? undefined : this.store.task(other.session.taskId);
      if (!otherTask || otherTask.id === task.id) continue;
      run.neighbours.set(otherTask.id, otherTask.paths);
      other.neighbours.set(task.id, task.paths);
    }
    this.changed();
    const launched = this.prepareAndSpawn(run, project, agent, current).catch((error: Error) => {
      // The program never started: treat it like a run that failed at once.
      writeFileSync(this.store.logFile(run.session.id), `${error.message}\r\n`);
      return this.settle({ id: run.session.id, exitCode: null, status: run.stopped ? "stopped" : "exited", logBytes: error.message.length + 2 });
    });
    this.settling.add(launched);
    void launched.finally(() => this.settling.delete(launched));
    return run.session;
  }

  private async prepareAndSpawn(run: Run, project: Project, agent: Agent, task: Task): Promise<void> {
    const [before, diff] = await Promise.all([
      captureState(project.folder),
      run.session.kind === "review" ? gitDiffOwned(project.folder, task.paths) : null,
    ]);
    run.before = before;
    if (this.closing || run.stopped) throw new DeckError("STOPPED");
    const unread = this.store.unread(project.id, agent.id);
    let messages = messagesForPrompt(unread);
    const input = {
      project, task, agentName: agent.name, agentId: agent.id, team: this.store.agents().filter((other) => other.enabled || other.id === agent.id),
      events: this.store.events(task.id),
    };
    const build = () => {
      const full = { ...input, messages, moreMessages: unread.length - messages.length };
      return run.session.kind === "review" ? reviewPrompt(full, diff) : workPrompt(full);
    };
    let prompt = build();
    // Messages must never keep a task from starting.
    while (messages.length > 0 && !promptFits(agent, prompt)) {
      messages = messages.slice(0, -1);
      prompt = build();
    }
    this.spawn(run, project, agent, prompt);
    // A program that did not start has not seen the messages; they belong in the next prompt.
    if (this.sessions.pid(run.session.id)) this.store.markRead(messages, agent.id);
  }

  /** Records the result of an ended session and moves its task on. */
  private async settle(end: SessionEnd): Promise<void> {
    const run = this.runs.get(end.id);
    if (!run) return;
    try {
      await this.record(run, end);
    } finally {
      this.runs.delete(end.id);
      this.changed();
      this.tick();
    }
  }

  private async record(run: Run, end: SessionEnd): Promise<void> {
    const { session } = run;
    this.store.endSession(session.id, end.status, end.exitCode, end.logBytes);
    rmSync(join(this.store.promptDir, `${session.id}.md`), { force: true });
    const task = session.taskId === null ? undefined : this.store.task(session.taskId);
    if (task) {
      const changed = await this.changesOf(run, task);
      this.store.setChangedFiles(session.id, changed);
      const outside = session.kind === "review" ? (changed ?? []) : (changed ?? []).filter((path) => !isOwned(task.paths, path));
      if (outside.length > 0) this.store.addEvent(task.id, "outsidePaths", session.agentId, clipList(outside));
      if (session.kind === "work") this.settleWork(run, task, end);
      else this.settleReview(run, task, end);
    }
  }

  private async changesOf(run: Run, task: Task): Promise<string[] | null> {
    if (run.before === null) return null;
    const { folder } = this.project(run.session.projectId);
    const after = await captureState(folder);
    if (after === null) return null;
    const changed = await changedBetween(folder, run.before, after);
    const neighbours = [...run.neighbours.values()];
    // Files owned by a task that ran at the same time belong to that task.
    return changed.filter((path) => (run.session.kind === "work" && isOwned(task.paths, path)) || !neighbours.some((paths) => isOwned(paths, path)));
  }

  private settleWork(run: Run, task: Task, end: SessionEnd): void {
    const actor = run.session.agentId;
    if (run.finished || (end.status === "exited" && end.exitCode === 0)) {
      const summary = run.summary || (run.interactive ? "" : this.tail(run.session.id, 2000));
      this.move(task, "review", { summary });
      this.store.addEvent(task.id, "finished", actor, summary);
    } else if (this.closing) {
      this.move(task, "todo", { attempts: Math.max(task.attempts - 1, 0) });
      this.store.addEvent(task.id, "interrupted", actor);
    } else if (end.status === "stopped") {
      this.move(task, "failed");
      this.store.addEvent(task.id, "stopped", "user");
    } else {
      const note = [`exit code ${end.exitCode ?? "unknown"}`, this.tail(run.session.id, 600)].filter(Boolean).join("\n");
      if (task.attempts < task.maxAttempts) {
        this.move(task, "todo", { retryAt: new Date(Date.now() + retryDelay(this.store.settings().retryDelaySeconds, task.attempts)).toISOString() });
      } else this.move(task, "failed");
      this.store.addEvent(task.id, "failed", actor, note);
    }
  }

  private settleReview(run: Run, task: Task, end: SessionEnd): void {
    const actor = run.session.agentId;
    if (run.verdict) {
      this.move(task, run.verdict.approved ? "done" : "changes");
      this.store.addEvent(task.id, run.verdict.approved ? "approved" : "changesRequested", actor, run.verdict.note);
    } else if (this.closing) this.store.addEvent(task.id, "interrupted", actor);
    else this.store.addEvent(task.id, "noVerdict", actor, end.status === "stopped" ? "stopped" : `exit code ${end.exitCode ?? "unknown"}`);
  }

  private tail(sessionId: string, length: number): string {
    try {
      return stripAnsi(readFileSync(this.store.logFile(sessionId), "utf8").slice(-20_000)).trim().slice(-length);
    } catch {
      return "";
    }
  }

  async stopSession(id: string): Promise<void> {
    const run = this.runs.get(id) ?? fail("NOT_FOUND", "session", 404);
    run.stopped = true;
    await this.sessions.stop(id);
  }

  /** The user says that an interactive task run is complete. */
  async finishSession(id: string): Promise<void> {
    const run = this.runs.get(id);
    if (run?.session.kind !== "work") throw new DeckError("NOT_A_TASK", undefined, 409);
    run.finished = true;
    await this.sessions.stop(id);
  }

  deleteSession(id: string): void {
    if (this.runs.has(id)) throw new DeckError("SESSION_RUNNING", undefined, 409);
    this.store.deleteSession(id);
    this.changed();
  }

  /** Raw log for replay. Long logs are cut at the start. */
  async readLog(id: string): Promise<string> {
    const session = this.store.session(id) ?? fail("NOT_FOUND", "session", 404);
    const text = await readFile(this.store.logFile(session.id), "utf8").catch(() => "");
    return text.slice(-4_000_000);
  }

  async searchLogs(projectId: string, query: string): Promise<{ sessionId: string; line: number; text: string }[]> {
    const needle = requireText(query, "query", 200).toLocaleLowerCase();
    const found: { sessionId: string; line: number; text: string }[] = [];
    for (const session of this.store.sessions(projectId)) {
      const text = await readFile(this.store.logFile(session.id), "utf8").catch(() => "");
      const lines = stripAnsi(text).split("\n");
      let inSession = 0;
      for (let i = 0; i < lines.length && inSession < 20; i++) {
        const line = lines[i]!;
        if (!line.toLocaleLowerCase().includes(needle)) continue;
        found.push({ sessionId: session.id, line: i + 1, text: line.trim().slice(0, 300) });
        inSession++;
        if (found.length >= 200) return found;
      }
    }
    return found;
  }

  // Messages

  sendMessage(input: { projectId: string; from: string; to: string; body: string; taskId?: string | null; typeInto?: boolean }): Message {
    this.project(input.projectId);
    if (input.to !== "all" && input.to !== "user") this.agent(input.to);
    if (input.to === input.from) throw new DeckError("BAD_MESSAGE", "to");
    const body = requireText(input.body, "body", MAX_MESSAGE);
    const target = input.typeInto
      ? this.projectRuns(input.projectId).find((run) => run.session.agentId === input.to && this.sessions.isTerminal(run.session.id)) ?? fail("NO_TERMINAL", input.to, 409)
      : null;
    const message = this.store.addMessage({ projectId: input.projectId, from: input.from, to: input.to, taskId: input.taskId ?? null, body });
    if (target) {
      this.sessions.write(target.session.id, sanitizeTyped(body).replaceAll("\n", " "));
      setTimeout(() => this.sessions.write(target.session.id, "\r"), 300);
    }
    this.emit("message", message);
    this.changed();
    return message;
  }

  /** Requests of the deckmsg tool. The token belongs to one running session. */
  async agentRequest(token: string, action: string, input: Record<string, unknown>): Promise<unknown> {
    const run = [...this.runs.values()].find((candidate) => candidate.token === token) ?? fail("BAD_TOKEN", undefined, 401);
    const { projectId, agentId, taskId, kind } = run.session;
    const text = (name: string, required = true) => (required || input[name] ? requireText(input[name], name, MAX_MESSAGE) : "");
    switch (action) {
      case "team":
        return {
          you: agentId,
          agents: this.store.agents().map((agent) => ({ id: agent.id, name: agent.name, active: [...this.runs.values()].some((other) => other.session.agentId === agent.id && other.session.projectId === projectId) })),
          tasks: this.store.tasks(projectId).map(({ number, title, status, agentId: worker, reviewerId, paths }) => ({ number, title, status, agent: worker, reviewer: reviewerId, paths })),
        };
      case "send":
        if (++run.sent > MAX_SESSION_MESSAGES) throw new DeckError("MESSAGE_LIMIT", MAX_SESSION_MESSAGES, 429);
        return this.sendMessage({ projectId, from: agentId, to: text("to"), body: text("body"), taskId });
      case "inbox":
        return this.store.takeUnread(projectId, agentId);
      case "wait":
        return this.waitForMessages(projectId, agentId, Math.min(Math.max(Number(input.seconds) || 60, 1), 300));
      case "done":
        if (kind !== "work") throw new DeckError("NOT_A_TASK", undefined, 409);
        run.summary = text("note");
        if (run.interactive) {
          run.finished = true;
          this.stopSoon(run);
        }
        return { ok: true };
      case "approve":
      case "changes":
        if (kind !== "review") throw new DeckError("NOT_A_REVIEW", undefined, 409);
        run.verdict = { approved: action === "approve", note: text("note", action === "changes") };
        if (run.interactive) this.stopSoon(run);
        return { ok: true };
      default:
        throw new DeckError("NOT_FOUND", action, 404);
    }
  }

  private stopSoon(run: Run): void {
    setTimeout(() => void this.sessions.stop(run.session.id), 1000);
  }

  private async waitForMessages(projectId: string, agentId: string, seconds: number): Promise<Message[]> {
    const waiting = this.store.takeUnread(projectId, agentId);
    if (waiting.length > 0) return waiting;
    await new Promise<void>((done) => {
      const finish = () => {
        clearTimeout(timer);
        this.off("message", listener);
        done();
      };
      const listener = (message: Message) => {
        if (message.projectId === projectId && message.from !== agentId && (message.to === agentId || message.to === "all")) finish();
      };
      const timer = setTimeout(finish, seconds * 1000);
      timer.unref();
      this.on("message", listener);
    });
    return this.closing ? [] : this.store.takeUnread(projectId, agentId);
  }

  // Reports and folders

  report(projectId: string): string {
    const project = this.project(projectId);
    const tasks = this.store.tasks(projectId);
    const ids = new Set(tasks.map((task) => task.id));
    return buildReport({
      project, tasks, sessions: this.store.sessions(projectId).reverse(), agents: this.store.agents(),
      events: this.store.events().filter((event) => ids.has(event.taskId)), createdAt: now(), language: this.store.settings().language,
    });
  }

  /** Folders for the folder chooser. An empty path lists the drives. */
  async browse(path: string): Promise<{ path: string; parent: string | null; folders: string[] }> {
    if (path === "") {
      const drives = [..."CDEFGHIJKLMNOPQRSTUVWXYZAB"].map((letter) => `${letter}:\\`).filter(isFolder);
      return { path: "", parent: null, folders: drives };
    }
    const folder = requireFolder(path);
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => fail("FOLDER_UNREADABLE", folder));
    const folders = entries.filter((entry) => entry.isDirectory() && !/^[.$]/.test(entry.name)).map((entry) => join(folder, entry.name));
    folders.sort((a, b) => basename(a).localeCompare(basename(b)));
    return { path: folder, parent: dirname(folder) === folder ? "" : dirname(folder), folders };
  }
}

function fail(code: string, detail?: unknown, status?: number): never {
  throw new DeckError(code, detail, status);
}

function now(): string {
  return new Date().toISOString();
}

function requireText(value: unknown, field: string, max: number): string {
  if (typeof value !== "string" || value.trim() === "" || value.includes("\0")) throw new DeckError("TEXT_REQUIRED", field);
  if (value.length > max) throw new DeckError("TEXT_TOO_LONG", { field, max });
  return value.trim();
}

function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function requireFolder(value: unknown): string {
  const text = requireText(value, "folder", 1000);
  // Network and device paths are not accepted; opening them can send credentials to other computers.
  if (!isAbsolute(text) || !/^[a-z]:[\\/]/i.test(text)) throw new DeckError("BAD_FOLDER", text);
  const folder = resolve(text);
  if (!isFolder(folder)) throw new DeckError("FOLDER_MISSING", folder);
  return folder;
}

function clipList(paths: string[]): string {
  return paths.length <= 30 ? paths.join("\n") : `${paths.slice(0, 30).join("\n")}\n+${paths.length - 30}`;
}
