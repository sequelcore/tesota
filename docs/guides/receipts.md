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

- **Stale evidence:** a proof or a test run whose files changed after it
  ran, so its result describes the earlier content.
- **Not committed yet:** files the checkout holds as Tesota verified them
  but the commit doesn't. The receipt covers them once the change is
  committed as it is.
- **Not what Tesota verified:** files whose content in the commit differs
  from what Tesota verified, as when the change was discarded or edited
  and committed. The receipt doesn't cover them.

## For CI

```sh
tesota verify --base "$(git merge-base origin/main HEAD)" --json
```

It writes the same receipt as an unsigned
[in-toto Statement](https://github.com/in-toto/attestation/blob/main/spec/v1/statement.md)
about the commit `HEAD` names, with the receipt as its predicate.
[Receipt v4](../receipt-v4.md) specifies every field. A CI checkout is
often shallow: fetch the base before verifying.

| Exit | Meaning |
| --- | --- |
| 0 | Verified, or nothing to verify in the changed lines |
| 1 | A check failed |
| 2 | Usage error |
| 3 | Could not verify, and wrote no receipt: a missing base commit, no change, or no one accountable |
| 4 | Verification finished with findings for a reviewer: a gap or a flag |
| 130 | Stopped; the receipt says what was running |

With `--json`, stdout holds the Statement whenever a receipt was written;
its `predicate.custom.standing` says which of these it is. `--statement
<file>` writes the Statement to a file and keeps the Markdown on stdout.

## In GitHub Actions

```yaml
on: [pull_request, merge_group]
jobs:
  verify:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0
      # Install what the project's checks need first, as its own CI does.
      - uses: sequelcore/tesota@v0.1.0-alpha.11
```

The action installs the Tesota release it belongs to, verifies the change
against the pull request's base commit, or the merge queue's, and puts the
receipt in the job summary. The step fails on exit 1, a check failed, and
on exit 3, nothing could be verified. It passes on exit 4 with a warning:
the findings are for a reviewer. With `strict: true` it also fails when a
project command was unstable. Its outputs are `standing`, `exit-code` and
`statement`, the Statement's path. Proofs need Dafny on the runner.

Run it on `pull_request`, never `pull_request_target`, which would run a
fork's code with the base repository's permissions. Start it as an
advisory check, and require it once its failures prove real.

## What it records

Every check runs in one pass, and a failure is recorded. The change is
everything that differs from the base.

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
- [Receipt v4](../receipt-v4.md)
