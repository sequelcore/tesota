# Checks

Every rule each check follows. [How verification works](../concepts/verification.md)
explains why; [Receipt v4](../receipt-v4.md) specifies what the receipt
records.

## Change scope

- **The change:** everything in the checkout that differs from the commit
  `--base` names, committed or not: edits, deletions and untracked files.
- **No history:** no commit history is read to credit a change to anyone.
- **Gaps:** an unreadable file or one too large to hash can't show that
  nothing changed. Weakening checks compare with the base.
- **One repository:** the one the current folder is in. A folder outside
  Git isn't verified.

## Unstable commands

A project command that fails runs once more, alone. When the second run
passes, the command is `unstable`: not a pass, and not a failure of the
change. The receipt asks the reviewer to decide, so it stands at best
`incomplete`, and `tesota verify` exits 4 rather than 1. An unstable
command never runs on the base. The receipt shows the last 20 lines of a
failed or unstable command's output, and its JSON keeps both runs.

## Base comparison

A failed project command that fails again runs on the base too. A failure isn't charged to
the change only when both test reports show every failing test failing
there; otherwise it stays a failure with its origin unknown. A timeout
stays unknown and never runs on the base.

## Proofs

LemmaScript regenerates each changed source's Dafny proof, keeping
hand-written additions, and Dafny verifies it, five minutes per process. A
clean exit that verifies nothing earns no proof. Proofs sit beside their
sources, or under `proof-dir` in `lemmascript.json`; a changed `.dfy` or
`.dfy.gen` is traced back to its source and confirmed with `lsc config`.
Regeneration writes into the project: the receipt names each proof file
it wrote or rewrote, for the change to commit.

A proof is conditional on `//@ assume`, `//@ extern`, `//@ skip`, selective
`//@ verify` and hand-written Dafny axioms, and is shown with those
qualifications.

Selection and attachment come from LemmaScript's metadata;
[dropped specifications and abstraction limits](../receipt-v4.md#evidence)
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

Once the commands pass, Tesota tries up to eight small changes per new or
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
the same worktree. A test that passes on the start doesn't depend on the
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
names both results; retry graphs are captured normally.

A passing or unreadable first-run fault fails the check; unfinished faults
leave gaps; no faults earn no passing evidence. Counterexamples return as
numbered steps to compare with code. Receipts state omissions, models
written with code and changes since confirmation. A passing `replay` links
the model to code. Graphs show explored states, not execution traces.

## Weakened evidence

Diff rules flag removed contracts, new preconditions, added assumptions,
excluded proof code, deleted tests and changed check scripts. In
JavaScript and TypeScript (Bun, Vitest, Jest), test edits name removed or
loosened assertions, skips, focused tests and mocks; other languages get a
file-level flag. These are review flags: a legitimate change can trigger
one, and some weakening goes unflagged. A diff too large to read is
reported as unchecked.

## Evidence

Evidence records the checker, outcome, output, duration and a hash of its
files. A pass whose files changed is dropped before the receipt is written, keeping
the checked hash. The receipt names evidence whose files the commit `HEAD` names no longer
holds as checked, and files that commit changed that the receipt doesn't
cover. As a Statement, `verified` and `unchanged` state `COMPLETED`, `failed`
states `FAILED` and a stopped verification `CANCELLED`; `incomplete` and
`unverified` aren't exported.

## Stops

An interrupt during verification stops the check and its processes and
waits for them. The receipt claims no evidence, says what was running, and
lists changed files from a read-only inventory, thirty seconds at most;
the command exits 130.
