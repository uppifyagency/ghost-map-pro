--------------------------- MODULE Extraction ---------------------------
EXTENDS Naturals
VARIABLES phase, paused, intent, email, fault, status
vars == <<phase,paused,intent,email,fault,status>>
Init == /\ phase = "sites" /\ paused = FALSE /\ intent = "go"
        /\ email = FALSE /\ fault = FALSE /\ status = "pending"
Pause == /\ phase = "sites" /\ ~paused /\ intent = "go"
         /\ intent' = "pause" /\ paused' = TRUE
         /\ UNCHANGED <<phase,email,fault,status>>
Resume == /\ phase = "sites" /\ paused
          /\ intent' = "go" /\ paused' = FALSE
          /\ UNCHANGED <<phase,email,fault,status>>
Stop == /\ phase = "sites" /\ intent # "stop"
        /\ intent' = "stop" /\ paused' = FALSE
        /\ UNCHANGED <<phase,email,fault,status>>
Evict == /\ phase = "sites" /\ phase' = "sleep"
         /\ UNCHANGED <<paused,intent,email,fault,status>>
Wake == /\ phase = "sleep" /\ intent # "stop" /\ phase' = "sites"
        /\ paused' = FALSE
        /\ UNCHANGED <<intent,email,fault,status>>
Drain == /\ phase \in {"sleep","sites"} /\ intent = "stop" /\ phase' = "end"
         /\ UNCHANGED <<paused,intent,email,fault,status>>
Popup == /\ phase = "sites" /\ ~paused /\ intent # "stop"
         /\ phase' = "popup" /\ UNCHANGED <<paused,intent,email,fault,status>>
NotFound == /\ phase = "popup" /\ phase' = "end"
            /\ UNCHANGED <<paused,intent,email,fault,status>>
Found == /\ phase = "popup" /\ phase' = "ready"
         /\ UNCHANGED <<paused,intent,email,fault,status>>
\* The second command is independent. A record already carrying a site
\* can enter directly at "ready" with identical downstream behavior.
StartMail == /\ phase = "ready" /\ phase' = "gate"
             /\ UNCHANGED <<paused,intent,email,fault,status>>
Circuit == /\ phase = "gate" /\ phase' = "retry"
           /\ UNCHANGED <<paused,intent,email,fault,status>>
Fetch == /\ phase = "gate" /\ phase' = "html"
         /\ UNCHANGED <<paused,intent,email,fault,status>>
Send == /\ phase = "html" /\ phase' = "offscreen"
        /\ UNCHANGED <<paused,intent,email,fault,status>>
Fallback == /\ phase \in {"html","offscreen"} /\ phase' = "direct"
            /\ UNCHANGED <<paused,intent,email,fault,status>>
StaticMail == /\ phase \in {"offscreen","direct"} /\ phase' = "merge"
              /\ email' = TRUE /\ UNCHANGED <<paused,intent,fault,status>>
NoMail == /\ phase \in {"offscreen","direct","html"} /\ phase' = "tab"
          /\ fault' \in BOOLEAN /\ UNCHANGED <<paused,intent,email,status>>
TabMail == /\ phase = "tab" /\ phase' = "merge" /\ email' = TRUE
           /\ fault' = FALSE /\ UNCHANGED <<paused,intent,status>>
TabEmpty == /\ phase = "tab" /\ phase' = "merge"
            /\ UNCHANGED <<paused,intent,email,fault,status>>
Commit == /\ phase = "merge" /\ phase' = "end"
          /\ status' = IF email THEN "ok" ELSE IF fault THEN "error" ELSE "empty"
          /\ UNCHANGED <<paused,intent,email,fault>>
End == /\ phase \in {"end","retry"} /\ UNCHANGED vars
Next == Pause \/ Resume \/ Stop \/ Evict \/ Wake \/ Drain \/ Popup \/ NotFound
        \/ Found \/ StartMail \/ Circuit \/ Fetch \/ Send \/ Fallback
        \/ StaticMail \/ NoMail \/ TabMail \/ TabEmpty \/ Commit \/ End
PauseSurvivesWake == phase = "popup" => intent # "pause"
StopSurvivesWake == intent = "stop" => phase \in {"sites","sleep","end"}
NoTabAfterMail == phase = "tab" => ~email
AccuratePatch == /\ (status = "ok" => (email /\ ~fault))
                 /\ (status = "error" => (~email /\ fault))
                 /\ (status = "empty" => (~email /\ ~fault))
                 /\ (phase = "retry" => status = "pending")
                 /\ (phase = "end" /\ email => status = "ok")
============================================================================
