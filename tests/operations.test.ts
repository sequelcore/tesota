import { expect, it } from "vitest";
import { noOperations, Operations } from "../src/operations.js";

/** A tracker on a clock the test moves, in milliseconds. */
function tracker(): { ops: Operations; advance: (ms: number) => void } {
  let now = 1_000;
  return { ops: new Operations(() => now), advance: (ms) => { now += ms; } };
}

const command = { method: "command", unit: "", target: "bun test tests/rule.test.ts" } as const;

it("records a start and an end with a stable id, a monotonic start and the duration", () => {
  const { ops, advance } = tracker();
  const id = ops.start(command);
  advance(19_000);
  expect(ops.operations()).toMatchObject([{ id, method: "command", unit: "", state: "running", target: "bun test tests/rule.test.ts", startedAt: 1_000 }]);
  ops.end(id, "passed");
  expect(ops.operations()).toMatchObject([{ id, state: "ended", startedAt: 1_000, endedAt: 20_000, durationMs: 19_000, result: "passed" }]);
});

it("runs work between the boundaries and ends with the result the work gives", async () => {
  const { ops, advance } = tracker();
  const value = await ops.forUnit("api").run({ method: "proof", unit: "ignored", target: "src/a.ts" }, async () => { advance(5); return "failed"; },
    (outcome) => outcome === "failed" ? "failed" : "passed");
  expect(value).toBe("failed");
  expect(ops.operations()).toMatchObject([{ unit: "api", result: "failed", durationMs: 5 }]);
});

it("ends an operation whose work throws as interrupted, never passed", async () => {
  const { ops } = tracker();
  await expect(ops.run(command, () => Promise.reject(new Error("broke")), () => "passed")).rejects.toThrow("broke");
  expect(ops.operations()).toMatchObject([{ state: "ended", result: "interrupted" }]);
});

it("starts a planned operation under its own id", () => {
  const { ops } = tracker();
  const planned = ops.plan(command);
  expect(ops.operations()[0]).toMatchObject({ state: "planned" });
  expect(ops.start(command, planned)).toBe(planned);
  expect(ops.operations()).toHaveLength(1);
  expect(ops.operations()[0]).toMatchObject({ state: "running" });
});

it("names what a stop cut short: work running or ended without its own result, and work planned that never began", () => {
  const { ops, advance } = tracker();
  ops.end(ops.start({ method: "command", unit: "", target: "lint" }), "passed");
  const test = ops.start({ method: "command", unit: "api", target: "test" });
  advance(10);
  ops.end(test, "cancelled");
  ops.start({ method: "proof", unit: "", target: "src/a.ts" });
  ops.plan({ method: "exercise", unit: "", target: "tests/a.test.ts" });
  expect(ops.unfinished()).toEqual({ interrupted: ["project check api: test", "proof src/a.ts"], notStarted: ["base run with the test tests/a.test.ts"] });
});

it("gives work through the empty sink without recording anything", async () => {
  expect(await noOperations.run(command, () => Promise.resolve(3), () => "passed")).toBe(3);
  expect(noOperations.plan(command)).toBe("");
  expect(noOperations.forUnit("x")).toBe(noOperations);
});
