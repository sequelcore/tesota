# Roadmap

Direction, without dates. The plan lives in
[GitHub issues](https://github.com/sequelcore/tesota/issues).

## Principles

- **A tool for the agents people already use.** Tesota verifies a change
  whoever wrote it; it doesn't write code itself.
- **Deterministic verdicts.** Verdicts come only from tests, proofs, model
  checks and weakened-evidence detection. Tesota holds no sign-ins and
  calls no model of its own.
- **Evidence is separate from judgment.** A model's opinion, when one is
  added, is labeled as one, and accepting a change is always yours.
- **Say what wasn't verified.** A passing check never hides what nothing
  checked.
- **Reuse existing tools:** LemmaScript and Dafny, TLC, Quint, and your
  project's tests.
- **Verifiers are dependencies.** Tesota contains no verifier. Where no
  existing one fits, such as one that runs without Java or .NET, Sequel
  may maintain one in its own package, held to the same comparison against
  a reference as any verifier Tesota adopts.
- **Build for a consumer that exists today.** A capability that claims to
  improve results is measured against the simplest alternative first.

## Not planned

- **A coding agent, terminal interface or model access of its own.**
- **A sandbox of Tesota's own.** Project commands run with your
  permissions; an existing operating-system sandbox will be used when
  automated runs need one.

## Focus areas

- **Verification that can't be skipped:** a required CI check, and hooks
  that keep Claude Code and Codex from finishing before `tesota verify`
  passes, then other agents with a hook that can block finishing.
- **An open receipt format:** the in-toto Statement with a published
  schema, and an action that checks it.
- **Evidence per changed path:** which tests exercised each file, run by
  its workspace's runner
  ([#669](https://github.com/sequelcore/tesota/issues/669),
  [#674](https://github.com/sequelcore/tesota/issues/674),
  [#536](https://github.com/sequelcore/tesota/issues/536)).
- **Findings that become checks:** a reviewer that proposes checks you
  approve, not verdicts ([#397](https://github.com/sequelcore/tesota/issues/397),
  [#429](https://github.com/sequelcore/tesota/issues/429)).
- **Receipts you can share:** a page generated from its evidence, and each
  path's owners ([#661](https://github.com/sequelcore/tesota/issues/661),
  [#533](https://github.com/sequelcore/tesota/issues/533)).
- **Fewer prerequisites:** the verification toolchain offered on first use
  ([#688](https://github.com/sequelcore/tesota/issues/688)).
- Open [bugs](https://github.com/sequelcore/tesota/issues?q=is%3Aissue+is%3Aopen+label%3Abug).

To propose a change, open an [issue](https://github.com/sequelcore/tesota/issues/new/choose)
first; see [CONTRIBUTING.md](CONTRIBUTING.md).
