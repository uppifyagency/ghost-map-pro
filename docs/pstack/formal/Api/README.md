# Consultazione e integrazioni MV3

Un messaggio alla volta. [Ingresso](../../../../background/index.js#L917), [dispatch](../../../../lib/ExportAPI.js#L1698), [paginazione](../../../../lib/ExportAPI.js#L377). Single raggruppa scheda e statistiche, info comprende versione e stato. Le chiamate di iscrizione sono esiti amministrativi e non implicano che un webhook venga spedito. Non vengono maneggiate chiavi. Le decisioni di accesso sono esiti astratti, non oggetto di verifica.

Si esplorano 0–2 corrispondenze, limite normalizzato 1–2 e offset 0–2. PageBounds verifica i limiti, CompletePage la presenza di ulteriori righe, EmptyOffset l’esaurimento. L’export si riferisce alla selezione prima dell’eventuale filtro geografico. Esclusi contenuto dei file, rotazione credenziali, rete e precisione dei confronti di ordinamento.
