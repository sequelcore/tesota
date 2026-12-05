import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, it } from "vitest";
import { formalRules } from "../scripts/formal-check.js";

const root = process.cwd();

/** Every TypeScript file under `src` that carries a LemmaScript contract. */
function contracted(folder = "src"): string[] {
  return readdirSync(join(root, folder), { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return contracted(path);
    return entry.name.endsWith(".ts") && /^\s*\/\/@ (?:requires|ensures)\b/mu.test(readFileSync(join(root, path), "utf8"))
      ? [relative(root, join(root, path)).replaceAll("\\", "/")] : [];
  });
}

it("lists every file with a LemmaScript contract for formal:check, and nothing else", () => {
  expect(formalRules(root).map(({ file }) => file).sort()).toEqual(contracted().sort());
});

it("documents every listed rule in Proved rules", () => {
  const page = readFileSync(join(root, "docs", "reference", "proved-rules.md"), "utf8");
  expect(formalRules(root).map(({ file }) => file).filter((file) => !page.includes(`(../../${file})`))).toEqual([]);
});

it("reads LemmaScript's list format: a path, an optional time limit in seconds, then Dafny flags", () => {
  expect(formalRules(root, "a.ts\n\n  b.ts 120 --isolate-assertions\n")).toEqual([
    { file: "a.ts", flags: [] },
    { file: "b.ts", flags: ["--time-limit=120", "--extra-flags=--isolate-assertions"] },
  ]);
});
