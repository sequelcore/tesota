# Commands

`tesota --help` and `tesota verify --help` print the same usage.

| Command | |
| --- | --- |
| `tesota verify --base <rev>` | Verifies everything in the checkout that differs from the commit `<rev>`, committed or not, and writes the receipt as Markdown ([Receipts](../guides/receipts.md)) |
| `tesota --version` | Prints the version |
| `tesota --help` | Prints the usage |

| Option of `verify` | |
| --- | --- |
| `--base <rev>` | Required: the commit the change is measured from, as Git names it (`origin/main`, a SHA) |
| `--json` | Writes the receipt as an unsigned in-toto Statement instead ([Receipt v3](../receipt-v3.md)) |
| `--owner <login or email>` | Who is accountable for the change; Git's `user.email` unless given |

## Exit codes

| Exit | Meaning |
| --- | --- |
| 0 | Completed: verified, or nothing to verify in the changed lines |
| 1 | Failed: a check failed |
| 2 | Usage error |
| 3 | Could not verify: a gap, a flag that needs a reviewer, a missing base commit, or no change |
| 130 | Stopped with Ctrl+C |

With `--json`, a receipt that is neither completed nor failed writes no
Statement: stdout stays empty and the receipt goes to stderr as Markdown.
Ctrl+C stops the check that is running and every process it started; the
receipt then says what was interrupted and what never started.
