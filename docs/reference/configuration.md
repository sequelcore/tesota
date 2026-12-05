# Configuration

Tesota has no settings. It reads the project it verifies, and keeps only
its binary and the tools the install script adds in `~/.tesota`.

## Your files: `~/.tesota`

| Path | Holds |
| --- | --- |
| `bin/` | The `tesota` binary the [install scripts](../get-started/install.md) put there |
| `tools/dafny/` | Dafny, when the install script added it ([Installation](installation.md#tools)) |

## A project's files

| Path | Holds |
| --- | --- |
| `.tesota/checks.json` | The project's declared checks, below; run only as the base commits them |
| `package.json`, `build.gradle`, `pom.xml`, `Cargo.toml`, `go.mod` | The commands Tesota [checks the change with](../guides/verification.md#test-it-your-commands) |
| `lemmascript.json` | Where LemmaScript keeps each file's proof (`proof-dir`) |
| `*.tla`, `*.qnt` with a `tesota-model` header | [Design models](../guides/model-checking.md#the-header) |

### Project checks

```json
{
  "checks": [{
    "command": "./scripts/check",
    "folder": "",
    "timeoutSeconds": 300,
    "report": "reports/tests.xml"
  }]
}
```

Declarations replace discovered checks for the checkout. `folder` is the
execution directory relative to its root, independent of changed paths.
`report` is optional JUnit XML, relative to that folder. Paths cannot leave
the checkout, enter `.git`, or pass through links. Reports are cleared before
execution. Commands use the verification shell.

The file permits 1–32 checks in 64 KiB; each command permits 8 KiB.
`timeoutSeconds` is an integer from 1 to 900, default 900. Unknown keys are
invalid. Tesota runs the declaration only as the base commit holds it, so
a change can't replace the checks that judge it. A declaration the change
edited, one the base lacks, or an invalid one leaves a named gap and runs
no discovered substitute.
