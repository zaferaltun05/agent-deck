import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, lstatSync } from "node:fs";
import { join } from "node:path";
import { isOwned } from "../core/paths.ts";
import type { GitFile, GitStatus } from "../shared/types.ts";
import { resolveProgram } from "./agents.ts";

const FIXED = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "core.quotepath=false", "-c", "core.pager=", "-c", "color.ui=false"];
const DIFF = ["--no-ext-diff", "--no-textconv", "--no-color"];
const MAX_OUTPUT = 20 * 1024 * 1024;

class GitError extends Error {}

/** Runs git with fixed options: read only, no prompts, no helpers from the repository. */
function git(folder: string, args: string[], okCodes = [0]): Promise<string> {
  const program = resolveProgram("git");
  if (!program) return Promise.reject(new GitError("noGit"));
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(process.env)) if (!/^GIT_/i.test(name)) env[name] = value;
  Object.assign(env, { GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0", LC_ALL: "C" });
  return new Promise((resolve, reject) => {
    execFile(program, [...FIXED, ...args], { cwd: folder, env, windowsHide: true, timeout: 15_000, maxBuffer: MAX_OUTPUT, encoding: "utf8" }, (error, stdout, stderr) => {
      const code = error === null ? 0 : error.code;
      if (typeof code === "number" && okCodes.includes(code)) resolve(stdout);
      else reject(new GitError(/not a git repository/i.test(stderr) ? "notRepository" : (stderr.trim() || error?.message || "git failed").slice(0, 500)));
    });
  });
}

/** Parses `git status --porcelain=v1 -z`. */
export function parseStatus(output: string): GitFile[] {
  const fields = output.split("\0");
  const files: GitFile[] = [];
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i]!;
    if (field.length < 4) continue;
    const x = field[0]!;
    const y = field[1]!;
    const path = field.slice(3);
    const code = x + y;
    const renamed = x === "R" || x === "C" || y === "R" || y === "C";
    const oldPath = renamed ? (fields[++i] ?? null) : null;
    const state: GitFile["state"] =
      code === "??" ? "untracked"
      : x === "U" || y === "U" || code === "AA" || code === "DD" ? "conflicted"
      : renamed ? "renamed"
      : x === "A" || y === "A" ? "added"
      : x === "D" || y === "D" ? "deleted"
      : "modified";
    files.push({ path, oldPath, state, staged: x !== " " && x !== "?" });
  }
  return files;
}

/** Changed files with paths relative to `folder` (which may be below the repository root). */
async function changedFiles(folder: string): Promise<GitFile[]> {
  const [prefix, output] = await Promise.all([
    git(folder, ["rev-parse", "--show-prefix"]),
    git(folder, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--", "."]),
  ]);
  const cut = prefix.replace(/\r?\n$/, "");
  const relative = (path: string) => (path.startsWith(cut) ? path.slice(cut.length) : path);
  return parseStatus(output).map((file) => ({ ...file, path: relative(file.path), oldPath: file.oldPath && relative(file.oldPath) }));
}

export async function gitStatus(folder: string): Promise<GitStatus> {
  try {
    const files = await changedFiles(folder);
    const branch = (await git(folder, ["branch", "--show-current"])).trim();
    // Fails in a repository without commits.
    const log = await git(folder, ["log", "-n", "15", "--format=%h%x1f%s%x1f%an%x1f%aI"]).catch(() => "");
    const commits = log.split("\n").filter(Boolean).map((line) => {
      const [hash = "", subject = "", author = "", date = ""] = line.split("\x1f");
      return { hash, subject, author, date };
    });
    return { available: true, branch, files, commits };
  } catch (error) {
    const detail = (error as Error).message;
    return { available: false, reason: detail === "noGit" || detail === "notRepository" ? detail : "error", detail };
  }
}

async function diffBase(folder: string): Promise<string> {
  // The empty tree, for repositories without commits.
  return git(folder, ["rev-parse", "--verify", "--quiet", "HEAD"]).then((hash) => hash.trim(), () => "4b825dc642cb6eb9a060e54bf8d69288fbee4904");
}

/** Uncommitted changes of one file against HEAD. */
export async function gitDiff(folder: string, path: string): Promise<string> {
  const file = (await changedFiles(folder)).find((candidate) => candidate.path === path);
  if (!file) return "";
  if (file.state === "untracked") return git(folder, ["diff", ...DIFF, "--no-index", "--", "/dev/null", path], [0, 1]);
  const specs = [path, ...(file.oldPath ? [file.oldPath] : [])].map((name) => `:(literal)${name}`);
  return git(folder, ["diff", ...DIFF, "-M", await diffBase(folder), "--", ...specs]);
}

/** Uncommitted changes in the owned paths, for a reviewer. Null without Git. */
export async function gitDiffOwned(folder: string, owned: string[], limit = 200_000): Promise<string | null> {
  try {
    const parts: string[] = [];
    let size = 0;
    for (const file of await changedFiles(folder)) {
      if (!isOwned(owned, file.path)) continue;
      if (size > limit) break;
      const diff = await gitDiff(folder, file.path);
      parts.push(diff);
      size += diff.length;
    }
    return parts.join("");
  } catch {
    return null;
  }
}

export interface FolderState {
  head: string;
  files: Map<string, string>;
}

function hashFile(path: string): Promise<string> {
  return new Promise((resolve) => {
    try {
      const info = lstatSync(path);
      if (!info.isFile()) return resolve("other");
      // Very large files are compared by size and time.
      if (info.size > 50 * 1024 * 1024) return resolve(`${info.size}:${info.mtimeMs}`);
    } catch {
      return resolve("missing");
    }
    const hash = createHash("sha1");
    createReadStream(path).on("data", (chunk) => hash.update(chunk)).on("error", () => resolve("unreadable")).on("end", () => resolve(hash.digest("hex")));
  });
}

/** Records the content of every changed file, so that a later call can tell what a run changed. */
export async function captureState(folder: string): Promise<FolderState | null> {
  try {
    const files = new Map<string, string>();
    for (const file of await changedFiles(folder)) {
      files.set(file.path, await hashFile(join(folder, file.path)));
      if (file.oldPath) files.set(file.oldPath, "missing");
    }
    return { head: await diffBase(folder), files };
  } catch {
    return null;
  }
}

/** Paths that changed between two captures, including changes that were committed in between. */
export async function changedBetween(folder: string, before: FolderState, after: FolderState): Promise<string[]> {
  const changed = new Set<string>();
  for (const [path, hash] of after.files) if (before.files.get(path) !== hash) changed.add(path);
  // A file that was dirty and is now clean was committed or restored.
  for (const path of before.files.keys()) if (!after.files.has(path)) changed.add(path);
  if (before.head !== after.head) {
    const output = await git(folder, ["diff", ...DIFF, "--name-only", "--relative", "-z", before.head, after.head]).catch(() => "");
    for (const path of output.split("\0")) if (path) changed.add(path);
  }
  return [...changed].sort();
}
