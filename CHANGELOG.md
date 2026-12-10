# Changelog

Each release of Tesota, newest first. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versions before
the first stable release are prereleases. Numbers in parentheses are pull
requests and issues in [sequelcore/tesota](https://github.com/sequelcore/tesota).

## [Unreleased]

### Fixed

- `tesota verify` follows moved files. A file moved with at least half its
  content kept, as Git's rename detection finds it, is compared with the
  base where it was, instead of counting as deleted and added. A file moved
  unchanged, with its proof alongside, is no longer proved, mutation-tested
  or exercised again, and neither of its paths is listed as unproved; a
  moved and edited file has only the contracts it changed measured; a moved
  test is `changed`, not `added`, and its old path is no longer flagged as a
  deleted test, nor a moved contract file's as removed contracts. A test
  run over the base finds the moved files where the change keeps them, so
  one that only follows a move is no longer credited with noticing the
  change.

## [0.1.0-alpha.14] - 2026-12-10

The Claude Code Stop hook sends the agent back only for failures its
change caused, stops verifying after 29 minutes, and logs each stop.
0.1.0-alpha.12 and 0.1.0-alpha.13 were tagged but never published; this
release carries their changes.

### Added

- Each Claude Code stop appends a line to `stops.jsonl`, beside the
  session's state under `tesota/claude-code/` in the Git folder: when it
  ran, how long it took, how it ended, how many files changed, whether
  all of them count as other in the receipt, and the times back. Logging
  never changes what the stop decides. `bun scripts/stop-log.ts
  [--since <date>] [--until <date>] <log>...`, in a Tesota checkout,
  prints the count, median and 95th-percentile duration and the count of
  each outcome. How a stop ends is a proved rule, `stopOutcome` (#902).
- Claude Code shows that Tesota is verifying, for up to 29 minutes, while
  the Stop hook runs (#901).

### Changed

- The Stop hook sends the agent back only for a failure the change
  caused. A command that also fails, or times out, on the base, with no
  test failing only with the change, lets the agent finish and shows you
  the receipt. A failing proof or model still sends it back. The rule is
  `failureSendsBack`, proved (#901).
- The Stop hook verifies for at most 29 minutes, then lets the agent
  finish and tells you the change is not verified, instead of being cut
  off at the hook's 30-minute timeout (#901).
- A stop reuses the last verification only when it finished and sent
  nothing back. A failure the change caused, a run stopped at the limit
  and a run that couldn't verify are verified again at the next stop, so
  a fix outside the change, such as installing what a check needs, lets
  the agent finish (#885, #901).
- After a switch to another branch, or a rebase that leaves the session's
  base out of `HEAD`'s history, a stop verifies against the commit the
  branch started from, found from other branches, tags and remote refs.
  When no ref shows where the branch started, the stop doesn't verify and
  says why, instead of using the session's first commit (#895, #901).
- An interrupted stop says it was interrupted, instead of "exited 130"
  (#902).
- The session state gains the branch and whether the last verification
  failed; a state file from 0.1.0-alpha.11 is read as a new session
  (#901).
- The roadmap states that Tesota aims to verify any language, and drops
  focus areas that shipped (#883, #893).
- Tesota's own pull requests are verified with `tesota verify`, built from
  the base commit, and every rule is proved with `lsc check
  --backend=dafny`; the `formal:check` script is removed (#894). The test
  suite runs at most four workers, so `bun run check` passes while another
  suite runs on the same machine (#899). The release steps in
  `docs/development.md` describe the release as it runs (#882).

### Fixed

- Model checking leaves no TLC trace files in the checkout (#896, #901).
- A stopped run ends even when a process it started and lost track of
  still holds its output, waiting at most 2 s for that output (#901).
- Tesota's checks install mise on Windows runners that no longer ship
  `unzip`, which had stopped the 0.1.0-alpha.12 release (#906).
- Tesota's tests remove their temporary folders with retries, after each
  test's processes have ended, so a file Windows holds for a moment no
  longer fails them; this had stopped the 0.1.0-alpha.13 release
  (#909).

## [0.1.0-alpha.11] - 2026-12-05

Tesota is now a verification tool for the coding agents you already use,
not a coding agent. `tesota verify` is its one command; nothing migrates
from 0.1.0-alpha.10.

### Added

- `tesota verify --base <rev>` verifies the checkout as it stands against a
  commit and writes the receipt as Markdown, or as an in-toto Statement
  with `--json`. Exit codes: 0 verified, 1 a check failed, 2 usage error,
  3 could not verify, 4 findings for a reviewer, 130 stopped (#856, #857).

### Changed

- Declared checks in `.tesota/checks.json` run only as the base commits
  them; a change that edits or deletes the declaration leaves a named gap
  and runs nothing in its place (#856, #860).
- Receipts name the base commit and the change, and say that Tesota calls
  no model, instead of describing an agent's request and run (#861).
- The receipt is version 4, specified in `docs/receipt-v4.md`, and its
  Statement `predicateType` names that page. `engine` is now `tesotaVersion`
  and holds the release's version (#858). `checksAtStart` is
  `selectedChecks` and records the checks verification selected. `base` is
  always a commit, and a receipt that could not read what differs from it
  states why in `reason`, which replaces `repository`. A check that fails,
  could not run or fails as the base does reads `failed`, `not_run` or
  `preexisting`, and a pass reads `passed`. The Statement carries no
  `providers`. The Markdown receipt drops the request and attribution
  wording. Nothing reads receipts of versions 2 and 3.
- `--json` writes the Statement for every receipt, with the standing in
  `predicate.custom.standing`; an incomplete or unverified receipt is
  `COMPLETED`, not withheld. Exit 3 now means only that no receipt was
  written, and exit 4 that verification finished with findings for a
  reviewer.
- A proof's evidence names the `.dfy` and `.dfy.gen` files verification
  wrote or rewrote (`regenerated`), and the receipt says to commit them.
  CI fails when a committed proof file is out of date (#838).
- A Claude Code plugin keeps the agent from finishing a turn while
  `tesota verify` finds a failing check, at most 3 times in a row, through
  `tesota hook claude-code <session-start|stop>`. The rule is proved
  (`stop-rule.ts`) and the loop is model-checked (`models/StopHook.tla`).
- The Claude Code plugin includes a `formal-verification` skill: writing
  LemmaScript contracts from the request, design models Tesota checks,
  and a report of what each proof covers.
- A GitHub Action, `action.yml`, verifies a pull request or merge queue
  entry and puts the receipt in the job summary. It fails the step when a
  check failed or nothing could be verified, and, with `strict`, when a
  project command was unstable. `tesota verify --statement <file>` writes
  the Statement to a file beside the Markdown receipt.
- A project command that fails runs once more, alone. If it then passes,
  it is `unstable`, a new outcome and verdict: neither a pass nor a
  failure, so the receipt is incomplete and asks the reviewer to decide.
  `rerun` keeps the second run. The receipt shows the last 20 lines of
  every failed or unstable command's output.
- The Statement's predicate names `processType` `code-verification`, which
  the agentic process evidence proposal requires. It leaves out the
  proposal's `providers`, because Tesota runs no agent.
- The documentation describes `tesota verify` (#859).
- Proofs run with LemmaScript 0.6.18 and models with tla-ts 0.0.11, up
  from 0.6.5 and 0.0.8-dev.8067c48. `lsc regen` merges a proof with Git's
  minimal diff, so a one-line generated change after a long hand-written
  proof no longer conflicts (#838).

### Removed

- The engine and the terminal interface: sessions, print mode, sign-ins
  and models, permissions, hooks, MCP servers, subagents, skills,
  `tesota receipt`, `tesota doctor` and the model graph viewer (#858).
- Contract comparison and open cases, which needed a model; receipts
  record them as off (#857).
- From the receipt: the request context and review, the model, opinions,
  `inherited`, `unmeasured`, `startState`, `endState`, `attribution`,
  `repository`, units for several folders and the fingerprint rule with its
  proof. A gate verdict is no longer sent back or left to an operator.

### Fixed

- Quint models are checked on Windows (#852).
- Quint receipts state that deadlock is not checked (#851).
- A pull request receipt says a verified change isn't committed yet,
  instead of saying its files changed after the receipt (#850).
- Evidence for a change not committed yet is no longer called stale:
  stale means the checked files changed after the check ran.

## [0.1.0-alpha.10] - 2026-11-06

### Added

- Receipt v3 separates code evidence, mechanical specification evidence and
  request review. Current readers explicitly refuse older formats (#731).
- Requests retain their admitted check plan and comparable baseline results;
  recorded invocation data does not grant execution authority (#727).
- Targeted source reversions record which changed source paths a test's
  assertions notice, within a shared two-minute measurement budget (#669).
- Trusted project check declarations for custom toolchains, with working
  folders, timeouts and JUnit reports (#753).
- Issue text already read through supported GitHub CLI commands reaches
  restricted children and request judgments as attributed third-party context.
  Receipts record its source, digest and gaps (#637).
- Receipts record MCP calls that may write, with the server, tool, an
  argument digest and the outcome, even when no file changed; such calls keep
  the result incomplete. A server's `readOnlyTools` list excludes tools (#788).
- `--require-model <path>` fixes a model, its configuration and its fault
  inputs for the whole session, so replacing or dropping a negative control
  returns once for repair and then stays a receipt gap (#791).
- A Roles tab in the usage panel lists each role and agent type with its
  model, where that model is chosen, and its account's remaining window.
  Tab, Shift+Tab, ← and → cycle the three tabs (#672).
- An agent task list, off by default behind the `taskList` setting: the
  agent keeps it with `update_tasks`, the shell shows one row above the
  input, and Ctrl+O lists every task (#521).
- `/agents types [name]` shows the loaded agent types, their default model
  and where it comes from (#794).

### Changed

- The system prompt lives in the transcript: one leading system message,
  with later changes appended instead of rewriting it, so the cache survives
  a tool turning on mid-run. From the start the agent knows what Tesota can
  verify (#779).
- Configuration warnings no longer print at startup: the footer counts them,
  and F2 or `/warnings` opens the details (#794).
- Proof scope comes from LemmaScript's own extraction, so specifications it
  didn't attach and its abstraction limits show in the tool and the
  receipt (#788).

- TLA+ models are checked with tla-ts, which Tesota includes, instead of Java
  and `tla2tools.jar`: neither is needed any more. `tesota doctor` reports
  tla-ts in place of Java and TLC. Counterexample steps name their arguments,
  such as `Read(1)`, and a model that leaves no state graph shows the graph as
  unavailable. Quint models still need Quint and Java (#824).

### Fixed

- Plain Bun, Vitest and Jest scripts produce fresh reports on both revisions
  for failure attribution; unreported runner errors remain unknown (#728).
- A completed run that changed no file says so: `Completed; no file changed.`
  in print mode, `○ no file changed` in the shell's footer (#536).
- Keys in `settings.json` that Tesota doesn't read are named once, in the
  shell, print mode and `tesota doctor`, with a suggestion for a near
  miss (#714).
- Skills installed as directory symlinks or Windows junctions are
  discovered (#786).
- Trusting a project and MCP sign-in work when `~/.tesota` doesn't exist
  yet (#808, #815).
- TLC runs with one worker, so a model check reports the same result every
  run (#812).
- A project check that timed out no longer runs again on the base (#788).

### Security

- Binaries are built with Bun 1.4.4, whose Brotli decoder fixes the
  out-of-bounds write CVE-2026-111497 that Bun 1.4.2 contained (#833).

## [0.1.0-alpha.9] - 2026-10-30

### Added

- The model graph opens on a chart: TLC's states grouped by a reading the
  agent writes beside the model, `<Model>.chart.ts`, in your words, with
  the path that breaks a rule numbered and the broken state in red. TLC's
  full graph is one key away, and the receipt doesn't change. A reading is
  project code, so it runs only once you trust it, as hooks do; until then
  states are grouped by the model's control variable. The HTML page draws
  the chart with Pele (#773, #761, #759).
- `install.sh dafny` and `install.ps1 dafny` install Dafny from its
  self-contained release, checked against an embedded SHA-256, with no
  .NET SDK (#770).

### Changed

- Contract mutation also swaps `&&` and `||` and adds or removes an
  operand's `!`, so a contract over boolean logic alone is measured, and a
  weak one goes back to the agent (#766, #760).
- A planted fault that only deadlocks no longer counts as caught. It runs
  again without the deadlock check: a declared invariant, property or
  `Assert` that breaks catches it; a full pass makes the model too weak for
  it; anything else leaves it not checked. A deadlock in the main
  configuration still fails (#767, #762).
- The README leads with why an agent's own tests prove little and how a
  failed check goes back to the agent, drawn as a flow, and shows the
  receipt once (#764, #774).
- LemmaScript 0.6.5, with its run log off so proofs write nothing into the
  project (#771).

### Fixed

- An open-cases model that declines to list cases no longer counts as an
  opinion to read; its reason stays in the details (#763, #757).
- "No proof covers" no longer lists a design model's own files; a model
  that fails, is too weak or wasn't checked still keeps them from counting
  as verified (#765, #758).

## [0.1.0-alpha.8] - 2026-10-29

### Changed

- A calmer shell. The themes and terminal schemes use neutral grays with
  one indigo accent, for what you act on and what a model thinks; green,
  amber and red only say how a check ended. An empty session shows the
  `tesota` wordmark, its version and folder, and a greeting, with the input
  under them; the first message moves the input to the bottom. The receipt
  sits behind a thin rule instead of a filled panel, the models' opinions
  behind a dotted one, and passing lines are no longer green. The working
  orb is a lit sphere whose motion says what the run is doing: it turns
  while the model works, scans in the accent while Tesota verifies,
  condenses while compacting and pulses while waiting to retry. The pixel
  tree is gone (#750, #749). The HTML model graph the viewer's `o` opens
  uses the same palette (#755).
- The receipt names a model's opinion worth reading beside its counts
  (`1 opinion to read`), never counting it as a flag or a limit, and its
  acceptance line reads "Evidence, not approval: accepting the change is
  yours." in the card, the plain text and the Markdown (#750).
- The documentation is rewritten shorter, task first, with exact rules in
  the reference: new pages for installation, checks and the permission
  floor. A test holds each kind of page to a word budget (#752).
- The permission floor also reads each PowerShell command with
  PowerShell's own parser, so a recursive `Remove-Item` of a root, the
  system folder or home is refused however it's spelled (#742, #697).
- The shell loads only the saved model's provider before its first frame,
  and the rest of pi-ai's catalog right after it (#747, #743).

### Fixed

- A JSON receipt export accepts the proof files verification itself wrote;
  before, a committed `.dfy` beside its source made the export refuse the
  run (#740, #737).
- A tool call whose arguments are `null` gets an answer instead of crashing
  the agent loop (#739, #664).
- `/model` and `/login` check every sign-in at once before they show,
  instead of one after another (#746, #744).
- The shell's memory budget measures the shell with the models the real
  shell loads (#745, #600).

## [0.1.0-alpha.7] - 2026-10-28

### Changed

- The README, command help and welcome screen describe Tesota's three
  questions: whether the code passes its checks, whether those checks are
  strong enough, and whether the contracts match the request. The last is
  a model's opinion, kept apart from check evidence. The README's new demo
  shows passing checks for a contract with the wrong boundary (#732, #733).

### Fixed

- ClaimCheck's plain-language reading of each contract is kept in the
  receipt, including when the later comparison fails. When a verdict falls
  short of the request, the receipt card shows the model's reason. These
  opinions do not change verification standing or send work back to the
  agent. Receipt v2 adds the optional `contracts[].restatement` field (#734,
  #730).
- A failing project command is checked against the request's starting
  commit. When test reports show that every failing test failed there too,
  the failure is reported as pre-existing rather than sent back to the
  agent. New failures and failures whose origin cannot be established still
  go back, with the reason. Receipt v2 adds optional `tests[].origin`
  information (#729, #726).
- Tool output shortened for a compaction summary is explicitly marked as
  clipped. The summarizer is told to distinguish that clip from a cut in
  the original output and to reread sources it needs (#725, #623).

## [0.1.0-alpha.6] - 2026-10-27

### Changed

- Open cases and ClaimCheck's restating model default to the session's
  model. Each can be set once in `~/.tesota/settings.json`
  (`openCasesModel`, `claimcheckModel`), and `--open-cases-model` and
  `--claimcheck-model` override the setting for one run (#711, #709).
- In a workspace (npm, Bun or pnpm), a member's tests run with that
  member's own test script, not the root's runner. A member without one uses
  the nearest workspace ancestor's; with neither, the receipt says its tests
  were not run (#708, #674, #638).
- `/resume` continues on the model and account of the session's last reply.
  When that model cannot run, the shell opens the session on its current
  model and says why (#702, #679).

### Fixed

- Tesota starts on a machine without Git instead of crashing. Git is still
  needed to measure and verify changes (#710).
- Ctrl+V pastes the clipboard's text into the focused input, including a
  sign-in key field and a question's answer, in Windows' classic console
  too. On Windows, right-click also pastes in fullscreen mode, except in VS
  Code's terminal. A terminal's own paste is used as before and never
  doubled. On Linux the clipboard is read through X11, so under Wayland
  without `DISPLAY`, use the terminal's own paste (#720, #718).
- When a request has asked three times and asks again, that question is
  shown in plain words, and your reply continues the same request, with three
  more asks, instead of starting over (#716, #713).
- Provider failures show a bounded, redacted reason before print mode's
  `Ended error.`, and the shell reports thrown failures too (#696).
- Transient model-call failures retry up to three times within two minutes,
  respecting `Retry-After` where pi-ai exposes it, with a cancellable shell
  countdown and a print mode line. Exhausted quotas, plans, spending limits
  and credits, and authentication or terminal errors stop without retrying.
  Retries never switch model or account or re-run a tool (#698).
- Quoted arguments in simple `rg`, `grep`, `Select-String` and `echo`
  commands are read as data, so searching for destructive text no longer
  trips the destructive-command floor. Pipelines into unknown commands,
  options that execute, substitution, redirection and ambiguous syntax are
  still checked as before (#703, #681).
- `CLAUDE_CODE_EXECUTABLE` selects the Claude Code program, before the
  SDK's own and `claude` on `PATH`. `tesota doctor` names it when it points to
  a missing file, instead of reporting Claude Code as not installed (#707,
  #680).

## [0.1.0-alpha.5] - 2026-10-27

### Added

- `tesota doctor` reports which verification tools and model providers are
  ready, read-only. Git, Dafny with LemmaScript, and Java with TLC are core;
  Quint and each provider are optional, and at least one usable model
  provider is required. Each row gives the path, the version, what is lost
  without it and how to install it. `--json` gives the same report, and the
  exit code is 2 only when something core is missing (#694, #687).

### Changed

- A follow-up after a request whose changes were never verified, such as
  one stopped by an error or a limit, is judged against those earlier
  requests too, whatever its wording. The receipt records which requests
  each judgment received, and which, if any, did not fit the model's
  context (#693, #627).

### Fixed

- The floor no longer reads a home subfolder built with `Join-Path`, such
  as `Join-Path $env:USERPROFILE '.tesota\sessions\x'`, as the home folder
  itself. Nested joins, and Windows names made only of dots and spaces,
  still count as home (#692, #633).

## [0.1.0-alpha.4] - 2026-10-26

### Added

- The shell has a new look. The input is a full-width band, and so are your
  messages in the conversation. The shell opens with a compact header, 11
  columns by 3 rows (#678).
- Tesota's mark is redrawn as *Olneya tesota*, the desert ironwood, with a
  saguaro seedling. It blooms only when a request is verified, the same rule
  the receipt's text follows. Nothing moves while the agent works, and
  without color only its silhouette shows (#671).
- Every list marks its selected row with a full-width band: slash commands,
  pickers and questions (#673).
- `/usage` shows how much each account has left: a meter per limit window,
  when it resets, and warning colors. It opens at once on saved readings
  and marks the account the session draws on. `/accounts` opens the same
  dialog on its Accounts tab, to sign in again or remove an account (#677).
- Claude's limits come from Claude Code's own report; Tesota never reads
  Claude Code's credentials. ChatGPT's come from the Codex sign-in. The
  newer OpenAI sign-in doesn't report them, and the panel says so (#677).
- When TLC checks a TLA+ model, Tesota keeps the model graph it explored,
  from the same run that produced the evidence. The transcript previews it.
  `/graph` opens it full-screen, grouped by variables, with every broken
  rule marked and the failing run as the only real execution (#592, #593).
- `o` in `/graph` opens the same graph in your browser, as one
  self-contained HTML file beside the session, with no server and no
  network. The page names what went wrong in plain words, with the broken
  rule's own text from the model, generated from TLC's data (#662, #665).
- When an agent asks you something in `tesota -p`, the run says how to
  answer: `tesota -p --resume <id> "<answer>"`, or `-c` for the latest
  session. The same request continues from the same base, and your answer
  is recorded as a clarification, never as permission (#651).
- Several accounts per provider. Choose a session's account like a model,
  `claude-code@<name>/…` or `openai-codex@<name>/…`, and sign one in with
  `tesota accounts add` (#636, #642).
- When a test edit may weaken evidence, the receipt says how: a loosened
  assertion, a skipped test, or a new mock of the code under test (#646).
- One block per request: a live view while the agent works, which becomes
  the receipt. The running check shows its command and elapsed time (#591,
  #616).
- A scratch folder per session, named in the agent's instructions, for
  temporary files (#653).

### Changed

- A run ends `Completed, verified` only when a check passed, every changed
  file is proved or tested and exercised, and nothing is missing. Otherwise
  it ends `incomplete`, `unverified`, or plain `Completed` when nothing
  changed, and the receipt's summary agrees with it (#668).
- An agent's unanswered question ends the run as incomplete, and what
  changed is still verified (#599).
- Evidence whose file changed before the receipt reads as stale, not as
  passed (#617).
- A stopped run gets an inventory of what changed. A run whose process died
  is recorded as interrupted (#599).
- A request is credited only for its own commits when the history moves
  under it (#599).
- A receipt made from source names its commit, as
  `0.1.0-alpha.4+<commit>` (#639).
- A test runner's pass counts only when a target test ran (#615).

### Fixed

- Signing in with a browser works on Windows: the sign-in page opens on its
  own, its link is shown whole and `c` copies it, and Tesota says when the
  browser didn't open (#676).
- A resumed headless run continues on the model and account it last ran
  on. `--model` still overrides it, and says so (#675).
- Floor refusals are held to their effect and listed at the end of the
  request (#622).
- A writing subagent is kept off every branch but its own (#619).
- A read-only session verifies nothing (#585).
- A test is no longer credited because the base lacks an ignored file, and
  judging one test file no longer runs others whose paths end the same way
  (#618, #620).
- A stopped run no longer leaves a Git process running (#648).
- A session whose model sent malformed edit arguments resumes again (#657).
- Multi-line text pasted into a question keeps its line breaks as spaces
  (#624).
- `/resume` reopens a session that worked in the folder's checkout (#625).
- A request like "continue" is judged by open cases and ClaimCheck against
  earlier requests whose changes were never verified, back to the last
  successful verifier settlement with a non-stopped receipt. A tool-free
  completed answer does not discard them. The receipt stores which requests
  each judge received and names any left out for model context capacity
  (#627).

## [0.1.0-alpha.3] - 2026-10-23

### Added

- The shell shows queued messages, and you can edit them before they're
  sent (#611).

### Changed

- A test is judged on the base by its runner on that file alone, which
  makes verification faster (#609).
- Open cases report a missing reference instead of guessing (#594).
- A design model written with its code isn't called stale once it passed
  (#605).
- Unused Effect code stays out of the shell's startup (#598).

### Fixed

- Every row of a question can be reached with the arrow keys (#610).
- The agent's commands run in `sh` where bash is missing (#608).
- A package's test runner is picked without assuming npm (#604).
- Tests are credited despite base failures unrelated to them (#596).
- A Windows lock failure with no error code is treated as contention
  (#601).
- Test edits that only add arguments aren't flagged as weakening (#589).

## [0.1.0-alpha.2] - 2026-10-22

### Added

- A turning orb shows while the agent works (#587).

### Fixed

- Claude Code runs in the session's folder (#583).
- A test added to a Bun project with no tests is credited (#580).
- The terminal's query reply no longer stays at the prompt on exit (#578).

## [0.1.0-alpha.1] - 2026-10-22

The first published prerelease.

### Added

- Prebuilt binaries for Linux (glibc and musl), macOS and Windows, which
  verify without a checkout, published as a GitHub prerelease with
  checksums and provenance attestations, and installed by `install.sh` and
  `install.ps1` (#474, #573).
- Claude through your own Claude Code, for a Claude plan (#569).
- TLA+ and Quint design models checked with TLC during verification, and a
  `check_model` tool the agent uses while it works (#553, #555).
- Subagents, run as jobs of the run, each with its own receipt (#552).
- The agent can ask you questions, in the input's place (#511, #529).
- `ls`, `find` and `grep` tools on a bundled, pinned ripgrep (#517).
- Permission prompts with numbered choices (#515).
- Skills started by name (#549).
- Shared instructions from `~/.agents/AGENTS.md` (#572).
- Slash command and file suggestions in the shell's input (#505, #509).

### Changed

- Only what changed during a request is verified, and only when something
  that may change files ran (#514, #518).
- The receipt separates a test's provenance from its sensitivity (#530).
- Only models the sign-in serves are offered, and a subagent starts only on
  one of them (#565, #567).

### Fixed

- Every process a run started is stopped on Windows, whatever its parents
  (#492).
- One folder's snapshots are taken one at a time across processes (#477).

[0.1.0-alpha.14]: https://github.com/sequelcore/tesota/releases/tag/v0.1.0-alpha.14
[0.1.0-alpha.11]: https://github.com/sequelcore/tesota/releases/tag/v0.1.0-alpha.11
[0.1.0-alpha.10]: https://github.com/sequelcore/tesota/releases/tag/v0.1.0-alpha.10
[0.1.0-alpha.9]: https://github.com/sequelcore/tesota/releases/tag/v0.1.0-alpha.9
[0.1.0-alpha.8]: https://github.com/sequelcore/tesota/releases/tag/v0.1.0-alpha.8
[0.1.0-alpha.7]: https://github.com/sequelcore/tesota/releases/tag/v0.1.0-alpha.7
[0.1.0-alpha.6]: https://github.com/sequelcore/tesota/releases/tag/v0.1.0-alpha.6
[0.1.0-alpha.5]: https://github.com/sequelcore/tesota/releases/tag/v0.1.0-alpha.5
[0.1.0-alpha.4]: https://github.com/sequelcore/tesota/releases/tag/v0.1.0-alpha.4
[0.1.0-alpha.3]: https://github.com/sequelcore/tesota/releases/tag/v0.1.0-alpha.3
[0.1.0-alpha.2]: https://github.com/sequelcore/tesota/releases/tag/v0.1.0-alpha.2
[0.1.0-alpha.1]: https://github.com/sequelcore/tesota/releases/tag/v0.1.0-alpha.1
