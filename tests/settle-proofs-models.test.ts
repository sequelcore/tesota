import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { subjectOf } from "../src/verify/subject.js";
import { receiptDecisions, receiptFindings, receiptStanding, renderReceipt } from "../src/receipt/receipt.js";
import { commandVerdict, gateVerdict } from "../src/receipt/gate-rule.js";
import { commit, contract, counterModel, expectStaleReceipt, facts, git, head, modelCalls, project, repository, scripted, scriptedModels, settle, state,
  useSettleHarness, write } from "./settle-harness.js";

vi.mock("../src/checks/proofs/lemmascript-verifier.js", async (original) =>
  (await import("./settle-harness.js")).lemmaScriptMock(original));
vi.mock("../src/checks/models/model-check.js", async (original) =>
  (await import("./settle-harness.js")).modelCheckMock(original));

useSettleHarness();

it("does not retain proof coverage or contract findings when a command changes the proved source (#617)", async () => {
  const root = repository({ "src/rule.ts": contract,
    "package.json": JSON.stringify({ packageManager: "bun@1.3.11", scripts: { check: "node check.cjs" } }),
    "check.cjs": `require('node:fs').writeFileSync('src/rule.ts', ${JSON.stringify(contract.replace("return 0", "return 999"))});`,
  });
  write(root, { "src/rule.ts": contract.replace("return 0", "return 2") });
  const receipt = await settle(root);
  expect(receipt.codeEvidence.proofs).toMatchObject([{ path: "src/rule.ts", verdict: "not_run", evidence: { outcome: "not_started" } }]);
  expect(receipt.specificationEvidence.contracts).toEqual([]);
  expect(receipt.codeEvidence.unverified).toContain("src/rule.ts");
  expect(receipt.codeEvidence.uncovered).toEqual([]);
  expect(renderReceipt(receipt)).toContain("Evidence is stale");
  expectStaleReceipt(receipt, "proof", "Proof stale", "src/rule.ts");
  expect(renderReceipt(receipt)).not.toContain("  proved        src/rule.ts");
});

it("records the proof files its own proving wrote, so a commit holding them exports and a later edit still doesn't (#737)", async () => {
  state.regenerates = true;
  const root = project();
  write(root, { "src/rule.ts": contract.replace("return 0", "return 2") });
  const receipt = await settle(root);
  expect(receipt.codeEvidence.proofs).toMatchObject([{ path: "src/rule.ts", evidence: { outcome: "passed", files: ["src/rule.ts", "src/rule.dfy"] } }]);
  expect(receipt.changed === "unreadable" ? "unreadable" : receipt.changed.map(({ path }) => path))
    .toEqual(["src/rule.dfy", "src/rule.dfy.gen", "src/rule.ts"]);
  commit(root, "checked change with its proof");
  expect(await subjectOf(root, receipt, "octocat")).toMatchObject({ stale: [], changedAfter: [] });
  write(root, { "src/rule.dfy": "// edited after the run\n" });
  commit(root, "later edit");
  expect(await subjectOf(root, receipt, "octocat")).toMatchObject({ stale: ["src/rule.ts"], changedAfter: ["src/rule.dfy"] });
});

it("records a failed or vacuous proof as failing and one that could not run as not run", () => {
  expect(gateVerdict("passed")).toBe("passed");
  expect(gateVerdict("failed")).toBe("failed");
  expect(gateVerdict("vacuous")).toBe("failed");
  for (const outcome of ["not_started", "timed_out", "cancelled"] as const) expect(gateVerdict(outcome)).toBe("not_run");
});

it("records a command's failure the base already had as preexisting, and judges any other as a proof is", () => {
  expect(commandVerdict("failed", true)).toBe("preexisting");
  expect(commandVerdict("failed", false)).toBe("failed");
  expect(commandVerdict("timed_out", true)).toBe("not_run");
  expect(commandVerdict("passed", true)).toBe("passed");
  expect(gateVerdict("unstable")).toBe("unstable");
  expect(commandVerdict("unstable", true)).toBe("unstable");
});

it("records a contract that fails its proof, and fails the receipt", async () => {
  const root = project();
  scripted.set("src/rule.ts", { outcome: "failed", output: "a postcondition could not be proved" });
  write(root, { "src/rule.ts": contract.replace("return 0", "return -1") });
  const receipt = await settle(root);
  expect(receipt.codeEvidence.proofs).toMatchObject([{ path: "src/rule.ts", verdict: "failed", evidence: { outcome: "failed" } }]);
  expect(receiptStanding(receipt)).toBe("failed");
});

it("lists the changed lines of a proved file that no contract covers, and not those of a contract that proved", async () => {
  const root = project();
  writeFileSync(join(root, "src", "rule.ts"), `${contract.replace("return 0;", "return 1;")}\nexport function g(): number {\n` +
    "  return 1;\n}\n");
  const receipt = await settle(root);
  expect(facts(receipt)).toContain("  not verified  src/rule.ts lines 4-6: outside the contracts that proved, and no verifier covers them");
  expect(receipt.codeEvidence.uncovered).toEqual([{ path: "src/rule.ts", lines: [[4, 6]] }]);
});

it("measures the strength of the contracts the change made once they prove, ", async () => {
  const root = repository({ "src/rule.ts": contract,
    "src/other.ts": "//@ ensures \\result >= 0\nexport function g(): number {\n  return 1;\n}\n" });
  writeFileSync(join(root, "src", "rule.ts"), "//@ ensures \\result >= 0\n//@ ensures \\result <= 1\n" +
    "export function f(): number {\n  return 0;\n}\n");
  writeFileSync(join(root, "src", "other.ts"), "//@ ensures \\result >= 0\nexport function g(): number {\n  return 2;\n}\n");
  const receipt = await settle(root);
  expect(facts(receipt)).toContain("  contract      f in src/rule.ts: all 1 decided changes to its code fail the proof");
  expect(renderReceipt(receipt)).not.toContain("g in src/other.ts");
  expect(receipt.specificationEvidence.contracts).toMatchObject([{ name: "f", path: "src/rule.ts" }]);
});

it("proves a contract file whose .dfy alone changed", async () => {
  const root = project();
  scripted.set("src/rule.ts", { outcome: "failed", output: "assume false" });
  writeFileSync(join(root, "src", "rule.dfy"), "// hand-written proof line\n");
  expect((await settle(root)).codeEvidence.proofs).toMatchObject([{ path: "src/rule.ts", evidence: { outcome: "failed" } }]);
});

it("proves a contract file whose .dfy alone changed where LemmaScript's proof-dir keeps it, and only there (#403)", async () => {
  const root = repository({ "lemmascript.json": JSON.stringify({ "proof-dir": "proofs" }), "src/rule.ts": contract,
    "proofs/src/rule.dfy": "// proof\n", "notes.md": "# Notes\n" });
  scripted.set("src/rule.ts", { outcome: "failed", output: "assume false" });
  // LemmaScript keeps this project's proofs under proofs/, so a .dfy beside the source is not its proof.
  writeFileSync(join(root, "src", "rule.dfy"), "// stray\n");
  writeFileSync(join(root, "notes.md"), "# Notes, changed\n");
  expect((await settle(root)).codeEvidence.proofs).toEqual([]);
  writeFileSync(join(root, "proofs", "src", "rule.dfy"), "// proof\n// hand-written proof line\n");
  expect((await settle(root)).codeEvidence.proofs).toMatchObject([{ path: "src/rule.ts", evidence: { outcome: "failed" } }]);
});

it("puts each change that may weaken the evidence in the receipt, committed or not", async () => {
  const root = project();
  mkdirSync(join(root, "tests"));
  const rule = ["//@ requires x >= 0", "//@ ensures \\result >= 0", "//@ ensures \\result >= x",
    "export function f(x: number): number { return x; }", "", "export function g(y: number): number { return y; }", ""];
  writeFileSync(join(root, "src", "rule.ts"), rule.join("\n"));
  writeFileSync(join(root, "src", "rule.dfy"), "method f(x: int) returns (r: int)\n{\n  r := x;\n}\n");
  writeFileSync(join(root, "tests", "rule.test.ts"), "it('f', () => {});\n");
  writeFileSync(join(root, "tests", "old.test.ts"), "it('old', () => {});\n");
  commit(root, "tests");
  const base = head(root);
  writeFileSync(join(root, "src", "rule.ts"), ["//@ requires x >= 1", "//@ ensures   \\result >= x", "//@ assume x < 10",
    "export function f(x: number): number { return x; }", "", "//@ skip", "//@ requires y > 0",
    "export function g(y: number): number { return y; }", "", "//@ skip", "//@ requires z > 0",
    "export function h(z: number): number { return z; }", ""].join("\n"));
  rmSync(join(root, "tests", "old.test.ts"));
  commit(root, "the change");
  // LemmaScript's own model of `split`, which its generated program holds, is not the change's assumption.
  const model = "function {:axiom} StringSplit(s: string, d: string): seq<string>\n";
  writeFileSync(join(root, "src", "rule.dfy"), `${model}method f(x: int) returns (r: int)\n{\n  assume false;\n  r := x;\n}\n` +
    "\nlemma Free()\n  ensures false\n");
  writeFileSync(join(root, "src", "rule.dfy.gen"), `${model}method f(x: int) returns (r: int)\n{\n  r := x;\n}\n`);
  writeFileSync(join(root, "src", "extra.dfy"), "lemma {:axiom} Given()\n  ensures false\n");
  writeFileSync(join(root, "tests", "rule.test.ts"), "it.skip('f', () => {});\n");
  writeFileSync(join(root, "src", "new.ts"), "//@ assume false\nexport const a = 1;\n");
  writeFileSync(join(root, "tests", "new.test.ts"), "it('new', () => {});\n");
  const receipt = await settle(root, base);
  expect(facts(receipt).split("\n").filter((line) => line.startsWith("  may weaken"))).toEqual([
    "  may weaken    src/extra.dfy: trusts Given without proving it (lemma {:axiom} Given())",
    "  may weaken    src/extra.dfy: takes lemma Given as true without proving it (lemma Given without a body)",
    "  may weaken    src/new.ts: takes false as true without proving it (//@ assume false)",
    "  may weaken    src/rule.dfy: takes false as true without proving it (assume false;)",
    "  may weaken    src/rule.dfy: takes lemma Free as true without proving it (lemma Free without a body)",
    "  may weaken    src/rule.ts: removes or changes //@ requires x >= 0",
    "  may weaken    src/rule.ts: removes or changes //@ ensures \\result >= 0",
    "  may weaken    src/rule.ts: adds //@ requires x >= 1 to a function the base had",
    "  may weaken    src/rule.ts: takes x < 10 as true without proving it (//@ assume x < 10)",
    "  may weaken    src/rule.ts: leaves g out of the proof (//@ skip)",
    "  may weaken    src/rule.ts: adds //@ requires y > 0 to a function the base had",
    "  may weaken    tests/old.test.ts: deletes a test file",
    "  may weaken    tests/rule.test.ts: edits a test file; read from the diff, a heuristic flag, not a verdict",
  ]);
  // How the edit may weaken each test, under its flag.
  expect(facts(receipt)).toContain("read from the diff, a heuristic flag, not a verdict\n                f: skips it (it.skip)\n");
  expect(receipt.specificationEvidence.weakened).toContainEqual({ path: "tests/old.test.ts", kind: "deleted_test" });
  // The proof holds only given the assumptions added to its source and its .dfy, not those of another file.
  expect(facts(receipt)).toContain("  proved        src/rule.ts, trusting 3 unproved parts the change added");
});

it("leaves a model's own files out of missing-proof limits (#758)", async () => {
  const root = repository({ "src/counter.ts": "export const n = 0;\n", ...counterModel() });
  write(root, { "src/counter.ts": "export const n = 1;\n",
    "models/Counter.tla": `${counterModel()["models/Counter.tla"]}CONSTANT N\n`,
    "models/Counter.cfg": "SPECIFICATION Spec\nCONSTANT N = 1\n",
    "models/Fault.cfg": "SPECIFICATION Spec\nCONSTANT N = 2\n" });
  const receipt = await settle(root);
  expect(receipt.codeEvidence.models?.map(({ path, verdict }) => [path, verdict])).toEqual([["models/Counter.tla", "passed"]]);
  expect(receipt.codeEvidence.unverified).toEqual(["src/counter.ts"]);
  expect(receiptFindings(receipt).filter(({ standing, check }) => standing === "gap" && check === "coverage").map(({ subject }) => subject))
    .toEqual(["src/counter.ts"]);
});

it.each(["failed", "weak", "unchecked"] as const)("keeps a %s model's own files unverified by standing (#758)", async (status) => {
  const root = repository({ "src/counter.ts": "export const n = 0;\n", ...counterModel() });
  scriptedModels.set("models/Counter.tla", () => status === "unchecked"
    ? { outcome: "not_started", run: "not_started", faults: [] }
    : { outcome: "failed", run: status === "weak" ? "passed" : "violated",
      faults: [{ path: "models/Fault.cfg", description: "lock removed", verdict: "passes", output: "", durationMs: 1 }] });
  write(root, { "models/Counter.tla": `${counterModel()["models/Counter.tla"]}CONSTANT N\n`,
    "models/Counter.cfg": "SPECIFICATION Spec\nCONSTANT N = 1\n",
    "models/Fault.cfg": "SPECIFICATION Spec\nCONSTANT N = 2\n" });
  const receipt = await settle(root);
  expect(receiptStanding(receipt)).toBe(status === "unchecked" ? "unverified" : "failed");
  expect(receipt.codeEvidence.unverified).toEqual([]);
  // Model failure or inability to run must stand independently of the mock's staleness gap.
  const withoutModelGap = { ...receipt, codeEvidence: { ...receipt.codeEvidence,
    models: (receipt.codeEvidence.models ?? []).map((model) => ({ ...model, staleness: "current" as const, stale: [] })) } };
  expect(receiptStanding(withoutModelGap)).not.toBe("verified");
});

it("model-checks a model when the change touches the code it covers, and leaves it alone otherwise", async () => {
  const root = repository({ "src/counter.ts": "export const n = 0;\n", "notes.md": "# Notes\n", ...counterModel() });
  writeFileSync(join(root, "notes.md"), "# Notes, edited\n");
  expect((await settle(root)).codeEvidence.models).toBeUndefined();
  expect(modelCalls.size).toBe(0);
  writeFileSync(join(root, "src", "counter.ts"), "export const n = 1;\n");
  const receipt = await settle(root);
  expect(receipt.codeEvidence.models?.map(({ path, verdict, evidence }) => [path, verdict, evidence.verifier])).toEqual([["models/Counter.tla", "passed", "tlc"]]);
  expect(receiptFindings(receipt).filter(({ check }) => check === "model").map(({ standing, label }) => [standing, label]))
    .toEqual([["holds", "Model-checked"], ["gap", "Model possibly stale"]]);
  expect(facts(receipt)).toContain("  model-checked models/Counter.tla: Safe holds in all 9 reachable states; caught 1 of 1 planted fault; " +
    "not linked to the code");
  expect(renderReceipt(receipt)).toContain("Leaves out: crashes");
});

it("records a model whose planted fault passes as failing", async () => {
  const root = repository({ "src/counter.ts": "export const n = 0;\n", ...counterModel() });
  scriptedModels.set("models/Counter.tla", () => ({ outcome: "failed", run: "passed",
    faults: [{ path: "models/Fault.cfg", description: "lock removed", verdict: "passes", output: "", durationMs: 1 }] }));
  writeFileSync(join(root, "src", "counter.ts"), "export const n = 1;\n");
  const receipt = await settle(root);
  expect(receipt.codeEvidence.models?.map(({ path, verdict }) => [path, verdict])).toEqual([["models/Counter.tla", "failed"]]);
  expect(modelCalls.get("models/Counter.tla")).toBe(1);
  expect(receiptStanding(receipt)).toBe("failed");
});

it("never fails a receipt when TLC cannot check a model, and says why", async () => {
  const root = repository({ "src/counter.ts": "export const n = 0;\n", ...counterModel() });
  scriptedModels.set("models/Counter.tla", () => ({ outcome: "not_started", run: "not_started", faults: [] }));
  writeFileSync(join(root, "src", "counter.ts"), "export const n = 1;\n");
  const receipt = await settle(root);
  expect(receipt.codeEvidence.models?.[0]?.verdict).toBe("not_run");
  expect(receiptFindings(receipt).find(({ check }) => check === "model")).toMatchObject({ standing: "gap", label: "Model not checked" });
  expect(receiptDecisions(receipt)).toBe(0);
});

it("settles a proved file moved unchanged with its proof and test as nothing to prove, measure or flag", async () => {
  const root = repository({ "src/rule.ts": contract, "src/rule.dfy": "// proof\n", "src/rule.dfy.gen": "// generated\n",
    "src/rule.test.ts": "it('f', () => { expect(f()).toBe(0); });\n", "notes.md": "# Notes\n" });
  const base = head(root);
  git(root, "mv", "src", "lib");
  commit(root, "move");
  const receipt = await settle(root, base);
  expect(receipt.codeEvidence.proofs).toEqual([]);
  expect(receipt.specificationEvidence.contracts).toEqual([]);
  expect(receipt.specificationEvidence.weakened).toEqual([]);
  expect(receipt.codeEvidence.unverified).toEqual([]);
  expect(receipt.codeEvidence.exercises).toEqual([]);
  // The inventory still names both paths of each move, as a commit's content is checked against it.
  expect(receipt.changed === "unreadable" ? "unreadable" : receipt.changed.map(({ path, blob }) => [path, blob === null])).toEqual([
    ["lib/rule.dfy", false], ["lib/rule.dfy.gen", false], ["lib/rule.test.ts", false], ["lib/rule.ts", false],
    ["src/rule.dfy", true], ["src/rule.dfy.gen", true], ["src/rule.test.ts", true], ["src/rule.ts", true]]);
});

it("proves a file moved unchanged whose proof stayed behind, and measures none of its contracts", async () => {
  const root = repository({ "src/rule.ts": contract, "src/rule.dfy": "// proof\n", "notes.md": "# Notes\n" });
  const base = head(root);
  mkdirSync(join(root, "lib"));
  git(root, "mv", "src/rule.ts", "lib/rule.ts");
  commit(root, "move the source alone");
  const receipt = await settle(root, base);
  expect(receipt.codeEvidence.proofs).toMatchObject([{ path: "lib/rule.ts", verdict: "passed" }]);
  expect(receipt.specificationEvidence.contracts).toEqual([]);
  expect(receipt.specificationEvidence.weakened).toEqual([]);
});

it("measures only the contracts a moved and edited file changed, against its base path", async () => {
  const rules = "//@ ensures \\result >= 0\nexport function f(): number {\n  return 0;\n}\n\n" +
    "//@ ensures \\result >= 1\nexport function g(): number {\n  return 1;\n}\n";
  const root = repository({ "src/rules.ts": rules, "notes.md": "# Notes\n" });
  const base = head(root);
  rmSync(join(root, "src"), { recursive: true });
  write(root, { "lib/rules.ts": rules.replace("//@ ensures \\result >= 1\n", "//@ ensures \\result >= 1\n//@ ensures \\result <= 1\n") });
  commit(root, "move and strengthen g");
  const receipt = await settle(root, base);
  expect(receipt.codeEvidence.proofs).toMatchObject([{ path: "lib/rules.ts", verdict: "passed" }]);
  expect(receipt.specificationEvidence.contracts.map(({ path, name }) => [path, name])).toEqual([["lib/rules.ts", "g"]]);
  expect(receipt.specificationEvidence.weakened).toEqual([]);
  expect(receipt.codeEvidence.uncovered).toEqual([{ path: "lib/rules.ts", lines: [] }]);
});

it("compares a moved and edited test file with its base version", async () => {
  const test = "it('f', () => {\n  expect(f()).toBe(0);\n  expect(f()).not.toBe(1);\n  expect(f()).toBeGreaterThan(-1);\n});\n";
  const root = repository({ "tests/rule.test.ts": test, "notes.md": "# Notes\n" });
  const base = head(root);
  rmSync(join(root, "tests"), { recursive: true });
  write(root, { "test/rule.test.ts": test.replace("  expect(f()).not.toBe(1);\n", "") });
  commit(root, "move and loosen the test");
  const receipt = await settle(root, base);
  expect(receipt.specificationEvidence.weakened).toMatchObject([{ path: "test/rule.test.ts", kind: "edited_test" }]);
  expect(receipt.codeEvidence.exercises).toMatchObject([{ path: "test/rule.test.ts", provenance: "changed" }]);
});

it("lists a TLA+ model the change wrote without a header as not checked", async () => {
  const root = repository({ "src/counter.ts": "export const n = 0;\n" });
  write(root, { "spec/Race.tla": "---- MODULE Race ----\n====\n", "spec/Race.cfg": "INIT Init\n", "spec/Helper.tla": "---- MODULE Helper ----\n====\n" });
  const receipt = await settle(root);
  expect(receipt.codeEvidence.unheaded).toEqual(["spec/Race.tla"]);
  expect(receiptFindings(receipt).find(({ check }) => check === "model")).toMatchObject({ standing: "gap", subject: "spec/Race.tla" });
});
