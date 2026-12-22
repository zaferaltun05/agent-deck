// A stand-in for an AI command-line tool. Follows "FAKE:" lines of the prompt; used only by tests and the demo.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { text } from "node:stream/consumers";

const [mode, value] = process.argv.slice(2);
const prompt = mode === "--file" ? readFileSync(value, "utf8") : mode === "--prompt" ? value : await text(process.stdin);
const tool = (...args) => execFileSync(process.execPath, [join(import.meta.dirname, "../../bin/deckmsg.mjs"), ...args], { encoding: "utf8" });
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

if (prompt.includes("reviewing the work")) {
  console.log("\u001b[36mreviewing\u001b[0m");
  if (/FAKE: silent-review/.test(prompt)) process.exit(0);
  if (/FAKE: strict/.test(prompt) && !prompt.includes("[changesRequested")) tool("changes", "Add the missing part.");
  else tool("approve", prompt.includes("```diff") ? "Looks correct, diff read." : "Looks correct.");
  process.exit(0);
}

console.log("\u001b[32mworking\u001b[0m ğüşıöç");
for (const [, action, rest] of prompt.matchAll(/^FAKE: ([\w-]+) ?(.*)$/gm)) {
  if (action === "write") {
    const [path, ...content] = rest.split(" ");
    mkdirSync(dirname(join(process.cwd(), path)), { recursive: true });
    writeFileSync(join(process.cwd(), path), `${content.join(" ")}${prompt.includes("[changesRequested") ? " (fixed)" : ""}\n`);
    console.log(`wrote ${path}`);
  } else if (action === "sleep") await pause(Number(rest));
  else if (action === "say") console.log(rest);
  else if (action === "send") {
    const [to, ...body] = rest.split(" ");
    tool("send", to, body.join(" "));
  } else if (action === "wait") console.log(tool("wait", rest));
  else if (action === "env") console.log(`${rest}=${process.env[rest] ?? "(not set)"}`);
  else if (action === "exit") process.exit(Number(rest));
}
if (prompt.includes("Unread messages")) console.log(prompt.slice(prompt.indexOf("## Unread messages"), prompt.indexOf("## Team tool")));
tool("done", "Finished the fake work.");
