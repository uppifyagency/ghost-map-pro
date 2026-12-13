---- MODULE Reset ----
EXTENDS Naturals, FiniteSets
VARIABLES step, cleared, deleted, local
vars == <<step,cleared,deleted,local>>
Init == /\ step = "data" /\ cleared = FALSE /\ deleted = FALSE /\ local = TRUE
Cancel == /\ step = "data" /\ step' = "cancel" /\ UNCHANGED <<cleared,deleted,local>>
Storage == /\ step = "data" /\ step' = "confirm" /\ UNCHANGED <<cleared,deleted,local>>
Clear == /\ step = "confirm" /\ step' \in {"cleared","failed"}
         /\ cleared' = (step' = "cleared") /\ UNCHANGED <<deleted,local>>
Factory == /\ step = "data" /\ step' = "request" /\ UNCHANGED <<cleared,deleted,local>>
Route == /\ step = "request" /\ step' \in {"rejected","stop"} /\ UNCHANGED <<cleared,deleted,local>>
Toast == /\ step = "rejected" /\ step' = "falseSuccess" /\ UNCHANGED <<cleared,deleted,local>>
Stop == /\ step = "stop" /\ step' = "clear" /\ UNCHANGED <<cleared,deleted,local>>
ClearStore == /\ step = "clear" /\ step' = "delete" /\ cleared' \in BOOLEAN /\ UNCHANGED <<deleted,local>>
DeleteDB == /\ step = "delete" /\ step' = "local" /\ deleted' \in BOOLEAN /\ UNCHANGED <<cleared,local>>
Local == /\ step = "local" /\ step' \in {"reinit","error"} /\ local' = (step' = "error") /\ UNCHANGED <<cleared,deleted>>
Finish == /\ step = "reinit" /\ step' = IF cleared \/ deleted THEN "success" ELSE "partial"
          /\ UNCHANGED <<cleared,deleted,local>>
Done == /\ step \in {"cancel","cleared","failed","error","success","partial","falseSuccess"} /\ UNCHANGED vars
TruthfulToast == step \in {"success","falseSuccess"} => cleared \/ deleted
Honest == step = "success" => cleared \/ deleted
Partial == step = "partial" => ~cleared /\ ~deleted
Preferences == step \in {"cleared","cancel"} => local
Next == Cancel \/ Storage \/ Clear \/ Factory \/ Route \/ Toast \/ Stop \/ ClearStore \/ DeleteDB \/ Local \/ Finish \/ Done
====
