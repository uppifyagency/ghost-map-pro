--------------------------- MODULE Extraction ---------------------------
EXTENDS Naturals
VARIABLES phase, paused, intent, email, fault, status,
          locked, result, completed, visible, deliveries, summaries, displayed
mail == <<email,fault,status>>
batch == <<locked,result,completed,visible>>
panel == <<deliveries,summaries,displayed>>
control == <<paused,intent>>
vars == <<phase,control,mail,batch,panel>>
Init == /\ phase = "idle" /\ paused = FALSE /\ intent = "go"
        /\ email = FALSE /\ fault = FALSE /\ status = "pending"
        /\ locked = FALSE /\ result = "unknown"
        /\ completed = 0 /\ visible = 0
        /\ deliveries = 0 /\ summaries = 0 /\ displayed = "none"

Start == /\ phase = "idle" /\ ~locked /\ locked' = TRUE /\ phase' = "starting"
         /\ UNCHANGED <<control,mail,result,completed,visible,panel>>
Reject == /\ phase = "starting" /\ phase' = "refused" /\ locked' = FALSE
          /\ result' = "error" /\ UNCHANGED <<control,mail,completed,visible,panel>>
RetryStart == /\ phase = "refused" /\ ~locked /\ deliveries = 2
              /\ phase' = "idle" /\ result' = "unknown"
              /\ deliveries' = 0 /\ summaries' = 0 /\ displayed' = "none"
              /\ UNCHANGED <<control,mail,locked,completed,visible>>
Accept == /\ phase = "starting" /\ phase' = "sites"
          /\ UNCHANGED <<control,mail,batch,panel>>
Empty == /\ phase = "starting" /\ phase' = "end" /\ locked' = FALSE
         /\ result' = "empty" /\ UNCHANGED <<control,mail,completed,visible,panel>>
Pause == /\ phase = "sites" /\ ~paused /\ intent = "go"
         /\ intent' = "pause" /\ paused' = TRUE
         /\ UNCHANGED <<phase,mail,batch,panel>>
Resume == /\ phase = "sites" /\ paused
          /\ intent' = "go" /\ paused' = FALSE
          /\ UNCHANGED <<phase,mail,batch,panel>>
Stop == /\ phase = "sites" /\ intent # "stop"
        /\ intent' = "stop" /\ paused' = FALSE
        /\ UNCHANGED <<phase,mail,batch,panel>>
Evict == /\ phase = "sites" /\ phase' = "sleep"
         /\ UNCHANGED <<control,mail,batch,panel>>
Wake == /\ phase = "sleep" /\ intent # "stop" /\ phase' = "sites"
        /\ paused' = paused
        /\ UNCHANGED <<intent,mail,batch,panel>>
Drain == /\ phase \in {"sleep","sites"} /\ intent = "stop" /\ phase' = "end"
         /\ result' = "stopped" /\ locked' = FALSE
         /\ UNCHANGED <<control,mail,completed,visible,panel>>
Popup == /\ phase = "sites" /\ ~paused /\ intent # "stop"
         /\ phase' = "popup" /\ visible' = visible
         /\ UNCHANGED <<control,mail,locked,result,completed,panel>>
Found == /\ phase = "popup" /\ phase' = "writing"
         /\ UNCHANGED <<control,mail,batch,panel>>
Settled == /\ locked' = FALSE /\ completed' = completed + 1 /\ visible' = completed'
           /\ UNCHANGED <<control,mail,panel>>
Save == /\ phase = "writing" /\ phase' = "ready" /\ result' = "saved" /\ Settled
NotFound == /\ phase = "popup" /\ phase' = "end" /\ result' = "missing" /\ Settled
Abort == /\ phase \in {"popup","writing"} /\ phase' = "end"
         /\ result' = "aborted" /\ Settled
Deliver == /\ result # "unknown" /\ deliveries < 2 /\ deliveries' = deliveries + 1
           /\ summaries' = IF summaries = 0 THEN 1 ELSE summaries
           /\ displayed' = CASE result = "error" -> "error"
                               [] result \in {"aborted","stopped"} -> "partial"
                               [] OTHER -> "success"
           /\ UNCHANGED <<phase,control,mail,batch>>

StartMail == /\ phase = "ready" /\ phase' = "gate"
             /\ UNCHANGED <<control,mail,batch,panel>>
Circuit == /\ phase = "gate" /\ phase' = "retry"
           /\ UNCHANGED <<control,mail,batch,panel>>
Fetch == /\ phase = "gate" /\ phase' = "html"
         /\ UNCHANGED <<control,mail,batch,panel>>
Send == /\ phase = "html" /\ phase' = "offscreen"
        /\ UNCHANGED <<control,mail,batch,panel>>
Fallback == /\ phase \in {"html","offscreen"} /\ phase' = "direct"
            /\ UNCHANGED <<control,mail,batch,panel>>
StaticMail == /\ phase \in {"offscreen","direct"} /\ phase' = "merge"
              /\ email' = TRUE /\ UNCHANGED <<control,fault,status,batch,panel>>
NoMail == /\ phase \in {"offscreen","direct","html"} /\ phase' = "tab"
          /\ fault' \in BOOLEAN /\ UNCHANGED <<control,email,status,batch,panel>>
TabMail == /\ phase = "tab" /\ phase' = "merge" /\ email' = TRUE
           /\ fault' = FALSE /\ UNCHANGED <<control,status,batch,panel>>
TabEmpty == /\ phase = "tab" /\ phase' = "merge"
            /\ UNCHANGED <<control,mail,batch,panel>>
Commit == /\ phase = "merge" /\ phase' = "end"
          /\ status' = IF email THEN "ok" ELSE IF fault THEN "error" ELSE "empty"
          /\ UNCHANGED <<control,email,fault,batch,panel>>
End == /\ phase \in {"end","retry"} /\ deliveries = 2 /\ UNCHANGED vars
Next == Start \/ Reject \/ RetryStart \/ Accept \/ Empty \/ Pause \/ Resume
        \/ Stop \/ Evict \/ Wake \/ Drain \/ Popup \/ NotFound \/ Found \/ Save \/ Abort \/ Deliver
        \/ StartMail \/ Circuit \/ Fetch \/ Send \/ Fallback
        \/ StaticMail \/ NoMail \/ TabMail \/ TabEmpty \/ Commit \/ End

PauseSurvivesWake == phase = "popup" => intent # "pause"
StopSurvivesWake == intent = "stop" => phase \in {"sites","sleep","end"}
NoTabAfterMail == phase = "tab" => ~email
AccuratePatch == /\ (status = "ok" => (email /\ ~fault))
                 /\ (status = "error" => (~email /\ fault))
                 /\ (status = "empty" => (~email /\ ~fault))
                 /\ (phase = "retry" => status = "pending")
                 /\ (phase = "end" /\ email => status = "ok")
ReleaseOwner == locked <=> phase \in {"starting","sites","sleep","popup","writing"}
HonestProgress == visible = completed /\ completed \in 0..1
ExplicitRefusal == phase = "refused" => result = "error"
HonestSummary == deliveries > 0 =>
                 /\ (displayed = "success" <=> result \in {"empty","missing","saved"})
                 /\ (displayed = "partial" <=> result \in {"stopped","aborted"})
                 /\ (displayed = "error" <=> result = "error")
OneSummary == summaries = (IF deliveries = 0 THEN 0 ELSE 1)
============================================================================
