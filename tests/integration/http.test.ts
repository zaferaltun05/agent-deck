import assert from "node:assert/strict";
import { request } from "node:http";
import { after, before, describe, test } from "node:test";
import { WebSocket } from "ws";
import type { ServerMessage } from "../../src/shared/types.ts";
import { approve, createFixture, type Fixture, until } from "../helpers.ts";

let f: Fixture;
let base = "";
let token = "";

function send(path: string, options: { method?: string; headers?: Record<string, string>; body?: unknown } = {}): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const call = request(base + path, {
      agent: false, method: options.method ?? "GET",
      headers: { ...(options.body === undefined ? {} : { "Content-Type": "application/json" }), Authorization: `Bearer ${token}`, ...options.headers },
    }, (response) => {
      let text = "";
      response.setEncoding("utf8").on("data", (part) => (text += part)).on("end", () => {
        let body: any = text;
        try {
          body = JSON.parse(text);
        } catch { /* plain text */ }
        resolve({ status: response.statusCode!, body });
      });
    });
    call.on("error", reject);
    call.end(options.body === undefined ? undefined : JSON.stringify(options.body));
  });
}

before(async () => {
  f = await createFixture();
  base = `http://127.0.0.1:${f.web.port}`;
  const code = f.web.launchUrl().split("#code=")[1];
  token = (await send("/api/login", { method: "POST", body: { code } })).body.token;
  assert.equal((await send("/api/login", { method: "POST", body: { code } })).status, 401, "a code works once");
});
after(() => f.close());

describe("web server", () => {
  test("rejects missing tokens, foreign hosts and foreign origins", async () => {
    assert.equal((await send("/api/snapshot")).status, 200);
    assert.equal((await send("/api/snapshot", { headers: { Authorization: "" } })).status, 401);
    assert.equal((await send("/api/snapshot", { headers: { Host: "evil.example" } })).status, 403);
    assert.equal((await send("/api/snapshot", { headers: { Origin: "https://evil.example" } })).status, 403);
    assert.equal((await send("/api/launch", { method: "POST" })).status, 401);
    assert.equal((await send("//")).status, 404);
    assert.equal((await send("/agent/team", { method: "POST" })).status, 401, "the page token is not an agent token");
    assert.equal((await send("/..%2f..%2fpackage.json")).status, 404);
    assert.equal((await send("/package.json")).status, 404);
  });

  test("validates input and explains errors", async () => {
    const tasks = `/api/projects/${f.project.id}/tasks`;
    const good = { title: "T", prompt: "P", agentId: "ada", reviewerId: null, paths: ["src"], dependsOn: [], maxAttempts: 1 };
    assert.equal((await send(tasks, { method: "POST", body: good })).status, 200);
    assert.deepEqual((await send(tasks, { method: "POST", body: { ...good, paths: ["../x"] } })).body, { code: "PATH_OUTSIDE", detail: "../x" });
    assert.equal((await send(tasks, { method: "POST", body: { ...good, title: 5 } })).body.code, "BAD_REQUEST");
    assert.equal((await send(tasks, { method: "POST", body: { ...good, agentId: "nobody" } })).status, 404);
    assert.equal((await send("/api/settings", { method: "PUT", body: { theme: "pink" } })).body.code, "BAD_SETTINGS");
    assert.equal((await send("/api/projects", { method: "POST", body: { name: "x", folder: "\\\\server\\share" } })).body.code, "BAD_FOLDER");
    assert.equal((await send("/api/projects", { method: "POST", body: { name: "x", folder: f.project.folder } })).body.code, "FOLDER_USED");
    assert.equal((await send(tasks, { method: "POST", body: { ...good, prompt: "x".repeat(2_000_000) } })).status, 413);
    assert.match((await send(`/api/projects/${f.project.id}/report`)).body, /^# Work report/);
    assert.ok((await send(`/api/browse?path=${encodeURIComponent(f.dir)}`)).body.folders.includes(f.project.folder));
  });

  test("the socket needs a token and streams a terminal", async () => {
    const refused = new WebSocket(`ws://127.0.0.1:${f.web.port}/ws`, { origin: "https://evil.example" });
    await new Promise((resolve) => refused.on("error", resolve));
    const wrong = new WebSocket(`ws://127.0.0.1:${f.web.port}/ws`, { origin: base });
    wrong.on("open", () => wrong.send(JSON.stringify({ type: "auth", token: "x" })));
    assert.equal(await new Promise((resolve) => wrong.on("close", resolve)), 4001);

    approve(f.deck, f.project, "ada", "terminal");
    const { body: session } = await send(`/api/projects/${f.project.id}/terminals`, { method: "POST", body: { agentId: "ada" } });
    const socket = new WebSocket(`ws://127.0.0.1:${f.web.port}/ws`, { origin: base });
    let output = "";
    socket.on("message", (raw) => {
      const message = JSON.parse(String(raw)) as ServerMessage;
      if (message.type === "ready") socket.send(JSON.stringify({ type: "watch", sessionIds: [session.id] }));
      if (message.type === "data" || message.type === "reset") output += message.data;
    });
    socket.on("open", () => socket.send(JSON.stringify({ type: "auth", token })));
    await until(() => output.includes(">"));
    socket.send(JSON.stringify({ type: "input", sessionId: session.id, data: "20+3\r" }));
    await until(() => output.includes("23"));
    socket.close();
    assert.equal((await send(`/api/sessions/${session.id}/stop`, { method: "POST" })).status, 200);
  });
});
