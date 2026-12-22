import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Deck, type TaskInput } from "../src/server/deck.ts";
import { startWebServer, type WebServer } from "../src/server/http.ts";
import type { Agent, Project, Task } from "../src/shared/types.ts";

const root = join(import.meta.dirname, "..");
export const FAKE_AGENT = join(import.meta.dirname, "fixtures/fake-agent.mjs");

export async function until<T>(check: () => T | false | undefined | null | Promise<T | false | undefined | null>, ms = 15_000, what = "condition"): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
}

export function git(folder: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], { cwd: folder, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
}

export function fakeAgent(id: string, changes: Partial<Agent> = {}): Agent {
  return { id, name: `Fake ${id}`, command: process.execPath, interactiveArgs: ["-i"], taskArgs: [FAKE_AGENT], promptMode: "stdin", envNames: [], enabled: true, ...changes };
}

export interface Fixture {
  dir: string;
  deck: Deck;
  web: WebServer;
  project: Project;
  add(input: Partial<TaskInput> & { title: string }): Task;
  get(task: Task): Task;
  events(task: Task): string[];
  reopen(): Promise<void>;
  close(): Promise<void>;
}

/** A deck with a Git project and three approved fake agents: ada, bora, cem. */
export async function createFixture(options: { git?: boolean; approve?: boolean } = {}): Promise<Fixture> {
  const dir = mkdtempSync(join(tmpdir(), "agentdeck test ğ "));
  const folder = join(dir, "project");
  mkdirSync(folder);
  if (options.git !== false) {
    git(folder, "init", "-q", "-b", "main");
    git(folder, "commit", "-q", "--allow-empty", "-m", "Start");
  }
  const open = async () => {
    const deck = new Deck({ dataDir: join(dir, "data"), guardFile: null, binDir: join(root, "bin"), version: "test" });
    const web = await startWebServer(deck, { port: 0, uiDir: join(root, "dist/ui"), quit: () => {} });
    return { deck, web };
  };
  let { deck, web } = await open();
  for (const agent of deck.store.agents()) deck.deleteAgent(agent.id);
  for (const id of ["ada", "bora", "cem"]) deck.saveAgent(fakeAgent(id));
  deck.saveSettings({ retryDelaySeconds: 0, maxSessions: 8 });
  const project = deck.saveProject({ name: "Örnek", folder });
  if (options.approve !== false) for (const id of ["ada", "bora", "cem"]) approve(deck, project, id);
  return {
    dir, project,
    get deck() {
      return deck;
    },
    get web() {
      return web;
    },
    add: (input) => deck.createTask(project.id, { prompt: "Do it", agentId: "ada", reviewerId: null, paths: [], dependsOn: [], maxAttempts: 2, ...input }),
    get: (task) => deck.store.task(task.id)!,
    events: (task) => deck.store.events(task.id).map((event) => event.kind),
    async reopen() {
      ({ deck, web } = await open());
    },
    async close() {
      await deck.close();
      await web.close();
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    },
  };
}

export function approve(deck: Deck, project: Project, agentId: string, kind: "task" | "terminal" = "task"): void {
  deck.approveCommand(agentId, project.id, kind, deck.preview(agentId, project.id, kind).hash);
}
