# Receipts

A receipt is what a run proved, tested, couldn't verify and may have
weakened, kept with the session. `tesota receipt` writes the last one for a
pull request or for CI.

When you answered the agent's questions, the receipt keeps those answers
as request context, separate from evidence and acceptance. The shell shows
their count; Ctrl+O expands the questions, choices you selected and your
text. Exported Markdown and JSON retain this context too.

Receipt v3 separates code evidence, mechanical specification evidence and
request review. The last is always labeled as a model's opinion, including
when it was disabled or could not run. A reported mismatch can coexist with
passing checks; acceptance remains with the reviewer.

## Model graph previews

When a run checked a TLA+ [design model](model-checking.md), the receipt
previews the states TLC reached, and `/graph` opens them full-screen. A
Quint check has no graph preview.
[Model checking](model-checking.md#see-what-tlc-explored) covers the viewer
and the browser page.

## For a pull request

Commit the change, then, in the folder where the session ran:

```sh
tesota receipt
```

It writes Markdown for the pull request's description or a comment: the
commit and its base, the model, the session, what was proved and tested,
and what needs a reviewer. It ends by saying the receipt is check
evidence, not a reviewer's acceptance.

It also checks the receipt against the commit:

- **Stale evidence:** a proof or a test run whose files the commit no
  longer holds as they were checked.
- **Changed after the receipt:** files the commit changed that the receipt
  doesn't cover.

## For CI

```sh
tesota receipt --json
```

It writes the same receipt as an unsigned
[in-toto Statement](https://github.com/in-toto/attestation/blob/main/spec/v1/statement.md)
about the commit `HEAD` names, with the receipt as its predicate.
[Receipt v3](../receipt-v3.md) specifies every field. Older formats are
refused explicitly; their original JSON and specifications remain intact.

## Without an agent

```sh
tesota verify --base origin/main
tesota verify --base "$(git merge-base origin/main HEAD)" --json
```

`tesota verify` verifies the checkout as it stands, committed or not,
against the commit `--base` names, and writes its receipt as Markdown, or
with `--json` as the Statement above. Every check runs in one pass and
nothing goes back to an agent. It calls no model, so contract comparison
and open cases are off. Checks declared in `.tesota/checks.json` run only
as the base commits them: a change that edits the declaration is flagged
and its checks don't run. The receipt records `attribution: "diff"`: the
change is everything that differs from the base.

| Exit | Meaning |
| --- | --- |
| 0 | Verified, or nothing to verify in the changed lines |
| 1 | A check failed |
| 2 | Usage error |
| 3 | Could not verify: a gap, a flag that needs a reviewer, a missing base commit, or no change |

With `--json`, stdout holds the Statement or nothing: a receipt that is
neither completed nor failed goes to stderr as Markdown, with exit 3.

## Who is accountable

Both forms name who is accountable: Git's `user.email`, or

```sh
tesota receipt --owner octocat
```

## Which receipt it writes

The last receipt of the newest session that worked in this folder and
finished its run. A run cut off before it ended counts for nothing. In a
session's own worktree, run it there.

`tesota receipt` writes nothing when:

- no session here ended with a receipt;
- the run ended, or you stopped it, before Tesota finished verifying it;
- the receipt came from a run outside Git, whose base no one else can
  fetch;
- the folder holds several repositories: run it in the repository of the
  pull request, and it writes that repository's part.

## Related

- [Verification](verification.md)
- [Receipt v3](../receipt-v3.md)
