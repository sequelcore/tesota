<h1>
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/tesota-wordmark-light.svg">
    <img alt="Tesota" src="docs/assets/tesota-wordmark-dark.svg" width="232">
  </picture>
</h1>

**Checks what your coding agent changed, and writes a receipt that says what was proved, what was tested, and what nothing checked.**

[![CI](https://github.com/sequelcore/tesota/actions/workflows/ci.yml/badge.svg)](https://github.com/sequelcore/tesota/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/sequelcore/tesota?include_prereleases&sort=semver)](https://github.com/sequelcore/tesota/releases)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)

A coding agent says it's done, and the tests it wrote pass. That proves
less than it seems: a test can pass without noticing the change, a
contract can allow the wrong code, and a deleted test leaves nothing to
fail.

`tesota verify` doesn't take the agent's word. It runs every check that
applies to what differs from a base commit, whichever agent or person
made the change, and writes a receipt. Its exit code tells your agent or
your CI whether the change verified, failed, or couldn't be checked.

```sh
tesota verify --base origin/main
```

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

## What it checks

- **Tests:** your project's own commands, on the change and on the base,
  and whether a new test fails without the change.
- **Proofs:** TypeScript contracts proved with Dafny. A contract that still
  proves after Tesota changes the code is too weak.
- **Design models:** TLA+ and Quint, checked with TLC when the change
  touches the code they cover.

A deleted test, an added `.skip` or a loosened contract is flagged for
you. Every verdict comes from a tool; Tesota calls no model. The receipt
is Markdown for a pull request, or an in-toto Statement with `--json` for
CI. [How verification works](docs/concepts/verification.md) and
[Receipts](docs/guides/receipts.md) explain the rest.

## Documentation

[Get started](docs/get-started/install.md) · [Guides](docs/README.md#guides) ·
[Concepts](docs/README.md#concepts) · [Reference](docs/README.md#reference) ·
[Roadmap](ROADMAP.md) · [Changelog](CHANGELOG.md) ·
[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

## Credits

Tesota proves contracts with [LemmaScript](https://github.com/midspiral/LemmaScript)
and [Dafny](https://github.com/dafny-lang/dafny), and checks design models
with [TLC](https://github.com/tlaplus/tlaplus), through
[tla-ts](https://github.com/aidenybai/tla-ts), and
[Quint](https://github.com/informalsystems/quint). [NOTICE](NOTICE) lists
every credit and license.

Named for *Olneya tesota*, the desert ironwood of the Sonoran Desert, whose
wood sinks in water and under whose shelter other plants take root.
Licensed under [Apache-2.0](LICENSE).
