# Security policy

Tesota is in alpha, with no stable release yet. A security fix ships in a
new prerelease of its own.

## Report a vulnerability

Report it privately through GitHub:
[report a vulnerability](https://github.com/sequelcore/tesota/security/advisories/new).
Don't open a public issue with exploit details, credentials or private
repository content.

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

### Verifying a change runs its code

`tesota verify` runs your project's check commands, the change's tests and
the tools those commands start, on your machine and with your user's
permissions. A change's code, tests and package scripts can do anything
you can do. Tesota has no sandbox. Checks declared in `.tesota/checks.json`
run only as the base commit holds them, but discovered commands, such as
a `package.json` script, come from the checkout. To verify a change you
don't trust, run it in a container, a virtual machine or a CI job without
secrets.

### Credentials

Tesota holds no sign-in or API key, and calls no model provider.

### Evidence

The receipt is in scope. These are serious reports:

- evidence attached to the wrong content;
- a change reported as proved, tested or model-checked when it wasn't;
- weakened evidence that goes unreported;
- a stop or a time limit that leaves a check's process running after the
  receipt is written.

### Out of scope

- Harm from the code of a change you verified outside a sandbox.
- Reports that need prior write access to your home folder or the
  repository's base commit.
- A weakening edit no flag recognizes, which the receipt states as a limit
  of its heuristics.
