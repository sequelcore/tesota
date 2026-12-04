import { expect, it, vi } from "vitest";
import type { Receipt } from "../src/receipt.js";
import { contract, entry, gate, scripted, testedProject, useGateHarness, write, commit } from "./gate-harness.js";

vi.mock("../src/verification/lemmascript-verifier.js", async (original) =>
  (await import("./gate-harness.js")).lemmaScriptMock(original));
vi.mock("../src/model-check.js", async (original) =>
  (await import("./gate-harness.js")).modelCheckMock(original));

useGateHarness();

it("without send-back, one settle runs every rung and records each failure in the receipt", async () => {
  const root = testedProject();
  write(root, { "src/rule.ts": contract });
  commit(root, "a contract");
  scripted.set("src/rule.ts", { outcome: "failed", output: "1 verified, 1 error" });
  const run = gate(root, undefined, undefined, undefined, { sendBack: false });
  await run.input();
  await run.tool("write");
  write(root, { "src/rule.ts": `${contract}// changed\n`, "src/price.mjs": "export const total = (n) => n + 1;\n" });
  const settled = await run.settle();
  expect(settled?.continue).toBeUndefined();
  const receipt = entry(settled).details as Receipt;
  expect(receipt.codeEvidence.proofs.map(({ path, evidence }) => [path, evidence.outcome])).toEqual([["src/rule.ts", "failed"]]);
  expect(receipt.codeEvidence.tests.map(({ evidence }) => evidence.outcome)).toEqual(["failed"]);
});
