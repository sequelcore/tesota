# Proved rules

To prove one rule again from the repository root, run:

```sh
lsc check --backend=dafny src/verification/gate-rule.ts
```

These are the rule files listed in
[LemmaScript-files.txt](../../LemmaScript-files.txt), which `lsc check`
proves when given no file, stopping at the first rule that fails. Each contains pure TypeScript decisions
with LemmaScript contracts checked by Dafny. These proofs use
[LemmaScript's model of TypeScript](checks.md#proofs),
whose numeric and other semantics can differ from JavaScript at runtime.
A proof covers those contracts;
it does not establish that callers supply the right facts or that the
contracts express every requirement. See [Development](../development.md)
for dependencies and proof regeneration.

Run `./node_modules/.bin/lsc check --backend=dafny` to check the full list.

| File | What it decides | Re-prove |
| --- | --- | --- |
| [`src/verification/check-origin-rule.ts`](../../src/verification/check-origin-rule.ts) | Failure attribution, observed fixes, source assertions and report completeness | `lsc check --backend=dafny src/verification/check-origin-rule.ts` |
| [`src/verification/comment-line-rule.ts`](../../src/verification/comment-line-rule.ts) | Whether a parsed line contains only a comment | `lsc check --backend=dafny src/verification/comment-line-rule.ts` |
| [`src/verification/proof-cover-rule.ts`](../../src/verification/proof-cover-rule.ts) | Whether a changed line lies within a proved, unnarrowed contract | `lsc check --backend=dafny src/verification/proof-cover-rule.ts` |
| [`src/verification/range-rule.ts`](../../src/verification/range-rule.ts) | How sorted line numbers form consecutive ranges | `lsc check --backend=dafny src/verification/range-rule.ts` |
| [`src/verification/proof-outcome-rule.ts`](../../src/verification/proof-outcome-rule.ts) | Whether a proof passed, failed, verified nothing or could not finish | `lsc check --backend=dafny src/verification/proof-outcome-rule.ts` |
| [`src/verification/gate-rule.ts`](../../src/verification/gate-rule.ts) | Whether a proof, command or model check passed, failed, did not run or failed as the base does | `lsc check --backend=dafny src/verification/gate-rule.ts` |
| [`src/verification/weakening-rule.ts`](../../src/verification/weakening-rule.ts) | Whether annotation or check-script changes may weaken evidence | `lsc check --backend=dafny src/verification/weakening-rule.ts` |
| [`src/verification/project-rule.ts`](../../src/verification/project-rule.ts) | Project selection and path ownership | `lsc check --backend=dafny src/verification/project-rule.ts` |
| [`src/verification/mutation-rule.ts`](../../src/verification/mutation-rule.ts) | Whether a mutation is rejected, survives or is proved equivalent | `lsc check --backend=dafny src/verification/mutation-rule.ts` |
| [`src/verification/test-weakening-rule.ts`](../../src/verification/test-weakening-rule.ts) | Whether test edits remove checks, loosen assertions or only extend safe lists | `lsc check --backend=dafny src/verification/test-weakening-rule.ts` |
| [`src/verification/verdict-rule.ts`](../../src/verification/verdict-rule.ts) | Path-specific source credit, mechanical receipt standing, the Statement's result and `tesota verify`'s exit code | `lsc check --backend=dafny src/verification/verdict-rule.ts` |
| [`src/verification/stop-rule.ts`](../../src/verification/stop-rule.ts) | Whether an agent's hook lets it finish, sends it back after a failed check the change caused, or gives up after `cap` blocks in a row; which failing commands count; when a stop reuses the last verification; when it keeps the session's base; and how a stop ended | `lsc check --backend=dafny src/verification/stop-rule.ts` |
| [`src/verification/change-category-rule.ts`](../../src/verification/change-category-rule.ts) | Whether changed lines count as implementation, tests or other | `lsc check --backend=dafny src/verification/change-category-rule.ts` |
| [`src/verification/model-rule.ts`](../../src/verification/model-rule.ts) | How design model runs, planted faults, reuse and staleness are classified | `lsc check --backend=dafny src/verification/model-rule.ts` |
