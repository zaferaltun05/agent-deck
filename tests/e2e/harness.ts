import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Browser, chromium, type Page } from "playwright-core";
import { FAKE_AGENT, git } from "../helpers.ts";

const root = join(import.meta.dirname, "../..");

export interface Session {
  page: Page;
  browser: Browser;
  server: ChildProcess;
  dir: string;
  folder: string;
  problems: string[];
  /** Calls the local API with the token of the page. */
  call(method: string, path: string, body?: unknown): Promise<any>;
  close(): Promise<void>;
}

/** Starts the built application with an empty data folder and opens it in the installed Edge. */
export async function open(projectName: string): Promise<Session> {
  const dir = mkdtempSync(join(tmpdir(), "agentdeck-e2e-"));
  const folder = join(dir, projectName);
  mkdirSync(folder);
  git(folder, "init", "-q", "-b", "main");
  const server = spawn(process.execPath, [join(root, "dist/server.js"), "--no-open", "--data", join(dir, "data")], { stdio: ["ignore", "pipe", "inherit"] });
  const url = await new Promise<string>((resolve, reject) => {
    server.stdout!.once("data", (data) => resolve(String(data).trim()));
    server.once("exit", (code) => reject(new Error(`Server ended with ${code}`)));
  });
  const browser = await chromium.launch({ channel: "msedge" });
  const context = await browser.newContext({ viewport: { width: 1000, height: 640 }, locale: "en-US", permissions: ["clipboard-read", "clipboard-write"] });
  const page = await context.newPage();
  context.setDefaultTimeout(8000);
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
  page.on("console", (message) => message.type() === "error" && !/status of 4\d\d/.test(message.text()) && problems.push(`console: ${message.text()}`));
  page.on("request", (request) => new URL(request.url()).hostname !== "127.0.0.1" && !request.url().startsWith("blob:") && problems.push(`request to ${request.url()}`));
  await page.goto(url);
  await page.getByRole("navigation").waitFor();
  const call = (method: string, path: string, body?: unknown) => page.evaluate(async ([method, path, body]) => {
    const response = await fetch(path as string, {
      method: method as string, headers: { Authorization: `Bearer ${sessionStorage.getItem("agentdeck.token")}`, "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`${path}: ${text}`);
    return text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : text;
  }, [method, path, body] as const);
  return {
    page, browser, server, dir, folder, problems, call,
    async close() {
      await browser.close();
      if (server.exitCode === null) server.kill();
      rmSync(dir, { recursive: true, force: true, maxRetries: 15, retryDelay: 200 });
    },
  };
}

/** Replaces the default agents with test agents that need no account. */
export async function useFakeAgents(session: Session, names: Record<string, string>): Promise<void> {
  for (const agent of (await session.call("GET", "/api/snapshot")).agents) {
    if (agent.id !== "powershell") await session.call("DELETE", `/api/agents/${agent.id}`);
  }
  for (const [id, name] of Object.entries(names)) {
    await session.call("PUT", `/api/agents/${id}`, { name, command: process.execPath, interactiveArgs: ["-i"], taskArgs: [FAKE_AGENT], promptMode: "stdin", envNames: [], enabled: true });
  }
}
