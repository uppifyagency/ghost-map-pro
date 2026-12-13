export const title = "Prenotazione e rilascio della ricerca";
const labels = {
  idle:"Disponibile", reserved:"Centro richiesto", busy:"Secondo avvio respinto",
  two:"Due richieste ammesse", invalid:"Avvio fallito", sweep:"Pulizia dopo Stop", blocked:"Avvio bloccato durante la pulizia", cancelled:"Stop confermato",
  new:"Nuovo centro richiesto", newActive:"Nuovo ciclo attivo", late:"Seconda risposta in arrivo",
  collision:"Due cicli attivi", closing:"Chiusura in corso", busyClosing:"Chiusura protetta",
  restore:"Ripristino"
};
export function state(v) {
  if (v.phase === "done") return v.complete ? "Copertura confermata" : "Copertura incompleta";
  if (labels[v.phase]) return labels[v.phase];
  if (v.stop) return "Arresto richiesto";
  return v.paused ? "Pausa richiesta" : "Ricerca attiva";
}
export function step(a, from, to) {
  if (a === "Move") a = ({
    "idle:reserved":"Start", "idle:invalid":"Invalid", "reserved:invalid":"NoCity",
    "invalid:idle":"Retry", "cancelled:idle":"Discard", "cancelled:new":"Restart",
    "new:reserved":"Stale", "reserved:busy":"Overlap", "reserved:two":"Overlap",
    "reserved:sweep":"Cancel", "busy:sweep":"Cancel",
    "sweep:cancelled":"CancelAck", "sweep:blocked":"BusySweep", "blocked:cancelled":"FinishSweep", "gate:batch":"Begin",
    "batch:drain":"Snapshot", "batch:closing":"StopEarly", "closing:busyClosing":"BusyClosing"
  })[from.phase+":"+to.phase];
  return ({
    Start:"avvia", Invalid:"parametri non validi", NoCity:"centro assente",
    CancelAck:"libera la ricerca", BusySweep:"avvio respinto", FinishSweep:"libera la ricerca",
    RejectWhileOwned:"avvio respinto", StopRestore:"ferma il ripristino",
    Retry:"riprova", Overlap:"avvia da un altro contesto", Cancel:"stop",
    Discard:"ignora il centro annullato", Restart:"avvia una nuova ricerca",
    Stale:"ignora la vecchia risposta", Ready:"centro trovato", Miss:"una cella manca",
    LateReady:to.phase==="collision"?"parte il secondo ciclo":"ignora il vecchio centro",
    Pause:to.paused?"pausa":"riprendi", Stop:"stop", Begin:"apri le schede",
    Snapshot:"chiudi il lotto", StopEarly:"chiudi il lotto", Cut:"soglia raggiunta",
    Clean:"conta il lotto", End:from.stop?"chiudi il lotto":"fine griglia",
    Evict:"riavvio del worker", Recover:"ripristina la posizione",
    BusyClosing:"nuovo avvio respinto", Finalize:"pubblica e rilascia", Terminal:"fine"
  })[a];
}
