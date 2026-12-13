---- MODULE Reset ----
EXTENDS Naturals, FiniteSets
VARIABLES step, cleared, deleted, local, pending, toast, other, count, summaries
ui == <<pending,toast,other,count,summaries>>
service == <<step,cleared,deleted,local>>
vars == <<service,ui>>
Init == /\ step = "data" /\ cleared = FALSE /\ deleted = FALSE /\ local = TRUE
        /\ pending = {} /\ toast = "none" /\ other = "none" /\ count = 2 /\ summaries = 0
Cancel == /\ step = "data" /\ step' = "cancel" /\ UNCHANGED <<cleared,deleted,local,ui>>
Storage == /\ step = "data" /\ step' = "confirm" /\ UNCHANGED <<cleared,deleted,local,ui>>
Clear == /\ step = "confirm" /\ step' \in {"cleared","failed"}
         /\ cleared' = (step' = "cleared") /\ UNCHANGED <<deleted,local,ui>>
Factory == /\ step = "data" /\ step' = "request" /\ UNCHANGED <<cleared,deleted,local,ui>>
Route == /\ step = "request" /\ step' \in {"rejected","stop","missing"}
         /\ pending' = IF step' = "stop" THEN {} ELSE {"reply"}
         /\ UNCHANGED <<cleared,deleted,local,toast,other,count,summaries>>
Stop == /\ step = "stop" /\ step' = "clear" /\ UNCHANGED <<cleared,deleted,local,ui>>
ClearStore == /\ step = "clear" /\ step' = "delete" /\ cleared' \in BOOLEAN /\ UNCHANGED <<deleted,local,ui>>
DeleteDB == /\ step = "delete" /\ step' = "local" /\ deleted' \in BOOLEAN /\ UNCHANGED <<cleared,local,ui>>
Local == /\ step = "local" /\ step' \in {"reinit","error"} /\ local' = (step' = "error")
         /\ pending' = IF step' = "error" THEN {"reply"} ELSE {}
         /\ UNCHANGED <<cleared,deleted,toast,other,count,summaries>>
Finish == /\ step = "reinit" /\ step' = IF cleared \/ deleted THEN "success" ELSE "partial"
          /\ pending' = {"reply","broadcast"}
          /\ UNCHANGED <<cleared,deleted,local,toast,other,count,summaries>>
Reply == /\ "reply" \in pending /\ pending' = pending \ {"reply"}
         /\ toast' = CASE step = "success" -> "ok" [] step = "partial" -> "partial" [] OTHER -> "error"
         /\ count' = IF toast' = "ok" THEN 0 ELSE count
         /\ summaries' = summaries + 1
         /\ UNCHANGED <<service,other>>
Broadcast == /\ "broadcast" \in pending /\ pending' = pending \ {"broadcast"}
             /\ other' = IF step = "partial" THEN "partial" ELSE "ok"
             /\ UNCHANGED <<service,toast,count,summaries>>
Done == /\ step \in {"cancel","cleared","failed","error","success","partial","rejected","missing"}
        /\ pending = {} /\ UNCHANGED vars
TruthfulToast == (step \in {"success","falseSuccess"} \/ toast = "ok" \/ other = "ok") => cleared \/ deleted
Honest == step = "success" => cleared \/ deleted
Partial == step = "partial" => ~cleared /\ ~deleted
Preferences == step \in {"cleared","cancel"} => local
RejectedIntact == step \in {"rejected","missing"} => ~cleared /\ ~deleted /\ local
ConfirmedOnly == (count = 0) <=> (step = "success" /\ toast = "ok")
Direct == step \in {"rejected","missing","error","success","partial"} /\ "reply" \notin pending =>
          summaries = 1 /\ toast = (CASE step = "success" -> "ok" [] step = "partial" -> "partial" [] OTHER -> "error")
Observer == step \in {"success","partial"} /\ "broadcast" \notin pending =>
            other = (IF cleared \/ deleted THEN "ok" ELSE "partial")
Next == Cancel \/ Storage \/ Clear \/ Factory \/ Route \/ Reply \/ Broadcast \/ Stop \/ ClearStore \/ DeleteDB \/ Local \/ Finish \/ Done
====
