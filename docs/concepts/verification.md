# How verification works

Suppose your agent fixed a calculation and added a test. `tesota verify`
runs the project's checks on the change, and then runs the new test on
the base commit to see whether the test notices the change. The receipt
keeps those apart: a passing test and a test that detects the change
establish different things.

Tesota checks results, not the actions that produced them, and it doesn't
care which agent, or person, made the change. The receipt records evidence
and its limits; accepting the change is yours.

```mermaid
flowchart TD
  change["Everything that differs from the base"] --> proofs
  subgraph checks["Checks, in order"]
    proofs["Proofs"] --> tests["Tests and exercises"] --> contracts["Contract strength"] --> models["Design models"]
  end
  checks -- "a check failed" --> standing
  checks -- "couldn't run" --> gap["A gap, never a failure"]
  models --> weakening["Weakening flags, for you to decide"]
  gap --> standing
  weakening --> standing{"Standing: verified, incomplete, unverified, unchanged or failed"}
  standing --> receipt["Receipt"]
```

Every check runs once. A failure is recorded, never retried, and the exit
code tells your agent or your CI what happened.

## Evidence

| Kind | Establishes | Main limit |
| --- | --- | --- |
| Proof | The contracts hold for every admitted input, in LemmaScript's model of TypeScript, checked with Dafny | The contract may omit what you wanted; the model isn't JavaScript's runtime |
| Project checks | Your project's commands passed | A command establishes only what it checks |
| Test exercise | A changed test fails on the base and passes with the change | The test's expected result may be wrong |
| Source exercise | An assertion notices one changed source path's isolated reversion | Unsupported and unfinished measurements stay unverified; sensitivity does not establish intent |
| Contract strength | Small changes to a function's body break its proof, apart from changes proved equivalent | Only the generated changes were tried |
| Design model check | The declared properties hold in every reachable state, as configured | The model can leave out behavior the code has |

Every verdict comes from a tool. Tesota calls no model, so nothing in the
receipt is a model grading its own work.

## What gets checked

The change is everything in the checkout that differs from the base:
commits after it, uncommitted edits, deletions and untracked files. Then,
in order:

1. Prove changed TypeScript files that carry contracts.
2. Run the commands of the projects that own the changed files, run a
   failing one on the base too, and try changed tests on the base.
3. Measure new or changed contracts that proved.
4. Check affected design models and their planted faults.
5. Confirm the evidence still matches the files, and write the receipt.

## Standing

| Standing | Meaning |
| --- | --- |
| `failed` | A check ran and showed the change wrong |
| `incomplete` | Evidence passed but gaps remain, or verification stopped or needs a decision |
| `unverified` | Something changed and no check passed on the current content |
| `unchanged` | Nothing in the changed lines needed verifying |
| `verified` | Evidence passed, every changed path is covered, and no gap or decision remains |

A check that couldn't run, ran past its limit, checked nothing or is stale
is a gap, never a failure. Coverage means a path proved, or was tested and
exercised. [Receipt v3](../receipt-v3.md#presentation-and-standing) specifies the exact
interpretation, and [Proved rules](../reference/proved-rules.md) lists the
decisions Tesota proves about itself.

## What evidence can't establish

A proof is as good as its contract. A design model covers its declared
abstraction. A passing command says nothing about what it doesn't check.
Content hashes aren't an atomic snapshot, so another writer can change a
file after a read. Before writing the receipt, Tesota marks as stale a pass
whose files changed since the check.

[Checks](../reference/checks.md) has every rule each check follows: what a
proof covers, how tests are chosen, planted faults, weakening flags,
export, and what a stop records.
