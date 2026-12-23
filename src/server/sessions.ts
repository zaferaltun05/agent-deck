import { type ChildProcess, execFile, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { createWriteStream, type WriteStream } from "node:fs";
import { StringDecoder } from "node:string_decoder";
import * as pty from "node-pty";
import { type Launch, quoteArgument } from "../core/command.ts";
import type { SessionStatus } from "../shared/types.ts";
import { systemTool } from "./windows.ts";

const RING_LIMIT = 400_000;

export interface StartOptions {
  id: string;
  launch: Launch;
  cwd: string;
  env: Record<string, string>;
  /** Text for standard input. Given: the program runs with pipes. Null: it runs in a terminal. */
  stdin: string | null;
  /** One line typed into the terminal once the program is ready. */
  typed: string | null;
  logFile: string;
  logLimit: number;
}

export interface SessionEnd {
  id: string;
  exitCode: number | null;
  status: SessionStatus;
  logBytes: number;
}

interface Live {
  id: string;
  pid: number;
  terminal: pty.IPty | null;
  child: ChildProcess | null;
  chunks: string[];
  size: number;
  log: WriteStream;
  logBytes: number;
  logLimit: number;
  stopped: boolean;
  finished: boolean;
  ended: Promise<void>;
  resolveEnded: () => void;
}

/** Runs programs in terminals or with pipes, keeps recent output and writes logs. */
export class SessionManager extends EventEmitter<{ data: [string, string]; end: [SessionEnd] }> {
  private readonly live = new Map<string, Live>();
  private readonly guard: ChildProcess | null;

  constructor(guardFile: string | null) {
    super();
    this.guard = guardFile === null ? null : spawn(process.execPath, [guardFile], { stdio: ["pipe", "ignore", "ignore"], windowsHide: true, detached: true });
    this.guard?.on("error", (error) => console.error("Guard process:", error.message));
    this.guard?.stdin!.on("error", () => {});
    this.guard?.unref();
  }

  start(options: StartOptions): void {
    let resolveEnded!: () => void;
    const ended = new Promise<void>((resolve) => (resolveEnded = resolve));
    const session: Live = {
      id: options.id, pid: 0, terminal: null, child: null, chunks: [], size: 0,
      log: createWriteStream(options.logFile, { flags: "a" }), logBytes: 0, logLimit: options.logLimit,
      stopped: false, finished: false, ended, resolveEnded,
    };
    session.log.on("error", (error) => console.error("Session log:", error.message));
    try {
      if (options.stdin === null) this.startTerminal(session, options);
      else this.startPiped(session, options, options.stdin);
    } catch (error) {
      session.log.end();
      throw error;
    }
    this.live.set(session.id, session);
    this.guard?.stdin!.write(`+${session.pid}\n`);
  }

  private startTerminal(session: Live, options: StartOptions): void {
    const terminal = pty.spawn(options.launch.file, options.launch.args, {
      name: "xterm-256color", cols: 120, rows: 30, cwd: options.cwd, env: { ...options.env, TERM: "xterm-256color", COLORTERM: "truecolor" },
    });
    session.terminal = terminal;
    session.pid = terminal.pid;
    let typed = options.typed;
    let timer: NodeJS.Timeout | undefined;
    const type = () => {
      clearTimeout(timer);
      if (typed === null || session.finished) return;
      const text = typed;
      typed = null;
      terminal.write(text);
      // Interactive tools treat a fast Enter as part of pasted text.
      setTimeout(() => !session.finished && terminal.write("\r"), 300);
    };
    terminal.onData((data) => {
      this.output(session, data);
      // Ready means: something was printed and then it was quiet for a moment.
      if (typed !== null) {
        clearTimeout(timer);
        timer = setTimeout(type, 1500);
      }
    });
    terminal.onExit(({ exitCode }) => {
      clearTimeout(timer);
      releaseTerminal(terminal);
      this.finish(session, exitCode);
    });
  }

  private startPiped(session: Live, options: StartOptions, stdin: string): void {
    const child = spawn(options.launch.file, [options.launch.args], {
      cwd: options.cwd, env: options.env, windowsHide: true, windowsVerbatimArguments: true,
      argv0: quoteArgument(options.launch.file), stdio: ["pipe", "pipe", "pipe"],
    });
    session.child = child;
    session.pid = child.pid ?? 0;
    for (const stream of [child.stdout!, child.stderr!]) {
      const decoder = new StringDecoder("utf8");
      stream.on("data", (chunk: Buffer) => {
        const text = decoder.write(chunk);
        // Terminals need a carriage return before each line feed.
        if (text) this.output(session, text.replace(/\r?\n/g, "\r\n"));
      });
    }
    child.on("error", (error) => {
      this.output(session, `${error.message}\r\n`);
      this.finish(session, null);
    });
    child.on("close", (code) => this.finish(session, code));
    // A background process may keep the pipes open after the program itself ended.
    child.on("exit", (code) => setTimeout(() => this.finish(session, code), 1000));
    child.stdin!.on("error", () => {});
    child.stdin!.end(stdin);
  }

  private output(session: Live, data: string): void {
    if (session.finished) return;
    session.chunks.push(data);
    session.size += data.length;
    while (session.size > RING_LIMIT && session.chunks.length > 1) session.size -= session.chunks.shift()!.length;
    if (session.logBytes < session.logLimit) {
      session.logBytes += Buffer.byteLength(data);
      session.log.write(data);
      if (session.logBytes >= session.logLimit) session.log.write("\r\n[AgentDeck: log limit reached]\r\n");
    }
    this.emit("data", session.id, data);
  }

  private finish(session: Live, exitCode: number | null): void {
    if (session.finished) return;
    session.finished = true;
    this.live.delete(session.id);
    this.guard?.stdin!.write(`-${session.pid}\n`);
    session.log.end(() => {
      this.emit("end", { id: session.id, exitCode, status: session.stopped ? "stopped" : "exited", logBytes: session.logBytes });
      session.resolveEnded();
    });
  }

  isRunning(id: string): boolean {
    return this.live.has(id);
  }

  isTerminal(id: string): boolean {
    return this.live.get(id)?.terminal != null;
  }

  get count(): number {
    return this.live.size;
  }

  /** 0 when the program could not be started; the session then ends by itself. */
  pid(id: string): number | undefined {
    return this.live.get(id)?.pid;
  }

  /** Recent output, for a view that opens later. */
  recent(id: string): string {
    return this.live.get(id)?.chunks.join("") ?? "";
  }

  write(id: string, data: string): void {
    this.live.get(id)?.terminal?.write(data);
  }

  resize(id: string, cols: number, rows: number): void {
    const terminal = this.live.get(id)?.terminal;
    if (!terminal || !Number.isInteger(cols) || !Number.isInteger(rows) || cols < 2 || rows < 2 || cols > 500 || rows > 300) return;
    if (terminal.cols === cols && terminal.rows === rows) return;
    try {
      terminal.resize(cols, rows);
    } catch { /* it ended a moment ago */ }
  }

  /** Ends the program and every process it started. */
  async stop(id: string): Promise<void> {
    const session = this.live.get(id);
    if (!session) return;
    session.stopped = true;
    if (session.pid > 0) await killTree(session.pid);
    const timeout = setTimeout(() => {
      if (session.terminal) releaseTerminal(session.terminal);
      this.finish(session, null);
    }, 3000);
    await session.ended;
    clearTimeout(timeout);
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.live.keys()].map((id) => this.stop(id)));
  }

  /** Ends the guard. Call after stopAll. */
  dispose(): void {
    this.guard?.stdin!.end();
  }
}

function killTree(pid: number): Promise<void> {
  return new Promise((resolve) => {
    execFile(systemTool("taskkill.exe"), ["/PID", String(pid), "/T", "/F"], { windowsHide: true, timeout: 5000 }, () => resolve());
  });
}

/**
 * Closes the pseudo console and the reader thread of a program that has ended.
 * node-pty 1.1.0 keeps both open after a normal exit, and its public kill() starts a helper
 * that fails for ended programs. The version is pinned; see docs/DECISIONS.md.
 */
function releaseTerminal(terminal: pty.IPty): void {
  try {
    const agent = (terminal as any)._agent;
    agent._inSocket.destroy();
    agent._outSocket.destroy();
    agent._ptyNative.kill(agent._pty, false);
    agent._conoutSocketWorker.dispose();
  } catch (error) {
    console.error("Terminal release:", (error as Error).message);
  }
}
