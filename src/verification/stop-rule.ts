/**
 * Whether an agent may finish its turn, from whether verification found a
 * check failing that the change caused (`failed`, `failureSendsBack`):
 * `block` sends it back to work only then, and only while it has been sent
 * back fewer than `cap` times in a row; `give_up` lets it finish at that
 * limit, so an agent that cannot fix the failure doesn't loop; anything else
 * lets it finish (`allow`): verified, findings for a reviewer, a failure the
 * base has too, nothing verified, verification that didn't finish. A stop
 * that no hook forced (`continuing` false) counts from none, whatever
 * `blocks` holds.
 */
export type StopDecision = "allow" | "block" | "give_up";

//@ requires blocks >= 0 && cap >= 0
//@ ensures \result === "block" <==> (failed && (continuing ? blocks : 0) < cap)
//@ ensures \result === "give_up" <==> (failed && (continuing ? blocks : 0) >= cap)
//@ ensures \result === "allow" <==> !failed
export function stopDecision(failed: boolean, continuing: boolean, blocks: number, cap: number): StopDecision {
  if (!failed) return "allow";
  const sent = continuing ? blocks : 0;
  return sent < cap ? "block" : "give_up";
}

/**
 * Whether a command that failed with the change sends the agent back: when
 * a test fails only with the change (`introduced`, `checkOrigin`), or when
 * nothing shows the command failing without the change, as when its base
 * run passed or could not run. A command that fails, or runs past its
 * limit, on the base too (`failsOnBase`), with no test pinned on the
 * change, doesn't: the agent can't fix in its change what the change didn't
 * break.
 */
//@ ensures \result <==> (introduced || !failsOnBase)
export function failureSendsBack(introduced: boolean, failsOnBase: boolean): boolean {
  return introduced || !failsOnBase;
}

/**
 * Whether a stop reuses the last verification instead of verifying again:
 * only when the change is the same as then (`sameChange`) and that
 * verification finished with a receipt that sends nothing back: verified
 * (`lastExit` 0), findings for a reviewer (4), or a failure the change
 * didn't cause (1, `lastFailed` false). A failure the change caused is
 * verified again, so a fix outside the change, such as installing what a
 * check needs, is seen; so is a verification that didn't finish (130) or
 * couldn't run (3), which shows nothing to reuse. A failure the base has
 * too costs one verification, not one at every stop.
 */
//@ ensures \result <==> (sameChange && (lastExit === 0 || lastExit === 4 || (lastExit === 1 && !lastFailed)))
export function reusesVerification(sameChange: boolean, lastExit: number, lastFailed: boolean): boolean {
  return sameChange && (lastExit === 0 || lastExit === 4 || (lastExit === 1 && !lastFailed));
}

/** The blocks in a row after `decision`: one more than before a block, counted as `stopDecision` counts them; none after anything else. */
//@ requires blocks >= 0
//@ ensures decision === "block" ==> \result === (continuing ? blocks : 0) + 1
//@ ensures decision !== "block" ==> \result === 0
export function stopBlocks(decision: StopDecision, continuing: boolean, blocks: number): number {
  if (decision !== "block") return 0;
  return (continuing ? blocks : 0) + 1;
}

/**
 * Whether a stop verifies against the base its session started with: only
 * while `HEAD` names the ref it named then (`sameRef`) and that base is
 * still in `HEAD`'s history (`inHistory`). After a switch to another
 * branch, or a rebase that left the base behind, the base's distance from
 * `HEAD` holds other people's commits, so the stop looks for where the
 * branch began instead.
 */
//@ ensures \result <==> (sameRef && inHistory)
export function keepsSessionBase(sameRef: boolean, inHistory: boolean): boolean {
  return sameRef && inHistory;
}
