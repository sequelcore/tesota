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
- **Any language.** Tesota defines what evidence is and how it binds to a
  change; tests, coverage, mutation and proofs plug into that for each
  language. How is being studied
  ([#892](https://github.com/sequelcore/tesota/issues/892)); today proofs
  and the finer test checks cover only JavaScript and TypeScript.
- **Build for a consumer that exists today.** A capability that claims to
  improve results is measured against the simplest alternative first.

## Not planned

- **A coding agent, terminal interface or model access of its own.**
- **A sandbox of Tesota's own.** Project commands run with your
  permissions; an existing operating-system sandbox will be used when
  automated runs need one.

## Focus areas

- **Verification that can't be skipped in more agents:** hooks that keep
  Codex, then other agents with a hook that can block finishing, from
  finishing before `tesota verify` passes, as Claude Code's Stop hook and
  the GitHub Action already do.
- **An open receipt format:** the in-toto Statement with a published
  schema, and an action that checks it.
- **Findings that become checks:** a reviewer that proposes checks you
  approve, not verdicts
  ([#397](https://github.com/sequelcore/tesota/issues/397)).
- **Each changed path's owners in the receipt**
  ([#533](https://github.com/sequelcore/tesota/issues/533)).
- **Fewer prerequisites:** the verification toolchain offered on first use
  ([#688](https://github.com/sequelcore/tesota/issues/688)).
- Open [bugs](https://github.com/sequelcore/tesota/issues?q=is%3Aissue+is%3Aopen+label%3Abug).

To propose a change, open an [issue](https://github.com/sequelcore/tesota/issues/new/choose)
first; see [CONTRIBUTING.md](CONTRIBUTING.md).
