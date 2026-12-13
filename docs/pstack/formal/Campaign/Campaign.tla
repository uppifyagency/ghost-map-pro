---- MODULE Campaign ----
EXTENDS Naturals, FiniteSets
VARIABLES todo, done, failed, phase, tier
vars == <<todo,done,failed,phase,tier>>
Units == {1,2}
Init == /\ todo = Units /\ done = {} /\ failed = {} /\ phase = "plan" /\ tier = "-"
DryRun == /\ phase = "plan" /\ phase' = "preview" /\ UNCHANGED <<todo,done,failed,tier>>
Run == /\ phase = "plan" /\ phase' = "work" /\ UNCHANGED <<todo,done,failed,tier>>
Unit == /\ phase = "work" /\ todo # {}
        /\ LET i == IF 1 \in todo THEN 1 ELSE 2 IN
             /\ todo' = todo \ {i}
             /\ done' \in {done, done \cup {i}}
             /\ failed' = IF i \in done' THEN failed \ {i} ELSE failed \cup {i}
        /\ UNCHANGED <<phase,tier>>
Export == /\ phase = "work" /\ todo = {} /\ phase' \in {"csv","error"} /\ UNCHANGED <<todo,done,failed,tier>>
Again == /\ phase \in {"csv","error"} /\ failed # {} /\ todo' = Units \ done
         /\ phase' = "work" /\ UNCHANGED <<done,failed,tier>>
Rank == /\ phase = "csv" /\ phase' = "ranked" /\ tier' \in {"A","B","C","R","E","D"}
        /\ UNCHANGED <<todo,done,failed>>
Mail == /\ phase = "ranked" /\ phase' \in (IF tier \in {"A","B"} THEN {"letter","skip"} ELSE {"skip"})
        /\ UNCHANGED <<todo,done,failed,tier>>
End == /\ phase \in {"preview","error","letter","skip"} /\ UNCHANGED vars
Disjoint == done \cap (todo \cup failed) = {}
Accounted == phase \in {"csv","error"} => done \cup failed = Units
DefaultTier == phase = "letter" => tier \in {"A","B"}
DryIsReadOnly == phase = "preview" => done = {} /\ failed = {}
Next == DryRun \/ Run \/ Unit \/ Export \/ Again \/ Rank \/ Mail \/ End
====
