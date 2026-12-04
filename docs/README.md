# Tesota documentation

Tesota checks what your coding agent changed. `tesota verify` runs every
check that applies to a diff and writes a receipt: what it proved, what it
tested, and what nothing checked.

## Get started

- [Install](get-started/install.md), and verify your first change.

## Guides

- [Receipts](guides/receipts.md): for a pull request or CI.
- [Verification](guides/verification.md): what Tesota checks, and how to give it more.
- [Model checking](guides/model-checking.md): design models.

## Concepts

- [Architecture](concepts/architecture.md): the parts of `tesota verify`.
- [How verification works](concepts/verification.md): checks, evidence and limits.

## Reference

- [Commands](reference/commands.md): options and exit codes.
- [Checks](reference/checks.md): every rule each check follows.
- [Configuration](reference/configuration.md): `.tesota/checks.json`.
- [Installation](reference/installation.md): versions, platforms, tools, uninstalling.
- [Receipt v3](receipt-v3.md): the current receipt's format;
  [v2](receipt-v2.md) remains the historical reference.
- [Proved rules](reference/proved-rules.md): every rule in `formal:check`.
- [Glossary](reference/glossary.md)

## Project

[Request checks, source exercise and receipt v3](decisions/2026-11-02-evidence-v3-design.md)
records their system design and [decision](decisions/2026-11-02-evidence-v3.md).

[Project checks and shared issue context](decisions/2026-11-01-checks-context-design.md)
records their system design and [decision](decisions/2026-11-01-checks-context.md).

- [Roadmap](../ROADMAP.md) · [Development](development.md) ·
  [Contributing](../CONTRIBUTING.md) · [Security](../SECURITY.md)
