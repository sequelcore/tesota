# Security policy

Tesota is in alpha, with no stable release yet. A security fix ships in a
new prerelease of its own.

## Report a vulnerability

Report it privately through GitHub:
[report a vulnerability](https://github.com/sequelcore/tesota/security/advisories/new).
Don't open a public issue with exploit details, credentials, private
or private repository content.

Include:

- the version (`tesota --version`, or the one the receipt names) or commit,
  and your system;
- the boundary crossed, and what you expected;
- a minimal reproduction, without real credentials or private data;
- what happened, and any workaround you know.

The maintainers acknowledge and reproduce a report, find the boundary it
crosses, and coordinate the fix and its disclosure with you. While Tesota
is in alpha there's no response-time commitment and no bug bounty.

## Threat model

### Your project's commands run as you

`tesota verify` runs your project's own check commands, its tests on the
base in temporary worktrees, LemmaScript, Dafny, TLC and a model's
`replay` command, all with your user's permissions. Tesota has no
sandbox. Verify only repositories you'd run the tests of; to contain
them, run Tesota in a container or a virtual machine.

### The change doesn't choose its checks

Checks declared in `.tesota/checks.json` run only as the base commit holds
them, so a change can't replace the checks that judge it. Discovered
commands, such as a `package.json` script, come from the checkout: a change
that edits them is flagged as weakened evidence, and still runs.

### Credentials

Tesota holds no sign-ins and calls no model. It reads Git's `user.email`
to name who is accountable.

### Evidence

The receipt is in scope. These are serious reports:

- evidence attached to the wrong content;
- a change reported as proved, tested or model-checked when it wasn't;
- weakened evidence that goes unreported;
- a change that replaces the declared checks that judge it.

### Out of scope

- Harm done by your project's commands, or by a repository's tests you
  chose to verify.
- Reports that need prior write access to your home folder or the base
  commit.
- A check's own mistake, such as a test with the wrong expected result,
  which the receipt's limits already name.
