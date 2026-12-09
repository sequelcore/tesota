import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, onTestFinished } from "vitest";
import { checkModel, modelChecker, modelContent, modelHeader, plannedModels, tlcCounterexample } from "../src/model-check.js";
import { inProject } from "../src/model-files.js";
import { Operations, type OperationSpec } from "../src/operations.js";
import { counterexampleSteps, modelFinding } from "../src/receipt.js";


const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function git(root: string, ...args: string[]): string {
  const run = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  expect(run.status).toBe(0);
  return run.stdout.trim();
}

function write(root: string, files: Record<string, string>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), content);
  }
}

/** Two processes adding one to a counter in two steps, read then write; the lock makes the pair atomic when `Locked`. */
const spec = (module: string, header: string): string => `${header}
---- MODULE ${module} ----
EXTENDS Naturals
CONSTANT Locked
VARIABLES count, pc, tmp, lock
vars == <<count, pc, tmp, lock>>
Procs == {1, 2}
Init == count = 0 /\\ pc = [p \\in Procs |-> "read"] /\\ tmp = [p \\in Procs |-> 0] /\\ lock = 0
Read(p) == pc[p] = "read" /\\ (Locked => lock = 0) /\\ lock' = (IF Locked THEN p ELSE lock)
  /\\ tmp' = [tmp EXCEPT ![p] = count] /\\ pc' = [pc EXCEPT ![p] = "write"] /\\ UNCHANGED count
Write(p) == pc[p] = "write" /\\ count' = tmp[p] + 1 /\\ pc' = [pc EXCEPT ![p] = "done"]
  /\\ lock' = (IF Locked THEN 0 ELSE lock) /\\ UNCHANGED tmp
Done == \\A p \\in Procs : pc[p] = "done"
Next == (\\E p \\in Procs : Read(p) \\/ Write(p)) \\/ (Done /\\ UNCHANGED vars)
Spec == Init /\\ [][Next]_vars
NoLostUpdate == Done => count = 2
====
`;

const header = (confirmed: string, fault = "models/CounterNoLock.cfg the lock removed"): string => `(* tesota-model
   covers: src/counter.ts increment
   confirmed: ${confirmed}
   invariant: NoLostUpdate
   atomic: reading and writing the counter are separate steps
   omits: crashes; more than two processes
   fault: ${fault}
*)`;

const config = (locked: boolean): string => `SPECIFICATION Spec\nCONSTANT Locked = ${locked ? "TRUE" : "FALSE"}\n`;

/** A repository with the counter's code committed, and its model as `files` give it, uncommitted. */
function repository(files: (base: string) => Record<string, string>): { root: string; base: string } {
  const root = mkdtempSync(join(tmpdir(), "tesota-model-"));
  roots.push(root);
  write(root, { "src/counter.ts": "export async function increment(): Promise<void> {}\n" });
  git(root, "init", "-q");
  git(root, "add", "-A");
  git(root, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "base");
  const base = git(root, "rev-parse", "HEAD");
  write(root, files(base));
  return { root, base };
}

it("reads one header format in TLA+ and Quint comments", () => {
  const tla = modelHeader(`${header("abc123")}\n---- MODULE M ----\n====\n`);
  expect(tla).toEqual({ covers: [{ path: "src/counter.ts", names: ["increment"] }], confirmed: "abc123", invariants: ["NoLostUpdate"],
    atomic: ["reading and writing the counter are separate steps"], omits: ["crashes; more than two processes"],
    faults: [{ path: "models/CounterNoLock.cfg", description: "the lock removed" }] });
  const quint = modelHeader("// tesota-model\n// covers: a.ts f g\n// invariant: one, two\n// replay: bun test x\nmodule m {}\n");
  expect(quint).toEqual({ covers: [{ path: "a.ts", names: ["f", "g"] }], invariants: ["one", "two"], atomic: [], omits: [], faults: [],
    replay: "bun test x" });
  expect(modelHeader("---- MODULE M ----\n====\n")).toBeUndefined();
});

it("tells a counterexample as numbered steps in the model's names, each with what it changed", () => {
  const output = ["Error: Invariant NoLostUpdate is violated.", "Error: The behavior up to this point is:", "State 1: <Initial predicate>",
    "/\\ count = 0", "/\\ pc = <<\"read\", \"read\">>", "", "State 2: <Read line 7, col 12 to line 8, col 92 of module Counter>",
    "/\\ count = 0", "/\\ pc = <<\"write\", \"read\">>", "", "State 3: <write(2) line 49, col 3 to line 52, col 18 of module counter>",
    "/\\ count = 1", "/\\ pc = <<\"write\",", "  \"done\">>", "", "13 states generated, 12 distinct states found, 3 states left on queue."].join("\r\n");
  const found = tlcCounterexample(output);
  expect(found?.violation).toBe("Invariant NoLostUpdate is violated.");
  expect(found === undefined ? [] : counterexampleSteps(found)).toEqual(["1. initial state: count = 0, pc = <<\"read\", \"read\">>",
    "2. Read: pc = <<\"write\", \"read\">>", "3. write(2): count = 1, pc = <<\"write\", \"done\">>"]);
  expect(tlcCounterexample("Model checking completed. No error has been found.")).toBeUndefined();
});

it("plans the models a change touched, and finds the models it changed with no header", async () => {
  const { root } = repository((base) => ({ "models/Counter.tla": spec("Counter", header(base)), "models/Counter.cfg": config(true),
    "models/CounterNoLock.cfg": config(false), "models/Other.tla": spec("Other", ""), "models/Other.cfg": config(true),
    "models/Helper.tla": "---- MODULE Helper ----\n====\n" }));
  const touched = await plannedModels(root, ["src/counter.ts", "models/Other.tla", "models/Helper.tla"]);
  expect(touched.models.map(({ path, touched: changed }) => [path, changed])).toEqual([["models/Counter.tla", true]]);
  expect(touched.unheaded).toEqual(["models/Other.tla"]);
  expect((await plannedModels(root, ["README.md"])).models[0]?.touched).toBe(false);
});

it("sends back a header that misses a part, without running TLC", async () => {
  const { root } = repository(() => ({ "models/Counter.tla": spec("Counter", "(* tesota-model\n   covers: src/counter.ts\n*)"),
    "models/Counter.cfg": config(true) }));
  const check = await checkModel(root, "models/Counter.tla", ["models/Counter.tla"], new AbortController().signal);
  expect(check.evidence.outcome).toBe("failed");
  expect(check.problems).toHaveLength(3);
  expect(check.staleness).toBe("unknown");
  expect(check.problems.join("\n")).toContain("names no invariant");
});

it("sends back a Quint model that starts with a byte-order mark, which Quint rejects", async () => {
  const { root } = repository(() => ({ "models/counter.qnt": `﻿/* tesota-model\n   covers: src/counter.ts\n   invariant: safe\n` +
    "   atomic: each step\n   omits: crashes\n   fault: models/racy.qnt no lock\n*/\nmodule counter {}\n" }));
  const check = await checkModel(root, "models/counter.qnt", ["models/counter.qnt"], new AbortController().signal);
  expect(check.language).toBe("quint");
  expect(check.problems).toEqual(["the file starts with a byte-order mark, which Quint rejects"]);
  expect(check.evidence.outcome).toBe("failed");
});

it("asks for an invariant's name when the header states it in words, and never takes a fault copied with its header for a model", async () => {
  const { root } = repository((base) => ({
    "models/Counter.tla": spec("Counter", header(base).replace("invariant: NoLostUpdate", "invariant: no update is lost")),
    "models/Counter.cfg": config(true), "models/CounterNoLock.cfg": config(false),
    "models/Racy.tla": spec("Racy", header(base, "models/Copy.tla a copy")), "models/Racy.cfg": config(false),
    "models/Copy.tla": spec("Copy", header(base)), "models/Copy.cfg": config(false) }));
  const check = await checkModel(root, "models/Counter.tla", ["models/Counter.tla"], new AbortController().signal);
  expect(check.problems).toEqual(["`no update is lost` is not the name of a definition: `invariant:` takes the names of the model's " +
    "invariant definitions, separated by commas, such as `invariant: NeverOversold`"]);
  const planned = await plannedModels(root, ["models/Copy.tla"]);
  expect(planned.models.map(({ path }) => path)).toEqual(["models/Counter.tla", "models/Racy.tla"]);
  expect(planned.unheaded).toEqual([]);
});

it("sends back a planted fault that is the model's own configuration", async () => {
  const { root } = repository((base) => ({ "models/Counter.tla": spec("Counter", header(base, "models/Counter.cfg the race")),
    "models/Counter.cfg": config(false) }));
  const check = await checkModel(root, "models/Counter.tla", ["models/Counter.tla"], new AbortController().signal);
  expect(check.problems).toEqual([expect.stringMatching(/^the fault models\/Counter\.cfg is the model itself/u)]);
  expect(check.evidence.outcome).toBe("failed");
});

it("sends back header paths that leave the project, without reading them or running TLC", async () => {
  const { root } = repository((base) => ({ "models/Counter.tla": spec("Counter", header(base, "../outside.cfg a fault outside")
    .replace("covers: src/counter.ts increment", "covers: ../secret.ts\n   covers: src/counter.ts")), "models/Counter.cfg": config(true) }));
  write(join(root, ".."), { "secret.ts": "not the project's\n" });
  onTestFinished(() => { rmSync(join(root, "..", "secret.ts"), { force: true }); });
  const check = await checkModel(root, "models/Counter.tla", ["models/Counter.tla"], new AbortController().signal);
  expect(check.problems.filter((problem) => problem.includes("outside the project"))).toEqual([
    "../secret.ts is outside the project: covered files and faults are paths from the project root, inside it",
    "../outside.cfg is outside the project: covered files and faults are paths from the project root, inside it"]);
  expect(check.run).toBe("malformed");
  const read = await modelContent(root, "models/Counter.tla", check.header);
  expect(read.find(({ path }) => path === "../secret.ts")?.content).toBeUndefined();
  expect(inProject("src/../../x")).toBe(false);
  expect(inProject("C:/x")).toBe(false);
  expect(inProject("models/./a.cfg")).toBe(true);
});

it("publishes the main run, each planted fault under it, with TLC's own command (#590)", async () => {
  const { root } = repository((base) => ({ "models/Counter.tla": spec("Counter", header(base)), "models/Counter.cfg": config(true),
    "models/CounterNoLock.cfg": config(false) }));
  const ops = new Operations();
  await checkModel(root, "models/Counter.tla", ["src/counter.ts"], new AbortController().signal, ops);
  expect(ops.operations().map(({ method, state, result }) => [method, state, result])).toEqual([["model_main", "ended", "passed"],
    ["model_fault", "ended", "failed"]]);
  expect(ops.operations()[0]?.target).toContain("tlc2.TLC");
}, 120_000);

it("model-checks a model whose planted fault breaks its invariant, and says its code may have moved on", async () => {
  const { root, base } = repository((commit) => ({ "models/Counter.tla": spec("Counter", header(commit)), "models/Counter.cfg": config(true),
    "models/CounterNoLock.cfg": config(false) }));
  write(root, { "src/counter.ts": "export async function increment(): Promise<void> { await Promise.resolve(); }\n" });
  const check = await checkModel(root, "models/Counter.tla", ["src/counter.ts"], new AbortController().signal);
  expect(check.evidence.outcome).toBe("passed");
  expect(check.states).toBe(9);
  expect(check.faults.map(({ verdict }) => verdict)).toEqual(["caught"]);
  expect(check.staleness).toBe("possibly_stale");
  expect(check.stale).toEqual(["src/counter.ts"]);
  expect(check.writtenWithCode).toBe(false);
  expect(check.header.confirmed).toBe(base);
  expect(check.evidence.files).toEqual(["models/Counter.tla", "models/Counter.cfg", "models/CounterNoLock.cfg", "src/counter.ts"]);
}, 120_000);

it("never calls a model stale when the change wrote it with its code and it passed against the code as left", async () => {
  // The model's confirmed commit predates the covered code's change here.
  const { root } = repository((commit) => ({ "models/Counter.tla": spec("Counter", header(commit)), "models/Counter.cfg": config(true),
    "models/CounterNoLock.cfg": config(false) }));
  write(root, { "src/counter.ts": "export async function increment(): Promise<void> { await Promise.resolve(); }\n" });
  const changed = ["models/Counter.tla", "models/Counter.cfg", "models/CounterNoLock.cfg", "src/counter.ts"];
  const check = await checkModel(root, "models/Counter.tla", changed, new AbortController().signal);
  expect(check.evidence.outcome).toBe("passed");
  expect(check.writtenWithCode).toBe(true);
  expect(check.stale).toEqual(["src/counter.ts"]);
  expect(check.staleness).toBe("current");
}, 120_000);

it("sends back a model whose planted fault passes, and one that breaks, with its counterexample", async () => {
  const { root } = repository((base) => ({ "models/Counter.tla": spec("Counter", header(base, "models/StillLocked.cfg the lock kept")),
    "models/Counter.cfg": config(true), "models/StillLocked.cfg": config(true),
    "models/Racy.tla": spec("Racy", header(base, "models/Counter.cfg the lock kept")), "models/Racy.cfg": config(false) }));
  const files = (): string => git(root, "status", "--porcelain", "--untracked-files=all");
  const before = files();
  const weak = await checkModel(root, "models/Counter.tla", ["models/Counter.tla"], new AbortController().signal);
  expect(weak.evidence.outcome).toBe("failed");
  expect(weak.faults.map(({ verdict }) => verdict)).toEqual(["passes"]);
  expect(weak.writtenWithCode).toBe(false);
  const racy = await checkModel(root, "models/Racy.tla", ["models/Racy.tla", "src/counter.ts"], new AbortController().signal);
  expect(racy.run).toBe("violated");
  expect(racy.writtenWithCode).toBe(true);
  expect(racy.counterexample?.violation).toBe("Invariant NoLostUpdate is violated.");
  expect(racy.counterexample?.steps.map(({ action }) => action)).toEqual(["initial state", "Read(1)", "Read(2)", "Write(1)", "Write(2)"]);
  expect(racy.counterexample === undefined ? "" : counterexampleSteps(racy.counterexample).join("\n")).toMatch(/1\. initial state: .*\n2\. Read\(1\): /u);
  // Counterexamples reach the result, never trace files in the checkout it verifies.
  expect(files()).toBe(before);
}, 120_000);

/** The faulty branch stops at zero before TLC reaches the other branch's deeper states. */
function deadlockingFault(base: string, safe = "x < 4", next = "x' = x + 1"): Record<string, string> {
  return {
    "models/Deadlock.tla": `${header(base, "models/Fault.cfg disables a step").replace("invariant: NoLostUpdate", "invariant: Safety")}
---- MODULE Deadlock ----
EXTENDS Naturals
CONSTANT Locked
VARIABLE x
Init == IF Locked THEN x = 1 ELSE x \\in {0, 1}
Next == IF Locked THEN x' = x ELSE x > 0 /\\ x < 4 /\\ ${next}
Safety == ${safe}
====
`,
    "models/Deadlock.cfg": "INIT Init\nNEXT Next\nCONSTANT Locked = TRUE\n",
    "models/Fault.cfg": "INIT Init\nNEXT Next\nCONSTANT Locked = FALSE\n",
  };
}

it("does not catch a deadlock-only fault; retries and reports it as too weak (#762)", async () => {
  const { root } = repository(base => deadlockingFault(base, "x <= 4"));
  const ops = new Operations();
  const check = await checkModel(root, "models/Deadlock.tla", [], new AbortController().signal, ops);
  expect(check.faults[0]?.verdict).toBe("passes");
  expect(check.evidence.outcome).toBe("failed");
  const finding = modelFinding({ ...check, verdict: "failed" });
  expect(finding.more.join("\n")).toContain("fault models/Fault.cfg deadlocked without breaking Safety");
  expect(finding.more.join("\n")).toContain("checked again without the deadlock check, declared properties hold: too weak for this fault");
  expect(ops.operations().filter(op => op.target.includes("-deadlock"))).toHaveLength(1);
}, 120_000);

it("catches a declared invariant on the deadlock retry (#762)", async () => {
  // This model both deadlocks and breaks Safety: with one worker TLC reports the deadlock first on every run.
  const { root } = repository(base => deadlockingFault(base));
  const check = await checkModel(root, "models/Deadlock.tla", [], new AbortController().signal);
  expect(check.faults[0]?.deadlockRetry).toBe("violated");
  expect(check.faults[0]?.verdict).toBe("caught");
  expect(modelFinding({ ...check, verdict: "passed" }).more.join("\n")).toContain("a declared property broke: caught");
}, 120_000);

it("leaves a deadlock retry that errors as not checked, not caught or too weak (#762)", async () => {
  const { root } = repository(base => deadlockingFault(base, "x <= 4", "x' = IF x = 3 THEN (CHOOSE n \\in {} : TRUE) ELSE x + 1"));
  const check = await checkModel(root, "models/Deadlock.tla", [], new AbortController().signal);
  expect(check.faults[0]).toMatchObject({ deadlockRetry: "malformed" });
  expect(check.faults[0]?.verdict).toBe("unrun");
  expect(modelFinding({ ...check, verdict: "passed" }).more.join("\n")).toContain("malformed: not checked");
}, 120_000);

it("leaves a stopped deadlock retry as not checked (#762)", async () => {
  // Keep every reachable state safe so a competing invariant violation cannot bypass the retry.
  const { root } = repository(base => deadlockingFault(base, "x <= 4"));
  const controller = new AbortController();
  // Stops verification as the deadlock retry starts.
  const ops = new class extends Operations {
    override start(spec: OperationSpec, planned?: string): string {
      const id = super.start(spec, planned);
      if (spec.target.includes("-deadlock")) controller.abort();
      return id;
    }
  }();
  const check = await checkModel(root, "models/Deadlock.tla", [], controller.signal, ops);
  expect(check.faults[0]?.deadlockRetry).toBe("cancelled");
  expect(check.faults[0]?.verdict).toBe("unrun");
  expect(modelFinding({ ...check, verdict: "passed" }).more.join("\n")).toContain("cancelled: not checked");
}, 120_000);

it("keeps a main-configuration deadlock a failure with its trace, never retrying it (#762)", async () => {
  const { root } = repository(base => {
    const files = deadlockingFault(base, "x <= 4");
    files["models/Deadlock.cfg"] = files["models/Fault.cfg"] ?? "";
    return files;
  });
  const ops = new Operations();
  const check = await checkModel(root, "models/Deadlock.tla", [], new AbortController().signal, ops);
  expect(check.run).toBe("deadlocked");
  expect(check.evidence.outcome).toBe("failed");
  expect(check.counterexample?.violation).toContain("Deadlock reached");
  expect(modelFinding({ ...check, verdict: "failed" })).toMatchObject({ label: "Model fails", failed: true });
  expect(ops.operations().some(op => op.target.includes("-deadlock"))).toBe(false);
}, 120_000);

it("fails a main assumption but never credits it as catching a fault (#762)", async () => {
  const { root } = repository(base => {
    const files = deadlockingFault(base, "x <= 4");
    files["models/Deadlock.tla"] = (files["models/Deadlock.tla"] ?? "").replace("VARIABLE x", "ASSUME Locked\nVARIABLE x");
    return files;
  });
  const fault = await checkModel(root, "models/Deadlock.tla", [], new AbortController().signal);
  expect(fault.faults[0]?.verdict).toBe("broken");
  write(root, { "models/Deadlock.cfg": "INIT Init\nNEXT Next\nCONSTANT Locked = FALSE\n" });
  const main = await checkModel(root, "models/Deadlock.tla", [], new AbortController().signal);
  expect(main.run).toBe("assumption_failed");
  expect(modelFinding({ ...main, verdict: "failed" })).toMatchObject({ label: "Model fails", failed: true });
}, 120_000);

it.each(["configuration property", "Assert"])("catches a %s on the deadlock retry (#762)", async kind => {
  const { root } = repository(base => {
    const files = deadlockingFault(base, "x <= 4");
    if (kind === "configuration property") {
      files["models/Deadlock.tla"] = (files["models/Deadlock.tla"] ?? "").replace("Safety ==", "Strict == x < 4\nSafety ==");
      files["models/Fault.cfg"] += "INVARIANT Strict\n";
    } else {
      files["models/Deadlock.tla"] = (files["models/Deadlock.tla"] ?? "").replace("EXTENDS Naturals", "EXTENDS Naturals, TLC")
        .replace("x' = x + 1", 'x\' = x + 1 /\\ Assert(x < 3, "planted fault")');
    }
    return files;
  });
  const check = await checkModel(root, "models/Deadlock.tla", [], new AbortController().signal);
  expect(check.faults[0]?.deadlockRetry).toBe("violated");
  expect(check.faults[0]?.verdict).toBe("caught");
  expect(modelFinding({ ...check, verdict: "passed" }).more.join("\n")).toContain("a declared property broke: caught");
}, 120_000);

it("says in a Quint receipt that deadlock is not checked, and in a TLA+ receipt does not", async () => {
  const { root } = repository(() => ({ "models/a.qnt": "module a {}\n", "models/a.tla": "---- MODULE a ----\n====\n" }));
  const quint = await checkModel(root, "models/a.qnt", ["models/a.qnt"], new AbortController().signal);
  const tla = await checkModel(root, "models/a.tla", ["models/a.tla"], new AbortController().signal);
  expect(quint.evidence.limits).toContain("deadlock checking off");
  expect(tla.evidence.limits).not.toContain("deadlock");
});

it("names the Quint version in the claim only when it is known", () => {
  expect(modelChecker("quint", "0.25.1")).toBe("TLC, through Quint 0.25.1,");
  expect(modelChecker("quint")).toBe("TLC, through Quint,");
  expect(modelChecker("tla")).toContain("a TLC implementation");
});
