export const title = "Ricerca conclusa o interrotta";
export const state = v => v.reason==="run"?(v.empty?"Lotti vuoti consecutivi":v.low?"Resa bassa":"Ricerca in corso"):v.reason==="no_results"?(v.alert==="none"?"Stop dopo otto lotti vuoti":"Titolo di successo senza risultati"):({completed:"Completata",stopped:"Interrotta",aborted:"Errore",saturated:"Saturata"})[v.reason];
const labels = {
  "Empty": "lotto senza schede",
  "Low": "poche aziende nuove",
  "Productive": "sopra la soglia",
  "EndGrid": "fine ciclo",
  "Display": "leggi il riepilogo",
  "Done": "chiudi"
};
export const step = action => labels[action] ?? action;
