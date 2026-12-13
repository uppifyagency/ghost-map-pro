---- MODULE Api ----
EXTENDS Naturals, FiniteSets
VARIABLES phase, op, matches, limit, offset, count, more
vars == <<phase,op,matches,limit,offset,count,more>>
Init == /\ phase = "request" /\ op \in {"page","export","hooks","info","single"}
        /\ matches = 0 /\ limit = 1 /\ offset = 0 /\ count = 0 /\ more = FALSE
rest == <<matches,limit,offset,count,more>>
Accept == /\ phase = "request" /\ phase' \in {"ready","unavailable","rejected"} /\ UNCHANGED <<op,rest>>
Route == /\ phase = "ready"
         /\ phase' \in (CASE op = "hooks" -> {"registered","removed","listed","error"}
                          [] op = "info" -> {"response"}
                          [] OTHER -> {"query","denied"})
         /\ UNCHANGED <<op,rest>>
Read == /\ phase = "query" /\ op \in {"page","export"} /\ phase' = "filtered"
        /\ matches' \in 0..2 /\ limit' \in 1..2 /\ offset' \in 0..2 /\ UNCHANGED <<count,more,op>>
One == /\ phase = "query" /\ op = "single" /\ phase' \in {"response","error"} /\ UNCHANGED <<op,rest>>
Page == /\ phase = "filtered" /\ phase' = "paged"
        /\ count' = (IF offset >= matches THEN 0 ELSE IF matches > offset + limit THEN limit ELSE matches - offset)
        /\ more' = (offset + count' < matches) /\ UNCHANGED <<matches,offset,limit,op>>
Output == /\ phase = "paged" /\ phase' = (IF op = "page" THEN "response" ELSE "file") /\ UNCHANGED <<op,rest>>
Done == /\ phase \notin {"request","ready","query","filtered","paged"} /\ UNCHANGED vars
PageBounds == count <= limit /\ count <= matches
CompletePage == phase = "paged" => (more <=> offset + limit < matches)
EmptyOffset == offset >= matches => count = 0
Next == Accept \/ Route \/ Read \/ One \/ Page \/ Output \/ Done
====
