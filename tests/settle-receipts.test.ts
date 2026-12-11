import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { receiptMarkdown } from "../src/receipt/pull-request-receipt.js";
import { subjectOf } from "../src/verify/subject.js";
import { receiptStanding, renderReceipt, type Receipt } from "../src/receipt/receipt.js";
import { STOP_INVENTORY_TIME_LIMIT_MS } from "../src/verify/settle.js";
import { commit, contract, facts, folder, head, project, repository, settle, useSettleHarness, write } from "./settle-harness.js";
import { hangingFilter } from "./hanging-git.js";

vi.mock("../src/checks/proofs/lemmascript-verifier.js", async (original) =>
  (await import("./settle-harness.js")).lemmaScriptMock(original));
vi.mock("../src/checks/models/model-check.js", async (original) =>
  (await import("./settle-harness.js")).modelCheckMock(original));

useSettleHarness();

const { version } = JSON.parse(readFileSync(join(import.meta.dirname, "..", "package.json"), "utf8")) as { version: string };

const stopped = (): AbortSignal => AbortSignal.abort();

const blobOf = (root: string, path: string): string =>
  spawnSync("git", ["hash-object", path], { cwd: root, encoding: "utf8" }).stdout.trim();

/**
 * A settlement whose typecheck has started and never ends on its own: the
 * receipt, and the controller that stops it.
 */
async function stuckSettlement(): Promise<{ root: string; controller: AbortController; settling: Promise<Receipt> }> {
  const started = join(folder(), "started").replaceAll("\\", "/");
  const root = repository({ "package.json": JSON.stringify({ scripts: {
    typecheck: `node -e "require('node:fs').writeFileSync('${started}', ''); setTimeout(function(){}, 60000)"` } }),
    "bun.lock": "", "notes.md": "# Notes\n" });
  write(root, { "notes.md": "# Changed\n" });
  const controller = new AbortController();
  const settling = settle(root, head(root), controller.signal);
  try {
    await vi.waitFor(() => { expect(existsSync(started)).toBe(true); }, { timeout: 20_000, interval: 50 });
  } catch (error) {
    // The settlement goes on in the folder: stopped, and its processes with it, before the folder is removed.
    controller.abort();
    await settling.catch(() => undefined);
    throw error;
  }
  return { root, controller, settling };
}

/**
 * Runs fake timers past the inventory's limit until `settling` settles, or
 * 20 s of real time pass, once `inventoryBegun`: until then the stop is
 * waiting, in real time, for the typecheck's processes to end, and moving
 * the clock would cut that wait short and leave them in the folder.
 */
async function pastTheLimit(settling: Promise<Receipt>, inventoryBegun: () => boolean): Promise<Receipt | undefined> {
  let receipt: Receipt | undefined;
  void settling.then((settled) => { receipt = settled; });
  for (const begun = performance.now(); !inventoryBegun() && performance.now() - begun < 20_000;) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  for (const begun = performance.now(); receipt === undefined && performance.now() - begun < 20_000;) {
    await vi.advanceTimersByTimeAsync(STOP_INVENTORY_TIME_LIMIT_MS);
    await new Promise((resolve) => setImmediate(resolve));
  }
  return receipt;
}

it("the export still catches content edited after a passing settled receipt (#617)", async () => {
  const root = repository({ "package.json": JSON.stringify({ packageManager: "bun@1.3.11", scripts: { check: "node -e \"process.exit(0)\"" } }),
    "value.js": "1\n" });
  write(root, { "value.js": "2\n" });
  const receipt = await settle(root);
  expect(receipt.codeEvidence.tests[0]?.evidence.outcome).toBe("passed");
  commit(root, "checked change");
  expect(await subjectOf(root, receipt, "octocat")).toMatchObject({ stale: [], changedAfter: [] });
  write(root, { "value.js": "999\n" });
  commit(root, "later edit");
  expect(await subjectOf(root, receipt, "octocat")).toMatchObject({ stale: ["bun run check"], changedAfter: ["value.js"], uncommitted: [] });
});

it("calls evidence stale when the checkout changed after the check, committed or not", async () => {
  const root = repository({ "package.json": JSON.stringify({ packageManager: "bun@1.3.11", scripts: { check: "node -e \"process.exit(0)\"" } }),
    "value.js": "1\n" });
  write(root, { "value.js": "2\n" });
  const receipt = await settle(root);
  write(root, { "value.js": "3\n" });
  const edited = await subjectOf(root, receipt, "octocat");
  expect(edited).toMatchObject({ stale: ["bun run check"], uncommitted: [] });
  if (typeof edited === "string") throw new Error(edited);
  expect(receiptMarkdown(receipt, edited)).toContain("**Stale evidence:** what these checked has changed since they ran: `bun run check`.");
});

it("tells a change the commit doesn't hold yet from one discarded, and still covers neither", async () => {
  const root = repository({ "package.json": JSON.stringify({ packageManager: "bun@1.3.11", scripts: { check: "node -e \"process.exit(0)\"" } }),
    "value.js": "1\n" });
  write(root, { "value.js": "2\n" });
  const receipt = await settle(root);
  const pending = await subjectOf(root, receipt, "octocat");
  // Not committed is not stale: the checkout still holds what the checks saw.
  expect(pending).toMatchObject({ stale: [], changedAfter: ["value.js"], uncommitted: ["value.js"] });
  if (typeof pending === "string") throw new Error(pending);
  const markdown = receiptMarkdown(receipt, pending);
  expect(markdown).toContain("`value.js`");
  expect(markdown).not.toMatch(/changed after|stale/iu);
  write(root, { "value.js": "1\n" });
  expect(await subjectOf(root, receipt, "octocat")).toMatchObject({ changedAfter: ["value.js"], uncommitted: [] });
});

it("leaves a receipt verifying nothing, with what the checkout holds, when stopped before any check", async () => {
  const root = project();
  writeFileSync(join(root, "src", "rule.ts"), contract.replace("return 0;", "return 1;"));
  const receipt = await settle(root, head(root), stopped());
  expect(receipt).toMatchObject({ version: 4, base: head(root),
    tesotaVersion: expect.stringMatching(new RegExp(String.raw`^${version.replaceAll(".", "\\.")}\+(?:[0-9a-f]{7,40}(?:\.dirty)?|unknown)$`, "u")),
    stopped: "verification was stopped before it finished; no later check ran",
    changed: [{ path: "src/rule.ts", blob: blobOf(root, "src/rule.ts") }],
    codeEvidence: { proofs: [], tests: [], exercises: [], unverified: [], uncovered: [] }, specificationEvidence: { contracts: [], weakened: [] } });
  expect(Date.parse(receipt.settledAt)).toBeGreaterThanOrEqual(Date.parse(receipt.startedAt));
  expect(receiptStanding(receipt)).toBe("incomplete");
  expect(renderReceipt(receipt)).not.toMatch(/attribution/iu);
});

it("says what changed could not be read when a stopped run's capture fails, never an empty inventory", async () => {
  const root = project();
  write(root, { "notes.md": "# Changed\n" });
  const base = head(root);
  renameSync(join(root, ".git"), join(root, ".git-gone"));
  const receipt = await settle(root, base, stopped());
  expect(receipt).toMatchObject({ changed: "unreadable", reason: expect.stringContaining("Git could not") });
  expect(receiptStanding(receipt)).toBe("incomplete");
  expect(renderReceipt(receipt)).toContain("Git could not");
});

it("records the blob of every file the change left, and a deleted one as null", async () => {
  const root = project();
  writeFileSync(join(root, "src", "new.md"), "# New\n");
  rmSync(join(root, "notes.md"));
  expect((await settle(root)).changed).toEqual([{ path: "notes.md", blob: null }, { path: "src/new.md", blob: blobOf(root, "src/new.md") }]);
});

it("leaves out of the receipt's files those whose changed lines are all blank or comments, //@ lines aside", async () => {
  const root = repository({ "src/rule.ts": contract, "notes.md": "# Notes\n", "src/helper.ts": "export const one = 1;\n",
    "src/tool.py": "x = 1\n", "src/legacy.js": "export const two = 2;\n", "logo.bin": "\0\u0001" });
  write(root, { "src/helper.ts": "// One, as a constant.\n\nexport const one = 1;\n", "src/note.ts": "/* Nothing yet.\n * Later.\n */\n",
    "src/tool.py": "# The tool's value.\nx = 1\n", "src/legacy.js": "//@ ensures true\nexport const two = 2;\n",
    "notes.md": "# Notes, changed\n", "logo.bin": "\0\u0002" });
  const receipt = await settle(root);
  expect(receipt.codeEvidence.unverified).toEqual(["logo.bin", "notes.md", "src/legacy.js"]);
  expect(receipt.commentsOnly).toBeUndefined();
});

it("settles a change of comments and blank lines alone with a receipt that says nothing needed verifying", async () => {
  const root = repository({ "src/helper.ts": "export const one = 1;\n", "src/tool.py": "x = 1\n" });
  write(root, { "src/helper.ts": "// One, as a constant.\n\nexport const one = 1;\n", "src/tool.py": "# The tool's value.\nx = 1\n" });
  const receipt = await settle(root);
  expect(facts(receipt)).toBe("  no code       nothing to verify: the changes are comments or blank lines only\n  changed lines implementation +3 -0");
  expect(receipt.commentsOnly).toBe(true);
});

it("settles with a receipt when the only change deletes a test", async () => {
  const root = project();
  mkdirSync(join(root, "tests"));
  writeFileSync(join(root, "tests", "old.test.ts"), "it('old', () => {});\n");
  commit(root, "tests");
  rmSync(join(root, "tests", "old.test.ts"));
  expect(facts(await settle(root))).toBe("  may weaken    tests/old.test.ts: deletes a test file\n  changed lines tests +0 -1");
});

it("says a change too large to read was not checked for weakening, instead of listing nothing", async () => {
  const root = project();
  writeFileSync(join(root, "notes.md"), "x\n".repeat(9 * 1024 * 1024));
  const receipt = await settle(root);
  expect(facts(receipt)).toContain("  not checked   weakened evidence: the change is too large to check for weakening");
  expect(receipt.specificationEvidence.weakened).toBe("too_large");
}, 60_000);

it("runs only the commands of the projects that own the changed files, there and on the base", async () => {
  const passing = "import { test } from \"node:test\";\ntest(\"ok\", () => {});\n";
  const root = repository({
    "a/package.json": JSON.stringify({ scripts: { test: "node --test" } }), "a/bun.lock": "", "a/test/x.test.mjs": passing,
    "b/package.json": JSON.stringify({ scripts: { test: "node -e process.exit(1)" } }), "b/bun.lock": "",
  });
  write(root, { "a/test/y.test.mjs": passing });
  expect(facts(await settle(root))).toBe(["  passed        cd a && bun run test",
    "  passes on base a/test/y.test.mjs: it passes without the change too; " +
    "by the whole check, `cd a && bun run test`; added by the change",
    "  changed lines tests +2 -0"].join("\n"));
}, 60_000);

it("settles a stop whose inventory Git never answers, saying the inventory ran past its time limit", async () => {
  const { controller, settling } = await stuckSettlement();
  const module = await import("../src/change/git.js");
  const never = (): Promise<never> => new Promise(() => undefined);
  const gitCalls = vi.spyOn(module, "git").mockImplementation(never);
  const outputCalls = vi.spyOn(module, "gitOutput").mockImplementation(never);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    controller.abort();
    const inventoryBegun = (): boolean => gitCalls.mock.calls.length + outputCalls.mock.calls.length > 0;
    const receipt = await pastTheLimit(settling, inventoryBegun);
    expect(inventoryBegun()).toBe(true);
    expect(receipt).toMatchObject({ changed: "unreadable", lines: "unreadable", reason: "the inventory ran past its time limit",
      codeEvidence: { proofs: [], tests: [] } });
    expect(receiptStanding(receipt as Receipt)).toBe("incomplete");
  } finally { vi.useRealTimers(); gitCalls.mockRestore(); outputCalls.mockRestore(); }
}, 60_000);

it("stops the Git a stopped run's inventory abandons at its limit, with every process Git started", async () => {
  const { root, controller, settling } = await stuckSettlement();
  const { pids, release } = hangingFilter(root, "* filter=hang\n");
  const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
  let started: number[] = [];
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    let receipt: Receipt | undefined;
    void settling.then((settled) => { receipt = settled; });
    controller.abort();
    // The clock moves past the limit only once Git hangs in the filter.
    for (const begun = performance.now(); !existsSync(pids) && performance.now() - begun < 20_000;) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    for (const begun = performance.now(); started.length === 0 && performance.now() - begun < 5_000;) {
      try { started = JSON.parse(readFileSync(pids, "utf8")) as number[]; } catch { await new Promise((resolve) => setImmediate(resolve)); }
    }
    expect(started).toHaveLength(3);
    // One limit passes; the stop then settles in real time, once Git's processes are stopped.
    await vi.advanceTimersByTimeAsync(STOP_INVENTORY_TIME_LIMIT_MS);
    for (const begun = performance.now(); receipt === undefined && performance.now() - begun < 20_000;) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    expect(receipt).toMatchObject({ changed: "unreadable", lines: "unreadable", reason: "the inventory ran past its time limit" });
    vi.useRealTimers();
    // On Windows the stop settles only after the tree is gone; elsewhere the group's kill is delivered at once.
    for (const end = Date.now() + 2_000; started.some(alive) && Date.now() < end;) await new Promise((resolve) => setTimeout(resolve, 50));
    expect(started.filter(alive)).toEqual([]);
  } finally {
    vi.useRealTimers();
    release();
    for (const pid of started) { try { process.kill(pid, "SIGKILL"); } catch { /* gone */ } }
  }
}, 60_000);
