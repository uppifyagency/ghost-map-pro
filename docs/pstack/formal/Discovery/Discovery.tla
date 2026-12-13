--------------------------- MODULE Discovery ---------------------------
EXTENDS Naturals
CONSTANT ReplayBase
VARIABLES base, sends, detail, attempts, emitted
vars == <<base, sends, detail, attempts, emitted>>
Init == /\ base = "scan" /\ sends = 0 /\ emitted = 0
        /\ detail = "none" /\ attempts = 0

\* Una scheda con identita stabile passa onNewBusiness e shouldSend.
Observe == /\ base = "scan"
           /\ base' = "sending" /\ emitted' = 1 /\ sends' = 1
           /\ detail' = "decide" /\ UNCHANGED attempts
\* Nessuna nuova emissione per la stessa coppia identita e contenuto.
Settled == /\ base \in {"saved","duplicate","rejected"}
           /\ detail \in {"skip","spent","empty","enrichment"}
           /\ UNCHANGED vars
Transient == /\ base = "sending" /\ sends < 3 /\ sends' = sends + 1
             /\ UNCHANGED <<base,detail,attempts,emitted>>
Queue == /\ base = "sending" /\ base' = "pending"
         /\ UNCHANGED <<sends,detail,attempts,emitted>>
Flush == /\ base = "pending" /\ base' = "flushing"
         /\ UNCHANGED <<sends,detail,attempts,emitted>>
Defer == /\ base = "flushing" /\ base' = "pending"
         /\ UNCHANGED <<sends,detail,attempts,emitted>>
Ack == /\ base \in {"sending","flushing"}
       /\ base' \in {"saved","duplicate","rejected"}
       /\ UNCHANGED <<sends,detail,attempts,emitted>>

\* Le risposte al dettaglio e alla consegna base possono invertirsi.
Skip == /\ detail = "decide" /\ detail' = "skip"
        /\ UNCHANGED <<base,sends,attempts,emitted>>
Fire == /\ detail = "decide" /\ attempts < 3 /\ detail' = "flight"
        /\ attempts' = attempts + 1 /\ UNCHANGED <<base,sends,emitted>>
GateRefusal == /\ detail = "flight" /\ detail' = "wait"
               /\ attempts' = attempts - 1 /\ UNCHANGED <<base,sends,emitted>>
Miss == /\ detail = "flight" /\ detail' = IF attempts = 3 THEN "spent" ELSE "wait"
        /\ UNCHANGED <<base,sends,attempts,emitted>>
Definitive == /\ detail = "flight" /\ detail' \in {"empty","enrichment"}
              /\ UNCHANGED <<base,sends,attempts,emitted>>
\* Riavvistamento dopo il cooldown. Telefono recuperato oppure nuovo tentativo.
Rediscover == /\ detail = "wait" /\ attempts < 3
              /\ detail' \in {"flight","enrichment"}
              /\ attempts' = IF detail' = "flight" THEN attempts + 1 ELSE attempts
              /\ emitted' = IF ReplayBase THEN 2 ELSE emitted
              /\ UNCHANGED <<base,sends>>
Next == Observe \/ Settled \/ Transient \/ Queue \/ Flush \/ Defer \/ Ack
        \/ Skip \/ Fire \/ GateRefusal \/ Miss \/ Definitive \/ Rediscover

OneObservation == emitted = IF base = "scan" THEN 0 ELSE 1
DeliveryBudget == IF base = "scan" THEN sends = 0 ELSE sends \in 1..3
DetailBudget == /\ attempts \in 0..3 /\ (detail = "flight" => attempts > 0)
                /\ (detail = "spent" => attempts = 3) /\ (detail = "wait" => attempts < 3)
NoPrematureDetail == detail # "none" => base # "scan"
=======================================================================
