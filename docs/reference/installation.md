# Installation

Every option the install scripts take, the platforms, the tools Tesota
uses, and how to remove it. [Install](../get-started/install.md) is the
short path.

## Versions

With no version, the script installs the newest release, prereleases
included. To pin one:

```sh
curl -fsSL https://raw.githubusercontent.com/sequelcore/tesota/main/install.sh | sh -s -- <version>
```

```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/sequelcore/tesota/main/install.ps1))) <version>
```

Run the script again to update. `TESOTA_INSTALL_DIR` installs somewhere
other than `~/.tesota/bin`. The script checks the binary against the
release's `SHA256SUMS` and adds its folder to your `PATH`.

From Command Prompt, which doesn't know `irm`, run
`powershell -c "irm https://raw.githubusercontent.com/sequelcore/tesota/main/install.ps1 | iex"`.

## Platforms

| Platform | Binary |
| --- | --- |
| Linux x64 and arm64, glibc or musl | `tesota-linux-<arch>`, `tesota-linux-<arch>-musl`; on Alpine, install `libstdc++` and `libgcc` first |
| macOS on Apple silicon or Intel | `tesota-darwin-arm64`, `tesota-darwin-x64` |
| Windows x64 and arm64 | `tesota-windows-<arch>.exe` |

An x64 processor without AVX2 gets the `-baseline` build. On macOS and
Linux, Tesota runs your project's check commands in bash when it's on your
`PATH`, otherwise in `/bin/sh` (BusyBox on Alpine: `apk add bash` if your
commands need it). On Windows it runs them in Git's bash, or in PowerShell
without it.

## Check a binary

Each release holds `SHA256SUMS` and a build-provenance attestation per
binary, made from the tagged commit:

```sh
gh attestation verify tesota-linux-x64 --repo sequelcore/tesota
```

The binaries aren't signed for macOS or Windows yet. The scripts download
without a prompt; a binary from a browser needs
`xattr -d com.apple.quarantine <file>` on macOS, and "More info" in
Windows SmartScreen.

## Tools

The binary carries the grammars, LemmaScript and
[tla-ts](https://github.com/aidenybai/tla-ts), which checks TLA+ models as
TLC does, without Java. Tests run with your project's own tools. The rest:

| Tool | Needed for | Without it |
| --- | --- | --- |
| [Git](https://git-scm.com) | Measuring the change from its base commit; on Windows, its bash runs your check commands | Nothing is verified, and the receipt says so |
| [Dafny 4](https://dafny.org), as `dafny` | Proving contracts | The code is listed as not proved |
| [Quint](https://quint-lang.org), as `quint`, and Java 21 or newer, as `java` | Quint models | Quint models aren't checked |

The install script installs Dafny 4.11.0 from Dafny's own release, which
carries .NET and Z3, so nothing else is needed:

```sh
curl -fsSL https://raw.githubusercontent.com/sequelcore/tesota/main/install.sh | sh -s -- dafny
```

```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/sequelcore/tesota/main/install.ps1))) dafny
```

It checks the archive's SHA-256, puts Dafny in `~/.tesota/tools/dafny`,
and adds it to your `PATH`. Dafny has no build for Linux on arm64 or musl,
or for Windows on arm64; install Dafny 4 yourself there.

## Uninstall

Delete `~/.tesota/bin` and its line in your shell's startup file or Windows
user `PATH`. Delete `~/.tesota/tools/dafny` if the script installed Dafny.
