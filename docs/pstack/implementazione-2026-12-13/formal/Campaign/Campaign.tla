---- MODULE Campaign ----
EXTENDS Naturals, FiniteSets
VARIABLES todo, done, failed, phase, tier, covered, evidence, code, waiting
vars == <<todo,done,failed,phase,tier,covered,evidence,code,waiting>>
Units == {1,2}
NoExit == 9
Accepted == {"completed","saturated"}
Reports == Accepted \cup {"missed","stopped","no_results","aborted","timeout","stale","unknown"}
Init == /\ todo = Units /\ done = {} /\ failed = {} /\ phase = "plan" /\ tier = "-"
        /\ covered = {} /\ evidence = "-" /\ code = NoExit /\ waiting = FALSE
Move(a,b) == /\ phase = a /\ phase' = b /\ UNCHANGED <<todo,done,failed,tier,covered,evidence,code,waiting>>
DryRun == Move("plan","preview")
Run == Move("plan","work")
Current == IF 1 \in todo THEN 1 ELSE 2
Receive == /\ phase = "work" /\ todo # {} /\ phase' = "record"
           /\ evidence' \in Reports
           /\ covered' = IF evidence' \in {"completed","saturated"} THEN covered \cup {Current} ELSE covered
           /\ UNCHANGED <<todo,done,failed,tier,code,waiting>>
Unit == /\ phase = "record" /\ phase' = "work"
        /\ todo' = todo \ {Current}
        /\ done' = IF evidence \in Accepted THEN done \cup {Current} ELSE done
        /\ failed' = IF Current \in done' THEN failed \ {Current} ELSE failed \cup {Current}
        /\ evidence' = "-"
        /\ UNCHANGED <<tier,covered,code,waiting>>
Sites == /\ todo = {} /\ Move("work","sites")
LostReply == Move("sites","poll")
ConfirmSites == /\ phase \in {"sites","poll"} /\ Move(phase,"email")
Cooling == /\ phase = "email" /\ phase' = "cooldown" /\ waiting' = TRUE
           /\ UNCHANGED <<todo,done,failed,tier,covered,evidence,code>>
AutomaticResume == /\ phase = "cooldown" /\ phase' = "email" /\ waiting' = FALSE
                   /\ UNCHANGED <<todo,done,failed,tier,covered,evidence,code>>
Finish(p,reason) == /\ phase = p /\ phase' = "export" /\ evidence' = reason
                    /\ waiting' = IF reason = "timeout" THEN FALSE ELSE waiting
                    /\ UNCHANGED <<todo,done,failed,tier,covered,code>>
Reject == /\ phase \in {"sites","email"} /\ Finish(phase,"refused")
Manual == /\ phase \in {"sites","poll","email"} /\ Finish(phase,"paused")
BadReply == /\ phase \in {"sites","poll","email"} /\ \E r \in {"stale","unknown","aborted"} : Finish(phase,r)
Deadline == /\ phase \in {"sites","poll","email","cooldown"} /\ Finish(phase,"timeout")
Remainder == \E r \in {"pending","backoff"} : Finish("email",r)
Confirmed == Finish("email","clear")
Export == /\ phase = "export" /\ phase' \in {"csv","error"}
          /\ code' = IF phase' = "error" THEN 1
                     ELSE IF evidence = "clear" /\ failed = {} THEN 0 ELSE 3
          /\ UNCHANGED <<todo,done,failed,tier,covered,evidence,waiting>>
Again == /\ phase \in {"csv","error"} /\ code # 0 /\ todo' = Units \ done
         /\ phase' = "restart" /\ evidence' = "-" /\ code' = NoExit
         /\ UNCHANGED <<done,failed,tier,covered,waiting>>
Redo == Move("restart","work")
Rank == /\ phase = "csv" /\ phase' = "ranked" /\ tier' \in {"A","B","C","R","E","D"}
        /\ evidence' = "-" /\ UNCHANGED <<todo,done,failed,covered,code,waiting>>
Mail == /\ phase = "ranked" /\ phase' \in (IF tier \in {"A","B"} THEN {"letter","skip"} ELSE {"skip"})
        /\ UNCHANGED <<todo,done,failed,tier,covered,evidence,code,waiting>>
End == /\ phase \in {"preview","csv","error","letter","skip"} /\ UNCHANGED vars
Disjoint == done \cap (todo \cup failed) = {}
Accounted == phase \in {"csv","error"} => done \cup failed = Units
DefaultTier == phase = "letter" => tier \in {"A","B"}
DryIsReadOnly == phase = "preview" => done = {} /\ failed = {}
OnlyCovered == done \subseteq covered
KeepConfirmed == phase # "record" => covered = done
ResumeWork == phase = "restart" => todo = Units \ done
HonestCSV == phase = "csv" => code = (IF covered = Units /\ evidence = "clear" THEN 0 ELSE 3)
ExportError == phase = "error" => code = 1
WaitCooldown == waiting => phase = "cooldown"
Next == DryRun \/ Run \/ Receive \/ Unit \/ Sites \/ LostReply \/ ConfirmSites \/ Cooling
        \/ AutomaticResume \/ Reject \/ Manual \/ BadReply \/ Deadline \/ Remainder
        \/ Confirmed \/ Export \/ Again \/ Redo \/ Rank \/ Mail \/ End
====
