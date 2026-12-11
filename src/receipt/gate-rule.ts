import type { ProofOutcome } from "../evidence/proof-outcome-rule.js";

/**
 * How a proof, command or model check counts toward the receipt, from how it
 * ended (`outcome`): `passed` when it held; `failed` when it ran and showed
 * the change wrong, or verified nothing (`vacuous`); `not_run` when it could
 * not start, ran past its limit or was stopped, so it shows nothing about the
 * change; `preexisting` for a command whose failure the base already had;
 * `unstable` for a command that failed, then passed run again alone.
 */
export type GateVerdict = "passed" | "failed" | "not_run" | "preexisting" | "unstable";

//@ ensures \result === "passed" <==> outcome === "passed"
//@ ensures \result === "failed" <==> (outcome === "failed" || outcome === "vacuous")
//@ ensures \result === "not_run" <==> (outcome === "not_started" || outcome === "timed_out" || outcome === "cancelled")
//@ ensures \result === "unstable" <==> outcome === "unstable"
export function gateVerdict(outcome: ProofOutcome): GateVerdict {
  if (outcome === "passed") return "passed";
  if (outcome === "unstable") return "unstable";
  if (outcome === "failed" || outcome === "vacuous") return "failed";
  return "not_run";
}

/**
 * How one of the project's commands counts: a failure the base already had
 * (`checkOrigin`) is `preexisting`; any other is judged as a proof is
 * (`gateVerdict`).
 */
//@ ensures \result === "passed" <==> outcome === "passed"
//@ ensures \result === "failed" <==> !(preexisting && outcome === "failed") && (outcome === "failed" || outcome === "vacuous")
//@ ensures \result === "not_run" <==> (outcome === "not_started" || outcome === "timed_out" || outcome === "cancelled")
//@ ensures \result === "preexisting" <==> (preexisting && outcome === "failed")
//@ ensures \result === "unstable" <==> outcome === "unstable"
export function commandVerdict(outcome: ProofOutcome, preexisting: boolean): GateVerdict {
  if (preexisting && outcome === "failed") return "preexisting";
  return gateVerdict(outcome);
}
