# Receipts

A receipt is what a change proved, tested, couldn't verify and may have
weakened. `tesota verify` writes one for everything in your checkout that
differs from a base commit, committed or not.

```sh
tesota verify --base origin/main
tesota verify --base "$(git merge-base origin/main HEAD)" --json
```

Every check runs in one pass. A failure is recorded, never retried.
Tesota calls no model, so the receipt's request review says contract
comparison and open cases are off. The receipt records
`attribution: "diff"`: the change is everything that differs from the
base.

Checks declared in `.tesota/checks.json` run only as the base commits
them. A change that edits the declaration is flagged, and its declared
checks don't run.

Receipt v3 separates code evidence, mechanical specification evidence and
request review. The receipt ends by saying it is check evidence, not a
reviewer's acceptance.

## For a pull request

Without `--json`, `tesota verify` writes Markdown for the pull request's
description or a comment: the commit and its base, what was proved and
tested, and what needs a reviewer.

It also checks the receipt against the commit `HEAD` names:

- **Stale evidence:** a proof or a test run whose files the commit no
  longer holds as they were checked.
- **Changed after the receipt:** files the commit changed that the receipt
  doesn't cover.

## For CI

With `--json`, `tesota verify` writes the receipt as an unsigned
[in-toto Statement](https://github.com/in-toto/attestation/blob/main/spec/v1/statement.md)
about the commit `HEAD` names, with the receipt as its predicate.
[Receipt v3](../receipt-v3.md) specifies every field. Older formats are
refused explicitly.

| Exit | Meaning |
| --- | --- |
| 0 | Verified, or nothing to verify in the changed lines |
| 1 | A check failed |
| 2 | Usage error |
| 3 | Could not verify: a gap, a flag that needs a reviewer, a missing base commit, or no change |
| 130 | Stopped with Ctrl+C; the receipt says what was interrupted |

With `--json`, stdout holds the Statement or nothing: a receipt that is
neither completed nor failed goes to stderr as Markdown, with exit 3.

A job that fails on anything but exit 0 makes the receipt a required
check. In GitHub Actions, check out the full history so the base commit
is there:

```yaml
- uses: actions/checkout@v4
  with:
    fetch-depth: 0
- run: tesota verify --base "origin/${{ github.base_ref }}" --json > receipt.json
```

The job needs the [tools](../reference/installation.md#tools) your checks
use, such as Dafny for proofs.

## Who is accountable

Both forms name who is accountable: Git's `user.email`, or

```sh
tesota verify --base origin/main --owner octocat
```

## Related

- [Verification](verification.md)
- [Receipt v3](../receipt-v3.md)
