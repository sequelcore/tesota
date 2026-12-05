---- MODULE StopHook_TTrace_1796454754 ----
EXTENDS Sequences, TLCExt, Toolbox, Naturals, TLC, StopHook

_expression ==
    LET StopHook_TEExpression == INSTANCE StopHook_TEExpression
    IN StopHook_TEExpression!expression
----

_trace ==
    LET StopHook_TETrace == INSTANCE StopHook_TETrace
    IN StopHook_TETrace!trace
----

_inv ==
    ~(
        TLCGet("level") = Len(_TETrace)
        /\
        decided = ("block")
        /\
        phase = ("working")
        /\
        blocks = (4)
        /\
        continuing = (TRUE)
        /\
        sent = (3)
        /\
        fails = (TRUE)
        /\
        turns = (1)
    )
----

_init ==
    /\ continuing = _TETrace[1].continuing
    /\ decided = _TETrace[1].decided
    /\ fails = _TETrace[1].fails
    /\ blocks = _TETrace[1].blocks
    /\ sent = _TETrace[1].sent
    /\ phase = _TETrace[1].phase
    /\ turns = _TETrace[1].turns
----

_next ==
    /\ \E i,j \in DOMAIN _TETrace:
        /\ \/ /\ j = i + 1
              /\ i = TLCGet("level")
        /\ continuing  = _TETrace[i].continuing
        /\ continuing' = _TETrace[j].continuing
        /\ decided  = _TETrace[i].decided
        /\ decided' = _TETrace[j].decided
        /\ fails  = _TETrace[i].fails
        /\ fails' = _TETrace[j].fails
        /\ blocks  = _TETrace[i].blocks
        /\ blocks' = _TETrace[j].blocks
        /\ sent  = _TETrace[i].sent
        /\ sent' = _TETrace[j].sent
        /\ phase  = _TETrace[i].phase
        /\ phase' = _TETrace[j].phase
        /\ turns  = _TETrace[i].turns
        /\ turns' = _TETrace[j].turns

\* Uncomment the ASSUME below to write the states of the error trace
\* to the given file in Json format. Note that you can pass any tuple
\* to `JsonSerialize`. For example, a sub-sequence of _TETrace.
    \* ASSUME
    \*     LET J == INSTANCE Json
    \*         IN J!JsonSerialize("StopHook_TTrace_1796454754.json", _TETrace)

=============================================================================

 Note that you can extract this module `StopHook_TEExpression`
  to a dedicated file to reuse `expression` (the module in the 
  dedicated `StopHook_TEExpression.tla` file takes precedence 
  over the module `StopHook_TEExpression` below).

---- MODULE StopHook_TEExpression ----
EXTENDS Sequences, TLCExt, Toolbox, Naturals, TLC, StopHook

expression == 
    [
        \* To hide variables of the `StopHook` spec from the error trace,
        \* remove the variables below.  The trace will be written in the order
        \* of the fields of this record.
        continuing |-> continuing
        ,decided |-> decided
        ,fails |-> fails
        ,blocks |-> blocks
        ,sent |-> sent
        ,phase |-> phase
        ,turns |-> turns
        
        \* Put additional constant-, state-, and action-level expressions here:
        \* ,_stateNumber |-> _TEPosition
        \* ,_continuingUnchanged |-> continuing = continuing'
        
        \* Format the `continuing` variable as Json value.
        \* ,_continuingJson |->
        \*     LET J == INSTANCE Json
        \*     IN J!ToJson(continuing)
        
        \* Lastly, you may build expressions over arbitrary sets of states by
        \* leveraging the _TETrace operator.  For example, this is how to
        \* count the number of times a spec variable changed up to the current
        \* state in the trace.
        \* ,_continuingModCount |->
        \*     LET F[s \in DOMAIN _TETrace] ==
        \*         IF s = 1 THEN 0
        \*         ELSE IF _TETrace[s].continuing # _TETrace[s-1].continuing
        \*             THEN 1 + F[s-1] ELSE F[s-1]
        \*     IN F[_TEPosition - 1]
    ]

=============================================================================



Parsing and semantic processing can take forever if the trace below is long.
 In this case, it is advised to uncomment the module below to deserialize the
 trace from a generated binary file.

\*
\*---- MODULE StopHook_TETrace ----
\*EXTENDS IOUtils, TLC, StopHook
\*
\*trace == IODeserialize("StopHook_TTrace_1796454754.bin", TRUE)
\*
\*=============================================================================
\*

---- MODULE StopHook_TETrace ----
EXTENDS TLC, StopHook

trace == 
    <<
    ([decided |-> "none",phase |-> "working",blocks |-> 0,continuing |-> FALSE,sent |-> 0,fails |-> FALSE,turns |-> 1]),
    ([decided |-> "none",phase |-> "stopping",blocks |-> 0,continuing |-> FALSE,sent |-> 0,fails |-> TRUE,turns |-> 1]),
    ([decided |-> "block",phase |-> "working",blocks |-> 1,continuing |-> TRUE,sent |-> 0,fails |-> TRUE,turns |-> 1]),
    ([decided |-> "block",phase |-> "stopping",blocks |-> 1,continuing |-> TRUE,sent |-> 0,fails |-> TRUE,turns |-> 1]),
    ([decided |-> "block",phase |-> "working",blocks |-> 2,continuing |-> TRUE,sent |-> 1,fails |-> TRUE,turns |-> 1]),
    ([decided |-> "block",phase |-> "stopping",blocks |-> 2,continuing |-> TRUE,sent |-> 1,fails |-> TRUE,turns |-> 1]),
    ([decided |-> "block",phase |-> "working",blocks |-> 3,continuing |-> TRUE,sent |-> 2,fails |-> TRUE,turns |-> 1]),
    ([decided |-> "block",phase |-> "stopping",blocks |-> 3,continuing |-> TRUE,sent |-> 2,fails |-> TRUE,turns |-> 1]),
    ([decided |-> "block",phase |-> "working",blocks |-> 4,continuing |-> TRUE,sent |-> 3,fails |-> TRUE,turns |-> 1])
    >>
----


=============================================================================

---- CONFIG StopHook_TTrace_1796454754 ----
CONSTANTS
    Cap = 3
    MaxTurns = 2
    Variant = "nocap"

INVARIANT
    _inv

CHECK_DEADLOCK
    \* CHECK_DEADLOCK off because of PROPERTY or INVARIANT above.
    FALSE

INIT
    _init

NEXT
    _next

CONSTANT
    _TETrace <- _trace

ALIAS
    _expression
=============================================================================
\* Generated on Fri Dec 04 23:12:34 PST 2026