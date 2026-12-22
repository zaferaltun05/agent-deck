/** Types shared by the server and the interface. */

export type PromptMode = "stdin" | "argument" | "file" | "type";

export interface Project {
  id: string;
  name: string;
  folder: string;
  createdAt: string;
}

export interface Agent {
  /** Short name used in messages, e.g. `claude`. Never changes after creation. */
  id: string;
  name: string;
  command: string;
  /** Arguments for a terminal the user opens. */
  interactiveArgs: string[];
  /** Arguments for a task run. May contain {prompt} (argument mode) or {promptFile} (file mode). */
  taskArgs: string[];
  promptMode: PromptMode;
  /** Names (never values) of extra environment variables passed to the program. */
  envNames: string[];
  enabled: boolean;
}

export type TaskStatus = "todo" | "running" | "review" | "changes" | "done" | "failed" | "cancelled";

export interface Task {
  id: string;
  projectId: string;
  number: number;
  title: string;
  prompt: string;
  /** null: the first free agent takes the task. */
  agentId: string | null;
  /** null: the user reviews. */
  reviewerId: string | null;
  /** Relative paths owned by the task. Empty: the whole project. */
  paths: string[];
  dependsOn: string[];
  status: TaskStatus;
  attempts: number;
  maxAttempts: number;
  summary: string;
  retryAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type WaitReason =
  | { kind: "dependency"; tasks: number[] }
  | { kind: "conflict"; tasks: number[] }
  | { kind: "approval"; agentId: string }
  | { kind: "busy" }
  | { kind: "retry"; at: string }
  | { kind: "attempts" }
  | { kind: "reviewer" }
  | { kind: "noAgent" };

export interface TaskView extends Task {
  wait: WaitReason | null;
  sessionId: string | null;
}

export type TaskEventKind =
  | "created" | "started" | "finished" | "failed" | "stopped" | "interrupted" | "handover"
  | "reviewStarted" | "noVerdict" | "changesRequested" | "approved" | "cancelled" | "reopened"
  | "outsidePaths";

export interface TaskEvent {
  id: number;
  taskId: string;
  kind: TaskEventKind;
  actor: string;
  note: string;
  createdAt: string;
}

export type SessionKind = "terminal" | "work" | "review";
export type SessionStatus = "running" | "exited" | "stopped" | "interrupted";

export interface Session {
  id: string;
  projectId: string;
  taskId: string | null;
  agentId: string;
  kind: SessionKind;
  command: string;
  startedAt: string;
  endedAt: string | null;
  exitCode: number | null;
  status: SessionStatus;
  /** Files changed while the session ran; null when not known (no Git). */
  changedFiles: string[] | null;
  logBytes: number;
}

/** Sender or receiver: an agent id, `user`, or `all` (receiver only). */
export interface Message {
  id: number;
  projectId: string;
  from: string;
  to: string;
  taskId: string | null;
  body: string;
  createdAt: string;
}

export interface Settings {
  language: "en" | "tr";
  theme: "dark" | "light";
  maxSessions: number;
  retryDelaySeconds: number;
  logLimitMb: number;
  guideSeen: boolean;
}

export interface CommandPreview {
  agentId: string;
  folder: string;
  program: string;
  display: string;
  hash: string;
  approved: boolean;
}

export interface GitFile {
  path: string;
  oldPath: string | null;
  state: "added" | "modified" | "deleted" | "renamed" | "untracked" | "conflicted";
  staged: boolean;
}

export interface GitStatus {
  available: boolean;
  reason?: "noGit" | "notRepository" | "error";
  detail?: string;
  branch?: string;
  files?: GitFile[];
  commits?: { hash: string; subject: string; author: string; date: string }[];
}

export interface AgentState extends Agent {
  /** Absolute path of the program, or null when it is not installed. */
  resolved: string | null;
}

/** The whole state the interface needs, except terminal output, logs and Git data. */
export interface Snapshot {
  version: string;
  settings: Settings;
  projects: Project[];
  agents: AgentState[];
  tasks: TaskView[];
  sessions: Session[];
  messages: Message[];
  events: TaskEvent[];
  /** Projects whose queue is running. */
  running: string[];
}

export type ServerMessage =
  | { type: "ready" }
  | { type: "changed" }
  | { type: "reset"; sessionId: string; data: string }
  | { type: "data"; sessionId: string; data: string };

export type ClientMessage =
  | { type: "auth"; token: string }
  | { type: "watch"; sessionIds: string[] }
  | { type: "input"; sessionId: string; data: string }
  | { type: "resize"; sessionId: string; cols: number; rows: number };
