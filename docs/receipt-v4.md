# Receipt v4

The receipt `tesota verify` writes, and the predicate of the in-toto
Statement `tesota verify --json` prints. Version 4 is the current format;
[v3](receipt-v3.md) and [v2](receipt-v2.md) remain the historical
specifications of receipts already published. Nothing reads them.

The types are in `src/receipt/receipt.ts`; the Statement is built in
`src/receipt/pull-request-receipt.ts`. [How verification works](concepts/verification.md)
explains the checks. None of it records human acceptance.

## Format

New writers emit `version: 4`. Markdown and JSON describe the same record.
The change is everything in the checkout that differs from `base`, committed
or not; the receipt states no other way of measuring it. A file moved with at
least half its content kept, as Git's rename detection finds it, is compared
with the base where the base holds it, not counted as deleted and added.
Optional fields are
absent, never `null`, unless a field says otherwise. Timestamps are ISO 8601
in UTC. Paths are relative to the project folder, with `/`.

## The Statement

This schematic example abbreviates `custom.receipt`; placeholders are not
literal output values.

```json
{
  "_type": "https://in-toto.io/Statement/v1",
  "subject": [{ "uri": "git+https://github.com/owner/repo@<commit>", "digest": { "gitCommit": "<commit>" } }],
  "predicateType": "https://github.com/sequelcore/tesota/blob/main/docs/receipt-v4.md",
  "predicate": {
    "processType": "code-verification",
    "custom": {
      "baseCommit": { "uri": "git+https://github.com/owner/repo@<base>", "digest": { "gitCommit": "<base>" } },
      "receipt": { "version": 4, "...": "..." },
      "standing": "verified",
      "stale": [],
      "changedAfter": []
    },
    "result": "COMPLETED",
    "owner": "login or email",
    "startTimestamp": "2026-10-08T17:00:00.000Z",
    "endTimestamp": "2026-10-08T17:04:00.000Z"
  },
  "createdAt": "2026-10-08T17:10:00.000Z",
  "createdBy": "tesota"
}
```

| Field | Value |
| --- | --- |
| `_type` | Always `https://in-toto.io/Statement/v1` |
| `subject` | One resource descriptor: the commit `HEAD` names when `tesota verify` runs |
| `predicateType` | This page's URL |
| `predicate.processType` | Always `code-verification` |
| `predicate.custom.baseCommit` | The receipt's `base` as a resource descriptor |
| `predicate.custom.receipt` | The receipt, specified below |
| `predicate.custom.stale` | Proof, model and command names, and `source exercise: <test file>`, whose checked files the checkout no longer holds as they ran |
| `predicate.custom.changedAfter` | The files whose content in the commit differs from what the receipt records (see below), or `"unreadable"` when Git could not tell |
| `predicate.custom.standing` | The receipt's [standing](#standing): `verified`, `incomplete`, `failed`, `unverified` or `unchanged` |
| `predicate.result` | The process result, from the values the [agentic process evidence proposal](https://github.com/jfrog/agentic-process-evidence/blob/main/spec/agentic-process-evidence.md) defines: `CANCELLED` when verification stopped before it finished; `FAILED` when the receipt stands `failed`; otherwise `COMPLETED`. `COMPLETED` says verification finished, not that it verified the change: read `custom.standing` for that |
| `predicate.owner` | Who is accountable: `--owner`, or else Git's `user.email` |
| `predicate.startTimestamp`, `predicate.endTimestamp` | The receipt's `startedAt` and `settledAt` |
| `createdAt` | When the Statement was written |
| `createdBy` | Always `tesota` |

A commit's resource descriptor is `{ "digest": { "gitCommit": <id> } }`.
When the `origin` remote can be written as an HTTPS URL, it also has
`"uri": "git+<url>@<id>"`, with the URL's `.git` removed; SSH and scp-style
remotes are converted.

Evidence is stale when the SHA-256 of its `files` in the checkout no longer
matches its `contentHash`: they changed after the check ran. Files the
checkout holds as checked but the commit doesn't are not stale; the
Markdown lists them as not committed yet, from `changedAfter`.

**`changedAfter`** compares Git blob ids, so line-ending conversion changes
nothing. It lists, sorted, every file the commit changed from the receipt's
`base` that the receipt's `changed` does not record, and every recorded file
whose blob in the commit differs from the recorded one, a file the commit
lacks counting as `null`.

The proposal also requires `predicate.providers`, the agent stacks that ran
the process. The Statement leaves it out: Tesota runs no agent and calls no
model, so any provider it named would be one it never observed.

The Statement is not signed. A stopped verification's receipt is written with
`result` `CANCELLED`.

## The receipt

| Field | Type | Meaning |
| --- | --- | --- |
| `version` | `4` | This format |
| `reason` | string, optional | Why nothing was verified: Git could not read what differs from the base. On a stopped receipt, why `changed` is `unreadable` |
| `stopped` | string, optional | Why verification ended before it finished, and which checks it interrupted or never started. Claims no evidence and reads incomplete. `changed` holds a read-only inventory, or `"unreadable"` with `reason`; the inventory has a 30-second limit. See [Stops](reference/checks.md#stops) |
| `base` | string | The commit the change is measured from, as `--base` names it |
| `startedAt`, `settledAt` | timestamps | When verification started and when the receipt settled |
| `tesotaVersion` | string | The Tesota that verified. A released binary: its plain version. A build from source: the version, `+`, the first eight characters of the commit of Tesota's own checkout, and `.dirty` when that checkout has changes, as `0.1.0-alpha.3+d4175524.dirty`; `+unknown` when Git can't read that commit |
| `changed` | Changed[], or `"unreadable"` | Every file that differs from `base` as the checkout holds it, sorted by path: the tracked files that differ, the untracked ones, and the proof files (`.dfy`, `.dfy.gen`) that proving regenerated. On a stopped receipt, the same inventory, read and never checked |
| `lines` | ChangeLines, or `"unreadable"` | The files in `changed` in lines by category. `unreadable` when Git could not show the change |
| `commentsOnly` | `true`, optional | Present when every line the change added or removed is blank or comment-only, a `//@` line not counting as a comment. When nothing else is listed, the receipt says there was nothing to verify |
| `codeEvidence` | object | The checks of the changed code, below |
| `specificationEvidence` | object | The mechanical checks of the contracts and of what may weaken the evidence, below |

A receipt with `reason` verified nothing: its evidence is empty and `changed`
is empty. A stopped receipt is an inventory, never a verification pass.

### `codeEvidence`

| Field | Type | Meaning |
| --- | --- | --- |
| `proofs` | Proof[] | Each changed TypeScript file with contracts that was proved, and each whose `.dfy` proof changed |
| `tests` | CommandRun[] | Each command of the projects that own the changed files |
| `exercises` | TestExercise[] | Each changed or added test file run over the base |
| `models` | ModelResult[], optional | Each design model whose own files or covered files the change touched, checked with TLC. Describes what the check established about its declared abstraction. Absent when the change touched no model |
| `unheaded` | string[], optional | TLA+ (with a `.cfg` beside it) and Quint files the change touched that declare no `tesota-model` header and no model names as a fault, so nothing checked them |
| `unverified` | string[] | Changed files no proof's evidence covers, other than test files, files whose changed lines are all blank or comment-only, design models' own files accounted for by `models`, and, unless a proof checked them, the path a moved file left and a file moved unchanged |
| `uncovered` | UncoveredLines[] | The changed lines of each TypeScript file that proved that no contract's proof covers. Empty when `weakened` is a string |
| `selectedChecks` | SelectedChecks[] | The projects whose commands verification selected, from discovery or from `.tesota/checks.json` as the base commits it |

A **SelectedChecks** has `folder` (the project's folder, empty for the
root), `commands` (each `{ command, folder, timeoutMs?, reports?, script?,
argumentSeparator? }`: the command text, the folder it runs from, its limit,
its JUnit reports, and the package script and flag separator a reporting flag
needs), `declaration` (`{ hash }`, the SHA-256 of `.tesota/checks.json`, when
the commands are declared) and `unavailable` (why declared checks do not run,
when they don't). The local checkout that authorizes a declaration is never
exported. Selection grants no authority: before each run, trust and the
concrete invocation are checked again.

### `specificationEvidence`

| Field | Type | Meaning |
| --- | --- | --- |
| `contracts` | ContractStrength[] | Each contract the change added or changed in a file that proved |
| `weakened` | Weakening[], or `"too_large"`, or `"unreadable"` | The changes that may weaken the evidence. `too_large` when Git's diff from the base passed 16 MiB; `unreadable` when Git could not show it |

`changed_check_script` with `script` `.tesota/checks.json` flags an edited or
deleted declaration of the checks the base declared. A flag does not
establish an illegitimate edit.

## Standing

Standing is derived from the receipt, never stored. A check that could not
run, ran past its limit, checked nothing or whose evidence is stale leaves a
gap, never a failure.

| Standing | When |
| --- | --- |
| `failed` | A check ran and showed the change wrong |
| `incomplete` | Verification stopped or something needs a decision, without the failure condition above; or evidence passed but a gap remains or a changed path isn't covered |
| `unchanged` | Nothing changed: no path the receipt records as changed, and no change of comments alone |
| `unverified` | Something changed, and no proof, command or design model passed on current content |
| `verified` | Evidence passed, no gap, every changed path covered, nothing to decide, not stopped |

Changed paths are collected from `changed`, `unverified`, `proofs`,
`uncovered` and `models`. A path counts as covered if `unverified` does not
list it, except that a design model's own files require its current passing
check. A listed path can also count as covered through tests, when all of
these hold:

- Commands ran, and every one passed.
- A test file that notices the change reads that path: its `sources` list
  names it, and its `sourceEvidence` passed on content that is still current.

The receipt does not map a test to the implementation file it exercises
except through `sources`. A gap is a verification limit: uncovered lines, a
check that could not run, stale evidence, or an unreadable `changed`
inventory.

Human-readable receipts end with **Acceptance remains with the reviewer.**
The JSON contains no acceptance result.

## Leaves

### Proof

| Field | Type | Meaning |
| --- | --- | --- |
| `path` | string | The TypeScript file |
| `verdict` | GateVerdict | How the proof counts |
| `evidence` | Evidence | The proof's evidence |

A passing proof establishes its contract within LemmaScript's model of
TypeScript.

### GateVerdict

How a proof, command or model check counts, from how its evidence ended.

| Value | Meaning |
| --- | --- |
| `passed` | The proof, command or model check passed |
| `failed` | It ran and failed, or verified nothing (`vacuous`) |
| `not_run` | It could not start, ran past its limit, was stopped, or its evidence was invalidated because the checked content changed before the receipt settled |
| `preexisting` | A command failed, and the base fails it the same way: its `origin.cause` is `preexisting` |
| `unstable` | A command failed, then passed when it ran again alone. Neither a pass nor a failure of the change: the receipt is at best `incomplete` |

### CommandRun

| Field | Type | Meaning |
| --- | --- | --- |
| `command` | string | The command, as a POSIX shell runs it from the project folder, such as `cd web && bun run check` |
| `declaration` | { hash: string, index: number }, optional | A declared invocation's SHA-256 configuration identity and zero-based check index. Absent for discovered commands |
| `evidence` | Evidence | The command's evidence |
| `failingTests` | string[], optional | The failing tests' names, sorted, from the JUnit XML reports the command wrote. Absent when it wrote none |
| `origin` | CommandOrigin, optional | Why it fails, or why a failing check passes now, from a run on the base. Present when the command failed or ran past its limit and verification compared it with the base |
| `baseline` | { outcome, output }, optional | The comparable base run's outcome and output, or why the comparison never started |
| `rerun` | { outcome, output }, optional | The command's second run alone, after it failed. Present whenever a failed command ran again; `evidence.output` keeps the first run's output |
| `verdict` | GateVerdict | How the command counts |

`origin` has `cause` and `reason`. `introduced`: the base passes, or some test
fails only with the change. `preexisting`: the base fails the same way and
its test reports show each failing test failing there too. `fixed`: the base
fails and the change passes. `unknown`: neither could be shown, such as without
test reports, a base that can't be run, a timeout (a command that ran past its
limit is not run again on the base), or changed dependencies or declarations.
Matching console text is insufficient. A command that passes on both sides
has no origin.

### Evidence

| Field | Type | Meaning |
| --- | --- | --- |
| `verifier` | `"lemmascript"`, `"command"` or `"tlc"` | LemmaScript with Dafny, a project command, or TLC on a design model |
| `claim` | string | What a pass establishes, in words a reviewer can confirm |
| `limits` | string | What a pass does not establish |
| `outcome` | Outcome | How the run ended; `not_started` when invalidated, since the current content was not checked |
| `invalidated` | `"content_changed"`, optional | The current `files` no longer matched `contentHash` when the receipt settled. The receipt renders this evidence as stale; the verdict is `not_run` |
| `output` | string | The end of what the verifier printed: at most the last 8,192 characters, with a note after a vacuous proof. Or why it did not run |
| `durationMs` | number | How long the run took, in milliseconds |
| `files` | string[] | The files the run checked, in the order `contentHash` covers them: for a proof, the TypeScript file and then its `.dfy`; for a command, the changed files; for a design model, the model, a TLA+ model's `.cfg`, each fault (with a TLA+ fault's `.cfg`), then each covered file |
| `contentHash` | string | Lowercase hex SHA-256 of the UTF-8 JSON array `[[path, content], …]` for `files` in order, `content` being the file's text or `null` when unreadable, as `JSON.stringify` writes it |
| `proofInfo` | object, optional | LemmaScript's proof scope: `status: "read"` with selected `functions` (name, attached `clauses` and `bodyClauses`), typed `trusted` abstractions (name, annotation), and optional `semanticGap`; or `status: "unavailable"` with `reason`. Bound to the checked source hash |
| `unreadSpecifications` | { line: number, text: string }[], optional | Source specification lines absent from LemmaScript's attached clauses. These are coverage gaps, even when another function proves. Lines are 1-based |
| `regenerated` | string[], optional | The proof's `.dfy` and `.dfy.gen` files the run wrote or rewrote in the project, so the checkout differs from what was there before. Absent when it left them as they were |

The `outcome` values are:

| Value | Meaning |
| --- | --- |
| `passed` | A proof that regenerated, checked cleanly and verified at least one obligation, a command that exited 0, or a design model whose declared properties hold in every reachable state as configured, with every planted fault caught or unfinished |
| `failed` | A proof whose regeneration or check failed, a command that exited non-zero, or a design model with a property violation (including deadlock, liveness, assumption or assertion failure), a malformed specification, or a planted fault that passed, was malformed or reached no state |
| `vacuous` | A proof that checked cleanly but verified nothing, or a design model with no reachable state or no planted fault |
| `timed_out` | It ran past its limit: 5 minutes for each proof process and each TLC run, 15 minutes for a command unless a declaration sets another |
| `cancelled` | It was stopped |
| `not_started` | It could not start, for example when Dafny is not installed; with `invalidated`, a run checked earlier content but the current content was not checked |
| `unstable` | A command that exited non-zero, then exited 0 when it ran again alone. Only a command ends this way |

### TestExercise

| Field | Type | Meaning |
| --- | --- | --- |
| `path` | string | The test file |
| `provenance` | `"added"` or `"changed"` | `changed` when the base held the file, where it was for a moved one, and the change changed it; `added` when the change added it, so what it expects is the change's own |
| `sensitivity` | `"fails_then_passes"`, `"passes_on_base"` or `"unknown"` | Whether the test detects the change, passes without it, or could not be measured reliably |
| `reason` | string | Why, in words |
| `sources` | string[], optional | Changed source paths whose isolated reversion produced a reported assertion failure in this test file |
| `sourceEvidence` | Evidence, optional | The candidate control and confirmation runs of that measurement, bound to the checked content |
| `sourceGaps` | { path, reason }[], optional | Changed source paths the measurement did not credit, and why |

`fails_then_passes` requires a failure on the base that is absent without the
changed test, or newly failing tests distinguished by reports when the base
already fails. The same checking command must pass with the whole change in
the worktree. A per-file runner must report tests from the credited file that
ran and passed; an empty suite is insufficient. `passes_on_base` means the
test also passed there; other results are `unknown`. Only changed and added
test files are listed: tests the change left alone run in the project's
commands, not one by one on the base.

The source fields describe a different observation. Each probe reverts one
changed source path and holds the other files and tests fixed; passing
control and confirmation runs surround it. Missing imports, setup or runtime
errors, empty suites, skipped tests, unavailable reports and exhausted limits
grant no credit. A shared 120-second allowance covers source setup and
measurement; cancellation cleanup is awaited afterward. One path's credit
gives none to another, and stale evidence loses its credit. Sensitivity is
neither intent correctness nor full coverage.

### ModelResult

| Field | Type | Meaning |
| --- | --- | --- |
| `path` | string | The design model file |
| `language` | `"tla"` or `"quint"` | Its language, by extension |
| `header` | ModelHeader | What its header declares |
| `problems` | string[] | What the header misses; the model fails without running TLC while any is listed |
| `evidence` | Evidence | The check's evidence, with `verifier` `tlc`: the model's run and its planted faults together |
| `run` | `"passed"`, `"vacuous"`, `"violated"`, `"deadlocked"`, `"assumption_failed"`, `"malformed"`, `"timed_out"`, `"cancelled"` or `"not_started"` | How TLC ended on the model itself; `passed` establishes the declared properties in every reachable state as configured |
| `states` | number | The distinct states TLC reported; 0 when it reported none |
| `faults` | FaultCheck[] | Each planted fault TLC ran, once the model passed |
| `counterexample` | Counterexample, optional | The reported trace, when available, for `violated`, `deadlocked` or `assumption_failed` |
| `staleness` | `"current"`, `"possibly_stale"` or `"unknown"` | Whether a covered file differs from the `confirmed` commit; `unknown` without one or when it isn't in the repository; always `current` for a model written with its code whose check passed |
| `stale` | string[] | The covered files that differ from it |
| `writtenWithCode` | boolean | The change touched both the model's own files and a covered file, so the evidence counts as weaker |
| `link` | `"no_replay"`, `"linked"` or `"replay_failed"` | Whether the header's `replay` command passed after the model did. `linked` records that replay; it does not prove the model matches all code behavior |
| `verdict` | GateVerdict | How the model check counts |

A ModelHeader has `covers` ({ path, names }[], the files from the project root
and the functions named), `invariants`, `atomic` and `omits` (string[]),
`faults` ({ path, description }[]), and optional `confirmed` and `replay`
(string). A FaultCheck has a fault's `path` and `description`, its `verdict`
(`"caught"`, `"passes"`, `"broken"` or `"unrun"`), the end of TLC's `output`
and `durationMs`. Optional `deadlockRetry` records the second run's `run`
value after a deadlock-only fault; `output` keeps both results and
`durationMs` sums both runs. `caught` requires a declared property violation
or failed `Assert`, never a deadlock alone. A Counterexample has the
`violation` TLC reported and `steps`, each `{ action, changes }`: the action
TLC names and the variables it changed, as `name = value`, all of them for
the initial state.

### ContractStrength

| Field | Type | Meaning |
| --- | --- | --- |
| `path` | string | The TypeScript file |
| `name` | string | The function the contract governs |
| `lines` | string[] | The contract's `//@` lines as written, trimmed |
| `mutation` | Mutation | What proof-based mutation found |

**Mutation** has these fields:

| Field | Type | Meaning |
| --- | --- | --- |
| `rejected` | number | Mutants whose proof failed: the contract rules them out |
| `survived` | Mutant[] | Mutants that still proved and were not proved equivalent: behavior the contract does not rule out. A contract with any is a weak contract |
| `equivalent` | number | Mutants that still proved and that Dafny proved return the same result as the code |
| `inconclusive` | number | Mutants whose proof timed out, was stopped or could not run |

At most 8 mutants are tried per contract. A **Mutant** has `line` (1-based, in
the file), `operator` (`result`, `comparison`, `constant`, `arithmetic` or
`logical`: `&&` ↔ `||`, or adding or removing an operand's `!`), `before` (the
text replaced) and `after` (the text that replaced it).

### Weakening

| Field | Type | Meaning |
| --- | --- | --- |
| `path` | string | The changed file |
| `kind` | string | One of the kinds below |
| `annotation` | string | For the first four kinds only: the line as written, trimmed, or `lemma <name> without a body` |
| `function` | string, optional | For an `//@ extern`: the function it trusts without proof; for an `//@ skip`: the function, class, variables or method it leaves out of the proof, or that holds the statement it leaves out; for an `//@ verify`: a function it leaves out. Present when Tesota found it |
| `statement` | `true`, optional | For an `//@ skip`: it leaves out a statement of `function`, not all of it |
| `script` | string | For `changed_check_script` only: the package script selected at the base, or `.tesota/checks.json` |
| `tests` | WeakenedTest[], optional | For `edited_test` only: how the edit may weaken each test, for a JavaScript or TypeScript test file read on both sides. Present when Tesota recognized at least one |

The kinds are:

- `removed_contract`: a `//@ requires` or `//@ ensures` removed or changed;
- `added_requires`: a `//@ requires` added to a function the base had;
- `added_assume`: an added `//@ assume` or `//@ extern`, or, in a `.dfy`, an
  added `assume`, `{:axiom}` or lemma without a body written by hand: not a
  line of the program LemmaScript generated, its `.dfy.gen`;
- `added_skip`: an added `//@ skip` on something the base had, which
  LemmaScript leaves out of the proof, or a function the base proved that a
  `//@ verify` on others now leaves out, with `//@ verify` as its
  `annotation`;
- `deleted_test`: a test file deleted;
- `edited_test`: a test file edited so that it may weaken its tests: a
  removed line that is not blank, comment-only, a widened import or an
  extended line (one that only gains list items, such as arguments), or an
  added focus or skip marker, setup or teardown hook, or module mock; a
  removed line that only holds assertions the edit made stricter, where the
  new check implies the old one, doesn't count;
- `changed_check_script`: a package check script selected at the base whose
  command changed or is no longer selected, or an edited or deleted
  `.tesota/checks.json`. It does not judge the replacement's strength.

A **WeakenedTest** is a heuristic finding from the parts of the diff Tesota
recognizes; the list may miss other changes to the tests. It has `test`
(the test or group, with the groups around it, `a › b`; absent for code
outside every test) and `edits`, each a TestEdit with a `kind` and the fields
that kind names:

- `removed_assertion`, `assertion`: an `expect` assertion with no
  counterpart in the test, as written with its blanks collapsed;
- `loosened_assertion`, `subject`, `before`, `after`: the assertion on
  `subject` (`expect(…)`) given a weaker matcher or a wider expected value;
- `dropped_not`, `subject`, `before`, `after`: the same, with its `not`
  dropped;
- `changed_assertion`, `before`, `after`: an assertion changed otherwise,
  whole on each side;
- `skipped`, `marker`: the test or group skipped, conditionally or as a todo,
  `marker` as written, such as `it.skip`, `xit` or `{ skip: true }`;
- `focused`, `marker`: the test or group focused, such as `it.only` or `fit`,
  so the file's other tests don't run;
- `mocked_subject`, `module`: a new mock of the module the file is named
  after and imports, `module` as the mock names it;
- `deleted_test`: the test deleted while the file stays.

The receipt's text names the first ten tests and how many more; the JSON
keeps them all.

### UncoveredLines

| Field | Type | Meaning |
| --- | --- | --- |
| `path` | string | The TypeScript file that proved |
| `lines` | [number, number][] | Inclusive, 1-based line ranges in the file as changed, ascending and not adjacent. May be empty |

### Changed

| Field | Type | Meaning |
| --- | --- | --- |
| `path` | string | A file that differs from `base`, including deletions and untracked paths |
| `blob` | string or null | The blob id Git would store for its content (`git hash-object`), or null when the file was deleted |

### ChangeLines

| Field | Type | Meaning |
| --- | --- | --- |
| `implementation`, `tests`, `other` | { added: number, removed: number } | Each category's text lines: added and removed as `git diff --numstat` counts them against `base`; an untracked file counts as added whole, a symbolic link as its one line. A changed file Git finds no different from the base, such as one restored, counts nothing |
| `binary` | string[] | The files Git counts no lines for, such as images, or untracked ones that hold a NUL byte |
| `generated` | string[] | The files the repository marks as generated, whatever category they count in: a generated test counts in `tests` and is listed here |

`lines` is `"unreadable"` when Git could not show the change or an untracked
file could not be read. A partial count would leave a file unaccounted for.

A file's category, in this order: `tests` by verification's test paths; then
`other` when the repository marks it as generated (`linguist-generated` in
`.gitattributes`) or it is in no programming language, such as documentation,
configuration (including a tool's configuration written in one, such as
`vite.config.ts` or `.eslintrc.js`), a manifest or lockfile, SQL, or an
asset; then `implementation`. A category describes the type of changed
content. It does not assess risk or verification coverage.
