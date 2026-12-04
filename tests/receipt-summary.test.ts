import { describe, expect, it } from "vitest";
import { receiptMarkdown } from "../src/pull-request-receipt.js";
import { type Receipt, receiptDecisions, receiptStanding, receiptSummary, renderReceipt } from "../src/receipt.js";
import { emptyReceipt } from "./receipts.js";

const flat = (text: string): string => text.replace(/\s+/gu, " ");
const markdownEscape = /\\[\\`*_{}[\]()#+!|<>~-]/u;

/** Explicitly synthetic current data. */
const synthetic: Receipt = { ...emptyReceipt, requestContext: { requests: [{ run: 1, text: ["Keep amounts below 100 unchanged."] }] },
  codeEvidence: { ...emptyReceipt.codeEvidence,
    tests: [{ command: "bun test", verdict: "proved", evidence: { verifier: "command", claim: "", limits: "", outcome: "passed", output: "2 pass", durationMs: 1200, files: [], contentHash: "h" } }],
    exercises: [{ path: "tests/total.test.ts", provenance: "added", sensitivity: "unknown", reason: "Base fails too; no per-test failure report." }],
    unverified: ["src/total.ts"] },
  specificationEvidence: { contracts: [{ path: "src/total.ts", name: "total", lines: ["//@ ensures result >= 0"], mutation: { rejected: 1, survived: [], equivalent: 0, inconclusive: 0 } }], weakened: [] },
  requestReview: { ...emptyReceipt.requestReview, contractComparison: { scope: "eligible_changed_contracts", status: "completed", runs: [{ status: "completed", restatedBy: "test/reader", comparedBy: "test/reviewer" }],
    contracts: [{ folder: "", path: "src/total.ts", name: "total", text: "//@ ensures result >= 0", restatement: { preconditions: "None.", postcondition: "Returns a nonnegative amount." },
      assessment: { verdict: "mismatch", explanation: "The contract permits changing amounts below 100." } }] },
    openCases: { status: "listed", model: "test/lister", cases: [{ input: "total(100)", outcomes: ["100", "90"] }] } } };

const stopped: Receipt = { ...emptyReceipt, stopped: "the operator stopped the run while Tesota verified it" };
const outside: Receipt = { ...emptyReceipt, repository: false };

describe.each([["synthetic", synthetic], ["stopped", stopped], ["outside Git", outside]] as const)("current %s receipt", (_name, receipt) => {
  it("renders plain text", () => {
    expect(renderReceipt(receipt)).toMatchSnapshot("plain");
  });
});

it("shows context before mechanical sections, keeps model review visible, and closes with human acceptance", () => {
  const words = flat(renderReceipt(synthetic));
  const context = words.indexOf("Request context");
  expect(context).toBeGreaterThan(0);
  expect(words.indexOf("Keep amounts below 100 unchanged.")).toBeGreaterThan(context);
  expect(words.indexOf("Code evidence")).toBeGreaterThan(context);
  expect(words.indexOf("Specification evidence")).toBeGreaterThan(words.indexOf("Code evidence"));
  expect(words).toContain("Evidence standing:");
  expect(words).toContain("Request review — model opinion");
  expect(words.trimEnd().endsWith("Acceptance remains with the reviewer.")).toBe(true);
});

it("keeps every recorded fact in the plain text", () => {
  const facts = ["bun test", "tests/total.test.ts", "src/total.ts", "test/lister", "total(100)",
    "The contract permits changing amounts below 100.", "Returns a nonnegative amount."];
  const text = renderReceipt(synthetic);
  for (const fact of facts) expect(flat(text)).toContain(fact);
  expect(text).not.toMatch(markdownEscape);
});

it.each(["no_mismatch_identified", "partial_match", "mismatch", "suspected_vacuity"] as const)("never lets %s change mechanical standing, decisions, flags, limits or methods", (verdict) => {
  const review = synthetic.requestReview.contractComparison;
  const changed: Receipt = { ...synthetic, requestReview: { ...synthetic.requestReview,
    contractComparison: { ...review, contracts: review.contracts.map((contract) => ({ ...contract, assessment: { verdict, explanation: "model opinion" } })) } } };
  const before = receiptSummary(synthetic);
  const after = receiptSummary(changed);
  expect(receiptStanding(changed)).toBe(receiptStanding(synthetic));
  expect(receiptDecisions(changed)).toBe(receiptDecisions(synthetic));
  expect([after.methods, after.flags, after.limits]).toEqual([before.methods, before.flags, before.limits]);
  expect(flat(renderReceipt(changed))).toContain("model opinion");
});

it.each([
  ["listed-empty", { status: "listed", model: "test/lister", cases: [] }],
  ["disabled", { status: "disabled", reason: "operator disabled open cases" }],
  ["unavailable", { status: "not_run", reason: "no model is selected" }],
] as const)("always shows %s open-case status and no-contract comparison", (_name, openCases) => {
  const receipt: Receipt = { ...emptyReceipt, requestReview: { ...emptyReceipt.requestReview, openCases } };
  const words = flat(renderReceipt(receipt));
  expect(words).toContain("Request review — model opinion");
  expect(words).toContain("no eligible changed contract");
  expect(words).toContain(`Open cases: ${openCases.status}`);
  expect(words).toContain("reason" in openCases ? openCases.reason : "0 listed");
  expect(receiptDecisions(receipt)).toBe(0);
});

it("retains a literal restatement when comparison fails", () => {
  const comparison = synthetic.requestReview.contractComparison;
  const receipt: Receipt = { ...synthetic, requestReview: { ...synthetic.requestReview, contractComparison: { ...comparison,
    status: "partial", reason: "comparison was stopped", runs: [{ status: "partial", restatedBy: "test/reader", comparedBy: "test/reviewer", failedStage: "comparison" }],
    contracts: comparison.contracts.map(({ assessment: _assessment, ...contract }) => contract) } } };
  const text = flat(renderReceipt(receipt));
  expect(text).toContain("comparison was stopped");
  expect(text).toContain("Returns a nonnegative amount.");
});

it("says stopped runs verified nothing and claims no method", () => {
  expect(receiptSummary(stopped).methods.map(({ glyph, text }) => [glyph, text])).toEqual([["○", "none recorded"], ["○", "none recorded"], ["○", "none recorded"]]);
  expect(receiptStanding(stopped)).toBe("incomplete");
});

it("exports fenced plain text without interpreting receipt content", () => {
  const markdown = receiptMarkdown(synthetic, { commit: "abc", owner: "operator", stale: [], changedAfter: [] });
  const fenced = markdown.slice(markdown.indexOf("```text") + 8, markdown.lastIndexOf("```"));
  expect(fenced.trimEnd()).toBe(renderReceipt(synthetic));
});

it("lists what a stopped run left changed, deleted paths marked", () => {
  const receipt: Receipt = { ...stopped, changed: [{ path: "src/a.ts", blob: "b".repeat(40) }, { path: "src/gone.ts", blob: null }] };
  const text = renderReceipt(receipt);
  expect(text).toContain("left changed  src/a.ts\n");
  expect(text).toContain("left changed  src/gone.ts (deleted)");
});
