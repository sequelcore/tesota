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
  branch, tag or remote ref also holds, the branch's own copies on its
  remotes aside. When no other ref holds one, as after renaming a repository's only
  branch, the stop doesn't verify and says so.
- **Stop** runs when the agent finishes a turn. Unless it can reuse the
  last verification, as below, it runs `tesota verify` against the base,
  committed changes and uncommitted alike, for at most 29 minutes. Claude
  Code shows that Tesota is verifying while it runs.

| What verification found | What the agent does |
| --- | --- |
| A check failed that the change caused | It goes back to work, with the receipt as the reason |
| That check still failed after 3 times back in a row | It finishes, and you see a message with the receipt's path |
| A check failed that fails on the base too | It finishes, and you see a message with the receipt's path |
| Verification ran past 29 minutes | It finishes, and you see that the change is not verified |
| Findings for a reviewer | It finishes, and you see the standing and the receipt's path |
| Tesota couldn't verify, such as without Git's `user.email` | It finishes, and you see why |
| Verified, or nothing changed | It finishes |

The count of times back starts again with each of your messages. Only a
failed check the change caused sends the agent back: a command that also
fails on the base, with no test failing only with the change, is a failure
the agent can't fix in its change, and a finding is for you to judge; an
agent that loops on either only spends tokens. A failing proof or model
always sends it back. A user interrupt runs no hook.

The receipt and the session's state live in the Git folder, under
`tesota/claude-code/`, so nothing lands in the project. So does
`stops.jsonl`, a line per stop: when it ran, how long it took, how it
ended, how many files changed and whether all count as other in the
receipt, and the times back. `bun scripts/stop-log.ts <log>`, in a
Tesota checkout, summarizes it.

Verification can take minutes. The hook stops it after 29, inside the
hook's 30-minute timeout, so you're told instead of the hook being cut off.
A turn that changed nothing since the last verification reuses its result
when that verification finished and sent nothing back. A failure the change
caused is verified again, so a fix outside the change, such as installing
what a check needs, lets the agent finish; so is a verification that didn't
finish or couldn't run.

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
