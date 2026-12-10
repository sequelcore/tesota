(* tesota-model
   covers: src/verification/stop-rule.ts stopDecision stopBlocks
   covers: src/hook.ts hookCommand
   invariant: BlocksBounded, FinishesOnlyWhenAllowed
   atomic: each stop, with its verification and the state it saves; each stretch of the agent's work between stops
   omits: verification that could not run; the agent's own tool calls; Claude Code's cap of 8, which a tool call resets
   fault: models/StopHookNoCap.cfg the rule blocks on every failed check
   fault: models/StopHookEarly.cfg the rule gives up one block before the cap
*)
---- MODULE StopHook ----
EXTENDS Naturals
CONSTANTS Cap, MaxTurns, Variant
VARIABLES phase, fails, blocks, continuing, turns, decided, sent

vars == <<phase, fails, blocks, continuing, turns, decided, sent>>

\* The rule in stop-rule.ts; a variant plants a fault in it.
Decide(failing, cont, count) ==
  LET s == IF cont THEN count ELSE 0
      limit == IF Variant = "early" THEN Cap - 1 ELSE Cap
  IN IF ~failing THEN "allow"
     ELSE IF Variant = "nocap" \/ s < limit THEN "block" ELSE "give_up"

Init == /\ phase = "working" /\ fails = FALSE /\ blocks = 0 /\ continuing = FALSE
        /\ turns = 1 /\ decided = "none" /\ sent = 0

\* The agent works and stops: the change may now pass, or fail a check it caused.
Work == /\ phase = "working"
        /\ fails' \in BOOLEAN
        /\ phase' = "stopping"
        /\ UNCHANGED <<blocks, continuing, turns, decided, sent>>

\* The Stop hook verifies and decides; a block sends the agent back as a continuation.
Stop == /\ phase = "stopping"
        /\ LET d == Decide(fails, continuing, blocks)
               s == IF continuing THEN blocks ELSE 0
           IN /\ decided' = d
              /\ sent' = s
              /\ blocks' = IF d = "block" THEN s + 1 ELSE 0
              /\ continuing' = (d = "block")
              /\ phase' = IF d = "block" THEN "working" ELSE "done"
        /\ UNCHANGED <<fails, turns>>

\* The user writes again: a new turn, whose first stop no hook forced.
NewTurn == /\ phase = "done"
           /\ turns < MaxTurns
           /\ turns' = turns + 1
           /\ phase' = "working"
           /\ continuing' = FALSE
           /\ UNCHANGED <<fails, blocks, decided, sent>>

Next == Work \/ Stop \/ NewTurn \/ (phase = "done" /\ turns = MaxTurns /\ UNCHANGED vars)

\* The agent is never sent back more than Cap times in a row, so every turn ends.
BlocksBounded == blocks <= Cap

\* A turn ends with a failing check only by giving up, and only after Cap blocks in a row.
FinishesOnlyWhenAllowed == phase = "done" =>
                             /\ decided = "allow" => ~fails
                             /\ decided = "give_up" => fails /\ sent = Cap
====
