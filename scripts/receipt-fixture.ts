import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/**
 * The receipt each given Tesota checkout writes for one fixed repository,
 * so a change meant to keep behavior can show its receipts are the same.
 * The repository changes a proved contract, a test, a modeled file and a
 * plain file, so the receipt holds a proof, contract strength, a project
 * command, a test's exercise, a model check, a weakening flag and coverage.
 * It needs Dafny on the `PATH`.
 *
 *   bun scripts/receipt-fixture.ts <checkout> [<other checkout>]
 *
 * With one checkout it prints that checkout's receipt: the Statement
 * `--json` writes, then the Markdown. With two it compares their receipts
 * and exits 1 at the first line that differs. Only what differs between two
 * runs of the same code is replaced (`normalized`).
 */

const date = "2026-01-01T00:00:00Z";
const owner = "fixture@example.invalid";

const clamp = (extra: string): string => "//@ requires lo <= hi\n//@ ensures \\result >= lo && \\result <= hi\n" +
  "export function clamp(x: number, lo: number, hi: number): number {\n  if (x < lo) return lo;\n  if (x > hi) return hi;\n  return x;\n}\n" + extra;

const clampTest = (assertions: string): string => "import assert from \"node:assert\";\nimport { test } from \"node:test\";\n" +
  `import { clamp } from "../src/clamp.ts";\ntest("clamp", () => {\n${assertions}});\n`;

const counter = (step: number): string => `export function increment(count: number): number {\n  return count + ${step};\n}\n`;

/** The guide's two workers and a counter (docs/guides/model-checking.md), with no confirmed commit. */
const counterModel = "(* tesota-model\n   covers: src/counter.ts increment\n   invariant: NoLostUpdate\n" +
  "   atomic: each read and each write of the stored count\n   omits: crashes; more than two workers\n" +
  "   fault: models/CounterNoLock.cfg the lock removed\n*)\n---- MODULE Counter ----\nEXTENDS Naturals\nCONSTANT UseLock\n" +
  "VARIABLES count, pc, seen, holder\n\nWorkers == {1, 2}\nvars == <<count, pc, seen, holder>>\n\n" +
  "Init == /\\ count = 0\n        /\\ pc = [w \\in Workers |-> \"read\"]\n        /\\ seen = [w \\in Workers |-> 0]\n        /\\ holder = 0\n\n" +
  "Read(w) == /\\ pc[w] = \"read\"\n           /\\ UseLock => holder = 0\n           /\\ holder' = IF UseLock THEN w ELSE holder\n" +
  "           /\\ seen' = [seen EXCEPT ![w] = count]\n           /\\ pc' = [pc EXCEPT ![w] = \"write\"]\n           /\\ UNCHANGED count\n\n" +
  "Write(w) == /\\ pc[w] = \"write\"\n            /\\ count' = seen[w] + 1\n            /\\ holder' = IF UseLock THEN 0 ELSE holder\n" +
  "            /\\ pc' = [pc EXCEPT ![w] = \"done\"]\n            /\\ UNCHANGED seen\n\n" +
  "Finished == /\\ \\A w \\in Workers : pc[w] = \"done\"\n            /\\ UNCHANGED vars\n\n" +
  "Next == (\\E w \\in Workers : Read(w) \\/ Write(w)) \\/ Finished\n\n" +
  "NoLostUpdate == (\\A w \\in Workers : pc[w] = \"done\") => count = 2\n====\n";

const base: Readonly<Record<string, string>> = {
  "package.json": `${JSON.stringify({ name: "fixture", type: "module", scripts: { test: "node --test" } }, null, 2)}\n`,
  "src/clamp.ts": clamp(""),
  "test/clamp.test.mjs": clampTest("  assert.equal(clamp(5, 0, 3), 3);\n  assert.equal(clamp(-1, 0, 3), 0);\n"),
  "src/counter.ts": counter(1),
  "models/Counter.tla": counterModel,
  "models/Counter.cfg": "CONSTANT UseLock = TRUE\nINIT Init\nNEXT Next\n",
  "models/CounterNoLock.cfg": "CONSTANT UseLock = FALSE\nINIT Init\nNEXT Next\n",
  "notes.md": "# Notes\n",
};

const change: Readonly<Record<string, string>> = {
  "src/clamp.ts": clamp("\n//@ ensures \\result >= 0\nexport function magnitude(x: number): number {\n  return x < 0 ? -x : x;\n}\n\n" +
    "export const unit = 1;\n"),
  "test/clamp.test.mjs": clampTest("  assert.equal(clamp(5, 0, 3), 3);\n"),
  "test/magnitude.test.mjs": "import assert from \"node:assert\";\nimport { test } from \"node:test\";\n" +
    "import { magnitude } from \"../src/clamp.ts\";\ntest(\"magnitude\", () => {\n  assert.equal(magnitude(-2), 2);\n});\n",
  "src/counter.ts": counter(1).replace("return", "// One step.\n  return"),
  "notes.md": "# Notes\n\nClamp and magnitude.\n",
};

/** Git and Tesota run without the machine's own Git configuration, so its hooks, signing or line endings can't change the fixture. */
const isolated = { GIT_CONFIG_GLOBAL: join(tmpdir(), "tesota-receipt-fixture-no-gitconfig"), GIT_CONFIG_NOSYSTEM: "1" };

function run(command: string, args: readonly string[], cwd: string): string {
  const env = { ...process.env, ...isolated, GIT_AUTHOR_NAME: "Fixture", GIT_AUTHOR_EMAIL: owner, GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_NAME: "Fixture", GIT_COMMITTER_EMAIL: owner, GIT_COMMITTER_DATE: date };
  const ran = spawnSync(command, [...args], { cwd, env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (ran.error !== undefined) throw ran.error;
  // `tesota verify` exits 1 or 4 with a receipt; anything else wrote none.
  if (ran.status !== 0 && !(command === "bun" && (ran.status === 1 || ran.status === 4))) {
    throw new Error(`${command} ${args.join(" ")} exited ${ran.status}:\n${ran.stderr}`);
  }
  return ran.stdout;
}

function write(root: string, files: Readonly<Record<string, string>>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), content);
  }
}

/** The fixed repository in a new folder: the base commit, then the change committed on it. */
function fixture(): { readonly root: string; readonly base: string } {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "tesota-receipt-fixture-")));
  run("git", ["init", "-q"], root);
  run("git", ["config", "core.autocrlf", "false"], root);
  write(root, base);
  run("git", ["add", "-A"], root);
  run("git", ["commit", "-qm", "base"], root);
  const baseCommit = run("git", ["rev-parse", "HEAD"], root).trim();
  write(root, change);
  run("git", ["add", "-A"], root);
  run("git", ["commit", "-qm", "change"], root);
  return { root, base: baseCommit };
}

/**
 * What differs between two runs of the same code, replaced: the times and
 * durations, Tesota's own commit in its version, and the fixture's folder.
 */
function normalized(text: string, root: string): string {
  const folders = [root, root.replaceAll("\\", "/"), root.replaceAll("\\", "\\\\")];
  return folders.reduce((out, folder) => out.replaceAll(folder, "<fixture>"), text)
    .replace(/"(startedAt|settledAt|createdAt|startTimestamp|endTimestamp)": "[^"]*"/gu, "\"$1\": \"<time>\"")
    .replace(/"durationMs": \d+(?:\.\d+)?/gu, "\"durationMs\": 0")
    .replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z/gu, "<time>")
    .replace(/(\d+\.\d+\.\d+-[\w.]+)\+[0-9a-f]{8}(?:\.dirty)?/gu, "$1+<commit>")
    .replace(/· \d+\.\ds\b/gu, "· <seconds>")
    .replace(/· \d+:\d\d\b/gu, "· <clock>")
    // Node's test runner prints each test's time and the run's.
    .replace(/\(\d+(?:\.\d+)?ms\)/gu, "(<ms>)")
    .replace(/duration_ms \d+(?:\.\d+)?/gu, "duration_ms <ms>")
    // TLC prints its random fingerprint and seed, its memory and process, its temporary folder, and when it ran.
    .replace(/with fp \d+ and seed -?\d+/gu, "with fp <fp> and seed <seed>")
    .replace(/\d+MB heap and \d+MB offheap memory \[pid: \d+\]/gu, "<memory> [pid: <pid>]")
    .replace(/\(file:[^)]*\)/gu, "(file:<fixture>)")
    .replace(/tesota-tlc-\w+(?:\\\\|\/)tlc-\d+/gu, "<tlc folder>")
    .replace(/\(optimistic\):\s+val = [\d.E+-]+/gu, "(optimistic): val = <probability>")
    .replace(/\d{4}-\d\d-\d\d \d\d:\d\d:\d\d/gu, "<time>")
    .replace(/Finished in \d+(?:min )?\d*s/gu, "Finished in <duration>");
}

/** The receipt `checkout` writes for the fixture: its Statement, then its Markdown. */
function receipt(checkout: string): string {
  const { root, base: baseCommit } = fixture();
  try {
    const statement = join(root, "..", `${root.split(/[\\/]/u).at(-1) ?? "fixture"}.statement.json`);
    const markdown = run("bun", ["--no-env-file", join(resolve(checkout), "src", "cli.ts"), "verify", "--base", baseCommit,
      "--owner", owner, "--statement", statement], root);
    const json = readFileSync(statement, "utf8");
    rmSync(statement, { force: true });
    return normalized(`${json}\n${markdown}`, root);
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

const checkouts = process.argv.slice(2);
if (checkouts.length < 1 || checkouts.length > 2) {
  console.error("Usage: bun scripts/receipt-fixture.ts <checkout> [<other checkout>]");
  process.exit(2);
}
const [first, second] = checkouts.map(receipt);
if (second === undefined) {
  process.stdout.write(first ?? "");
} else {
  const a = (first ?? "").split("\n");
  const b = second.split("\n");
  const differing = [...Array(Math.max(a.length, b.length)).keys()].filter((k) => a[k] !== b[k]);
  if (differing.length === 0) {
    console.log(`Identical receipts: ${a.length} lines.`);
  } else {
    console.log(`Receipts differ on ${differing.length} lines:`);
    for (const k of differing) console.log(`line ${k + 1}:\n- ${a[k] ?? "(end)"}\n+ ${b[k] ?? "(end)"}`);
    process.exitCode = 1;
  }
}
