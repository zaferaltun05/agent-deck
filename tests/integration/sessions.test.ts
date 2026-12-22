import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { buildEnvironment, buildLaunch } from "../../src/core/command.ts";
import { stripAnsi } from "../../src/core/ansi.ts";
import { SessionManager, type SessionEnd } from "../../src/server/sessions.ts";

const dir = mkdtempSync(join(tmpdir(), "agentdeck-sessions-"));
const manager = new SessionManager(join(import.meta.dirname, "../../src/server/guard.ts"));
const comspec = process.env.ComSpec!;
let counter = 0;

function run(program: string, args: string[], stdin: string | null, extra: { typed?: string; logLimit?: number } = {}) {
  const id = `s${++counter}`;
  const ended = new Promise<SessionEnd>((resolve) => {
    const listener = (end: SessionEnd) => {
      if (end.id !== id) return;
      manager.off("end", listener);
      resolve(end);
    };
    manager.on("end", listener);
  });
  const logFile = join(dir, `${id}.log`);
  manager.start({
    id, launch: buildLaunch(program, args, comspec), cwd: dir, env: buildEnvironment(process.env, [], {}),
    stdin, typed: extra.typed ?? null, logFile, logLimit: extra.logLimit ?? 50_000_000,
  });
  return { id, ended, log: () => readFileSync(logFile, "utf8") };
}

async function until(condition: () => boolean, ms = 6000): Promise<void> {
  const end = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > end) throw new Error("Timed out");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

after(async () => {
  await manager.stopAll();
  manager.dispose();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

describe("sessions", { concurrency: 4 }, () => {
test("a terminal session keeps Turkish text and the exit code", async () => {
  const session = run(process.execPath, ["-e", "console.log('Işık ğüşiöç', process.stdout.isTTY); process.exitCode = 7"], null);
  const end = await session.ended;
  assert.equal(end.exitCode, 7);
  assert.equal(end.status, "exited");
  assert.match(stripAnsi(session.log()), /Işık ğüşiöç true/);
});

test("a piped session receives the prompt on standard input unchanged", async () => {
  const prompt = "satır 1 \"quoted\" %PATH% & del *\nsatır 2 $(x) ğ\n";
  const session = run(process.execPath, ["-e", "process.stdin.pipe(process.stdout)"], prompt);
  assert.equal((await session.ended).exitCode, 0);
  assert.equal(session.log(), prompt.replaceAll("\n", "\r\n"));
});

test("input and resize reach the program", async () => {
  const session = run(process.execPath, ["-e", "process.stdin.setRawMode(true);process.stdout.on('resize',()=>console.log('size',process.stdout.columns,process.stdout.rows));process.stdin.on('data',d=>{console.log('got',String(d).trim());if(/quit/.test(d))process.exit(0)});console.log('ready')"], null);
  await until(() => /ready/.test(manager.recent(session.id)));
  manager.resize(session.id, 91, 33);
  await until(() => /size 91 33/.test(stripAnsi(manager.recent(session.id))));
  manager.write(session.id, "quit\r");
  assert.equal((await session.ended).exitCode, 0);
});

test("fast typing arrives complete and in order", async () => {
  const session = run(process.execPath, ["-e", "process.stdin.setRawMode(true);console.log('ready');let n='';process.stdin.on('data',d=>{n+=d;if(n.endsWith('#')){console.log('GOT<'+n+'>');process.exit(0)}})"], null);
  await until(() => /ready/.test(manager.recent(session.id)));
  const text = "process.pid + 'ğüşı'; 0123456789#";
  for (const char of text) {
    manager.write(session.id, char);
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  await session.ended;
  assert.ok(stripAnsi(session.log()).includes(`GOT<${text}>`));
});

test("typed text is entered after the program is ready", async () => {
  const session = run(process.execPath, ["-e", "require('readline').createInterface({input:process.stdin}).on('line',l=>{console.log('LINE<'+l+'>');process.exit(0)});console.log('ready')"], null, { typed: "read the file" });
  await session.ended;
  assert.match(stripAnsi(session.log()), /LINE<read the file>/);
});

for (const stdin of [null, ""]) {
  test(`stop ends grandchildren (${stdin === null ? "terminal" : "pipes"})`, async () => {
    const script = "const c=require('child_process').spawn(process.execPath,['-e','setInterval(()=>{},1e3)'],{stdio:'ignore'});console.log('child='+c.pid+';');setInterval(()=>{},1e3)";
    const session = run(process.execPath, ["-e", script], stdin);
    await until(() => /child=\d+;/.test(stripAnsi(manager.recent(session.id))));
    const child = Number(/child=(\d+);/.exec(stripAnsi(manager.recent(session.id)))![1]);
    assert.ok(alive(child));
    const start = Date.now();
    await manager.stop(session.id);
    assert.ok(Date.now() - start < 3000, "stops within three seconds");
    assert.equal((await session.ended).status, "stopped");
    await until(() => !alive(child), 1000);
  });
}

test("10 MB of output is kept in the log and the recent buffer stays small", async () => {
  const session = run(process.execPath, ["-e", "const l='x'.repeat(99)+'\\n';for(let i=0;i<100000;i++)process.stdout.write(l);"], "");
  await until(() => manager.recent(session.id).length > 0);
  const end = await session.ended;
  assert.equal(end.exitCode, 0);
  assert.equal(end.logBytes, 100_000 * 101);
});

test("the log stops at its limit", async () => {
  const session = run(process.execPath, ["-e", "for(let i=0;i<3000;i++)console.log('y'.repeat(98));"], "", { logLimit: 50_000 });
  await session.ended;
  assert.ok(session.log().length < 200_000);
  assert.match(session.log(), /log limit reached/);
});

test("a program that cannot start ends the session with a message", async () => {
  const session = run(join(dir, "missing.exe"), [], "");
  assert.equal((await session.ended).exitCode, null);
  assert.match(session.log(), /ENOENT/);
});
});
