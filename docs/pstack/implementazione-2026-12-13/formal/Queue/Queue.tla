------------------------------ MODULE Queue ------------------------------
EXTENDS Naturals
VARIABLES a, b, mode, late, credit, producer, notices, scenario, stage, data
jobs == <<a,b,mode,late,credit,producer,notices>>
probe == <<scenario,stage,data>>
vars == <<jobs,probe>>
Busy == {"first","second","persist"}
Final == {"success","failed"}
Init == /\ a = "pending" /\ mode = "running" /\ late = FALSE /\ credit = 0 /\ notices = 0
        /\ stage = "start" /\ data = [empty |-> TRUE]
        /\ \/ /\ scenario = "batch" /\ b \in BOOLEAN
              /\ producer \in {"closed","unread","saving"}
           \/ /\ scenario \in {"panel","storage","retry","empty"}
              /\ b = FALSE /\ producer = "closed"

BatchStep == /\ scenario = "batch" /\ UNCHANGED probe
Dispatch == /\ BatchStep
            /\ mode = "running" /\ a \in {"pending","retry"}
            /\ a' = IF a = "pending" THEN "first" ELSE "second"
            /\ UNCHANGED <<b,mode,late,credit,producer,notices>>

Pause == /\ BatchStep
         /\ mode = "running" /\ notices = 0
         /\ mode' = "pausing" /\ UNCHANGED <<a,b,late,credit,producer,notices>>
LoopExit == /\ BatchStep
            /\ mode = "pausing" /\ mode' = "paused"
            /\ UNCHANGED <<a,b,late,credit,producer,notices>>
Resume == /\ BatchStep
          /\ mode = "paused" /\ mode' = "running"
          /\ UNCHANGED <<a,b,late,credit,producer,notices>>

OtherDone == /\ BatchStep
             /\ b /\ b' = FALSE /\ UNCHANGED <<a,mode,late,credit,producer,notices>>
Fail == /\ BatchStep
        /\ a \in {"first","second"}
        /\ a' = IF a = "first" THEN "persist" ELSE "failed"
        /\ credit' = IF a = "first" THEN credit ELSE credit + 1
        /\ UNCHANGED <<b,mode,late,producer,notices>>
Expire == /\ BatchStep
          /\ a = "first" /\ late' = TRUE /\ a' = "persist"
          /\ UNCHANGED <<b,mode,credit,producer,notices>>
LateResult == /\ BatchStep
              /\ late /\ late' = FALSE /\ UNCHANGED <<a,b,mode,credit,producer,notices>>
Arm == /\ BatchStep
       /\ a = "persist" /\ a' = "timer"
       /\ UNCHANGED <<b,mode,late,credit,producer,notices>>
Requeue == /\ BatchStep
           /\ a = "timer" /\ a' = "retry"
           /\ UNCHANGED <<b,mode,late,credit,producer,notices>>
Succeed == /\ BatchStep
           /\ a \in {"first","second"} /\ a' = "success"
           /\ credit' = credit + 1 /\ UNCHANGED <<b,mode,late,producer,notices>>

Admit == /\ BatchStep
         /\ mode = "running" /\ producer = "unread" /\ producer' = "queued"
         /\ UNCHANGED <<a,b,mode,late,credit,notices>>
CommitTail == /\ BatchStep
              /\ (producer = "saving" \/ (producer = "queued" /\ mode = "running"))
              /\ producer' = "closed" /\ UNCHANGED <<a,b,mode,late,credit,notices>>
Finish == /\ BatchStep
          /\ mode = "running" /\ a \in Final /\ ~b /\ producer = "closed"
          /\ notices = 0 /\ notices' = notices + 1
          /\ UNCHANGED <<a,b,mode,late,credit,producer>>
End == /\ BatchStep
       /\ notices = 1 /\ ~late /\ UNCHANGED jobs
Panel == /\ scenario = "panel" /\ UNCHANGED <<jobs,scenario>>
         /\ \/ /\ stage = "start" /\ stage' = "reading"
               /\ data' = [visible |-> "running", snapshot |-> "running", subscribed |-> TRUE]
            \/ /\ stage = "reading" /\ stage' = "finished"
               /\ data' = [data EXCEPT !.visible = IF data.subscribed THEN "idle" ELSE @]
            \/ /\ stage = "finished" /\ stage' = "end"
               /\ data' = [data EXCEPT !.visible = IF @ = "idle" THEN @ ELSE data.snapshot]

Storage == /\ scenario = "storage" /\ UNCHANGED <<jobs,scenario>>
           /\ \/ /\ stage = "start" /\ stage' = "pendingSave"
                 /\ data' = [cleared |-> FALSE, local |-> 1, ledger |-> 1, inFlight |-> 1, total |-> 1]
              \/ /\ stage = "pendingSave" /\ stage' = "cleared"
                 /\ data' = [data EXCEPT !.cleared = TRUE, !.local = 0, !.ledger = 0, !.total = 0]
              \/ /\ stage = "cleared" /\ stage' = "afterSave"
                 /\ data' = [data EXCEPT !.local = IF data.cleared THEN @ ELSE data.inFlight]
              \/ /\ stage = "afterSave" /\ stage' = "end"
                 /\ data' = [data EXCEPT !.total = data.local + data.ledger]
              \/ /\ stage = "pendingSave" /\ stage' = "noSession"
                 /\ data' = [data EXCEPT !.ledger = 0, !.total = 0]
              \/ /\ stage = "noSession" /\ stage' = "end"
                 /\ data' = [data EXCEPT !.total = data.local]

Retry == /\ scenario = "retry" /\ UNCHANGED <<jobs,scenario>>
         /\ \/ /\ stage = "start" /\ stage' = "prepared"
               /\ data' = [ready |-> 1, failed |-> 1, queued |-> 0]
            \/ /\ stage = "prepared" /\ stage' = "partial" /\ UNCHANGED data
            \/ /\ stage = "prepared" /\ stage' = "complete"
               /\ data' = [data EXCEPT !.ready = 2, !.failed = 0]
            \/ /\ stage \in {"partial","complete"} /\ stage' = "end"
               /\ data' = [data EXCEPT !.queued = data.ready]

EmptyBatch == /\ scenario = "empty" /\ UNCHANGED <<jobs,scenario>>
              /\ \/ /\ stage = "start" /\ stage' = "skipping"
                    /\ data' = [saved |-> FALSE, visible |-> "waiting"]
                 \/ /\ stage = "skipping" /\ stage' = "end"
                    /\ data' = [saved |-> TRUE, visible |-> "no_targets"]

ProbeEnd == /\ stage = "end" /\ UNCHANGED vars
Next == Dispatch \/ Pause \/ LoopExit \/ Resume \/ OtherDone \/ Fail \/ Expire
        \/ LateResult \/ Arm \/ Requeue \/ Succeed \/ Admit \/ CommitTail \/ Finish \/ End
        \/ Panel \/ Storage \/ Retry \/ EmptyBatch \/ ProbeEnd

SingleAccounting == credit = (IF a \in Final THEN 1 ELSE 0)
NoPrematureFinish == notices > 0 => (credit = 1 /\ mode = "running" /\ ~b /\ producer = "closed")
OneFinish == notices <= 1
IdleAfterFinish == scenario = "panel" /\ stage = "end" => data.visible = "idle"
ClearWins == scenario = "storage" /\ stage = "end" /\ data.cleared => data.total = 0
RestoreTotal == scenario = "storage" /\ stage = "end" /\ ~data.cleared => data.total = 1
PartialRetry == scenario = "retry" /\ stage = "end" => data.queued + data.failed = 2
NoTargets == scenario = "empty" /\ stage # "start" =>
             (data.saved <=> data.visible = "no_targets") /\ (stage = "end" => data.saved)
Valid == /\ mode \in {"running","pausing","paused"} /\ b \in BOOLEAN
         /\ late \in BOOLEAN /\ a \in Busy \cup Final \cup {"pending","retry","timer"}
         /\ credit \in 0..1 /\ notices \in 0..2
         /\ producer \in {"unread","queued","saving","closed"}
============================================================================
