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

- **Session start** records the commit `HEAD` names as the session's base,
  and the branch. A resumed or compacted session keeps the base it started
  with. After a switch to another branch, or a rebase that leaves the base
  out of `HEAD`'s history, a stop verifies against the commit the branch
  started from: the newest on its first-parent history that another
  branch, tag or remote ref also holds.
- **Stop** runs when the agent finishes a turn. If the checkout changed
  since the last verification, or that verification failed, it runs
  `tesota verify` against the base, committed changes and uncommitted alike.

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
changed nothing since the last verification reuses its result, unless it
failed: a failure is verified again, so a fix outside the change, such as
installing what a check needs, lets the agent finish.

### Writing proofs

The plugin also adds a skill, `tesota:formal-verification`, that teaches
the agent to write what Tesota checks: LemmaScript contracts written from
the request, design models with a `tesota-model` header and a planted
fault, and a report of what each proof covers. The agent loads it when it
works on contracts or models, or when you ask for a proof.

## Requirements and limits

- The plugin runs the `tesota` on the `PATH`.
- `tesota hook claude-code stop --cap <n>` sets the times back; edit the
  hook command to change it.
- Codex and other agents have no hooks in Tesota yet. The skill is a
  standard Agent Skills folder, `plugin/skills/formal-verification`; copy
  it whole into the agent's skills folder.

## Related

- [Receipts](receipts.md)
- [Proved rules](../reference/proved-rules.md): `stop-rule.ts` holds the
  rule, and `models/StopHook.tla` models the loop.
