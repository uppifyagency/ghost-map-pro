------------------------------ MODULE Queue ------------------------------
EXTENDS Naturals
\* A is the last typed job admitted. A second, distinct job B can be
\* already active. No further batch submissions during this slice.
VARIABLES a, b, mode, late, credit, early
vars == <<a,b,mode,late,credit,early>>
Init == /\ a = "pending" /\ b \in BOOLEAN /\ mode = "running"
        /\ late = FALSE /\ credit = 0 /\ early = FALSE
Busy == {"first","second","persist"}
Final == {"success","failed"}
\* The queue loop owns dispatch. Stop in the panel requests cancellation
\* of batch admission and pauses future dispatch, without aborting A or B.
Dispatch == /\ mode = "running" /\ a \in {"pending","retry"}
            /\ a' = IF a = "pending" THEN "first" ELSE "second"
            /\ UNCHANGED <<b,mode,late,credit,early>>
Pause == /\ mode = "running" /\ a \notin Final
         /\ mode' = "pausing" /\ UNCHANGED <<a,b,late,credit,early>>
LoopExit == /\ mode = "pausing" /\ mode' = "paused"
            /\ UNCHANGED <<a,b,late,credit,early>>
Resume == /\ mode = "paused" /\ a \in {"pending","retry"}
          /\ mode' = "running" /\ UNCHANGED <<a,b,late,credit,early>>
\* The onQueueEmpty condition in finally does not read _backoffJobIds.
OtherDone == /\ b /\ b' = FALSE
             /\ early' = (mode = "paused" /\ a = "timer")
             /\ UNCHANGED <<a,mode,late,credit>>
Fail == /\ a \in {"first","second"}
        /\ a' = IF a = "first" THEN "persist" ELSE "failed"
        /\ credit' = IF a = "first" THEN credit ELSE credit + 1
        /\ UNCHANGED <<b,mode,late,early>>
Expire == /\ a = "first" /\ late' = TRUE /\ a' = "persist"
          /\ UNCHANGED <<b,mode,credit,early>>
\* The timed-operation wrapper discards a late settlement, even if the
\* underlying task can still have side effects outside JobQueue.
LateResult == /\ late /\ late' = FALSE
              /\ UNCHANGED <<a,b,mode,credit,early>>
Arm == /\ a = "persist" /\ a' = "timer"
       /\ early' = (mode = "paused" /\ ~b)
       /\ UNCHANGED <<b,mode,late,credit>>
Requeue == /\ a = "timer" /\ a' = "retry" /\ early' = FALSE
           /\ UNCHANGED <<b,mode,late,credit>>
Succeed == /\ a \in {"first","second"} /\ a' = "success"
           /\ credit' = credit + 1 /\ UNCHANGED <<b,mode,late,early>>
End == /\ a \in Final /\ ~b /\ ~late /\ mode # "pausing" /\ UNCHANGED vars
Next == Dispatch \/ Pause \/ LoopExit \/ Resume \/ OtherDone \/ Fail
        \/ Expire \/ LateResult \/ Arm \/ Requeue \/ Succeed \/ End
SingleAccounting == credit = (IF a \in Final THEN 1 ELSE 0)
NoPrematureFinish == ~early
Valid == /\ mode \in {"running","pausing","paused"} /\ b \in BOOLEAN
         /\ late \in BOOLEAN /\ early \in BOOLEAN
         /\ a \in Busy \cup Final \cup {"pending","retry","timer"}
         /\ credit \in 0..1
============================================================================
