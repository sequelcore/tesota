# Glossary

Use this table when reading a receipt or the documentation. For example,
a design model check produces evidence about the design model, not about
a language model.

| Term | Meaning |
| --- | --- |
| base | The commit `--base` names; the change is everything that differs from it |
| receipt | The record of what was verified and what wasn't, for one change |
| standing | How verification ended: verified, incomplete, unverified, unchanged or failed |
| verification | What `tesota verify` does: proofs, tests, model checks, weakening checks |
| proof | A LemmaScript contract proved with Dafny in LemmaScript's model of TypeScript; JavaScript runtime behavior, including floating-point rounding, can differ. See [Proofs](checks.md#proofs) |
| design model | A TLA+ or Quint model checked with TLC; a pass establishes the declared properties in every reachable state as configured. Apalache translates Quint for TLC |
| contract | The written preconditions and postconditions a proof checks against a function |
| evidence | A check's recorded claim, limits, outcome and output, bound to listed files by a content hash |
| invariant | A property checked in every reachable state of the design model as configured |
| planted fault | A deliberately faulty design model variant that should break a declared property |
| counterexample | The steps a model checker reports leading to a broken property |
| mutation | A small change to a function's body used to test its contract's strength |
| survivor | A mutation that still proves and has not been proved equivalent to the original |
| exercise | Checking whether a changed or added test fails on the base and passes with the change |
| weakening flag | A diff-based warning that a change may reduce what proofs or tests establish |
| code evidence | What checks establish about the changed code: proofs, project tests, exercise, design models, and the changed lines none covers. Never that every requirement was checked |
| specification evidence | What mechanical checks establish about the checks themselves: contract strength, vacuous proofs and weakening flags. Never that the specification captures what was asked |
| request review | The receipt's place for a model's opinion of the change; `tesota verify` calls no model, so it records the review as off |
| contract strength | Whether the generated mutations of a function break its contract's proof, apart from those proved equivalent. Never that the contract is complete |

See [How verification works](../concepts/verification.md) for the process
and [Receipt v3](../receipt-v3.md) for stored field names and types.
