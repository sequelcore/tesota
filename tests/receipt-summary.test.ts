import { describe, expect, it } from "vitest";
import { receiptMarkdown } from "../src/receipt/pull-request-receipt.js";
import { type Receipt, receiptDecisions, receiptStanding, receiptSummary, renderReceipt } from "../src/receipt/receipt.js";
import { emptyReceipt } from "./receipts.js";

const flat = (text: string): string => text.replace(/\s+/gu, " ");
const markdownEscape = /\\[\\`*_{}[\]()#+!|<>~-]/u;

/** Explicitly synthetic current data. */
const synthetic: Receipt = { ...emptyReceipt,
  codeEvidence: { ...emptyReceipt.codeEvidence,
    tests: [{ command: "bun test", verdict: "passed", evidence: { verifier: "command", claim: "", limits: "", outcome: "passed", output: "2 pass", durationMs: 1200, files: [], contentHash: "h" } }],
    exercises: [{ path: "tests/total.test.ts", provenance: "added", sensitivity: "unknown", reason: "Base fails too; no per-test failure report." }],
    unverified: ["src/total.ts"] },
  specificationEvidence: { contracts: [{ path: "src/total.ts", name: "total", lines: ["//@ ensures result >= 0"], mutation: { rejected: 1, survived: [], equivalent: 0, inconclusive: 0 } }], weakened: [] } };

const stopped: Receipt = { ...emptyReceipt, stopped: "verification was stopped before it finished" };
const unread: Receipt = { ...emptyReceipt, reason: "Git could not read what differs from the base" };

describe.each([["synthetic", synthetic], ["stopped", stopped], ["unread checkout", unread]] as const)("current %s receipt", (_name, receipt) => {
  it("renders plain text", () => {
    expect(renderReceipt(receipt)).toMatchSnapshot("plain");
  });
});

it("shows code evidence before specification evidence, and closes with human acceptance", () => {
  const words = flat(renderReceipt(synthetic));
  expect(words.indexOf("Specification evidence")).toBeGreaterThan(words.indexOf("Code evidence"));
  expect(words).toContain("Evidence standing:");
  expect(words.trimEnd().endsWith("Acceptance remains with the reviewer.")).toBe(true);
});

it("keeps every recorded fact in the plain text", () => {
  const facts = ["bun test", "tests/total.test.ts", "src/total.ts", "total"];
  const text = renderReceipt(synthetic);
  for (const fact of facts) expect(flat(text)).toContain(fact);
  expect(text).not.toMatch(markdownEscape);
});

it("says a receipt of an unreadable checkout verified nothing", () => {
  expect(receiptStanding(unread)).toBe("incomplete");
  expect(receiptDecisions(unread)).toBe(1);
  expect(flat(renderReceipt(unread))).toContain("not verified the change: Git could not read what differs from the base");
});

it("says stopped runs verified nothing and claims no method", () => {
  expect(receiptSummary(stopped).methods.map(({ glyph, text }) => [glyph, text])).toEqual([["○", "none recorded"], ["○", "none recorded"], ["○", "none recorded"]]);
  expect(receiptStanding(stopped)).toBe("incomplete");
});

it("exports fenced plain text without interpreting receipt content", () => {
  const markdown = receiptMarkdown(synthetic, { commit: "abc", owner: "octocat", stale: [], changedAfter: [], uncommitted: [] });
  const fenced = markdown.slice(markdown.indexOf("```text") + 8, markdown.lastIndexOf("```"));
  expect(fenced.trimEnd()).toBe(renderReceipt(synthetic));
});

it("lists what a stopped run left changed, deleted paths marked", () => {
  const receipt: Receipt = { ...stopped, changed: [{ path: "src/a.ts", blob: "b".repeat(40) }, { path: "src/gone.ts", blob: null }] };
  const text = renderReceipt(receipt);
  expect(text).toContain("left changed  src/a.ts\n");
  expect(text).toContain("left changed  src/gone.ts (deleted)");
});
