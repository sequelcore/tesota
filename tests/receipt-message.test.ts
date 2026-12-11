import { expect, it } from "vitest";
import { receiptFindings, receiptStanding, renderReceipt, type Receipt } from "../src/receipt/receipt.js";
import { emptyReceipt } from "./receipts.js";
import { receiptMarkdown, receiptStatement } from "../src/receipt/pull-request-receipt.js";

const subject = { commit: "abc", owner: "octocat", stale: [], changedAfter: [], uncommitted: [] };

it("exports the receipt as a code-verification Statement about the commit, with the base, what the commit no longer holds and no provider", () => {
  const statement = receiptStatement(emptyReceipt, { ...subject, repository: "https://example.com/acme/app", stale: ["src/rule.ts"], changedAfter: ["src/a.ts"] },
    "2026-10-26T00:00:00.000Z", "COMPLETED");
  expect(statement).toEqual({
    _type: "https://in-toto.io/Statement/v1",
    subject: [{ uri: "git+https://example.com/acme/app@abc", digest: { gitCommit: "abc" } }],
    predicateType: "https://github.com/sequelcore/tesota/blob/main/docs/receipt-v4.md",
    predicate: {
      processType: "code-verification",
      custom: { baseCommit: { uri: `git+https://example.com/acme/app@${emptyReceipt.base}`, digest: { gitCommit: emptyReceipt.base } },
        receipt: emptyReceipt, standing: "unchanged", stale: ["src/rule.ts"], changedAfter: ["src/a.ts"] },
      result: "COMPLETED", owner: "octocat", startTimestamp: emptyReceipt.startedAt, endTimestamp: emptyReceipt.settledAt },
    createdAt: "2026-10-26T00:00:00.000Z", createdBy: "tesota" });
});

it("keeps failed mechanical checks visible", () => {
  expect(receiptStanding(emptyReceipt)).toBe("unchanged");
  expect(receiptStanding({ ...emptyReceipt, stopped: "verification was stopped before it finished" })).toBe("incomplete");
  const failing = { command: "npm test", verdict: "failed" as const, evidence: { verifier: "command" as const, claim: "the tests pass",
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

it("says nothing was verified when verification stopped", () => {
  const receipt: Receipt = { ...emptyReceipt, stopped: "quota exhausted" };
  expect(receiptFindings(receipt)).toEqual([{ standing: "decide", check: "coverage", label: "Not verified",
    subject: "the change", detail: "quota exhausted", more: [] }]);
  const text = renderReceipt(receipt);
  expect(text).toContain("quota exhausted");
  expect(text).toContain("none recorded");
  expect(text.trimEnd().endsWith("Acceptance remains with the reviewer.")).toBe(true);
});
