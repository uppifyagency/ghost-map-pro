---- MODULE Store ----
EXTENDS Naturals, FiniteSets
VARIABLES base, detail, row, rich, lost
vars == <<base,detail,row,rich,lost>>
Init == /\ base = "new" /\ detail = "new" /\ row = FALSE /\ rich = FALSE /\ lost = FALSE
Save == /\ base = "new" /\ base' \in {"saved","quota","transient"}
        /\ row' = (base' = "saved") /\ UNCHANGED <<detail,rich,lost>>
QueueWrite == /\ base = "transient" /\ base' \in {"queued","dropped"}
              /\ lost' = (base' = "dropped") /\ UNCHANGED <<row,rich,detail>>
Recover == /\ base = "queued" /\ base' \in {"recovered","expired","queued"}
           /\ row' = (base' = "recovered") /\ lost' = (base' = "expired") /\ UNCHANGED <<rich,detail>>
Read == /\ detail = "new" /\ detail' = (IF row THEN "ready" ELSE "early") /\ UNCHANGED <<base,row,rich,lost>>
Take == /\ detail = "early" /\ row /\ detail' = "ready" /\ UNCHANGED <<base,row,rich,lost>>
Expire == /\ detail = "early" /\ detail' = "expired" /\ UNCHANGED <<base,row,rich,lost>>
Merge == /\ detail = "ready" /\ detail' \in {"written","early"} /\ rich' = (detail' = "written")
         /\ UNCHANGED <<base,row,lost>>
Done == /\ base \in {"saved","quota","dropped","expired","recovered"} /\ detail \in {"written","expired"} /\ UNCHANGED vars
NoOrphan == rich => row
QuotaSeparate == base = "quota" => ~row /\ ~lost
NoFalseSave == row <=> base \in {"saved","recovered"}
Next == Save \/ QueueWrite \/ Recover \/ Read \/ Take \/ Expire \/ Merge \/ Done
====
