import { expect, it } from "vitest";
import { failureSendsBack, keepsSessionBase, reusesVerification, stopBlocks, stopDecision, stopOutcome } from "../src/verification/stop-rule.js";

it("sends the agent back only when a check failed that the change caused, until it has been sent back cap times in a row", () => {
  expect(stopDecision(true, true, 0, 3)).toBe("block");
  expect(stopDecision(true, true, 2, 3)).toBe("block");
  expect(stopDecision(true, true, 3, 3)).toBe("give_up");
  expect(stopDecision(true, true, 7, 3)).toBe("give_up");
  // A stop that no hook forced starts the count again, whatever was stored.
  expect(stopDecision(true, false, 3, 3)).toBe("block");
  expect(stopDecision(true, false, 0, 0)).toBe("give_up");
});

it("lets the agent finish on anything else: verified, findings for a reviewer, a failure the base has too, nothing verified, stopped", () => {
  expect(stopDecision(false, true, 0, 3)).toBe("allow");
  expect(stopDecision(false, false, 3, 3)).toBe("allow");
});

it("sends the agent back for a failing command unless it fails on the base too with no test pinned on the change", () => {
  expect(failureSendsBack(true, true)).toBe(true);
  expect(failureSendsBack(true, false)).toBe(true);
  expect(failureSendsBack(false, false)).toBe(true);
  expect(failureSendsBack(false, true)).toBe(false);
});

it("reuses only a finished verification of the same change that sends nothing back", () => {
  for (const exit of [0, 4]) expect(reusesVerification(true, exit, false)).toBe(true);
  expect(reusesVerification(true, 1, false)).toBe(true);
  expect(reusesVerification(true, 1, true)).toBe(false);
  // Verification that didn't finish, couldn't run or was misused shows nothing to reuse.
  for (const exit of [2, 3, 130]) expect(reusesVerification(true, exit, false)).toBe(false);
  expect(reusesVerification(false, 0, false)).toBe(false);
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

it("names how a stop ended by the hook's branches, in the order the hook takes them", () => {
  expect(stopOutcome(true, "allow", false, false, 0, false)).toBe("reused");
  // A block or a give-up is decided before the time limit, as the hook writes the block first and names a give-up first.
  expect(stopOutcome(false, "block", true, true, 1, false)).toBe("sent_back");
  expect(stopOutcome(false, "give_up", true, true, 1, false)).toBe("gave_up");
  // The time limit is named before an interrupt, as the hook's message names it first.
  expect(stopOutcome(false, "allow", true, true, 130, false)).toBe("not_verified");
  expect(stopOutcome(false, "allow", false, true, 130, false)).toBe("interrupted");
  expect(stopOutcome(false, "allow", false, false, 1, false)).toBe("let_finish");
  expect(stopOutcome(false, "allow", false, false, 4, false)).toBe("findings");
  expect(stopOutcome(false, "allow", false, false, 0, false)).toBe("passed");
  expect(stopOutcome(false, "allow", false, false, 3, true)).toBe("nothing_to_verify");
  for (const exit of [2, 3, 130]) expect(stopOutcome(false, "allow", false, false, exit, false)).toBe("could_not_verify");
});
