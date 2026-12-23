import { createHash } from "node:crypto";
import type { Agent, PromptMode } from "../shared/types.ts";
import { DeckError } from "./errors.ts";

/** CreateProcess accepts 32 767 characters; leave room for the program and fixed arguments. */
export const MAX_PROMPT_ARGUMENT = 24_000;
/** Windows allows 32,767 characters for the whole command line. Quotes and backslashes take more than one. */
const MAX_QUOTED_PROMPT = 30_000;

/** Quotes one argument by the rules of the Microsoft C runtime. */
export function quoteArgument(arg: string): string {
  if (arg.includes("\0")) throw new DeckError("BAD_ARGUMENT", "NUL");
  if (arg !== "" && !/[\s"]/.test(arg)) return arg;
  let result = '"';
  let slashes = 0;
  for (const char of arg) {
    if (char === "\\") {
      slashes++;
      continue;
    }
    // Backslashes are doubled only in front of a quote.
    result += "\\".repeat(char === '"' ? slashes * 2 + 1 : slashes) + char;
    slashes = 0;
  }
  return result + "\\".repeat(slashes * 2) + '"';
}

export function isBatch(program: string): boolean {
  return /\.(cmd|bat)$/i.test(program);
}

/**
 * Quotes one argument for a batch file run by cmd.exe. There is no safe way to escape
 * quotes, percent signs or line breaks there, so those are refused.
 */
function quoteForBatch(arg: string): string {
  if (/["%\r\n\0]/.test(arg)) throw new DeckError("BATCH_ARGUMENT", arg.slice(0, 80));
  return `"${arg.replace(/\\+$/, (slashes) => slashes + slashes)}"`;
}

export interface Launch {
  /** Absolute path of the executable that is really started. */
  file: string;
  /** Complete, already quoted argument string. */
  args: string;
}

/** Builds the command line. Batch shims (npm installs) are started through cmd.exe. */
export function buildLaunch(program: string, args: string[], comspec: string): Launch {
  if (!isBatch(program)) return { file: program, args: args.map(quoteArgument).join(" ") };
  const inner = [program, ...args].map(quoteForBatch).join(" ");
  return { file: comspec, args: `/d /v:off /s /c "${inner}"` };
}

/** Text shown to the user. Placeholders stay visible because the prompt differs per task. */
export function displayCommand(program: string, args: string[]): string {
  return [program, ...args].map(quoteArgument).join(" ");
}

export interface PromptPlan {
  args: string[];
  stdin: string | null;
  type: string | null;
}

export function promptFits(agent: Pick<Agent, "promptMode">, prompt: string): boolean {
  return agent.promptMode !== "argument" || (prompt.length <= MAX_PROMPT_ARGUMENT && quoteArgument(prompt).length <= MAX_QUOTED_PROMPT);
}
export function applyPrompt(agent: Pick<Agent, "taskArgs" | "promptMode">, program: string, prompt: string, promptFile: string): PromptPlan {
  const args = [...agent.taskArgs];
  switch (agent.promptMode) {
    case "stdin":
      return { args, stdin: prompt, type: null };
    case "type":
      return { args, stdin: null, type: prompt };
    case "file":
      return { args: args.map((arg) => arg.replaceAll("{promptFile}", () => promptFile)), stdin: null, type: null };
    case "argument":
      if (isBatch(program)) throw new DeckError("BATCH_PROMPT", program);
      if (!promptFits(agent, prompt)) throw new DeckError("PROMPT_TOO_LONG", MAX_PROMPT_ARGUMENT);
      return { args: args.map((arg) => arg.replaceAll("{prompt}", () => prompt)), stdin: null, type: null };
  }
}

/** Identifies what the user approved: program, arguments, how the prompt is passed, variables and folder. */
export function approvalHash(input: {
  program: string;
  args: string[];
  promptMode: PromptMode | null;
  envNames: string[];
  folder: string;
}): string {
  const canonical = JSON.stringify([
    input.program.toLowerCase(),
    input.args,
    input.promptMode,
    input.envNames.map((name) => name.toUpperCase()).sort(),
    input.folder.toLowerCase(),
  ]);
  return createHash("sha256").update(canonical).digest("hex");
}

/** Variables a console program needs to work. Everything else must be named by the user. */
const BASE_ENVIRONMENT = new Set([
  "ALLUSERSPROFILE", "APPDATA", "COLORTERM", "COMMONPROGRAMFILES", "COMMONPROGRAMFILES(X86)", "COMMONPROGRAMW6432",
  "COMPUTERNAME", "COMSPEC", "DRIVERDATA", "HOMEDRIVE", "HOMEPATH", "LANG", "LOCALAPPDATA", "LOGONSERVER",
  "NUMBER_OF_PROCESSORS", "OS", "PATH", "PATHEXT", "PROCESSOR_ARCHITECTURE", "PROCESSOR_IDENTIFIER",
  "PROGRAMDATA", "PROGRAMFILES", "PROGRAMFILES(X86)", "PROGRAMW6432", "PSMODULEPATH", "PUBLIC", "SESSIONNAME",
  "SYSTEMDRIVE", "SYSTEMROOT", "TEMP", "TMP", "TZ", "USERDOMAIN", "USERNAME", "USERPROFILE", "WINDIR",
]);

export function buildEnvironment(source: NodeJS.ProcessEnv, names: string[], extra: Record<string, string>): Record<string, string> {
  const allowed = new Set([...BASE_ENVIRONMENT, ...names.map((name) => name.toUpperCase())]);
  const result: Record<string, string> = {};
  for (const [name, value] of Object.entries(source)) {
    if (value !== undefined && allowed.has(name.toUpperCase())) result[name] = value;
  }
  return { ...result, ...extra };
}

const RESERVED_IDS = new Set(["user", "all", "system"]);

export function validateAgent(agent: Agent): Agent {
  const text = (value: string, field: string, max: number): string => {
    const clean = value.trim();
    if (clean === "" || clean.length > max || /[\0\r\n]/.test(clean)) throw new DeckError("BAD_AGENT", field);
    return clean;
  };
  if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(agent.id) || RESERVED_IDS.has(agent.id)) throw new DeckError("BAD_AGENT", "id");
  for (const list of [agent.interactiveArgs, agent.taskArgs]) {
    if (list.length > 64 || list.some((arg) => arg.length > 4000 || /[\0\r\n]/.test(arg))) throw new DeckError("BAD_AGENT", "args");
  }
  if (agent.envNames.length > 32 || agent.envNames.some((name) => !/^[A-Za-z_][A-Za-z0-9_()]*$/.test(name))) {
    throw new DeckError("BAD_AGENT", "envNames");
  }
  const joined = agent.taskArgs.join("\n");
  if (agent.promptMode === "argument" && !joined.includes("{prompt}")) throw new DeckError("BAD_AGENT", "promptPlaceholder");
  if (agent.promptMode === "file" && !joined.includes("{promptFile}")) throw new DeckError("BAD_AGENT", "filePlaceholder");
  return { ...agent, name: text(agent.name, "name", 60), command: text(agent.command, "command", 500) };
}
