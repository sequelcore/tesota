/**
 * Whether an agent may finish its turn, from how `tesota verify` ended
 * (`verifyExit`): `block` sends it back to work only when a check failed
 * (exit 1) and it has been sent back fewer than `cap` times in a row;
 * `give_up` lets it finish at that limit, so an agent that cannot fix the
 * failure doesn't loop; any other exit lets it finish (`allow`): verified,
 * findings for a reviewer, nothing verified, a usage error or a stop. A stop
 * that no hook forced (`continuing` false) counts from none, whatever
 * `blocks` holds.
 */
export type StopDecision = "allow" | "block" | "give_up";

//@ requires blocks >= 0 && cap >= 0
//@ ensures \result === "block" <==> (exit === 1 && (continuing ? blocks : 0) < cap)
//@ ensures \result === "give_up" <==> (exit === 1 && (continuing ? blocks : 0) >= cap)
//@ ensures \result === "allow" <==> exit !== 1
export function stopDecision(exit: number, continuing: boolean, blocks: number, cap: number): StopDecision {
  if (exit !== 1) return "allow";
  const sent = continuing ? blocks : 0;
  return sent < cap ? "block" : "give_up";
}

/**
 * Whether a stop reuses the last verification instead of verifying again:
 * only when the change is the same as then (`sameChange`) and that
 * verification didn't fail (exit 1). A failure is verified again, so a fix
 * outside the change, such as installing what a check needs, is seen.
 */
//@ ensures \result <==> (sameChange && lastExit !== 1)
export function reusesVerification(sameChange: boolean, lastExit: number): boolean {
  return sameChange && lastExit !== 1;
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
