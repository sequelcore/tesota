# Roadmap

Direction, without dates. The plan lives in
[GitHub issues](https://github.com/sequelcore/tesota/issues).

## Principles

- **Work with the agents people already use.** Tesota is a command any
  agent, script or CI job runs, not another agent.
- **Check results, not actions.** Permissions limit what an agent may do;
  they aren't verification.
- **Verdicts come from tools.** Tests, proofs, model checks and weakening
  checks decide; Tesota calls no model. An opinion, where one is added, is
  labeled as one, and accepting a change is always yours.
- **Say what wasn't verified.** A passing check never hides what nothing
  checked.
- **Verifiers are dependencies.** Tesota contains no verifier. It calls
  LemmaScript, Dafny, TLC and your project's tests. Where no existing one
  fits, such as one that runs without Java or .NET, Sequel may maintain
  one in its own package, held to the same comparison against a reference
  as any verifier Tesota adopts.
- **Build for a consumer that exists today.** A capability that claims to
  improve results is measured against the simplest alternative first.

## Not planned

- **An agent of its own.** Tesota verifies what your agent changed.
- **Model access of its own.** Tesota holds no sign-in or API key.
- **A sandbox of its own.** Checks run where you run `tesota verify`.

## Focus areas

- **A check that can't be skipped:** `tesota verify` as a required check in
  CI, then hooks that run it when Claude Code or Codex says it's done,
  with a limit on how often a failure goes back.
- **Fewer prerequisites:** the verification toolchain offered on first use
  ([#688](https://github.com/sequelcore/tesota/issues/688)).
- **An open receipt format:** a published schema for the receipt, on
  in-toto's agentic process evidence proposal.
- **Receipts you can share:** a page generated from its evidence, and each
  path's owners ([#661](https://github.com/sequelcore/tesota/issues/661),
  [#533](https://github.com/sequelcore/tesota/issues/533)).
- **Findings that become checks:** a reviewer that proposes checks you
  approve, not verdicts ([#397](https://github.com/sequelcore/tesota/issues/397)).
- Open [bugs](https://github.com/sequelcore/tesota/issues?q=is%3Aissue+is%3Aopen+label%3Abug).

To propose a change, open an [issue](https://github.com/sequelcore/tesota/issues/new/choose)
first; see [CONTRIBUTING.md](CONTRIBUTING.md).
