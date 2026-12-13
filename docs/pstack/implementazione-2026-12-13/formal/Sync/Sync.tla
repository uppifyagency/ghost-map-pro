---- MODULE Sync ----
EXTENDS Naturals
VARIABLES ui, token, worker, phase, panel, destination, sent, requests
vars == <<ui,token,worker,phase,panel,destination,sent,requests>>
Init == /\ ui = FALSE /\ token = FALSE /\ worker = FALSE /\ phase = "settings"
        /\ panel = FALSE /\ destination = "A" /\ sent = "none" /\ requests = 0
Enable == /\ phase = "settings" /\ ~panel /\ ui' = TRUE /\ panel' = TRUE
          /\ UNCHANGED <<worker,token,phase,destination,sent,requests>>
EnterToken == /\ phase = "settings" /\ ~token /\ token' = TRUE
              /\ UNCHANGED <<worker,ui,phase,panel,destination,sent,requests>>
Revoke == /\ phase \in {"settings","read","check"} /\ ui /\ ui' = FALSE
          /\ UNCHANGED <<worker,token,phase,panel,destination,sent,requests>>
ForgetToken == /\ phase \in {"read","check"} /\ token /\ token' = FALSE
               /\ UNCHANGED <<worker,ui,phase,panel,destination,sent,requests>>
ChangeEndpoint == /\ phase \in {"settings","read","check"} /\ destination = "A" /\ destination' = "B"
                  /\ UNCHANGED <<worker,ui,token,phase,panel,sent,requests>>
SyncNow == /\ phase = "settings" /\ phase' = "read"
           /\ UNCHANGED <<ui,token,worker,panel,destination,sent,requests>>
ReadBatch == /\ phase = "read" /\ phase' = "check"
             /\ UNCHANGED <<ui,token,worker,panel,destination,sent,requests>>
Check == /\ phase = "check"
         /\ worker' = ui
         /\ phase' = CASE ~worker' -> "disabled"
                         [] worker' /\ ~token -> "auth"
                         [] worker' /\ token /\ destination # "A" -> "confirm"
                         [] OTHER -> "post"
         /\ requests' = IF phase' = "post" THEN requests + 1 ELSE requests
         /\ sent' = IF phase' = "post" THEN destination ELSE "none"
         /\ UNCHANGED <<ui,token,panel,destination>>
Respond == /\ phase = "post" /\ phase' \in {"accepted","error"}
           /\ UNCHANGED <<ui,token,worker,panel,destination,sent,requests>>
Done == /\ phase \in {"disabled","auth","confirm","accepted","error"} /\ UNCHANGED vars
EnabledHonored == ui /\ token => phase # "disabled"
NoPostWithoutConsent == phase = "post" => ui /\ token
NoStaleSend == requests = 1 => ui /\ token /\ panel /\ sent = "A" /\ destination = sent
ManualOnly == phase \in {"settings","read","check","disabled","auth","confirm"} => requests = 0
SingleSend == phase \in {"post","accepted","error"} => requests = 1
ReadySends == ui /\ token /\ destination = "A" => phase \notin {"disabled","auth","confirm"}
Next == Enable \/ EnterToken \/ Revoke \/ ForgetToken \/ ChangeEndpoint \/ SyncNow \/ ReadBatch \/ Check \/ Respond \/ Done
====
