export const title = "Scheda Maps - consegna e dettaglio in parallelo";
const delivery = {scan:"In ascolto", sending:"Invio", pending:"In coda", flushing:"Riconsegna",
  saved:"Salvata", duplicate:"Gia presente", rejected:"Respinta"};
const detail = {none:"In attesa", decide:"Controllo scheda", flight:"Richiesta aperta",
  wait:"Nuova osservazione necessaria", skip:"Non richiesto", spent:"Tentativi esauriti",
  empty:"Nessun campo", enrichment:"Integrazione inviata"};
export function state(v) { return {Scheda: delivery[v.base], Dettaglio: detail[v.detail]}; }
export function step(a, from, to) {
  return ({
    Observe:"scheda valida", Settled:"fine", Transient:"riprova il messaggio",
    Queue:"consegna non confermata", Flush:"svuota la coda", Defer:"riprova piu tardi",
    Ack:({saved:"salvataggio confermato", duplicate:"duplicato", rejected:"rifiuto definitivo"})[to.base],
    Skip:"telefono presente, ID assente o opzione spenta", Fire:"richiedi i campi",
    GateRefusal:"richiesta rifiutata prima della rete", Miss: to.detail === "spent" ? "terzo errore" : "errore temporaneo",
    Definitive: to.detail === "empty" ? "esito definitivo senza campi" : "campi disponibili",
    Rediscover: to.detail === "flight" ? "riprova dopo attesa" : "telefono trovato nella scheda"
  })[a];
}
