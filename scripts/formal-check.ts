import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/**
 * `bun run formal:check`: proves every rule in `LemmaScript-files.txt` with
 * `lsc check --backend=dafny`, and names every rule that fails. `lsc check`
 * with no file reads the same list but stops at the first failure.
 */

/** One rule from the list, with the `lsc` flags its line gives. */
export interface FormalRule { readonly file: string; readonly flags: readonly string[] }

/**
 * The rules in `LemmaScript-files.txt` under `root`, or in `text` when given,
 * in LemmaScript's format: a path, then optionally a time limit in seconds,
 * then flags for Dafny.
 */
export function formalRules(root: string, text: string = readFileSync(join(root, "LemmaScript-files.txt"), "utf8")): FormalRule[] {
  return text.split(/\r?\n/u).map((line) => line.trim()).filter((line) => line !== "").map((line) => {
    const [file = "", second, ...rest] = line.split(/\s+/u);
    const limit = second !== undefined && /^[1-9]\d*$/u.test(second);
    const dafny = limit ? rest : [second, ...rest].filter((flag) => flag !== undefined);
    return { file, flags: [...limit ? [`--time-limit=${second}`] : [], ...dafny.length === 0 ? [] : [`--extra-flags=${dafny.join(" ")}`]] };
  });
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = fileURLToPath(new URL("..", import.meta.url));
  // LemmaScript's own entry point, run by this runtime, so no shell has to find `lsc`.
  const lsc = join(root, "node_modules", "lemmascript", "tools", "dist", "lsc.js");
  const failed = formalRules(root).filter(({ file, flags }) => {
    console.log(`\n== ${file}`);
    return spawnSync(process.execPath, [lsc, "check", "--backend=dafny", ...flags, file], { cwd: root, stdio: "inherit" }).status !== 0;
  });
  if (failed.length > 0) {
    console.error(`\nformal:check: ${failed.length} rule(s) failed:\n${failed.map(({ file }) => `  ${file}`).join("\n")}`);
    process.exit(1);
  }
  console.log("\nformal:check: every rule proved.");
}
