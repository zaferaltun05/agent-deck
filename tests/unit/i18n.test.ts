import assert from "node:assert/strict";
import { test } from "node:test";
import { en, type Key, tr, translator } from "../../src/ui/i18n.ts";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

test("both languages have the same keys and placeholders", () => {
  assert.deepEqual(Object.keys(tr).sort(), Object.keys(en).sort());
  const names = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
  for (const key of Object.keys(en) as Key[]) {
    assert.ok(tr[key].trim() !== "", key);
    assert.deepEqual(names(tr[key]), names(en[key]), key);
  }
});

test("every error code of the server has a text", () => {
  const root = join(import.meta.dirname, "../../src");
  const internal = new Set(["CLOSING", "STOPPED", "COMMAND", "BAD_TOKEN", "BAD_CODE", "FORBIDDEN", "APPROVAL_NEEDED", "TASK_WAITS", "NOT_A_TASK", "NOT_A_REVIEW", "MESSAGE_LIMIT", "BAD_ARGUMENT"]);
  for (const folder of ["core", "server"]) for (const file of readdirSync(join(root, folder))) {
    for (const [, code] of readFileSync(join(root, folder, file), "utf8").matchAll(/(?:DeckError|fail)\("([A-Z_]+)"/g)) {
      assert.ok(`error.${code}` in en || internal.has(code!), `${file}: ${code}`);
    }
  }
});

test("unknown placeholders are shown literally", () => {
  assert.equal(translator("en")("agent.mode.argument"), "Argument: {prompt}");
  assert.equal(translator("tr")("project.progress", { done: 1, all: 2 }), "2 görevden 1 tamamlandı");
});
