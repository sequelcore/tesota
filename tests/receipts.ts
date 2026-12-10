import { noLines, type Receipt } from "../src/receipt/receipt.js";

/** A receipt of a checkout that changed nothing the gate verifies, for tests to fill in. */
export const emptyReceipt: Receipt = { version: 4, base: "0".repeat(40), startedAt: "2026-10-08T10:00:00.000Z",
  settledAt: "2026-10-08T10:05:00.000Z", tesotaVersion: "0.1.0",
  codeEvidence: { proofs: [], tests: [], exercises: [], unverified: [], uncovered: [], selectedChecks: [] },
  specificationEvidence: { contracts: [], weakened: [] }, changed: [], lines: noLines };
