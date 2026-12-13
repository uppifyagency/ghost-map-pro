# Sync

TLC reached 52 states and 106 steps. The chart draws 15 states and 26 arrows.
The chart does not draw 55 steps that stay in one chart state.

## NoPostWithoutConsent breaks
The shortest path has 6 steps:
0. Sincronizzazione spenta
1. abiliti la sincronizzazione: Abilitata senza token
2. salvi il token: Abilitata con token
3. revochi in un altro pannello: Consenso revocato
4. premi Sync: Richiesta senza consenso
5. si prepara lo snapshot: Richiesta senza consenso
6. il worker rilegge le preferenze: Invio dopo revoca

## NoStaleSend breaks
The shortest path has 6 steps:
0. Sincronizzazione spenta
1. abiliti la sincronizzazione: Abilitata senza token
2. salvi il token: Abilitata con token
3. revochi in un altro pannello: Consenso revocato
4. premi Sync: Richiesta senza consenso
5. si prepara lo snapshot: Richiesta senza consenso
6. il worker rilegge le preferenze: Invio dopo revoca

## Rules that hold
EnabledHonored, ManualOnly, SingleSend, ReadySends, NoDeadlock
