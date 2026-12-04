# Configuration

Tesota reads one file of a project's own, `.tesota/checks.json` at the
repository's root, and only as the base commit holds it. Without it,
Tesota finds the project's checks itself, as
[Verification](../guides/verification.md#test-it-your-commands) lists.

## Project checks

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
execution. Commands run in the [check shell](installation.md#platforms).

The file permits 1–32 checks in 64 KiB; each command permits 8 KiB.
`timeoutSeconds` is an integer from 1 to 900, default 900. Unknown keys are
invalid.

`tesota verify` runs a declaration only as the base commit holds it. A
change that edits `.tesota/checks.json`, or a declaration that is invalid,
leaves a named gap, and Tesota runs no discovered substitute.
