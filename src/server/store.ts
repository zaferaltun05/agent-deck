import { mkdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import type {
  Agent, Message, Project, Session, SessionStatus, Settings, Task, TaskEvent, TaskEventKind,
} from "../shared/types.ts";

type Row = Record<string, any>;

const SCHEMA = `
CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, folder TEXT NOT NULL UNIQUE COLLATE NOCASE, createdAt TEXT NOT NULL);
CREATE TABLE agents (id TEXT PRIMARY KEY, position INTEGER NOT NULL, json TEXT NOT NULL);
CREATE TABLE tasks (
  id TEXT PRIMARY KEY, projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, number INTEGER NOT NULL,
  title TEXT NOT NULL, prompt TEXT NOT NULL, agentId TEXT, reviewerId TEXT, paths TEXT NOT NULL, dependsOn TEXT NOT NULL,
  status TEXT NOT NULL, attempts INTEGER NOT NULL, maxAttempts INTEGER NOT NULL, summary TEXT NOT NULL, retryAt TEXT,
  createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, UNIQUE (projectId, number));
CREATE TABLE sessions (
  id TEXT PRIMARY KEY, projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  taskId TEXT REFERENCES tasks(id) ON DELETE SET NULL, agentId TEXT NOT NULL, kind TEXT NOT NULL, command TEXT NOT NULL,
  startedAt TEXT NOT NULL, endedAt TEXT, exitCode INTEGER, status TEXT NOT NULL, changedFiles TEXT, logBytes INTEGER NOT NULL DEFAULT 0);
CREATE INDEX sessionsByProject ON sessions(projectId, startedAt);
CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, taskId TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, actor TEXT NOT NULL, note TEXT NOT NULL, createdAt TEXT NOT NULL);
CREATE INDEX eventsByTask ON events(taskId);
CREATE TABLE messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT, projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  sender TEXT NOT NULL, receiver TEXT NOT NULL, taskId TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  body TEXT NOT NULL, createdAt TEXT NOT NULL);
CREATE TABLE reads (
  messageId INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE, agentId TEXT NOT NULL, PRIMARY KEY (messageId, agentId));
CREATE TABLE approvals (hash TEXT PRIMARY KEY, command TEXT NOT NULL, folder TEXT NOT NULL, approvedAt TEXT NOT NULL);
CREATE TABLE settings (name TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

export const DEFAULT_SETTINGS: Settings = {
  language: "en", theme: "dark", maxSessions: 4, retryDelaySeconds: 10, logLimitMb: 20, guideSeen: false,
};

/** SQLite storage. The only module that knows the database. */
export class Store {
  readonly dataDir: string;
  readonly logDir: string;
  readonly promptDir: string;
  private readonly db: DatabaseSync;

  constructor(dataDir: string) {
    this.dataDir = dataDir;
    this.logDir = join(dataDir, "logs");
    this.promptDir = join(dataDir, "prompts");
    mkdirSync(this.logDir, { recursive: true });
    mkdirSync(this.promptDir, { recursive: true });
    this.db = new DatabaseSync(join(dataDir, "agentdeck.db"));
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;");
    const version = Number(this.get("PRAGMA user_version")!.user_version);
    if (version === 0) this.transaction(() => this.db.exec(`${SCHEMA} PRAGMA user_version = 1;`));
    else if (version !== 1) throw new Error(`The database was written by a newer AgentDeck (schema ${version}).`);
  }

  close(): void {
    this.db.close();
  }

  transaction<T>(action: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = action();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  private all(sql: string, ...values: SQLInputValue[]): Row[] {
    return this.db.prepare(sql).all(...values) as Row[];
  }
  private get(sql: string, ...values: SQLInputValue[]): Row | undefined {
    return this.db.prepare(sql).get(...values) as Row | undefined;
  }
  private run(sql: string, ...values: SQLInputValue[]) {
    return this.db.prepare(sql).run(...values);
  }

  // Settings
  settings(): Settings {
    const stored = Object.fromEntries(this.all("SELECT name, value FROM settings").map((row) => [row.name, JSON.parse(row.value)]));
    return { ...DEFAULT_SETTINGS, ...stored };
  }
  saveSettings(settings: Settings): void {
    for (const [name, value] of Object.entries(settings)) {
      this.run("INSERT INTO settings VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value", name, JSON.stringify(value));
    }
  }

  // Projects
  projects(): Project[] {
    return this.all("SELECT * FROM projects ORDER BY name COLLATE NOCASE") as Project[];
  }
  project(id: string): Project | undefined {
    return this.get("SELECT * FROM projects WHERE id = ?", id) as Project | undefined;
  }
  saveProject(project: Project): void {
    this.run(
      "INSERT INTO projects VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, folder = excluded.folder",
      project.id, project.name, project.folder, project.createdAt,
    );
  }
  deleteProject(id: string): void {
    for (const session of this.sessions(id)) this.deleteLog(session.id);
    this.run("DELETE FROM projects WHERE id = ?", id);
  }

  // Agents
  agents(): Agent[] {
    return this.all("SELECT json FROM agents ORDER BY position, id").map((row) => JSON.parse(row.json));
  }
  agent(id: string): Agent | undefined {
    const row = this.get("SELECT json FROM agents WHERE id = ?", id);
    return row && JSON.parse(row.json);
  }
  saveAgent(agent: Agent): void {
    this.run(
      "INSERT INTO agents VALUES (?, (SELECT COALESCE(MAX(position), 0) + 1 FROM agents), ?) ON CONFLICT(id) DO UPDATE SET json = excluded.json",
      agent.id, JSON.stringify(agent),
    );
  }
  deleteAgent(id: string): void {
    this.run("DELETE FROM agents WHERE id = ?", id);
  }

  // Tasks
  private toTask(row: Row): Task {
    return { ...row, paths: JSON.parse(row.paths), dependsOn: JSON.parse(row.dependsOn) } as Task;
  }
  tasks(projectId?: string): Task[] {
    const rows = projectId === undefined
      ? this.all("SELECT * FROM tasks ORDER BY number")
      : this.all("SELECT * FROM tasks WHERE projectId = ? ORDER BY number", projectId);
    return rows.map((row) => this.toTask(row));
  }
  task(id: string): Task | undefined {
    const row = this.get("SELECT * FROM tasks WHERE id = ?", id);
    return row && this.toTask(row);
  }
  nextTaskNumber(projectId: string): number {
    return Number(this.get("SELECT COALESCE(MAX(number), 0) + 1 AS next FROM tasks WHERE projectId = ?", projectId)!.next);
  }
  saveTask(task: Task): void {
    this.run(
      `INSERT INTO tasks (id, projectId, number, title, prompt, agentId, reviewerId, paths, dependsOn, status, attempts, maxAttempts, summary, retryAt, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET title = excluded.title, prompt = excluded.prompt, agentId = excluded.agentId, reviewerId = excluded.reviewerId,
         paths = excluded.paths, dependsOn = excluded.dependsOn, status = excluded.status, attempts = excluded.attempts,
         maxAttempts = excluded.maxAttempts, summary = excluded.summary, retryAt = excluded.retryAt, updatedAt = excluded.updatedAt`,
      task.id, task.projectId, task.number, task.title, task.prompt, task.agentId, task.reviewerId, JSON.stringify(task.paths),
      JSON.stringify(task.dependsOn), task.status, task.attempts, task.maxAttempts, task.summary, task.retryAt, task.createdAt, task.updatedAt,
    );
  }
  deleteTask(id: string): void {
    this.run("DELETE FROM tasks WHERE id = ?", id);
  }

  // Task events
  addEvent(taskId: string, kind: TaskEventKind, actor: string, note = ""): void {
    this.run("INSERT INTO events (taskId, kind, actor, note, createdAt) VALUES (?, ?, ?, ?, ?)", taskId, kind, actor, note, new Date().toISOString());
  }
  events(taskId?: string): TaskEvent[] {
    return (taskId === undefined
      ? this.all("SELECT * FROM events ORDER BY id")
      : this.all("SELECT * FROM events WHERE taskId = ? ORDER BY id", taskId)) as TaskEvent[];
  }

  /** Tasks whose latest review ended without a verdict. */
  undecidedTasks(): Set<string> {
    const rows = this.all(`SELECT taskId FROM events WHERE kind = 'noVerdict' AND id IN (
      SELECT MAX(id) FROM events WHERE kind IN ('finished', 'reviewStarted', 'noVerdict') GROUP BY taskId)`);
    return new Set(rows.map((row) => row.taskId));
  }

  // Sessions
  private toSession(row: Row): Session {
    return { ...row, changedFiles: row.changedFiles === null ? null : JSON.parse(row.changedFiles) } as Session;
  }
  sessions(projectId?: string, limit = -1): Session[] {
    const rows = projectId === undefined
      ? this.all("SELECT * FROM sessions ORDER BY startedAt DESC, rowid DESC LIMIT ?", limit)
      : this.all("SELECT * FROM sessions WHERE projectId = ? ORDER BY startedAt DESC, rowid DESC LIMIT ?", projectId, limit);
    return rows.map((row) => this.toSession(row));
  }
  session(id: string): Session | undefined {
    const row = this.get("SELECT * FROM sessions WHERE id = ?", id);
    return row && this.toSession(row);
  }
  addSession(session: Session): void {
    this.run(
      "INSERT INTO sessions (id, projectId, taskId, agentId, kind, command, startedAt, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      session.id, session.projectId, session.taskId, session.agentId, session.kind, session.command, session.startedAt, session.status,
    );
  }
  endSession(id: string, status: SessionStatus, exitCode: number | null, logBytes: number): void {
    this.run("UPDATE sessions SET status = ?, exitCode = ?, endedAt = ?, logBytes = ? WHERE id = ?", status, exitCode, new Date().toISOString(), logBytes, id);
  }
  setChangedFiles(id: string, files: string[] | null): void {
    this.run("UPDATE sessions SET changedFiles = ? WHERE id = ?", files === null ? null : JSON.stringify(files), id);
  }
  /** Sessions that were running when AgentDeck ended unexpectedly. Their end time is not known. */
  interruptSessions(): Session[] {
    const open = this.all("SELECT * FROM sessions WHERE status = 'running'").map((row) => this.toSession(row));
    for (const session of open) {
      let bytes = 0;
      try {
        bytes = statSync(this.logFile(session.id)).size;
      } catch { /* the log was never written */ }
      this.run("UPDATE sessions SET status = 'interrupted', logBytes = ? WHERE id = ?", bytes, session.id);
    }
    return open;
  }
  deleteSession(id: string): void {
    this.deleteLog(id);
    this.run("DELETE FROM sessions WHERE id = ?", id);
  }
  logFile(sessionId: string): string {
    return join(this.logDir, `${sessionId}.log`);
  }
  private deleteLog(sessionId: string): void {
    rmSync(this.logFile(sessionId), { force: true });
  }

  // Messages
  private readonly messageColumns = "id, projectId, sender AS \"from\", receiver AS \"to\", taskId, body, createdAt";
  addMessage(message: Omit<Message, "id" | "createdAt">): Message {
    const createdAt = new Date().toISOString();
    const result = this.run(
      "INSERT INTO messages (projectId, sender, receiver, taskId, body, createdAt) VALUES (?, ?, ?, ?, ?, ?)",
      message.projectId, message.from, message.to, message.taskId, message.body, createdAt,
    );
    return { ...message, id: Number(result.lastInsertRowid), createdAt };
  }
  messages(limit = 500): Message[] {
    return this.all(`SELECT * FROM (SELECT ${this.messageColumns} FROM messages ORDER BY id DESC LIMIT ?) ORDER BY id`, limit) as Message[];
  }
  unread(projectId: string, agentId: string): Message[] {
    return this.all(
      `SELECT ${this.messageColumns} FROM messages WHERE projectId = ? AND receiver IN (?, 'all') AND sender <> ?
       AND id NOT IN (SELECT messageId FROM reads WHERE agentId = ?) ORDER BY id`,
      projectId, agentId, agentId, agentId,
    ) as Message[];
  }
  markRead(messages: Message[], agentId: string): void {
    for (const { id } of messages) this.run("INSERT OR IGNORE INTO reads VALUES (?, ?)", id, agentId);
  }
  /** Unread messages for an agent; marks them as read. */
  takeUnread(projectId: string, agentId: string): Message[] {
    const messages = this.unread(projectId, agentId);
    this.markRead(messages, agentId);
    return messages;
  }

  // Approvals
  isApproved(hash: string): boolean {
    return this.get("SELECT 1 FROM approvals WHERE hash = ?", hash) !== undefined;
  }
  approve(hash: string, command: string, folder: string): void {
    this.run("INSERT OR IGNORE INTO approvals VALUES (?, ?, ?, ?)", hash, command, folder, new Date().toISOString());
  }
  approvals(): { hash: string; command: string; folder: string; approvedAt: string }[] {
    return this.all("SELECT * FROM approvals ORDER BY approvedAt DESC") as never;
  }
  revoke(hash: string): void {
    this.run("DELETE FROM approvals WHERE hash = ?", hash);
  }
}
