// Lets an agent talk to its team. Works only inside a session started by AgentDeck.
import { text } from "node:stream/consumers";

const USAGE = `Usage:
  deckmsg team                              list agents and tasks
  deckmsg send <agent-id|all|user> <text>   send a message ("-" reads the text from standard input)
  deckmsg inbox                             show unread messages
  deckmsg wait [seconds]                    wait for a message (default 60, at most 300)
  deckmsg done <summary>                    report that the task is finished
  deckmsg approve [reason]                  verdict of a reviewer
  deckmsg changes <what to fix>             verdict of a reviewer`;

const [action, ...rest] = process.argv.slice(2);
const { AGENTDECK_URL: url, AGENTDECK_SESSION: token } = process.env;

async function call(name, body = {}) {
  const response = await fetch(`${url}/agent/${name}`, {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(`${result.code}${result.detail ? `: ${JSON.stringify(result.detail)}` : ""}`);
  return result;
}
const words = async (parts) => (parts.length === 1 && parts[0] === "-" ? text(process.stdin) : parts.join(" "));
const show = (messages) => console.log(messages.length === 0 ? "No new messages." : messages.map((m) => `[${m.createdAt}] ${m.from} -> ${m.to}: ${m.body}`).join("\n"));

try {
  if (!url || !token) throw new Error("This is not an AgentDeck session.");
  if (action === "team") console.log(JSON.stringify(await call("team"), null, 2));
  else if (action === "inbox") show(await call("inbox"));
  else if (action === "wait") show(await call("wait", { seconds: Number(rest[0] ?? 60) }));
  else if (action === "send" && rest.length >= 2) {
    await call("send", { to: rest[0], body: await words(rest.slice(1)) });
    console.log("Sent.");
  } else if (["done", "approve", "changes"].includes(action)) {
    await call(action, { note: await words(rest) });
    console.log("Recorded.");
  } else {
    console.error(USAGE);
    process.exitCode = 2;
  }
} catch (error) {
  console.error(`deckmsg: ${error.message}`);
  process.exitCode = 1;
}
