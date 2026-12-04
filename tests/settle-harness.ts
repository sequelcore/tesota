import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect } from "vitest";
import { contentHash, type Evidence } from "../src/evidence.js";
import type { ModelCheck } from "../src/model-check.js";
import { checksFile } from "../src/project-checks.js";
import { suggestChecks } from "../src/projects.js";
import { receiptMarkdown } from "../src/pull-request-receipt.js";
import { receiptDetailLines, receiptFindings, receiptSummary, renderReceipt, type Receipt } from "../src/receipt.js";
import type { ProofOutcome } from "../src/verification/proof-outcome-rule.js";

export const state: {
  mutantOutcome: ProofOutcome;
  /** Whether proving writes the proof beside its source, as `lsc regen` does where none was generated yet. */
  regenerates: boolean;
} = { mutantOutcome: "failed", regenerates: false };

/** The proofs settling runs, scripted per file: settling's decisions, not LemmaScript, are under test here. */
export const scripted: Map<string, { outcome: ProofOutcome; output: string }> = new Map();

/** Model checks scripted per model, each call counted: settling's decisions, not TLC, are under test here. */
export const scriptedModels: Map<string, (calls: number) => Pick<ModelCheck, "run" | "faults"> & { outcome: ProofOutcome }> = new Map();

export const modelCalls: Map<string, number> = new Map();

const roots: string[] = [];

export function expectStaleReceipt(recorded: Receipt, check: "tests" | "proof", label: string, subject: string): void {
  // Output is not the source of staleness: presentation must use recorded facts.
  const receipt = { ...recorded,
    codeEvidence: { ...recorded.codeEvidence,
      tests: recorded.codeEvidence.tests.map((test) => ({ ...test, evidence: { ...test.evidence, output: "checked successfully" } })),
      proofs: recorded.codeEvidence.proofs.map((proof) => ({ ...proof, evidence: { ...proof.evidence, output: "1 verified, 0 errors" } })) } };
  expect(receiptFindings(receipt)).toContainEqual(expect.objectContaining({ check, label, subject,
    detail: expect.stringContaining("stale") }));
  expect(receiptSummary(receipt).methods.find(({ method }) => method === (check === "tests" ? "Tested" : "Proved"))?.text)
    .toContain(`${subject} · stale`);
  for (const text of [renderReceipt(receipt), receiptMarkdown(receipt, { commit: "abc123", owner: "operator", stale: [], changedAfter: [] })]) {
    expect(text).toContain("stale");
    expect(text).toContain("current content was not checked");
    expect(text).not.toMatch(/did not run|could not run/u);
    expect(text).toContain(`stale         ${subject}`);
  }
}

export function git(root: string, ...args: string[]): void {
  expect(spawnSync("git", args, { cwd: root, encoding: "utf8" }).status).toBe(0);
}

/** The commit `HEAD` names in `root`. */
export function head(root: string): string {
  return spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).stdout.trim();
}

export const contract = "//@ ensures \\result >= 0\nexport function f(): number { return 0; }\n";

export function write(root: string, files: Record<string, string>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), content);
  }
}

export function commit(root: string, message: string): void {
  git(root, "add", "-A");
  git(root, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", message);
}

/** A new empty folder, removed after the test. */
export function folder(): string {
  const root = mkdtempSync(join(tmpdir(), "tesota-settle-"));
  roots.push(root);
  return root;
}

/** A repository with these files committed, in `root` or a new folder. */
export function repository(files: Record<string, string>, root: string = folder()): string {
  write(root, files);
  git(root, "init", "-q");
  commit(root, "base");
  return root;
}

/** A repository with one committed contract file, `src/rule.ts`, and a committed plain file. */
export function project(root?: string): string {
  return repository({ "src/rule.ts": contract, "notes.md": "# Notes\n" }, root);
}

/**
 * A package whose `test` script runs Node's test runner, with a dependency
 * that only the checkout's ignored `node_modules` holds, as installed ones are.
 */
export function testedProject(test = "node --test", at?: string): string {
  const root = repository({
    "package.json": JSON.stringify({ type: "module", scripts: { test } }), "bun.lock": "",
    ".gitignore": "node_modules\nreport.xml\n", "src/price.mjs": "export const total = (n) => n;\n",
    "test/price.test.mjs": "import assert from \"node:assert\";\nimport { test } from \"node:test\";\nimport { one } from \"dep\";\n" +
      "import { total } from \"../src/price.mjs\";\ntest(\"one\", () => { assert.equal(total(1), one); });\n",
  }, at);
  write(root, { "node_modules/dep/package.json": JSON.stringify({ name: "dep", type: "module", main: "index.js" }),
    "node_modules/dep/index.js": "export const one = 1;\n" });
  return root;
}

/** A Node test file with one test, `name`, asserting `total(input) === expected`. */
export function priceTest(input: number, expected: number, name = "total"): string {
  return "import assert from \"node:assert\";\nimport { test } from \"node:test\";\nimport { total } from \"../src/price.mjs\";\n" +
    `test(${JSON.stringify(name)}, () => { assert.equal(total(${input}), ${expected}); });\n`;
}

/**
 * The receipt for `root` against `base`, as `tesota verify` settles it:
 * declared checks run only as `base` commits them. Fails when nothing differs.
 */
export async function settle(root: string, base: string = head(root), signal?: AbortSignal): Promise<Receipt> {
  const shown = spawnSync("git", ["show", `${base}:${checksFile}`], { cwd: root, encoding: "buffer" });
  const trusted = shown.status === 0 ? createHash("sha256").update(shown.stdout).digest("hex") : undefined;
  // Loaded here, not at the top: settling loads the mocked modules, whose factories import this file.
  const { settleDiff } = await import("../src/settle.js");
  const receipt = await settleDiff({ cwd: root, base, checks: suggestChecks(root, trusted), ...signal === undefined ? {} : { signal } });
  if (receipt === undefined) throw new Error("nothing differs from the base");
  return receipt;
}

/** The receipt's detail lines, without the line naming its base and the disabled open-case row every receipt carries. */
export function facts(receipt: Receipt): string {
  return receiptDetailLines(receipt).filter((line) => !line.startsWith("From ")
    && line !== "  not listed    the cases the request leaves open: the operator disabled open cases").join("\n");
}

/** A base whose own test already fails, a change that fixes it and adds a test for a module the base lacks. */
export async function newTestOverFailingBase(test: string): Promise<Receipt> {
  const root = testedProject(test);
  write(root, { "test/negative.test.mjs": priceTest(-1, 0, "negative") });
  commit(root, "a failing test");
  write(root, { "src/price.mjs": "export const total = (n) => Math.max(n, 0);\n",
    "src/discount.mjs": "export const discount = (n) => n / 2;\n",
    "test/discount.test.mjs": "import assert from \"node:assert\";\nimport { test } from \"node:test\";\n" +
      "import { discount } from \"../src/discount.mjs\";\ntest(\"discount\", () => { assert.equal(discount(4), 2); });\n" });
  return settle(root);
}

/** The receipt for a tested project whose base already fails its `legacy` test, after the change wrote `files`. */
export async function changeOverFailingBase(test: string, files: Record<string, string>): Promise<Receipt> {
  const root = testedProject(test);
  write(root, { "test/legacy.test.mjs": priceTest(-1, 0, "legacy") });
  commit(root, "a failing test");
  write(root, files);
  return settle(root);
}

export const junit = "node --test --test-reporter=junit --test-reporter-destination=report.xml";

/** A model of `src/counter.ts`, with its configuration and one planted fault, as a header declares them. */
export const counterModel = (name = "Counter"): Record<string, string> => ({
  [`models/${name}.tla`]: `(* tesota-model\n   covers: src/counter.ts\n   invariant: Safe\n   atomic: each step\n   omits: crashes\n` +
    `   fault: models/Fault.cfg lock removed\n*)\n---- MODULE ${name} ----\n====\n`,
  [`models/${name}.cfg`]: "SPECIFICATION Spec\n", "models/Fault.cfg": "SPECIFICATION Spec\n" });

export const lemmaScriptMock = async (original: <T>() => Promise<T>): Promise<typeof import("../src/verification/lemmascript-verifier.js")> => ({
  ...await original<typeof import("../src/verification/lemmascript-verifier.js")>(),
  proveFile: (root: string, path: string): Promise<Evidence> => {
    const { outcome, output } = scripted.get(path) ?? { outcome: "passed", output: "1 verified, 0 errors" };
    if (output === "throws") return Promise.reject(new Error("the prover broke"));
    const files = [path, path.replace(/\.ts$/u, ".dfy")];
    if (state.regenerates) for (const proof of [files[1], `${files[1]}.gen`]) writeFileSync(join(root, proof ?? ""), `// generated from ${path}\n`);
    return Promise.resolve({ verifier: "lemmascript", claim: `claim of ${path}`, limits: "", outcome, output, durationMs: 1,
      files, contentHash: contentHash(files.map((path) => ({ path,
        content: existsSync(join(root, path)) ? readFileSync(join(root, path), "utf8") : undefined }))) });
  },
  // Every mutant ends as scripted, failing its proof unless a test says otherwise, so strength is measured without Dafny;
  // a survivor's equivalence proof (`equivalenceSource`) always fails, so it stays a survivor.
  proveSource: (_name: string, source: string) => Promise.resolve(/Mutant\d*\(/u.test(source) ? "failed" : state.mutantOutcome),
});

export const modelCheckMock = async (original: <T>() => Promise<T>): Promise<typeof import("../src/model-check.js")> => {
  const real = await original<typeof import("../src/model-check.js")>();
  return { ...real, checkModel: async (root: string, path: string, changed: readonly string[]): Promise<ModelCheck> => {
    const calls = (modelCalls.get(path) ?? 0) + 1;
    modelCalls.set(path, calls);
    const { outcome, run, faults } = scriptedModels.get(path)?.(calls)
      ?? { outcome: "passed", run: "passed", faults: [{ path: "models/Fault.cfg", description: "lock removed", verdict: "caught", output: "", durationMs: 1 }] };
    const header = { covers: [{ path: "src/counter.ts", names: [] }], invariants: ["Safe"], atomic: ["each step"], omits: ["crashes"],
      faults: [{ path: "models/Fault.cfg", description: "lock removed" }] };
    // Bound to the content as the real check binds it, so a receipt can tell whether the content changed since.
    const content = await real.modelContent(root, path, header);
    return { path, language: "tla", header, problems: [], evidence: { verifier: "tlc", claim: `claim of ${path}`, limits: "", outcome,
      output: "", durationMs: 1, files: content.map((file) => file.path), contentHash: contentHash(content) }, run, states: 9, faults,
    staleness: "possibly_stale", stale: ["src/counter.ts"], writtenWithCode: changed.includes(path) && changed.includes("src/counter.ts"),
    link: "no_replay" };
  } };
};

export function useSettleHarness(): void {
  beforeEach(() => {
    scripted.clear(); scriptedModels.clear(); modelCalls.clear(); state.mutantOutcome = "failed"; state.regenerates = false;
  });
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });
}
