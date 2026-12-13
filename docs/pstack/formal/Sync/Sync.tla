---- MODULE Sync ----
EXTENDS Naturals, FiniteSets
VARIABLES ui, token, worker, phase
vars == <<ui,token,worker,phase>>
Init == /\ ui = FALSE /\ token = FALSE /\ worker = FALSE /\ phase = "settings"
Enable == /\ phase = "settings" /\ ~ui /\ ui' = TRUE /\ UNCHANGED <<worker,token,phase>>
EnterToken == /\ phase = "settings" /\ ~token /\ token' = TRUE /\ UNCHANGED <<worker,ui,phase>>
SyncNow == /\ phase = "settings" /\ phase' = "read" /\ UNCHANGED <<ui,token,worker>>
ReadBatch == /\ phase = "read" /\ phase' = "check" /\ UNCHANGED <<ui,token,worker>>
Check == /\ phase = "check"
         /\ phase' = IF ~worker THEN "disabled" ELSE IF ~token THEN "auth" ELSE "post"
         /\ UNCHANGED <<ui,token,worker>>
Done == /\ phase \in {"disabled","auth","post"} /\ UNCHANGED vars
EnabledHonored == ui /\ token => phase # "disabled"
NoPostWithoutConsent == phase = "post" => ui /\ token
Next == Enable \/ EnterToken \/ SyncNow \/ ReadBatch \/ Check \/ Done
====
