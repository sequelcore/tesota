# Install

On macOS or Linux:

```sh
curl -fsSL https://raw.githubusercontent.com/sequelcore/tesota/main/install.sh | sh
```

On Windows, in PowerShell:

```powershell
irm https://raw.githubusercontent.com/sequelcore/tesota/main/install.ps1 | iex
```

Open a new terminal and check it:

```sh
tesota --version
```

Tesota is in alpha. The script installs the newest prerelease binary to
`~/.tesota/bin`, checked against the release's checksums. It runs without
Bun or a checkout.

## Add the tools you need

| Tool | For |
| --- | --- |
| [Git](https://git-scm.com) | Everything: Tesota verifies what differs from a commit |
| [Dafny 4](https://dafny.org), which the install script adds with `dafny` ([how](../reference/installation.md#tools)) | Proving contracts |
| [Quint](https://quint-lang.org), with Java 21 or newer | Quint models. TLA+ models need nothing: Tesota includes tla-ts |

Tests run with your project's own tools. A tool that's missing leaves its
checks out of the receipt as not run, never as passed.

## Verify a change

In your repository, with a change committed or not:

```sh
tesota verify --base origin/main
```

It prints the receipt as Markdown. In a shallow clone, fetch the base
first. [Receipts](../guides/receipts.md) covers CI, exit codes and
`--json`; [Verification](../guides/verification.md) covers what gets
checked.

Versions, platforms, provenance and uninstalling are in
[Installation](../reference/installation.md). To run from a checkout, see
[Development](../development.md#set-up).
