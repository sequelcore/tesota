import { expect, it } from "vitest";
import { checkEnd, decisions, methodStanding, runStanding, statementResult, verdictTone, verifyExit } from "../src/verification/verdict-rule.js";

it("counts only the findings that decide", () => {
  expect(decisions([])).toBe(0);
  expect(decisions(["holds", "gap", "gap"])).toBe(0);
  expect(decisions(["decide", "holds", "decide", "gap"])).toBe(2);
});

it("colors a verdict green only when nothing needs the reviewer and nothing is a gap, red only when a check failed", () => {
  expect(verdictTone(0, false, 0)).toBe("success");
  expect(verdictTone(0, false, 1)).toBe("warning");
  expect(verdictTone(2, false, 0)).toBe("warning");
  expect(verdictTone(1, true, 3)).toBe("error");
});

it("sums up a method as holding only when every run held outright (#591)", () => {
  expect(methodStanding(2, 0, 0, 2)).toBe("holds");
  expect(methodStanding(1, 0, 1, 2)).toBe("partly");
  expect(methodStanding(0, 1, 0, 1)).toBe("partly");
  expect(methodStanding(0, 0, 1, 2)).toBe("fails");
  expect(methodStanding(0, 0, 0, 1)).toBe("none");
  expect(methodStanding(0, 0, 0, 0)).toBe("none");
});

it("calls a run verified only with passing evidence, every changed path covered, no gap, no decision and no stop (#668)", () => {
  expect(runStanding(true, false, 0, false, 1, 0, [true], [false], [false])).toBe("verified");
  expect(runStanding(true, false, 0, false, 1, 0, [false], [true], [true])).toBe("verified");
  expect(runStanding(true, false, 0, false, 1, 0, [false], [true], [false])).toBe("incomplete");
  expect(runStanding(true, false, 0, false, 1, 0, [false], [false], [true])).toBe("incomplete");
  expect(runStanding(true, false, 0, false, 1, 1, [true], [false], [false])).toBe("incomplete");
  expect(runStanding(true, false, 0, false, 0, 0, [], [], [])).toBe("unverified");
  expect(runStanding(false, false, 0, false, 3, 0, [], [], [])).toBe("unchanged");
  expect(runStanding(true, false, 1, false, 1, 0, [], [], [])).toBe("incomplete");
  expect(runStanding(true, false, 1, true, 1, 0, [], [], [])).toBe("failed");
  expect(runStanding(true, true, 0, false, 1, 0, [], [], [])).toBe("incomplete");
  expect(runStanding(false, true, 0, true, 0, 0, [], [], [])).toBe("failed");
});

it("ends a proof or command on its outcome, and a model only on an observed violation, stale evidence always a gap", () => {
  expect(checkEnd("proof", true, "passed", "not_started", false)).toBe("gap");
  expect(checkEnd("proof", false, "passed", "not_started", false)).toBe("passed");
  expect(checkEnd("proof", false, "vacuous", "not_started", false)).toBe("gap");
  expect(checkEnd("command", false, "failed", "not_started", false)).toBe("failed");
  expect(checkEnd("command", false, "unstable", "not_started", false)).toBe("gap");
  expect(checkEnd("model", true, "passed", "passed", false)).toBe("gap");
  expect(checkEnd("model", false, "passed", "passed", false)).toBe("passed");
  expect(checkEnd("model", false, "passed", "passed", true)).toBe("failed");
  expect(checkEnd("model", false, "failed", "deadlocked", false)).toBe("failed");
  expect(checkEnd("model", false, "failed", "assumption_failed", false)).toBe("failed");
  expect(checkEnd("model", false, "vacuous", "vacuous", true)).toBe("gap");
  expect(checkEnd("model", false, "vacuous", "passed", false)).toBe("gap");
  expect(checkEnd("model", false, "passed", "vacuous", false)).toBe("gap");
});

it("states the process result: cancelled when stopped, failed when a check failed, completed whenever verification finished otherwise", () => {
  expect(statementResult(true, "verified")).toBe("CANCELLED");
  expect(statementResult(true, "failed")).toBe("CANCELLED");
  expect(statementResult(false, "verified")).toBe("COMPLETED");
  expect(statementResult(false, "unchanged")).toBe("COMPLETED");
  expect(statementResult(false, "incomplete")).toBe("COMPLETED");
  expect(statementResult(false, "unverified")).toBe("COMPLETED");
  expect(statementResult(false, "failed")).toBe("FAILED");
});

it("exits 0 only when verified or unchanged, 1 when a check failed, 4 when a reviewer has findings, and 130 when stopped", () => {
  expect(verifyExit(false, "verified")).toBe(0);
  expect(verifyExit(false, "unchanged")).toBe(0);
  expect(verifyExit(false, "failed")).toBe(1);
  expect(verifyExit(false, "incomplete")).toBe(4);
  expect(verifyExit(false, "unverified")).toBe(4);
  expect(verifyExit(true, "verified")).toBe(130);
  expect(verifyExit(true, "failed")).toBe(130);
});
