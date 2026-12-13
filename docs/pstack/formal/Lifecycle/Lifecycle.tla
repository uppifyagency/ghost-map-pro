---- MODULE Lifecycle ----
EXTENDS Naturals, FiniteSets
VARIABLES ready, area, mail, alarm, holders
vars == <<ready,area,mail,alarm,holders>>
Init == /\ ready = FALSE /\ area = FALSE /\ mail = "idle" /\ alarm = FALSE /\ holders = {}
Active == area \/ mail \in {"active","backoff","circuit"}
Boot == /\ ~ready /\ ready' = TRUE /\ UNCHANGED <<area,mail,alarm,holders>>
Evict == /\ ready /\ ready' = FALSE /\ holders' = {} /\ UNCHANGED <<area,mail,alarm>>
StartArea == /\ ready /\ ~area /\ area' = TRUE /\ holders' = holders \cup {"area"}
             /\ alarm' = TRUE /\ UNCHANGED <<ready,mail>>
StartMail == /\ ready /\ mail \in {"idle","paused"} /\ mail' = "active"
             /\ holders' = holders \cup {"mail"} /\ alarm' = TRUE /\ UNCHANGED <<ready,area>>
Wait == /\ ready /\ mail = "active" /\ mail' \in {"backoff","circuit"} /\ UNCHANGED <<area,ready,holders,alarm>>
Retry == /\ ready /\ mail \in {"backoff","circuit"} /\ mail' = "active" /\ UNCHANGED <<area,ready,holders,alarm>>
Release(who) == /\ holders' = holders \ {who} /\ alarm' = (holders' # {} \/ Active')
EndArea == /\ ready /\ area /\ area' = FALSE /\ UNCHANGED <<mail,ready>> /\ Release("area")
EndMail == /\ ready /\ mail \in {"active","backoff","circuit"} /\ mail' \in {"paused","idle"}
           /\ UNCHANGED <<area,ready>> /\ Release("mail")
Tick == /\ alarm /\ ready /\ ~Active /\ holders' = {} /\ alarm' = FALSE /\ UNCHANGED <<ready,area,mail>>
Protected == Active => alarm
NoGhostHolder == ~ready => holders = {}
Owners == (("area" \in holders) => area) /\ (("mail" \in holders) => mail \in {"active","backoff","circuit"})
Next == Boot \/ Evict \/ StartArea \/ StartMail \/ Wait \/ Retry \/ EndArea \/ EndMail \/ Tick
====
