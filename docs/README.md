# Tesota documentation

Tesota verifies a diff and writes a receipt: what it proved, what it
tested, and what nothing checked. `tesota verify` is its one command.

## Get started

- [Install](get-started/install.md)

## Guides

- [Verification](guides/verification.md): what Tesota checks, and how to give it more.
- [Receipts](guides/receipts.md): for a pull request or CI.
- [Agents](guides/agents.md): keep Claude Code from finishing while a check fails.
- [Model checking](guides/model-checking.md): design models and their faults.

## Concepts

- [Architecture](concepts/architecture.md): the command and the verification layer.
- [How verification works](concepts/verification.md): checks, evidence and limits.

## Reference

- [Configuration](reference/configuration.md): every file Tesota reads.
- [Installation](reference/installation.md): versions, platforms, tools, uninstalling.
- [Checks](reference/checks.md): every rule each check follows.
- [Receipt v4](receipt-v4.md): the current receipt's format;
  [v3](receipt-v3.md) and [v2](receipt-v2.md) are historical.
- [Proved rules](reference/proved-rules.md): every rule in `LemmaScript-files.txt`.
- [Glossary](reference/glossary.md)

## Project

[Source exercise and receipt v3](decisions/2026-11-02-evidence-v3-design.md)
records their system design and [decision](decisions/2026-11-02-evidence-v3.md).

[Project checks and shared issue context](decisions/2026-11-01-checks-context-design.md)
records their system design and [decision](decisions/2026-11-01-checks-context.md).

- [Roadmap](../ROADMAP.md) · [Development](development.md) ·
  [Contributing](../CONTRIBUTING.md) · [Security](../SECURITY.md)
