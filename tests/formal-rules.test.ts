import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, it } from "vitest";

const root = process.cwd();

/** The rule files `lsc check` proves with no file given: the first word of each line of `LemmaScript-files.txt`. */
const listed = readFileSync(join(root, "LemmaScript-files.txt"), "utf8").split(/\r?\n/u)
  .map((line) => line.trim().split(/\s+/u)[0] ?? "").filter((file) => file !== "");

/** Every TypeScript file under `src` that carries a LemmaScript contract. */
function contracted(folder = "src"): string[] {
  return readdirSync(join(root, folder), { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return contracted(path);
    return entry.name.endsWith(".ts") && /^\s*\/\/@ (?:requires|ensures)\b/mu.test(readFileSync(join(root, path), "utf8"))
      ? [relative(root, join(root, path)).replaceAll("\\", "/")] : [];
  });
}

it("lists every file with a LemmaScript contract in LemmaScript-files.txt, and nothing else", () => {
  expect([...listed].sort()).toEqual(contracted().sort());
});

it("documents every listed rule in Proved rules", () => {
  const page = readFileSync(join(root, "docs", "reference", "proved-rules.md"), "utf8");
  expect(listed.filter((file) => !page.includes(`(../../${file})`))).toEqual([]);
});
