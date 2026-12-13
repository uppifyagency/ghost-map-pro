export const title = "Esito nel pannello e dopo la chiusura";
const outcomes = {
    no_results:"Otto lotti vuoti", completed:"Griglia terminata",
    saturated:"Area satura", aborted:"Errore", stopped:"Stop utente"
};
export function state(v) {
    if (v.reason === "run") return v.empty ? "Lotti vuoti" : v.low ? "Resa bassa" : "Ricerca attiva";
    if (v.alert === "none") return outcomes[v.reason];
    if (v.alert !== v.reason) return "Titolo errato";
    if (!v.reset) return "Riepilogo corretto";
    if (v.receipt?.lost !== v.missed || v.receipt?.why !== v.reason) return "Esito perso";
    return v.missed ? "Celle mancate segnalate" : "Motivo ancora leggibile";
}
const steps = {
    Empty:"lotto vuoto", Low:"poche novità", Productive:"nuove aziende",
    Miss:"una cella manca", EndGrid:"fine ciclo", Display:"mostra il motivo",
    Reset:"azzera i dati di lavoro", Done:"chiudi"
};
export const step = action => steps[action];
