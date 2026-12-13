# Sync

TLC reached 16 states and 20 steps. The chart draws 8 states and 11 arrows.
The chart does not draw 4 steps that stay in one chart state.

## EnabledHonored breaks
The shortest path has 5 steps:
0. Disattivata
1. abiliti la sincronizzazione: Abilitata senza token
2. salvi un token di prova: Abilitata con token
3. richiedi lo snapshot: Snapshot richiesto
4. il servizio recupera le righe: Righe disponibili
5. legge la configurazione effettiva: Ignorata anche se abilitata

## Rules that hold
NoPostWithoutConsent, NoDeadlock
