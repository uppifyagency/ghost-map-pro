export const title = "Ricerca per area - avvio, lotti e recupero";
const labels = {
  idle:"Configurazione", geo:"Ricerca del centro", two:"Due richieste in attesa",
  invalid:"Avvio respinto", late:"Primo ciclo partito, seconda richiesta pendente",
  collision:"Due cicli sulla stessa griglia", closing:"Chiusura e riepilogo",
  done:"Ricerca terminata", restore:"Ripristino della sessione"
};
export function state(v) {
  if (labels[v.phase]) return labels[v.phase];
  if (v.stop) return "Arresto richiesto";
  if (v.phase === "gate") return v.paused ? "Pausa tra lotti" : "Ricerca attiva";
  return v.paused ? "Pausa richiesta durante il lotto" : "Ricerca attiva";
}
export function step(a, from, to) {
  if (a === "Move") a = ({ "idle:geo":"Start", "idle:invalid":"Invalid", "geo:invalid":"NoCity", "geo:two":"Overlap", "gate:batch":"Begin", "batch:drain":"Snapshot", "batch:closing":"StopEarly" })[from.phase+":"+to.phase];
  return ({
    Start:"avvia", Invalid:"parametri non validi", NoCity:"centro assente",
    Overlap:"avvia da un altro contesto", FirstReady:"centro trovato", LateReady:"arriva anche il secondo centro",
    Pause: to.paused ? "pausa" : "riprendi", Stop:"stop", Begin:"apri le schede",
    Snapshot:"inizia la chiusura del lotto", StopEarly:"chiudi il lotto",
    Cut:"soglia di arresto raggiunta", Clean:"chiudi le schede e conta il lotto",
    End: from.stop ? "chiudi il lotto" : "fine griglia", Evict:"riavvio del worker",
    Recover:"ripristina il cursore", Finalize:"pubblica esito e termina", Terminal:"fine"
  })[a];
}
