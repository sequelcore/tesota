/**
 * The verification layer's test files by what they need, so one lane runs
 * alone with `bun run test --project <lane>`. A file listed in neither
 * lane is in `processes`: it starts real processes such as Git or Bun.
 */
export const lanes = {
  /** Start no process; `tests/no-processes.ts` fails any that tries. */
  pure: [
    "docs-budget.test.ts",
    "grammar-source.test.ts",
    "isolated-home.test.ts",
    "lanes.test.ts",
    "model-rule.test.ts",
    "mutation-rule.test.ts",
    "operations.test.ts",
    "project-checks.test.ts",
    "projects.test.ts",
    "proof-cover-rule.test.ts",
    "proof-outcome-rule.test.ts",
    "receipt-message.test.ts",
    "receipt-summary.test.ts",
    "standing.test.ts",
    "stop-log.test.ts",
    "test-report.test.ts",
    "typescript-source.test.ts",
    "verdict-rule.test.ts",
  ],
  /** Run Dafny or TLC. */
  formal: [
    "lemmascript-verifier.test.ts",
    "model-check.test.ts",
    "proof-mutation-equivalence.test.ts",
    "proof-mutation-registered.test.ts",
    "proof-mutation-strength.test.ts",
  ],
} as const;
