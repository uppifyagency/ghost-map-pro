export const title = "Inserimenti e risposte tardive";
export function state(v) {
  if (v.scenario === "delivery") {
    if (v.rich && !v.row) return "Dettaglio senza scheda";
    if (v.rich) return "Scheda arricchita";
    if (v.row) return "Scheda salvata";
    if (v.lost) return "Recupero fallito";
    if (v.base === "quota") return "Spazio esaurito";
    return "Prima del salvataggio";
  }
  if (v.stage === "written" && !v.keys.includes("A")) return "Scrittura sulla superstite";
  if (v.stage === "done") return v.keys.length === 1 ? "Una sede" : "Due sedi";
  return {
    start: v.keys.length ? "Due chiavi storiche" : "Archivio vuoto",
    race: v.pending.length === 1 ? "Prima scoperta salvata" : "Due scoperte in attesa",
    lookup: "Risposta per A in attesa", changed: "Sito aggiornato",
    removed: "Rimane B", matched: "Nuovo nome associato a B",
    conflict: "Più chiavi possibili", written: "Risultato salvato", ignored: "Risultato scartato"
  }[v.stage];
}
export const step = (action, from, to) => ({
  Deliver: "salvataggio o recupero", Begin: "inizi il lavoro", Discover: "salvi una scoperta",
  Remove: "elimini A", Change: "cambi sito", ThirdSlug: "arriva un altro nome",
  Reply: "arriva la risposta", End: "fine"
})[action] ?? action;
