----------------------------- MODULE Area -----------------------------
EXTENDS Naturals
CONSTANT KeepOffset
VARIABLES phase, cursor, offset, processed, paused, stop, reason, loops
vars == <<phase, cursor, offset, processed, paused, stop, reason, loops>>
Total == 8
Init == /\ phase = "idle" /\ cursor = 0 /\ offset = 0 /\ processed = 0
        /\ paused = FALSE /\ stop = FALSE /\ reason = "" /\ loops = 0

Move(p, q) == /\ phase = p /\ phase' = q
              /\ UNCHANGED <<cursor, offset, processed, paused, stop, reason, loops>>
Start == Move("idle","geo")
Invalid == Move("idle","invalid")
NoCity == Move("geo","invalid")
\* Seconda richiesta valida PRIMA del completamento di getCoords.
Overlap == Move("geo","two")
FirstReady == /\ phase \in {"geo","two"}
              /\ phase' = IF phase = "geo" THEN "batch" ELSE "late"
              /\ loops' = loops + 1
              /\ UNCHANGED <<cursor,offset,processed,paused,stop,reason>>
LateReady == /\ phase = "late" /\ phase' = "collision"
             /\ loops' = loops + 1
             /\ UNCHANGED <<cursor,offset,processed,paused,stop,reason>>

Active == phase \in {"gate","batch","drain"}
Pause == /\ Active /\ ~stop
         /\ paused' = ~paused
         /\ UNCHANGED <<phase,cursor,offset,processed,stop,reason,loops>>
Stop == /\ Active /\ ~stop
        /\ stop' = TRUE /\ reason' = "stopped"
        /\ UNCHANGED <<phase,cursor,offset,processed,paused,loops>>
Begin == /\ ~paused /\ ~stop /\ processed < Total /\ Move("gate","batch")
\* Ingresso nel finally. Se Stop arriva DOPO questa lettura il lotto conta.
Snapshot == /\ ~stop /\ Move("batch","drain")
StopEarly == /\ stop /\ Move("batch","closing")
\* Esiti aggregati dopo estrazione. Possibile anche sovrascrivere uno Stop.
Cut == /\ phase = "batch" /\ phase' = "closing"
       /\ reason' \in (IF processed >= 2 THEN {"saturated","aborted"} ELSE {})
                        \cup (IF processed >= 7 THEN {"no_results"} ELSE {})
       /\ UNCHANGED <<cursor,offset,processed,paused,stop,loops>>
Clean == /\ phase = "drain" /\ phase' = "gate"
         /\ processed' = processed + 1
         /\ LET trim == cursor + 1 = 5 /\ processed + 1 < Total
            IN /\ cursor' = IF trim THEN 0 ELSE cursor + 1
               /\ offset' = IF trim /\ KeepOffset THEN offset + cursor + 1 ELSE offset
         /\ UNCHANGED <<paused,stop,reason,loops>>
End == /\ phase = "gate" /\ (stop \/ processed = Total)
       /\ phase' = "closing" /\ reason' = IF stop THEN "stopped" ELSE "completed"
       /\ UNCHANGED <<cursor,offset,processed,paused,stop,loops>>
\* Riattacco da una fotografia coerente di sessione con isRunning vero.
Evict == /\ Active /\ ~stop /\ phase' = "restore" /\ loops' = 0
         /\ UNCHANGED <<cursor,offset,processed,paused,stop,reason>>
Recover == /\ phase = "restore" /\ phase' = "gate" /\ loops' = 1
           /\ UNCHANGED <<cursor,offset,processed,paused,stop,reason>>
Finalize == /\ phase = "closing" /\ phase' = "done" /\ loops' = 0
            /\ UNCHANGED <<cursor,offset,processed,paused,stop,reason>>
Terminal == /\ phase \in {"done","invalid","collision"} /\ UNCHANGED vars
Next == Start \/ Invalid \/ NoCity \/ Overlap \/ FirstReady \/ LateReady
        \/ Pause \/ Stop \/ Begin \/ Snapshot \/ StopEarly \/ Cut \/ Clean
        \/ End \/ Evict \/ Recover \/ Finalize \/ Terminal

SingleLoop == loops <= 1
DisplayedProgress == /\ offset + cursor = processed /\ processed \in 0..Total
                     /\ cursor < 5 /\ offset \in {0, 5}
FullGrid == reason = "completed" => processed = Total
StopAcknowledged == (phase = "done" /\ stop) => loops = 0
NoEarlyEmpty == reason = "no_results" => processed >= 7
=======================================================================
