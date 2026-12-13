---- MODULE Outcome ----
EXTENDS Naturals
VARIABLES empty, low, reason, alert, missed, receipt, reset
vars == <<empty,low,reason,alert,missed,receipt,reset>>
Init == /\ empty = 0 /\ low = 0 /\ reason = "run" /\ alert = "none"
        /\ missed = FALSE /\ receipt = [why |-> "none", lost |-> FALSE] /\ reset = FALSE
Running == reason = "run"
Miss == /\ Running /\ ~missed /\ missed' = TRUE
        /\ UNCHANGED <<empty,low,reason,alert,receipt,reset>>
Empty == /\ Running /\ empty' = empty + 1
         /\ reason' = IF empty' >= 8 THEN "no_results" ELSE "run"
         /\ UNCHANGED <<low,alert,missed,receipt,reset>>
Low == /\ Running /\ low' = low + 1 /\ empty' = 0
       /\ reason' = IF low' >= 3 THEN "saturated" ELSE "run"
       /\ UNCHANGED <<alert,missed,receipt,reset>>
Productive == /\ Running /\ empty' = 0 /\ low' = 0
              /\ UNCHANGED <<reason,alert,missed,receipt,reset>>
EndGrid == /\ Running /\ reason' \in {"completed","aborted","stopped"}
           /\ UNCHANGED <<empty,low,alert,missed,receipt,reset>>
Display == /\ ~Running /\ alert = "none"
           /\ alert' = reason
           /\ receipt' = [why |-> reason, lost |-> missed]
           /\ UNCHANGED <<empty,low,reason,missed,reset>>
Reset == /\ alert # "none" /\ ~reset /\ reset' = TRUE
         /\ empty' = IF reason = "no_results" THEN empty ELSE 0
         /\ low' = IF reason = "saturated" THEN low ELSE 0
         /\ UNCHANGED <<reason,alert,missed,receipt>>
Done == /\ reset /\ UNCHANGED vars
HonestOutcome == alert # "none" => alert = reason
WaitForEight == reason = "no_results" => empty >= 8
NoEmptySaturation == reason = "saturated" => low = 3 /\ empty = 0
Retained == reset => receipt = [why |-> reason, lost |-> missed]
Next == Empty \/ Low \/ Productive \/ Miss \/ EndGrid \/ Display \/ Reset \/ Done
====
