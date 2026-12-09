import { expect, it } from "vitest";
import { keepsSessionBase, stopBlocks, stopDecision } from "../src/verification/stop-rule.js";

it("sends the agent back only when a check failed, until it has been sent back cap times in a row", () => {
  expect(stopDecision(1, true, 0, 3)).toBe("block");
  expect(stopDecision(1, true, 2, 3)).toBe("block");
  expect(stopDecision(1, true, 3, 3)).toBe("give_up");
  expect(stopDecision(1, true, 7, 3)).toBe("give_up");
  // A stop that no hook forced starts the count again, whatever was stored.
  expect(stopDecision(1, false, 3, 3)).toBe("block");
  expect(stopDecision(1, false, 0, 0)).toBe("give_up");
});

it("lets the agent finish on any other exit: verified, findings for a reviewer, nothing verified, a usage error, stopped", () => {
  for (const exit of [0, 2, 3, 4, 130, 255]) {
    expect(stopDecision(exit, true, 0, 3)).toBe("allow");
    expect(stopDecision(exit, false, 0, 3)).toBe("allow");
  }
});

it("counts the blocks in a row: one more after a block, none after anything else", () => {
  expect(stopBlocks("block", true, 2)).toBe(3);
  expect(stopBlocks("block", false, 2)).toBe(1);
  expect(stopBlocks("allow", true, 2)).toBe(0);
  expect(stopBlocks("give_up", true, 3)).toBe(0);
});

it("keeps the session's base only while HEAD names the same ref and the base is still in its history", () => {
  expect(keepsSessionBase(true, true)).toBe(true);
  expect(keepsSessionBase(false, true)).toBe(false);
  expect(keepsSessionBase(true, false)).toBe(false);
  expect(keepsSessionBase(false, false)).toBe(false);
});
