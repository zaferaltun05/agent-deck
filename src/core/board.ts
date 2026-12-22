import type { Agent, Task, TaskStatus, WaitReason } from "../shared/types.ts";
import { DeckError } from "./errors.ts";
import { overlaps } from "./paths.ts";

const TRANSITIONS: Record<TaskStatus, TaskStatus[]> = {
  todo: ["running", "cancelled"],
  running: ["review", "todo", "failed", "cancelled"],
  review: ["changes", "done", "todo", "cancelled"],
  changes: ["running", "todo", "cancelled"],
  failed: ["todo", "cancelled"],
  cancelled: ["todo"],
  done: ["todo"],
};

export function assertTransition(from: TaskStatus, to: TaskStatus): void {
  if (!TRANSITIONS[from].includes(to)) throw new DeckError("BAD_TRANSITION", `${from} -> ${to}`, 409);
}

/** Tasks in these states have unfinished changes in their paths. */
export function holdsPaths(status: TaskStatus): boolean {
  return status === "running" || status === "review" || status === "changes";
}

/** Returns the tasks of a dependency cycle that would exist with `dependsOn` set on `taskId`, or null. */
export function findCycle(tasks: Pick<Task, "id" | "dependsOn">[], taskId: string, dependsOn: string[]): string[] | null {
  const graph = new Map(tasks.map((task) => [task.id, task.dependsOn]));
  graph.set(taskId, dependsOn);
  const seen = new Set<string>();
  const stack: string[][] = dependsOn.map((id) => [taskId, id]);
  while (stack.length > 0) {
    const path = stack.pop()!;
    const last = path[path.length - 1]!;
    if (last === taskId) return path;
    if (seen.has(last)) continue;
    seen.add(last);
    for (const next of graph.get(last) ?? []) stack.push([...path, next]);
  }
  return null;
}

export interface BoardContext {
  /** Tasks of the same project. */
  tasks: Task[];
  agents: Agent[];
  busyAgents: ReadonlySet<string>;
  freeSlots: number;
  /** Tasks whose reviewer ended without a verdict; they wait for the user. */
  undecided: ReadonlySet<string>;
  now: number;
  approved(agentId: string): boolean;
}

export type Decision = { start: "work" | "review"; agentId: string } | { wait: WaitReason };

/** Decides whether a waiting task can start now and with which agent. Pure: changes nothing. */
export function decide(task: Task, context: BoardContext): Decision | null {
  if (task.status === "review") return decideReview(task, context);
  if (task.status !== "todo" && task.status !== "changes") return null;

  const byId = new Map(context.tasks.map((other) => [other.id, other]));
  const open = task.dependsOn.map((id) => byId.get(id)).filter((other) => other !== undefined && other.status !== "done");
  if (open.length > 0) return { wait: { kind: "dependency", tasks: open.map((other) => other!.number) } };
  if (task.attempts >= task.maxAttempts) return { wait: { kind: "attempts" } };

  const conflicts = context.tasks.filter(
    (other) => other.id !== task.id && holdsPaths(other.status) && overlaps(task.paths, other.paths),
  );
  if (conflicts.length > 0) return { wait: { kind: "conflict", tasks: conflicts.map((other) => other.number) } };
  if (task.retryAt !== null && Date.parse(task.retryAt) > context.now) return { wait: { kind: "retry", at: task.retryAt } };

  if (task.agentId !== null) return startWith(task.agentId, "work", context);

  const candidates = context.agents.filter((agent) => agent.enabled && agent.id !== task.reviewerId);
  if (candidates.length === 0) return { wait: { kind: "noAgent" } };
  const approved = candidates.filter((agent) => context.approved(agent.id));
  if (approved.length === 0) return { wait: { kind: "approval", agentId: candidates[0]!.id } };
  const free = approved.filter((agent) => !context.busyAgents.has(agent.id));
  if (free.length === 0 || context.freeSlots <= 0) return { wait: { kind: "busy" } };
  // Spread the work: the agent with the fewest runs in this project goes first.
  const runs = (id: string) => context.tasks.reduce((sum, other) => sum + (other.agentId === id ? Math.max(other.attempts, 1) : 0), 0);
  free.sort((a, b) => runs(a.id) - runs(b.id));
  return { start: "work", agentId: free[0]!.id };
}

function decideReview(task: Task, context: BoardContext): Decision {
  if (task.reviewerId === null || context.undecided.has(task.id)) return { wait: { kind: "reviewer" } };
  return startWith(task.reviewerId, "review", context);
}

function startWith(agentId: string, start: "work" | "review", context: BoardContext): Decision {
  const agent = context.agents.find((candidate) => candidate.id === agentId);
  if (!agent || !agent.enabled) return { wait: { kind: "noAgent" } };
  if (!context.approved(agentId)) return { wait: { kind: "approval", agentId } };
  if (context.busyAgents.has(agentId) || context.freeSlots <= 0) return { wait: { kind: "busy" } };
  return { start, agentId };
}

export function retryDelay(baseSeconds: number, attempts: number): number {
  return Math.min(baseSeconds * 2 ** Math.max(attempts - 1, 0), 3600) * 1000;
}
