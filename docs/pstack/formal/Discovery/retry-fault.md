# Discovery

TLC reached 379 states and 1213 steps. The chart draws 15 states and 19 arrows.
The chart does not draw 141 steps that stay in one chart state.
The step scheda valida changes Scheda and Dettaglio at the same time.

## OneObservation breaks
The shortest path has 4 steps:
0. Scheda In ascolto, Dettaglio In attesa
1. scheda valida: Scheda Invio, Dettaglio Controllo scheda
2. richiedi i campi: Scheda Invio, Dettaglio Richiesta aperta
3. richiesta rifiutata prima della rete: Scheda Invio, Dettaglio Nuova osservazione necessaria
4. telefono trovato nella scheda: Scheda Invio, Dettaglio Integrazione inviata

## Rules that hold
DeliveryBudget, DetailBudget, NoPrematureDetail, NoDeadlock
