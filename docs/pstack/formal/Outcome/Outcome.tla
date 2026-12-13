---- MODULE Outcome ----
EXTENDS Naturals, FiniteSets
VARIABLES empty, low, reason, alert
vars == <<empty,low,reason,alert>>
Init == /\ empty = 0 /\ low = 0 /\ reason = "run" /\ alert = "none"
Empty == /\ reason = "run" /\ empty' = empty + 1 /\ UNCHANGED <<low,alert>>
         /\ reason' = IF empty' >= 8 THEN "no_results" ELSE "run"
Low == /\ reason = "run" /\ low' = low + 1 /\ empty' = 0 /\ UNCHANGED alert
       /\ reason' = IF low' >= 3 THEN "saturated" ELSE "run"
Productive == /\ reason = "run" /\ empty' = 0 /\ low' = 0 /\ UNCHANGED <<reason,alert>>
EndGrid == /\ reason = "run" /\ reason' \in {"completed","aborted","stopped"} /\ UNCHANGED <<empty,low,alert>>
Display == /\ reason # "run" /\ alert = "none" /\ UNCHANGED <<empty,low,reason>>
           /\ alert' = IF reason = "no_results" THEN "completed" ELSE reason
Done == /\ alert # "none" /\ UNCHANGED vars
HonestOutcome == alert # "none" => alert = reason
WaitForEight == reason = "no_results" => empty >= 8
NoEmptySaturation == reason = "saturated" => low = 3 /\ empty = 0
Next == Empty \/ Low \/ Productive \/ EndGrid \/ Display \/ Done
====
