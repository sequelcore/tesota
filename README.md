<h1>
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/tesota-wordmark-light.svg">
    <img alt="Tesota" src="docs/assets/tesota-wordmark-dark.svg" width="232">
  </picture>
</h1>

**Verification for the coding agent you already use: a receipt for any diff that says what was proved, what was tested, and what nothing checked.**

[![CI](https://github.com/sequelcore/tesota/actions/workflows/ci.yml/badge.svg)](https://github.com/sequelcore/tesota/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/sequelcore/tesota?include_prereleases&sort=semver)](https://github.com/sequelcore/tesota/releases)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)

A coding agent says it's done, and the tests it wrote pass. That proves
less than it seems: a test can pass without noticing the change, a
contract can allow the wrong code, and an agent can delete or loosen the
check that caught it.

Tesota checks the diff, whoever wrote it. It runs the checks that apply to
the change and writes a receipt that keeps what passed apart from what
nothing checked. It calls no model and holds no sign-ins: every verdict
comes from a test, a proof or a model checker.

```sh
tesota verify --base origin/main
tesota verify --base "$(git merge-base origin/main HEAD)" --json
```

The first writes the receipt as Markdown for a pull request; the second
as an in-toto Statement for CI. The exit code says whether the change
verified, failed, left findings for a reviewer, or couldn't be verified.

## Install

```sh
curl -fsSL https://raw.githubusercontent.com/sequelcore/tesota/main/install.sh | sh
```

On Windows, in PowerShell:

```powershell
irm https://raw.githubusercontent.com/sequelcore/tesota/main/install.ps1 | iex
```

You need Git, and [Dafny 4](https://dafny.org) to prove contracts. Tesota
is in alpha; [Install](docs/get-started/install.md) has the details.

To keep Claude Code from finishing while a check fails, add the plugin
([Agents](docs/guides/agents.md)):

```text
/plugin install tesota --marketplace sequelcore/tesota
```

## What it checks

- **Tests:** your project's own commands, on the change, and whether a new
  test fails without it.
- **Proofs:** TypeScript contracts proved with Dafny. A contract that still
  proves after small changes to the code is too weak.
- **Design models:** TLA+ and Quint, checked with TLC when the change
  touches the code they cover.
- **Weakened evidence:** a deleted test, an added `.skip` or a loosened
  contract is flagged for you.

[How verification works](docs/concepts/verification.md) and
[Receipts](docs/guides/receipts.md) explain the rest.

## Documentation

[Get started](docs/get-started/install.md) · [Guides](docs/README.md#guides) ·
[Concepts](docs/README.md#concepts) · [Reference](docs/README.md#reference) ·
[Roadmap](ROADMAP.md) · [Changelog](CHANGELOG.md) ·
[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

## Credits

Tesota proves contracts with [LemmaScript](https://github.com/midspiral/LemmaScript)
and [Dafny](https://github.com/dafny-lang/dafny), and checks design models
with [tla-ts](https://github.com/aidenybai/tla-ts), [TLC](https://github.com/tlaplus/tlaplus)
and [Quint](https://github.com/informalsystems/quint). [NOTICE](NOTICE)
lists every credit and license.

Named for *Olneya tesota*, the desert ironwood of the Sonoran Desert, whose
wood sinks in water and under whose shelter other plants take root.
Licensed under [Apache-2.0](LICENSE).
