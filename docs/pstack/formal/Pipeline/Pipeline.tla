---- MODULE Pipeline ----
EXTENDS Naturals, FiniteSets
VARIABLES row, geo, screen, file
vars == <<row,geo,screen,file>>
Init == /\ row = "none" /\ geo = "unknown" /\ screen = 1 /\ file = "none"
Maps == /\ row = "none" /\ row' \in {"base","site"} /\ geo' \in {"in","out","unknown"}
        /\ UNCHANGED <<screen,file>>
Import == /\ row = "none" /\ row' = "site" /\ UNCHANGED <<geo,screen,file>>
Website == /\ row = "base" /\ row' = "site" /\ UNCHANGED <<geo,screen,file>>
Open == /\ row # "none" /\ screen' \in {1,2,3} \ {screen} /\ UNCHANGED <<geo,row,file>>
Scrape == /\ screen = 2 /\ row = "site" /\ row' \in {"mail","empty"} /\ UNCHANGED <<geo,screen,file>>
Retry == /\ row = "empty" /\ row' = "site" /\ UNCHANGED <<geo,screen,file>>
Csv == /\ screen = 3 /\ file' = IF geo = "out" THEN "discard" ELSE "csv"
       /\ UNCHANGED <<geo,row,screen>>
Markdown == /\ screen = 3 /\ file' = IF row = "mail" THEN "md" ELSE "noMail"
            /\ UNCHANGED <<geo,row,screen>>
OnlyAfterData == screen > 1 => row # "none"
Radius == file = "csv" => geo # "out"
KeepUnknown == file = "discard" => geo = "out"
MailRequired == file = "md" => row = "mail"
Next == Maps \/ Import \/ Website \/ Open \/ Scrape \/ Retry \/ Csv \/ Markdown
====
