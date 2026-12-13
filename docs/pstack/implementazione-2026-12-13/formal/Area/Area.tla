----------------------------- MODULE Area -----------------------------
EXTENDS Naturals
CONSTANT KeepOffset
VARIABLES phase, cursor, offset, processed, paused, stop, reason, loops, missed, complete
vars == <<phase,cursor,offset,processed,paused,stop,reason,loops,missed,complete>>
Total == 8
Init == /\ phase = "idle" /\ cursor = 0 /\ offset = 0 /\ processed = 0
        /\ paused = FALSE /\ stop = FALSE /\ reason = "" /\ loops = 0 /\ missed = FALSE /\ complete = FALSE

Move(p, q) == /\ phase = p /\ phase' = q
              /\ UNCHANGED <<cursor,offset,processed,paused,stop,reason,loops,missed,complete>>
Start == Move("idle","reserved")
Invalid == Move("idle","invalid")
NoCity == Move("reserved","invalid")
Retry == Move("invalid","idle")
Overlap == Move("reserved","busy")
Cancel == /\ phase \in {"reserved","busy"} /\ Move(phase,"sweep")
CancelAck == Move("sweep","cancelled")
BusySweep == Move("sweep","blocked")
FinishSweep == Move("blocked","cancelled")
Discard == Move("cancelled","idle")
Restart == Move("cancelled","new")
Stale == Move("new","reserved")
Ready == /\ phase \in {"reserved","busy","two","new"}
         /\ phase' = CASE phase = "two" -> "late"
                       [] phase = "new" -> "newActive"
                       [] OTHER -> "batch"
         /\ loops' = loops + 1
         /\ UNCHANGED <<cursor,offset,processed,paused,stop,reason,missed,complete>>
LateReady == /\ phase \in {"late","newActive"}
             /\ LET admit == phase = "late"
                IN /\ phase' = IF admit THEN "collision" ELSE "batch"
                   /\ loops' = IF admit THEN loops + 1 ELSE loops
             /\ UNCHANGED <<cursor,offset,processed,paused,stop,reason,missed,complete>>

Active == phase \in {"gate","batch","drain"}
Pause == /\ Active /\ ~stop
         /\ paused' = ~paused
         /\ UNCHANGED <<phase,cursor,offset,processed,stop,reason,loops,missed,complete>>
Stop == /\ Active /\ ~stop
        /\ stop' = TRUE /\ reason' = "stopped"
        /\ UNCHANGED <<phase,cursor,offset,processed,paused,loops,missed,complete>>
Begin == /\ ~paused /\ ~stop /\ processed < Total /\ Move("gate","batch")
Snapshot == /\ ~stop /\ Move("batch","drain")
Miss == /\ phase = "batch" /\ ~missed /\ missed' = TRUE
        /\ UNCHANGED <<phase,cursor,offset,processed,paused,stop,reason,loops,complete>>
StopEarly == /\ stop /\ Move("batch","closing")
Cut == /\ phase = "batch" /\ ~stop /\ phase' = "closing"
       /\ reason' \in (IF processed >= 2 THEN {"saturated","aborted"} ELSE {})
                        \cup (IF processed >= 7 THEN {"no_results"} ELSE {})
       /\ UNCHANGED <<cursor,offset,processed,paused,stop,loops,missed,complete>>
Clean == /\ phase = "drain" /\ phase' = "gate"
         /\ processed' = processed + 1
         /\ LET trim == cursor + 1 = 5 /\ processed + 1 < Total
            IN /\ cursor' = IF trim THEN 0 ELSE cursor + 1
               /\ offset' = IF trim /\ KeepOffset THEN offset + cursor + 1 ELSE offset
         /\ UNCHANGED <<paused,stop,reason,loops,missed,complete>>
End == /\ phase = "gate" /\ (stop \/ processed = Total)
       /\ phase' = "closing" /\ reason' = IF stop THEN "stopped" ELSE "completed"
       /\ UNCHANGED <<cursor,offset,processed,paused,stop,loops,missed,complete>>
Evict == /\ Active /\ ~stop /\ phase' = "restore" /\ loops' = 0
         /\ UNCHANGED <<cursor,offset,processed,paused,stop,reason,missed,complete>>
Recover == /\ phase = "restore" /\ phase' = "gate" /\ loops' = 1
           /\ UNCHANGED <<cursor,offset,processed,paused,stop,reason,missed,complete>>
RejectWhileOwned == /\ (Active \/ phase = "restore") /\ UNCHANGED vars
StopRestore == /\ phase = "restore" /\ phase' = "done" /\ reason' = "stopped"
               /\ stop' = TRUE /\ paused' = FALSE
               /\ UNCHANGED <<cursor,offset,processed,loops,missed,complete>>
BusyClosing == Move("closing","busyClosing")
Finalize == /\ phase \in {"closing","busyClosing"}
            /\ phase' = "done" /\ loops' = 0 /\ paused' = FALSE
            /\ complete' = (~missed /\ reason \in {"completed","saturated"})
            /\ UNCHANGED <<cursor,offset,processed,stop,reason,missed>>
Terminal == /\ phase \in {"done","invalid","collision"} /\ UNCHANGED vars
Next == Start \/ Invalid \/ NoCity \/ Retry \/ Overlap \/ Cancel \/ Discard \/ Restart
        \/ CancelAck \/ BusySweep \/ FinishSweep \/ StopRestore \/ RejectWhileOwned
        \/ Stale \/ Ready \/ LateReady \/ Miss \/ Pause \/ Stop \/ Begin \/ Snapshot
        \/ StopEarly \/ Cut \/ Clean \/ End \/ Evict \/ Recover \/ BusyClosing \/ Finalize \/ Terminal

SingleLoop == loops <= 1
DisplayedProgress == /\ offset + cursor = processed /\ processed \in 0..Total
                     /\ cursor < 5 /\ offset \in {0, 5}
FullGrid == reason = "completed" => processed = Total
StopAcknowledged == (phase = "done" /\ stop) => loops = 0
NoEarlyEmpty == reason = "no_results" => processed >= 7
ClosingOwned == phase \in {"closing","busyClosing"} => loops = 1
StopPreserved == stop => reason = "stopped"
ConfirmedCoverage == complete => phase = "done" /\ ~missed /\ reason \in {"completed","saturated"}
Released == phase \in {"done","invalid","cancelled","idle"} => loops = 0
=======================================================================
