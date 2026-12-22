import { DeckError } from "./errors.ts";

/**
 * Normalises a path owned by a task: relative to the project, forward slashes, no `..`.
 * Returns "" for the project root.
 */
export function normalizeOwnedPath(input: string): string {
  const raw = input.trim().replaceAll("\\", "/");
  if (raw.startsWith("/") || /^[a-z]:/i.test(raw) || raw.includes("\0")) throw new DeckError("PATH_OUTSIDE", input);
  const parts: string[] = [];
  for (const part of raw.split("/")) {
    // Windows ignores trailing dots and spaces, so "src." and "src" are the same folder.
    if (/^[. ]{2,}$/.test(part)) throw new DeckError("PATH_OUTSIDE", input);
    const clean = part.replace(/[. ]+$/, "");
    if (clean === "") continue;
    if (clean.includes(":")) throw new DeckError("PATH_OUTSIDE", input);
    parts.push(clean);
  }
  return parts.join("/");
}

/** Normalises a list and removes duplicates. A list containing the root means the whole project. */
export function normalizeOwnedPaths(inputs: string[]): string[] {
  const result = new Map<string, string>();
  for (const input of inputs) {
    if (input.trim() === "") continue;
    const path = normalizeOwnedPath(input);
    if (path === "") return [];
    result.set(key(path), path);
  }
  return [...result.values()];
}

/** Windows file names are case-insensitive. */
function key(path: string): string {
  return path.normalize("NFC").toLowerCase();
}

export function contains(owner: string, path: string): boolean {
  const a = key(owner);
  const b = key(path);
  return a === "" || a === b || b.startsWith(a + "/");
}

/** True when two owned path lists touch the same files. An empty list owns the whole project. */
export function overlaps(a: string[], b: string[]): boolean {
  if (a.length === 0 || b.length === 0) return true;
  return a.some((x) => b.some((y) => contains(x, y) || contains(y, x)));
}

export function isOwned(owned: string[], path: string): boolean {
  return owned.length === 0 || owned.some((owner) => contains(owner, path));
}
