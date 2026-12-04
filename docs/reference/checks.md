# Checks

Every rule each check follows. [How verification works](../concepts/verification.md)
explains why; [Receipt v3](../receipt-v3.md) specifies what the receipt
records.

## Change scope

The change is everything in the checkout that differs from the base
commit: commits after it, uncommitted edits, deletions and untracked
files. The receipt records `attribution: "diff"`. A file too large to hash
or a diff too large to read is a gap, never an empty change. Weakening
checks compare with the base.

## Failures on the base

A failed project command runs on the base too. The receipt leaves a
failure to the base only when both test reports show every failing test
failing there; otherwise it records the failure, with the attribution gap
when no report says which tests fail. A timeout stays unknown and never
runs on the base. Nothing is retried.

## Proofs

LemmaScript regenerates each changed source's Dafny proof, keeping
hand-written additions, and Dafny verifies it, five minutes per process. A
clean exit that verifies nothing earns no proof. Proofs sit beside their
sources, or under `proof-dir` in `lemmascript.json`; a changed `.dfy` or
`.dfy.gen` is traced back to its source and confirmed with `lsc config`.

A proof is conditional on `//@ assume`, `//@ extern`, `//@ skip`, selective
`//@ verify` and hand-written Dafny axioms, and is shown with those
qualifications.

Selection and attachment come from LemmaScript's metadata;
[dropped specifications and abstraction limits](../receipt-v2.md#evidence)
are gaps. Tesota's parser supplies positions only.

A proof holds in LemmaScript's model of TypeScript:

- Numbers are mathematical integers, or exact reals for non-integer
  literals: `0.1 + 0.2 == 0.3` proves. No 53-bit bound, no `NaN`,
  `Infinity` or `-0`; bitwise operations don't wrap at int32.
- Only the supported subset: no true `async`/`await`, class inheritance or
  mutation outside it; no `**`, `>>>`, `Math.round`, `Math.trunc`,
  `Math.sqrt` or `Math.pow`.
- With `//@ verify` in a file, only opted-in functions are checked;
  otherwise every top-level function. Class methods need `//@ verify`.

See the [LemmaScript specification](https://github.com/midspiral/LemmaScript/blob/main/SPEC.md).

## Contract strength

Once the proofs pass, Tesota tries up to eight small changes per new or
changed top-level contract: another returned value, a flipped comparison,
a number moved by one, swapped `+` and `-`, swapped `&&` and `||`, or an
operand's `!` added or removed, in turns. A change that still proves
survives. Dafny then checks whether each survivor returns the same result for every admitted input; an
equivalent one doesn't count. Any other survivor makes the contract weak.

## Tests

| Project | Commands |
| --- | --- |
| JavaScript or TypeScript | `check`, or else `typecheck`, `lint` and `test`; the package manager from `packageManager`, else the lockfile, else the first of npm, Bun, pnpm and Yarn on `PATH` |
| Gradle, Maven | `check` and `verify`, through the wrapper when present |
| Cargo, Go | `cargo test`, `go test ./...` |

Projects are found at the root and up to three folders below; workspace
members from `package.json` or `pnpm-workspace.yaml` keep their own
commands, and the root owns files outside them. Each command has fifteen
minutes; on Windows they run in Git's bash.

[Declared checks](configuration.md#project-checks) replace discovery;
plain test scripts receive fresh reports.

Changed test files run against the base in a temporary worktree,
through the owning package's `test` script: alone for plain Bun, Vitest
and Jest scripts, otherwise as the project's whole checks. A member
without `test` uses the nearest workspace root with one; with neither, the
test isn't run, and lint alone is no exercise. Reports must show the
selected tests ran; a filter that also picks other files is named.

A test earns exercise evidence only when it fails on the base and
passes with the change, and the command passes with the whole change in
the same worktree. A test that passes on the base doesn't depend on the
change. Changed dependency manifests or lockfiles leave the result unknown.

## Design models

TLC explores every reachable state of the configured model with one
worker; constants, constraints or depth limits bound it. The `tesota-model`
header names the covered code, invariants, atomic steps, omissions and
planted faults. A model is checked when its files, faults or covered code
change; a passing check is reused for the same content.

A fault is caught only by a header/configuration invariant or property, or
a failed `Assert`. Deadlock-only faults retry with `-deadlock`, same limits:
a declared violation catches it; exhaustive success means too weak; early
stops or errors mean not checked. Main deadlocks still fail. The receipt
names both results.

A passing or unreadable first-run fault fails the check; unfinished faults
leave gaps; no faults earn no passing evidence. The receipt lists a
counterexample as numbered steps to compare with code, and states
omissions, models written with code and changes since confirmation. A
passing `replay` links the model to code.

## Weakened evidence

Diff rules flag removed contracts, new preconditions, added assumptions,
excluded proof code, deleted tests and changed check scripts. In
JavaScript and TypeScript (Bun, Vitest, Jest), test edits name removed or
loosened assertions, skips, focused tests and mocks; other languages get a
file-level flag. These are review flags: a legitimate change can trigger
one, and some weakening goes unflagged. A diff too large to read is
reported as unchecked.

## Evidence and export

Evidence records the checker, outcome, output, duration and a hash of its
files. A pass whose files changed before the receipt settled is recorded
as stale, keeping the checked hash. The Markdown receipt rechecks proof,
command and model evidence against the commit `HEAD` names. As a
Statement, `verified` and `unchanged` state `COMPLETED`, `failed` states
`FAILED` and a stopped run `CANCELLED`; `incomplete` and `unverified`
aren't exported.

Tesota calls no model: the receipt's request review records contract
comparison and open cases as disabled.

## Stops

Ctrl+C interrupts the check that is running and every process it started,
and no later check runs. The receipt claims no evidence. It names what was
interrupted and what never started, and lists the files that differ from
the base from a read-only inventory, thirty seconds at most.
