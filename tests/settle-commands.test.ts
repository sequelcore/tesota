import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { renderReceipt } from "../src/receipt.js";
import { changeOverFailingBase, commit, expectStaleReceipt, facts, folder, head, junit, newTestOverFailingBase, priceTest, repository, settle, testedProject,
  useSettleHarness, write } from "./settle-harness.js";

vi.mock("../src/verification/lemmascript-verifier.js", async (original) =>
  (await import("./settle-harness.js")).lemmaScriptMock(original));
vi.mock("../src/model-check.js", async (original) =>
  (await import("./settle-harness.js")).modelCheckMock(original));

useSettleHarness();

it.each([
  ["checked value 2 → 999", "writeFileSync('value.js', '999\\n');", "not_started"],
  ["second relevant input", "writeFileSync('input.json', '999\\n');", "not_started"],
  ["formatting-only edit", "writeFileSync('value.js', ' 2\\n');", "not_started"],
  ["generated output", "writeFileSync('generated.txt', 'output');", "passed"],
  ["unchanged content", "", "passed"],
])("binds the settled command evidence to content: %s (#617)", async (_name, mutation, outcome) => {
  const root = repository({
    "package.json": JSON.stringify({ packageManager: "bun@1.3.11", scripts: { check: "node check.cjs" } }),
    "value.js": "1\n", "input.json": "1\n", ".gitignore": "generated.txt\n",
    "check.cjs": "const {readFileSync, writeFileSync} = require('node:fs');\n" +
      "require('node:assert/strict').equal(Number(readFileSync('value.js', 'utf8')), 2);\n" +
      "require('node:assert/strict').equal(Number(readFileSync('input.json', 'utf8')), 2);\n" + mutation + "\nconsole.log('checked');\n",
  });
  write(root, { "value.js": "2\n", "input.json": "2\n" });
  const receipt = await settle(root);
  expect(receipt.codeEvidence.tests).toMatchObject([{ command: "bun run check", verdict: outcome === "passed" ? "proved" : "operator",
    evidence: { outcome, files: ["input.json", "value.js"] } }]);
  if (outcome === "not_started") {
    expect(receipt.codeEvidence.tests[0]?.evidence.output).toContain("stale");
    expectStaleReceipt(receipt, "tests", "Tests stale", "bun run check");
    expect(renderReceipt(receipt)).not.toContain("  passed        bun run check");
    expect(renderReceipt(receipt)).toContain("Evidence is stale: checked content changed before the receipt settled; current content was not checked.");
  }
});

it("runs the project's tests and the changed tests' exercise of a committed change", async () => {
  const root = testedProject();
  const base = head(root);
  write(root, { "src/price.mjs": "export const total = (n) => Math.max(n, 0);\n",
    "test/negative.test.mjs": priceTest(-1, 0), "test/positive.test.mjs": priceTest(2, 2),
    "test/__snapshots__/price.test.mjs.snap": "exports[`total 1`] = `1`;\n", "test/fixtures/prices.json": "[1, 2]\n" });
  commit(root, "the change");
  const receipt = await settle(root, base);
  const changed = ["src/price.mjs", "test/__snapshots__/price.test.mjs.snap", "test/fixtures/prices.json", "test/negative.test.mjs",
    "test/positive.test.mjs"];
  // The snapshot and the fixture are no tests a runner runs alone, so they get no line of their own on the base.
  expect(facts(receipt)).toBe([
    "  passed        bun run test",
    "  notices change test/negative.test.mjs: fails on the base, passes with the change; by the whole check, `bun run test`; added in this request",
    "  passes on base test/positive.test.mjs: it passes without the change too; by the whole check, `bun run test`; added in this request",
    "  not proved    src/price.mjs: no proof covers it; the project's commands pass with it",
    "  changed lines implementation +1 -1 · tests +10 -0"].join("\n"));
  expect(receipt.codeEvidence.tests.map(({ command, evidence }) => [command, evidence.verifier, evidence.files]))
    .toEqual([["bun run test", "command", changed]]);
  expect(receipt.codeEvidence.exercises.map(({ path, sensitivity }) => [path, sensitivity])).toEqual([
    ["test/negative.test.mjs", "fails_then_passes"], ["test/positive.test.mjs", "passes_on_base"]]);
  // No exercise worktree remains; checkout dependencies are untouched.
  expect(spawnSync("git", ["worktree", "list", "--porcelain"], { cwd: root, encoding: "utf8" }).stdout.match(/^worktree /gmu))
    .toHaveLength(1);
  expect(existsSync(join(root, "node_modules", "dep", "index.js"))).toBe(true);
}, 60_000);

it("neither flags nor lists as not proved a test file that only gains a test", async () => {
  const root = testedProject();
  const before = readFileSync(join(root, "test", "price.test.mjs"), "utf8");
  write(root, { "src/price.mjs": "export const total = (n) => Math.max(n, 0);\n",
    "test/price.test.mjs": `${before}test("negative", () => { assert.equal(total(-1), 0); });\n` });
  const receipt = await settle(root);
  expect(facts(receipt)).toBe([
    "  passed        bun run test",
    "  notices change test/price.test.mjs: fails on the base, passes with the change; " +
    "by the whole check, `bun run test`; changed in this request",
    "  not proved    src/price.mjs: no proof covers it; the project's commands pass with it",
    "  changed lines implementation +1 -1 · tests +1 -0"].join("\n"));
  expect(receipt.specificationEvidence.weakened).toEqual([]);
  expect(receipt.codeEvidence.unverified).toEqual(["src/price.mjs"]);
}, 60_000);

it("records failing tests, and names them when the project writes a test report", async () => {
  const plain = testedProject();
  write(plain, { "test/negative.test.mjs": priceTest(-1, 0) });
  expect(facts(await settle(plain))).toBe([
    "  NOT passed    bun run test: it fails; not repaired before the receipt",
    "  changed lines tests +4 -0"].join("\n"));
  const reported = testedProject(junit);
  write(reported, { "test/a.test.mjs": priceTest(-1, 0, "a") });
  const receipt = await settle(reported);
  expect(receipt.codeEvidence.tests.map(({ failingTests }) => failingTests)).toEqual([["test > a"]]);
  expect(facts(receipt)).toContain("  NOT passed    bun run test: it fails; not repaired before the receipt: test > a");
}, 60_000);

it("counts a new test as exercising the change when its tests newly fail on a base that fails anyway", async () => {
  expect(facts(await newTestOverFailingBase(junit))).toContain("  notices change test/discount.test.mjs: fails on the base, passes with the change; " +
    "by the whole check, `bun run test`; added in this request");
}, 60_000);

it("says a test report would tell, when the base fails with and without a new test and writes none", async () => {
  expect(facts(await newTestOverFailingBase("node --test"))).toContain("  not checked   test/discount.test.mjs: on the base it failed, but so does the " +
    "base without it, and no test report says which tests fail; by the whole check, `bun run test`; " +
    "added in this request");
}, 60_000);

it("leaves a failure the base already had to the operator, when the test reports show the same tests failing there", async () => {
  const receipt = await changeOverFailingBase(junit, { "test/two.test.mjs": priceTest(2, 2, "two") });
  expect(facts(receipt)).toContain("  failed before bun run test: these tests fail on the base too: test > legacy");
  expect(receipt.codeEvidence.tests[0]).toMatchObject({ verdict: "operator", origin: { cause: "preexisting" } });
}, 60_000);

it("records a failure the change adds to a base that fails anyway", async () => {
  const receipt = await changeOverFailingBase(junit, { "test/two.test.mjs": priceTest(-2, 0, "two") });
  expect(receipt.codeEvidence.tests[0]).toMatchObject({ verdict: "send_back", failingTests: ["test > legacy", "test > two"],
    origin: { cause: "introduced", reason: "these tests fail only with the change: test > two" } });
}, 60_000);

it("never counts a failure as the base's when no test report shows which tests fail, and says why", async () => {
  const receipt = await changeOverFailingBase("node --test", { "test/two.test.mjs": priceTest(2, 2, "two") });
  expect(facts(receipt)).toContain("  NOT passed    bun run test: it fails; not repaired before the receipt; " +
    "it fails on the base too, and no test report says which tests fail");
  expect(receipt.codeEvidence.tests[0]?.origin?.cause).toBe("unknown");
}, 60_000);

it("gives no verdict on the base when the change touches what decides the dependencies", async () => {
  const root = testedProject();
  write(root, { "package.json": JSON.stringify({ type: "module", scripts: { test: "node --test" }, description: "changed" }),
    "src/price.mjs": "export const total = (n) => Math.max(n, 0);\n", "test/negative.test.mjs": priceTest(-1, 0) });
  expect(facts(await settle(root))).toContain("  not checked   test/negative.test.mjs: the change touches " +
    "package.json, and the base runs with the checkout's dependencies, so a run there may not be faithful; added in this request");
}, 60_000);

it("names what a stop interrupted and what it never started, and lists what the checkout holds (#590)", async () => {
  // The typecheck marks that it started, outside the checkout, and never ends on its own.
  const started = join(folder(), "started").replaceAll("\\", "/");
  const root = repository({ "package.json": JSON.stringify({ scripts: {
    typecheck: `node -e "require('node:fs').writeFileSync('${started}', ''); setTimeout(function(){}, 60000)"`,
    lint: "node -e 0", test: "node -e 0" } }), "bun.lock": "", "src/a.mjs": "export const a = 1;\n" });
  write(root, { "src/a.mjs": "export const a = 2;\n" });
  const controller = new AbortController();
  const settling = settle(root, head(root), controller.signal);
  await vi.waitFor(() => { expect(existsSync(started)).toBe(true); }, { timeout: 20_000, interval: 50 });
  controller.abort();
  expect(await settling).toMatchObject({ stopped: "the operator stopped the run while Tesota verified it; "
    + "interrupted: project check bun run typecheck; not started: project check bun run lint, project check bun run test; "
    + "no later check ran", changed: [{ path: "src/a.mjs", blob: expect.any(String) }] });
}, 60_000);
