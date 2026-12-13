---- MODULE Store ----
EXTENDS Naturals, FiniteSets
VARIABLES base, detail, row, rich, lost, scenario, stage, site, contact, keys, claims, fields, replaced, pending
delivery == <<base,detail,row,rich,lost>>
identity == <<scenario,stage,site,contact,keys,claims,fields,replaced,pending>>
vars == <<delivery,identity>>
Init == /\ base = "new" /\ detail = "new" /\ row = FALSE /\ rich = FALSE /\ lost = FALSE
        /\ scenario \in {"delivery","same","different","email","website"}
        /\ stage = "start" /\ contact = "original" /\ claims = {} /\ replaced = FALSE
        /\ pending = {"A","B"} /\ fields = [k \in {"A","B"} |-> {}]
        /\ site = IF scenario = "website" THEN "empty" ELSE "old"
        /\ keys = IF scenario \in {"email","website"} THEN {"A","B"} ELSE {}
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
Deliver == /\ scenario = "delivery"
           /\ (Save \/ QueueWrite \/ Recover \/ Read \/ Take \/ Expire \/ Merge \/ Done)
           /\ UNCHANGED identity

Begin == /\ stage = "start" /\ scenario # "delivery"
         /\ stage' = IF scenario \in {"same","different"} THEN "race" ELSE "lookup"
         /\ UNCHANGED <<delivery,scenario,site,contact,keys,claims,fields,replaced,pending>>
Discover == /\ stage = "race"
            /\ \E k \in pending :
                LET chosen == IF scenario = "same" /\ keys # {} THEN CHOOSE x \in keys: TRUE ELSE k
                IN /\ keys' = keys \cup {chosen}
                   /\ claims' = IF chosen \in keys THEN claims ELSE claims \cup {k}
                   /\ fields' = [fields EXCEPT ![chosen] = @ \cup {k}]
                   /\ pending' = pending \ {k}
            /\ stage' = IF pending' = {} THEN "done" ELSE "race"
            /\ UNCHANGED <<delivery,scenario,site,contact,replaced>>

Remove == /\ stage = "lookup"
          /\ keys' = keys \ {"A"} /\ stage' = "removed"
          /\ UNCHANGED <<delivery,scenario,site,contact,claims,fields,replaced,pending>>
Change == /\ stage = "lookup" /\ site' = "new" /\ replaced' = TRUE /\ stage' = "changed"
          /\ UNCHANGED <<delivery,scenario,contact,keys,claims,fields,pending>>
ThirdSlug == /\ stage \in {"lookup","removed","changed"}
             /\ stage' = IF Cardinality(keys) = 1 THEN "matched" ELSE "conflict"
             /\ fields' = IF stage' = "matched" THEN [fields EXCEPT !["B"] = {"C"}] ELSE fields
             /\ UNCHANGED <<delivery,scenario,site,contact,keys,claims,replaced,pending>>
Reply == /\ stage \in {"lookup","removed","changed","matched","conflict"}
         /\ LET target == IF "A" \in keys THEN "A" ELSE "none"
                usable == target # "none" /\ site # "new"
            IN /\ contact' = IF usable /\ scenario = "email" THEN target ELSE contact
               /\ site' = IF usable /\ scenario = "website" THEN "found" ELSE site
               /\ stage' = IF usable THEN "written" ELSE "ignored"
         /\ UNCHANGED <<delivery,scenario,keys,claims,fields,replaced,pending>>
End == /\ stage \in {"done","written","ignored"} /\ UNCHANGED vars
SameCid == scenario = "same" /\ stage = "done" => Cardinality(keys) = 1 /\ Cardinality(claims) = 1
SeparateCid == scenario = "different" /\ stage = "done" => keys = {"A","B"} /\ claims = keys
BothFields == stage = "done" =>
              IF scenario = "same" THEN \E k \in keys : fields[k] = {"A","B"}
              ELSE \A k \in keys : fields[k] = {k}
Ambiguity == stage = "conflict" => keys = {"A","B"} /\ (\A k \in keys : fields[k] = {})
OnlyMatch == stage = "matched" => keys = {"B"} /\ fields["B"] = {"C"}
SurvivorSafe == scenario \in {"email","website"} /\ "A" \notin keys =>
                contact = "original" /\ site # "found" /\ stage # "written"
ChangedSite == replaced => site = "new"
NoStaleWrite == site = "new" => contact = "original" /\ stage # "written"
ValidResult == stage = "written" => (IF scenario = "email" THEN contact = "A" ELSE site = "found")
NoLostResult == stage = "ignored" => "A" \notin keys \/ site = "new"
Next == Deliver \/ Begin \/ Discover \/ Remove \/ Change \/ ThirdSlug \/ Reply \/ End
====
