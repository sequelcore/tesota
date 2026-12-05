# Agents

Tesota can keep a coding agent from finishing a turn while a check fails.
Claude Code is the first agent it has hooks for.

## Claude Code

Install `tesota` first, so the command is on the `PATH`, then the plugin
from Claude Code:

```text
/plugin install tesota --marketplace sequelcore/tesota
```

The plugin adds two hooks, both running `tesota hook claude-code`:

- **Session start** records the commit `HEAD` names as the session's base.
  A resumed or compacted session keeps the base it started with.
- **Stop** runs when the agent finishes a turn. If the checkout changed
  since the last verification, it runs `tesota verify` against the base,
  committed changes and uncommitted alike.

| What verification found | What the agent does |
| --- | --- |
| A check failed | It goes back to work, with the receipt as the reason |
| A check still failed after 3 times back in a row | It finishes, and you see a message with the receipt's path |
| Findings for a reviewer | It finishes, and you see the standing and the receipt's path |
| Tesota couldn't verify, such as without Git's `user.email` | It finishes, and you see why |
| Verified, or nothing changed | It finishes |

The count of times back starts again with each of your messages. Only a
failed check sends the agent back: a finding is for you to judge, and an
agent that loops on one only spends tokens. A user interrupt runs no hook.

The receipt and the session's state live in the Git folder, under
`tesota/claude-code/`, so nothing lands in the project.

Verification can take minutes, and the hook allows 30 of them. A turn that
changed nothing since the last verification reuses its result.

### Writing proofs

Tesota proves the contracts a change carries; it doesn't teach the agent to
write them. The same marketplace lists the formal-verification skill from
[canasta](https://github.com/Sequela02/canasta), which does: LemmaScript
contracts, proofs with Dafny, and what a proof covers. Install it if you
want the agent to write proofs:

```text
/plugin install canasta-verification --marketplace sequelcore/tesota
```

The skill comes from one canasta commit, which this repository pins, and
the plugin works without it. If you install canasta itself, you already
have the skill; installing it here too loads it twice.

## Requirements and limits

- The plugin runs the `tesota` on the `PATH`.
- `tesota hook claude-code stop --cap <n>` sets the times back; edit the
  hook command to change it.
- Codex and other agents have no hooks in Tesota yet.

## Related

- [Receipts](receipts.md)
- [Proved rules](../reference/proved-rules.md): `stop-rule.ts` holds the
  rule, and `models/StopHook.tla` models the loop.
