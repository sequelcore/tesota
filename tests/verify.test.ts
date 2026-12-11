import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { verifyCommand } from "../src/verify/verify.js";
import { commit, git, priceTest, repository, testedProject, useSettleHarness, write } from "./settle-harness.js";
import { temporaryFolder } from "./temporary-folder.js";

useSettleHarness();

/** `tesota verify` in `root` with `args`, and what it wrote. */
async function verify(root: string, ...args: string[]): Promise<{ code: number; out: string; error: string }> {
  let out = "";
  let error = "";
  const code = await verifyCommand(args, root, { out: (text) => { out += text; }, error: (text) => { error += text; } });
  return { code, out, error };
}

const head = (root: string): string => spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).stdout.trim();

/** `math.ts` whose `add` has this body. */
const math = (body: string): string => `export const add = (a: number, b: number): number => ${body};\n`;

/** A Bun project whose committed `add` subtracts; its root and commit. */
function bunProject(): { root: string; base: string } {
  const root = repository({ "math.ts": math("a - b"),
    "package.json": JSON.stringify({ name: "math", private: true, scripts: { test: "bun test" } }) });
  return { root, base: head(root) };
}

/** `add` with this body, and a new test that expects it to add. */
const addition = (body: string): Record<string, string> => ({
  "math.ts": math(body),
  "math.test.ts": "import { expect, test } from \"bun:test\";\nimport { add } from \"./math\";\n\ntest(\"adds\", () => { expect(add(1, 2)).toBe(3); });\n" });

it("verifies a committed change against its base, crediting the test that exercises it", async () => {
  const { root, base } = bunProject();
  write(root, addition("a + b"));
  commit(root, "the change");
  const { code, out, error } = await verify(root, "--base", base, "--json", "--owner", "octocat");
  expect(error).toBe("");
  expect(code).toBe(0);
  const statement = JSON.parse(out) as { subject: { digest: { gitCommit: string } }[]; predicate: { result: string; traceId?: string;
    custom: { receipt: { version: number; codeEvidence: { exercises: { path: string; sources?: string[] }[] } } } } };
  expect(statement.subject[0]?.digest.gitCommit).toBe(head(root));
  expect(statement.predicate.result).toBe("COMPLETED");
  expect(statement.predicate.traceId).toBeUndefined();
  expect(statement.predicate.custom.receipt.version).toBe(4);
  expect(statement.predicate.custom.receipt.codeEvidence.exercises.map(({ path, sources }) => [path, sources])).toEqual([["math.test.ts", ["math.ts"]]]);
}, 60_000);

it("fails when a test fails, and writes the receipt as Markdown without --json", async () => {
  const { root, base } = bunProject();
  write(root, addition("a * b"));
  commit(root, "the change");
  const { code, out } = await verify(root, "--base", base, "--owner", "octocat");
  expect(code).toBe(1);
  expect(out).toContain("## Tesota receipt");
  expect(out).not.toContain("session `");
  expect(out).not.toContain("generation");
}, 60_000);

it("writes the Statement to a file with --statement, beside the Markdown receipt, and nothing when it cannot", async () => {
  const { root, base } = bunProject();
  write(root, addition("a * b"));
  commit(root, "the change");
  const file = join(temporaryFolder("tesota-statement-"), "statement.json");
  const { code, out } = await verify(root, "--base", base, "--owner", "octocat", "--statement", file);
  expect(code).toBe(1);
  expect(out).toContain("## Tesota receipt");
  const statement = JSON.parse(readFileSync(file, "utf8")) as { predicate: { result: string; custom: { standing: string } } };
  expect(statement.predicate).toMatchObject({ result: "FAILED", custom: { standing: "failed" } });
  const unwritable = await verify(root, "--base", base, "--owner", "octocat", "--statement", join(file, "inside-a-file.json"));
  expect([unwritable.code, unwritable.out]).toEqual([3, ""]);
  expect(unwritable.error).toContain("inside-a-file.json");
}, 60_000);

it("verifies uncommitted changes in the checkout as it stands", async () => {
  const { root } = bunProject();
  write(root, addition("a + b"));
  expect((await verify(root, "--base", "HEAD", "--json", "--owner", "octocat")).code).toBe(0);
  write(root, addition("a * b"));
  expect((await verify(root, "--base", "HEAD", "--json", "--owner", "octocat")).code).toBe(1);
}, 60_000);

it("runs declared checks as committed at the base, and not when the change edits them", async () => {
  const root = testedProject();
  write(root, { ".tesota/checks.json": JSON.stringify({ checks: [{ command: "node --test", folder: "" }] }) });
  commit(root, "declare the checks");
  const base = head(root);
  write(root, { "src/price.mjs": "export const total = (n) => n * n;\n", "test/double.test.mjs": priceTest(2, 4, "doubles") });
  commit(root, "the change");
  const kept = await verify(root, "--base", base, "--owner", "octocat");
  expect(kept.out).toContain("passed        node --test");

  write(root, { ".tesota/checks.json": JSON.stringify({ checks: [{ command: "node -e 0", folder: "" }] }) });
  commit(root, "weaken the checks");
  const edited = await verify(root, "--base", base, "--owner", "octocat");
  expect(edited.code).toBe(4);
  expect(edited.out).not.toMatch(/^ {2}passed +node/mu);
  expect(edited.out).toContain(".tesota/checks.json differs from the base");
  expect(edited.out).toContain("changes the command or selection of check script .tesota/checks.json");

  // With --json, a finished verification always writes its Statement; the standing tells a reviewer's findings from a pass.
  const json = await verify(root, "--base", base, "--json", "--owner", "octocat");
  expect([json.code, json.error]).toEqual([4, ""]);
  expect(JSON.parse(json.out)).toMatchObject({ predicate: { result: "COMPLETED", custom: { standing: "incomplete" } } });
});

it("runs no discovered checks in place of a declaration the change deleted", async () => {
  // The discovered script passes whatever the code does; only the declared check runs the tests.
  const root = testedProject("node -e 0");
  write(root, { ".tesota/checks.json": JSON.stringify({ checks: [{ command: "node --test", folder: "" }] }) });
  commit(root, "declare the checks");
  const base = head(root);
  git(root, "rm", "-q", ".tesota/checks.json");
  write(root, { "src/price.mjs": "export const total = (n) => n + 1;\n" });
  commit(root, "drop the declared checks");
  const deleted = await verify(root, "--base", base, "--owner", "octocat");
  expect(deleted.code).toBe(4);
  expect(deleted.out).not.toMatch(/^ {2}passed +/mu);
  expect(deleted.out).toContain(".tesota/checks.json differs from the base");
});

it.each([
  [[], "--base <rev> is required"],
  [["--base"], "--base"],
  [["--base", "HEAD", "--color"], "--color"],
  [["--base", "HEAD", "extra"], "extra"],
])("rejects %j as a usage error, with nothing on stdout", async (args, named) => {
  const root = testedProject();
  const { code, out, error } = await verify(root, ...args);
  expect(code).toBe(2);
  expect(out).toBe("");
  expect(error).toContain(named);
  expect(error).toContain("tesota verify --base <rev>");
});

it("prints its help on stdout", async () => {
  const { code, out, error } = await verify(testedProject(), "--help");
  expect([code, error]).toEqual([0, ""]);
  expect(out).toContain("tesota verify --base <rev>");
});

it("cannot verify against a revision the repository lacks, and says how to get it", async () => {
  const root = testedProject();
  const { code, out, error } = await verify(root, "--base", "no-such-rev", "--owner", "octocat");
  expect([code, out]).toEqual([3, ""]);
  expect(error).toContain("git fetch");
});

it("cannot verify when nothing differs from the base", async () => {
  const root = testedProject();
  git(root, "status");
  const { code, out, error } = await verify(root, "--base", "HEAD", "--owner", "octocat");
  expect([code, out]).toEqual([3, ""]);
  expect(error).toContain("Nothing differs from");
});
