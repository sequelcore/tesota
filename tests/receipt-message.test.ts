import { expect, it } from "vitest";
import { receiptFindings, receiptStanding, renderReceipt, type Receipt } from "../src/receipt.js";
import { emptyReceipt } from "./receipts.js";
import { receiptMarkdown, receiptStatement } from "../src/pull-request-receipt.js";

const subject = { commit: "abc", owner: "operator", stale: [], changedAfter: [] };

it("stores and exports exact stage context and explicit capacity omissions (#627)", () => {
  const context = [{ method: "claimcheck" as const, stage: "comparison" as const, model: "test/reviewer", folder: "app", requests: [
    { run: 1, text: ["Original requirement", "Amendment"] }, { run: 3, text: ["continue"] },
  ], omitted: [2] }];
  const receipt: Receipt = { ...emptyReceipt, requestContext: { requests: [{ run: 1, text: ["Original requirement", "Amendment"] }] },
    requestReview: { ...emptyReceipt.requestReview, context } };
  const stored: Receipt = JSON.parse(JSON.stringify(receipt));
  expect(stored.requestReview.context).toEqual(context);
  for (const text of [renderReceipt(stored), receiptMarkdown(stored, subject)]) {
    expect(text).toContain("requests 1 and 3");
    expect(text).toContain("left out request 2: context capacity");
  }
  expect(receiptStatement(stored, subject, "2026-10-26", "COMPLETED"))
    .toMatchObject({ predicate: { custom: { receipt: { requestReview: { context } } } } });
  expect(renderReceipt(stored)).toMatchSnapshot();
});

it("keeps a unit's assessment visible when another unit's review could not run (#731)", () => {
  const receipt: Receipt = { ...emptyReceipt,
    requestReview: { ...emptyReceipt.requestReview, contractComparison: { scope: "eligible_changed_contracts", status: "partial",
      runs: [{ folder: "a", status: "not_run", reason: "reader unavailable" },
        { folder: "", status: "completed", restatedBy: "B/reader", comparedBy: "B/comparer" }],
      contracts: [{ folder: "", path: "rule.ts", name: "rule", text: "contract",
        assessment: { verdict: "mismatch", explanation: "The boundary differs." } }] } } };
  expect(receiptFindings(receipt).filter(({ standing }) => standing === "opinion")).toHaveLength(2);
  for (const text of [renderReceipt(receipt), receiptMarkdown(receipt, subject)]) {
    expect(text).toContain("rule.ts");
    expect(text).toContain("The boundary differs.");
    expect(text).toContain("B/comparer");
    expect(text).toContain("reader unavailable");
  }
});

it("keeps failed mechanical checks visible", () => {
  expect(receiptStanding(emptyReceipt)).toBe("unchanged");
  expect(receiptStanding({ ...emptyReceipt, stopped: "verification was stopped before it finished" })).toBe("incomplete");
  const failing = { command: "npm test", verdict: "send_back" as const, evidence: { verifier: "command" as const, claim: "the tests pass",
    limits: "", outcome: "failed" as const, output: "1 failed", durationMs: 1, files: [], contentHash: "" } };
  expect(receiptStanding({ ...emptyReceipt, codeEvidence: { ...emptyReceipt.codeEvidence, tests: [failing] } })).toBe("failed");
});

it("keeps unchecked paths inside the fenced receipt, without interpreting Markdown", () => {
  const markdown = receiptMarkdown({ ...emptyReceipt, codeEvidence: { ...emptyReceipt.codeEvidence, unverified: ["src/[rule]*.ts"] } }, subject);
  expect(markdown).toContain("```text\nTesota receipt\nEvidence standing: unverified");
  expect(markdown).toContain("\n  not verified  src/[rule]*.ts: no verifier covers it\n");
});

it("fences the receipt longer than any run of backticks in it, so a path cannot close the fence", () => {
  const markdown = receiptMarkdown({ ...emptyReceipt, codeEvidence: { ...emptyReceipt.codeEvidence, unverified: ["src/<rule>\n# heading.md", "a```b.md"] } }, subject);
  expect(markdown).toContain("````text\nTesota receipt");
  expect(markdown).toContain("  not verified  src/<rule>\n# heading.md: no verifier covers it\n");
  expect(markdown).toContain("  not verified  a```b.md: no verifier covers it\n");
  expect(markdown).toContain("\n````\n");
});

it("says nothing was verified when a run stopped and still shows request-review status", () => {
  const receipt: Receipt = { ...emptyReceipt, stopped: "quota exhausted" };
  expect(receiptFindings(receipt)).toEqual([{ standing: "decide", check: "coverage", label: "Not verified",
    subject: "the change", detail: "quota exhausted", more: [] }]);
  const text = renderReceipt(receipt);
  expect(text).toContain("quota exhausted");
  expect(text).toContain("none recorded");
  expect(text).toContain("Request review — model opinion");
  expect(text).toContain("no eligible changed contract");
  expect(text.trimEnd().endsWith("Acceptance remains with the reviewer.")).toBe(true);
});
