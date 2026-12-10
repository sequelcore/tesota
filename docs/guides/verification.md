# Verification

`tesota verify` checks everything that differs from the base commit and
writes a receipt. This page is what it checks, and how to give it more to
check.

## What gets checked

| Check | When |
| --- | --- |
| Proofs | A changed TypeScript file has LemmaScript `//@` contracts |
| Tests | The project has check or test commands |
| Test exercise | A test was added or changed: does it fail without the change? |
| Contract strength | A contract was added or changed: do small changes to the code break its proof? |
| Design models | A TLA+ or Quint model changed, or the code it covers |
| Weakened evidence | Always: loosened contracts, deleted or skipped tests, changed check scripts |
| Coverage | Always: changed lines nothing covers |

A file moved with at least half its content kept counts as moved, not
deleted and added: Tesota compares it with the base where it was. A file
moved unchanged, with its proof moved alongside, is neither proved, tested
for exercise nor measured again, and leaves no flag.

## Prove it: contracts

Write LemmaScript annotations above a TypeScript function:

```ts
//@ requires lo <= hi
//@ ensures \result >= lo && \result <= hi
export function clamp(x: number, lo: number, hi: number): number {
  if (x < lo) return lo;
  if (x > hi) return hi;
  return x;
}
```

Tesota proves it with Dafny whenever the file changes. Write exactly one
space after `//@` and after the keyword; Tesota points out lines
LemmaScript would skip.

A contract that still proves after a comparison flips or a constant moves
by one is too weak. A proof that leans on `//@ assume`, `//@ extern` or
`//@ skip` holds only if what it trusts is right, and the receipt says so.
Midspiral's [LemmaScript skills](https://github.com/midspiral/lemmascript-skills)
teach an agent the grammar.

## Model-check it

A proof can't see two calls interleaving; a design model can. See
[Model checking](model-checking.md).

## Test it: your commands

Tesota finds each project at the repository's root and up to three folders
below, and runs:

| Project | Commands |
| --- | --- |
| JavaScript or TypeScript | `check`, or else `typecheck`, `lint` and `test`, with the package manager `packageManager` or the lockfile names |
| Gradle | `check`, through `./gradlew` when present |
| Maven | `verify`, through `./mvnw` when present |
| Cargo | `cargo test` |
| Go | `go test ./...` |

A changed file belongs to the nearest project that has commands, and
workspace members keep their own. Each command has 15 minutes; on Windows
they run in Git's bash. A changed test file runs alone through its
package's `test` script when that's plain Bun, Vitest or Jest; otherwise
the project's checks run, and the receipt names which. A failing command
runs again on the base, so a failure the base already had isn't charged to
the change.

For supported targeted runners, Tesota also reverts changed source paths
one at a time in disposable worktrees. Only attributable assertion failures
give that path exercise credit. The extra measurement shares two minutes
per run; unsupported or unfinished paths stay explicitly unverified. Your
checkout is not used for reversions.

### Sharper evidence: test reports

For other toolchains or custom commands, declare
[project checks](../reference/configuration.md#project-checks) and commit
the declaration: Tesota runs it only as the base commits it.

Plain Bun, Vitest and Jest scripts receive reporting flags automatically on
the change and base. Unexplained runner errors keep a failure's origin unknown.
When your tests write a JUnit XML report under the project, Tesota knows
which tests failed, so it can credit a new test even when others already
fail. Gradle and Maven write one already. Elsewhere:

- **Bun:** `bun test --reporter=junit --reporter-outfile=./junit.xml`
- **Node:** `node --test --test-reporter=junit --test-reporter-destination=junit.xml`
- **Vitest:** the `junit` reporter with an `outputFile`

## Where it runs

Tesota verifies one Git repository: the one the current folder is in.
`--base` must name a commit that repository has.

## Related

[Model checking](model-checking.md) · [Receipts](receipts.md) ·
[How verification works](../concepts/verification.md)
