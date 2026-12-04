# Verification

`tesota verify` checks everything that differs from a base commit and
ends with a receipt. This page is how to give it more to check.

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

Every verdict comes from a tool: a test runner, Dafny or TLC. Tesota calls
no model.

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
space after `//@` and after the keyword.

A contract that still proves after a comparison flips or a constant moves
by one is too weak, and the receipt says so. A proof that leans on
`//@ assume`, `//@ extern` or `//@ skip` holds only if what it trusts is
right, and the receipt says that too. Midspiral's
[LemmaScript skills](https://github.com/midspiral/lemmascript-skills)
teach your agent the grammar.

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
the project's checks run, and the receipt names which. Each check also
runs on the base, to tell a failure the change added from one the base
already had.

For supported targeted runners, Tesota also reverts changed source paths
one at a time in disposable worktrees. Only attributable assertion failures
give that path exercise credit. The extra measurement shares two minutes
per repository; unsupported or unfinished paths stay explicitly
unverified. Your checkout is not used for reversions.

### Sharper evidence: test reports

For other toolchains or custom commands, declare
[project checks](../reference/configuration.md). Tesota runs a
declaration only as the base commit holds it.

Plain Bun, Vitest and Jest scripts receive reporting flags automatically on
the change and the base. When your tests write a JUnit XML report under
the project, Tesota knows which tests failed, so it can credit a new test
even when others already fail. Gradle and Maven write one already.
Elsewhere:

- **Bun:** `bun test --reporter=junit --reporter-outfile=./junit.xml`
- **Node:** `node --test --test-reporter=junit --test-reporter-destination=junit.xml`
- **Vitest:** the `junit` reporter with an `outputFile`

## Related

[Model checking](model-checking.md) Â· [Receipts](receipts.md) Â·
[How verification works](../concepts/verification.md)
