export const title = "Esito del reset nei due pannelli";
export function state(v) {
    if (v.other === "ok" && !v.cleared && !v.deleted) return "Falso successo nel secondo pannello";
    if (v.toast === "ok" && v.step !== "success") return "Falso successo nel primo pannello";
    if (v.step === "success" || v.step === "partial") {
        const label = v.step === "success" ? "Pulizia riuscita" : "Pulizia incompleta";
        return label + [" comunicata a entrambi", " comunicata a uno", " da comunicare"][v.pending.length];
    }
    if (v.toast === "error") return "Errore segnalato";
    return {
        data:"Dati presenti", cancel:"Annullato", confirm:"Seconda conferma",
        cleared:"Aziende rimosse", failed:"Svuotamento fallito", request:"Richiesta inviata",
        rejected:"Richiesta respinta", missing:"Nessuna risposta", stop:"Arresto dei job",
        clear:"Pulizia archivio", delete:"Rimozione database", local:"Pulizia preferenze",
        error:"Errore locale", reinit:"Riapertura tentata"
    }[v.step];
}
const labels = {
    Cancel:"annulli", Storage:"scegli di svuotare i dati", Clear:"confermi con DELETE ALL",
    Factory:"confermi il reset", Route:"il servizio esamina la richiesta",
    Reply:"leggi la risposta", Broadcast:"il secondo pannello riceve la notifica",
    Stop:"si ferma la coda", ClearStore:"si tenta lo svuotamento",
    DeleteDB:"si tenta la rimozione", Local:"si cancellano le preferenze",
    Finish:"si valuta il risultato", Done:"esito finale"
};
export const step = action => labels[action] ?? action;
