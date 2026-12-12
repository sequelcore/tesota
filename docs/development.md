# Development

How to build, test and prove Tesota, and where things go. How it works is
in [Architecture](concepts/architecture.md) and
[How verification works](concepts/verification.md).

## Set up

Use the Bun version in `packageManager` and the Node version in
`devEngines` of [package.json](../package.json); CI reads both. Dafny is in
[mise.toml](../mise.toml) for `mise install`.

```sh
bun install --frozen-lockfile --ignore-scripts
```

`bun src/cli.ts verify` runs your checkout's `tesota`.

## Checks

| Command | |
| --- | --- |
| `bun run check` | Every check: types, tests and lint |
| `bun src/cli.ts verify --base <base>` | Verify your change as CI does, proving the rules it touches; needs Dafny |
| `bun run typecheck` | Types of `src`, `tests` and `scripts` |
| `bun run test` | The tests, with Vitest |
| `bun run lint` | Oxlint, rejecting warnings, without fixes |
| `bun run build` | Build every target's binary into `dist` |

Use `bun run test` to run Vitest under Bun, the runtime that stops checks
with Windows Job Objects. Running Vitest under Node uses the `taskkill`
fallback, which can miss a descendant after its parent exits. The script
starts Vitest directly so commands that invoke `node` still use Node.

Before finishing a change, run `bun run check`, `bun src/cli.ts verify
--base <base>` when a proved rule changed, and `git diff --check`. CI runs
the checks on Ubuntu, Windows and macOS. On a pull request it also runs
`tesota verify`, built from the base commit so a change can't approve
itself. When the proof toolchain may have changed (`package.json`,
`bun.lock`, `mise.toml`, the LemmaScript patch or `LemmaScript-files.txt`),
and on every push and release, it proves every rule with
`./node_modules/.bin/lsc check --backend=dafny`, which stops at the first
rule that fails. `CI gate` passes only when all of them do. `bun run check` never calls a
model. Report checks, live observations and human acceptance separately.

## Layout

| Folder | |
| --- | --- |
| `src` | The `tesota` command (`cli.ts`) and its modules, each with its proved rules, as [Architecture](concepts/architecture.md#parts) lists them |
| `tests` | The tests, with Vitest, in the lanes `tests/lanes.ts` names |
| `scripts` | The binary build; `stop-log.ts`, which summarizes the Stop hook's log; and `receipt-fixture.ts`, which compares the receipts two checkouts write for one fixed repository |
| `grammars` | The tree-sitter grammars coverage reads |

`lemmascript` (with a [compiled-version patch](../patches/README.md)) and
`web-tree-sitter` are runtime dependencies. The grammars
are pinned development dependencies kept as `.wasm` in `grammars/`; a test
fails when one differs from its package.

## Tests

- **Behavior, not wording:** what happened to files and which calls failed,
  not how a message reads.
- **Isolated homes:** every test runs in a home folder of its own
  (`tests/isolated-home.ts`), never the user's own.
- **Real processes:** stop tests abort a check mid-run and a Git that
  never answers, to check that the receipt says what stopped.
- **Guards:** lint limits cyclomatic complexity to 20.
- **Comments:** `comment-history.test.ts` rejects issue citations except `TODO(#N)`
  and external `owner/repo#N` workarounds. Reviewers check open status and current-state
  wording. Literals and `//@` are excluded; no file exceptions.

## Proved rules

A pure decision that can be stated precisely, such as a permission, a
budget or a test's origin, carries LemmaScript `//@` specifications from
its requirement, in a `*-rule.ts` file listed in `LemmaScript-files.txt`. A
deliberately wrong version must fail the proof.
[Proved rules](reference/proved-rules.md) lists them. After changing a
specified function:

```sh
./node_modules/.bin/lsc regen --backend=dafny src/receipt/gate-rule.ts
./node_modules/.bin/lsc check --backend=dafny src/receipt/gate-rule.ts
```

`regen` keeps hand-written proof additions and refuses a `.dfy` whose
generated lines were edited. Running `check` first keeps the generation the
proof derives from in a `.dfy.base`, which `regen` merges from and then
removes. Never delete a `.dfy` or a `.dfy.base`; that discards proof
additions or the base they merge from.

## Binaries

[build.ts](../scripts/build.ts) is the one build; `bun run build` builds
every target into `dist`. A binary embeds LemmaScript, tla-ts, the
TypeScript parser and tree-sitter, so it verifies without a checkout or
download; it runs LemmaScript and tla-ts as its own `__lsc` and `__tla-ts`
commands. The binaries workflow builds, starts and installs every target
on each pull request.

## Releases

A release is a GitHub Release of the binaries, published by the binaries
workflow from a tag, never from a machine. Until the first stable release,
versions are `0.1.0-alpha.<n>` prereleases. A fix that makes the receipt
claim more than it observed, or crosses a security boundary, ships on its
own.

1. Set `<version>` in [package.json](../package.json) and
   [plugin.json](../plugin/.claude-plugin/plugin.json), date its section in
   [CHANGELOG.md](../CHANGELOG.md), and merge to `dev`.
2. Open `release/main-<version>` from `dev`, merge `main` into it so its
   tree is still `dev`'s, and merge it to `main` once CI passes.
3. Tag that merge commit `v<version>` and push the tag.
4. The workflow refuses a tag that doesn't match the version or reuses
   one. It builds and starts every target and runs `ci.yml` on the tag;
   only then does the publish job check the files against `SHA256SUMS`,
   attest each binary and publish them, as a prerelease when the version
   has a suffix.
5. Check it: `gh attestation verify <binary> --repo sequelcore/tesota`, then
   install with the script and run `tesota verify` through to a receipt.

A published version is never reused.

## Effect

Code that coordinates processes, time limits, cancellation, resources or
concurrency is written with [Effect](https://effect.website) 4, one part
at a time; `src/lib/process.ts` was first.
A resource is acquired with its release, so a stop is an interruption, not
a flag. Until its callers move, a part keeps its `Promise` signature.

- **Import modules by path** (`effect/Effect`), never the root `effect`:
  about 35 MB from source against 16 MB.
- **Stable core modules only:** every submodule, and core modules such as
  `FileSystem`, `Path` and `Terminal`, is unstable in 4.0.
- **An interrupted verification step is awaited:** a step aborts its
  processes and waits, so no check runs after Tesota reports.
- **Proved rules stay plain functions,** called from Effect code.
- **Write Effect 4, not 3:** check a name in the installed package first
  (`Effect.async` is now `Effect.callback`). Effect's `ai` and `cli` aren't
  used.

## Adding a capability

Add a capability for a real consumer, and measure one that claims to
improve results against the simplest alternative before it becomes a
default. Keep one owner per behavior. Nothing outside the repository uses
Tesota's internal contracts, so obsolete code and docs are removed, never
aliased. A change to a verification rule, an evidence format or what
counts as accepted needs its reason and checks at that boundary, and must
never look successful by removing what detected a failure.

## Adding a verifier

A verifier is a dependency, whether a third party or Sequel maintains it.
Sequel's own lives in a separate package that works without Tesota, and
improving an existing project upstream comes before a fork. The owner
approves adopting one, which needs:

- **Declared support.** It states which language and checks it supports
  and rejects anything else as unsupported, never as a pass.
- **A reference in its CI.** Each release is compared with a pinned
  reference tool and with cases whose outcomes were written first,
  planted faults included. Verdicts, traces and completed explorations
  are compared, not exit codes alone; an unresolved disagreement blocks
  adoption.
- **Honest failures.** A timeout, cancellation, exhausted limit or crash
  never counts as a pass.
- **A named backend.** The receipt says which verifier and version ran.

## Branches

`main` is stable and `dev` the protected integration branch. Work starts on
a short branch from `dev` and returns through a pull request and the merge
queue; `dev` reaches `main` through a pull request with a merge commit. A
hotfix starts from `main` and is merged back into `dev` promptly. Both
branches require `CI gate` and resolved conversations, and forbid force
pushes and deletion. `Closes #N` doesn't fire on `dev`; close issues by
hand.

## Documentation

The docs are for people and agents alike.

- **One page, one subject, one owner.** Update the page that owns a fact
  and link to it; don't restate what `--help`, a config file or the code
  already says.
- **The task first,** then the example, then one line of why. Guides say
  what a feature does, how to start, and what's unintuitive, not every
  state on screen; exact rules go to the reference.
- **Only what the code does today.** No history or plans outside the
  [roadmap](../ROADMAP.md). Check each claim against the code.
- **Plain words, short sentences,** identifiers as code. No credentials,
  personal paths or scratch notes.
- **Within budget.** `tests/docs-budget.test.ts` holds each kind of page to
  a word budget; a page that needs more is split, or its detail moves to
  the page that owns it.

| Content | Page |
| --- | --- |
| What Tesota is, and how to start | [README](../README.md) |
| Installing | [Get started](get-started/install.md) |
| Using a feature | [Guides](README.md#guides) |
| How it's built, and why | [Concepts](README.md#concepts) |
| Exact commands, keys, files and rules | [Reference](README.md#reference) |
| The receipt's format | [Receipt v4](receipt-v4.md); the historical [v3](receipt-v3.md) and [v2](receipt-v2.md) stay as published |
| Direction and non-goals | [Roadmap](../ROADMAP.md) |
| What each release changed | [Changelog](../CHANGELOG.md) |
| Building and testing Tesota | This page |
| Instructions for agents working on Tesota | [AGENTS.md](../AGENTS.md) |

When moving or removing a page, update its links.
