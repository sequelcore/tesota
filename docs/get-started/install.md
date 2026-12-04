# Install

On macOS or Linux:

```sh
curl -fsSL https://raw.githubusercontent.com/sequelcore/tesota/main/install.sh | sh
```

On Windows, in PowerShell, ideally inside [Windows Terminal](https://aka.ms/terminal)
(`winget install Microsoft.WindowsTerminal`):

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
| [Git](https://git-scm.com) | Everything: Tesota measures a change from a base commit |
| [Dafny 4](https://dafny.org), which the install script adds with `dafny` ([how](../reference/installation.md#tools)) | Proving contracts |
| [Quint](https://quint-lang.org), with Java 21 or newer | Quint models. TLA+ models need nothing: Tesota includes tla-ts |

Tests run with your project's own tools. A check whose tool is missing is
reported as not run, never as passed.

## Verify a change

In your repository, with the change in your checkout, committed or not:

```sh
tesota verify --base origin/main
```

It runs every check that applies to what differs from `origin/main` and
prints the receipt. [Receipts](../guides/receipts.md) covers pull requests,
CI and exit codes.

Versions, platforms, provenance and uninstalling are in
[Installation](../reference/installation.md). To run from a checkout, see
[Development](../development.md#set-up).
