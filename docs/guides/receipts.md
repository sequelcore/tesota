# Receipts

A receipt is what Tesota proved, tested, couldn't verify and may have seen
weakened in a change. `tesota verify` writes one for the checkout as it
stands, committed or not, against the commit `--base` names.

## For a pull request

```sh
tesota verify --base origin/main
```

It writes Markdown for the pull request's description or a comment: the
commit and its base, what was proved and tested, and what needs a
reviewer. It ends by saying the receipt is check evidence, not a
reviewer's acceptance.

It also checks the receipt against the commit `HEAD` names:

- **Stale evidence:** a proof or a test run whose files the commit no
  longer holds as they were checked.
- **Changed after the receipt:** files the commit changed that the receipt
  doesn't cover. Commit the change first for a receipt that matches it.

## For CI

```sh
tesota verify --base "$(git merge-base origin/main HEAD)" --json
```

It writes the same receipt as an unsigned
[in-toto Statement](https://github.com/in-toto/attestation/blob/main/spec/v1/statement.md)
about the commit `HEAD` names, with the receipt as its predicate.
[Receipt v3](../receipt-v3.md) specifies every field. A CI checkout is
often shallow: fetch the base before verifying.

| Exit | Meaning |
| --- | --- |
| 0 | Verified, or nothing to verify in the changed lines |
| 1 | A check failed |
| 2 | Usage error |
| 3 | Could not verify: a gap, a flag that needs a reviewer, a missing base commit, or no change |
| 130 | Stopped; the receipt says what was running |

With `--json`, stdout holds the Statement or nothing: a receipt that is
neither completed nor failed goes to stderr as Markdown, with exit 3.

## What it records

Every check runs in one pass, and a failure is recorded, not sent back to
whoever wrote the change. Tesota calls no model, so the receipt's request review says that contract comparison
and open cases were off. The receipt records `attribution: "diff"`: the
change is everything that differs from the base.

Checks declared in `.tesota/checks.json` run only as the base commits
them: a change that edits the declaration is flagged and its checks don't
run.

## Who is accountable

The receipt names who is accountable: Git's `user.email`, or

```sh
tesota verify --base origin/main --owner octocat
```

Without either, Tesota writes no receipt and exits 3.

## Related

- [Verification](verification.md)
- [Receipt v3](../receipt-v3.md)
