export const title = "Copertura, ripresa e conferma delle fasi";
export function state(v) {
    if (v.phase === "csv" && v.code === 0 && v.evidence !== "clear") return "CSV completo senza conferma";
    if (v.waiting && v.phase !== "cooldown") return "Ripresa automatica interrotta";
    if (v.done.some(unit => !v.covered.includes(unit))) {
        return v.phase === "csv" && v.code === 0 ? "CSV completo con lacune" : "Unità saltata senza copertura";
    }
    return {
        plan:"Piano", preview:"Sola anteprima", work:"Raccolta", restart:"Ricalcolo delle unità mancanti",
        record:v.evidence==="missed"?"Cella mancante":"Esito ricevuto",
        sites:"Recupero siti", poll:"Attesa conferma siti", email:"Estrazione email",
        cooldown:"Ripresa automatica in attesa",
        export:v.evidence==="paused"?"Pausa utente":v.evidence==="clear"?"Fasi confermate":"Fase incompleta",
        csv:v.code===0?"CSV completo":"CSV parziale", error:"Scrittura fallita",
        ranked:["A","B"].includes(v.tier)?"Fascia A o B":"Altra fascia",
        letter:"In lista", skip:"Esclusa"
    }[v.phase];
}
export function step(action, from, to) {
    if (action === "Move") return ({
        preview:"solo anteprima", work:from.phase === "restart" ? "usa il checkpoint" : "inizia", sites:"richiedi i siti",
        poll:"canale scaduto", cooldown:"pausa automatica",
        email:from.phase==="cooldown"?"circuito richiuso":"siti confermati"
    })[to.phase];
    if (action === "Finish") return ({
        refused:"avvio respinto", paused:"stop manuale", timeout:"tempo esaurito", stale:"esito precedente",
        unknown:"esito mancante", aborted:"interruzione", pending:"lavori pendenti",
        backoff:"tentativo in attesa", clear:"nessun residuo"
    })[to.evidence] ?? "fine fase";
    return ({
        DryRun:"solo anteprima", Run:"inizia", Receive:"leggi copertura", Unit:"aggiorna il checkpoint",
        Sites:"richiedi i siti", LostReply:"canale scaduto", ConfirmSites:"siti confermati",
        Cooling:"pausa automatica", AutomaticResume:"circuito richiuso",
        Reject:"avvio respinto", Manual:"stop manuale", BadReply:"conferma assente o non valida",
        Deadline:"tempo esaurito", Remainder:"lavori residui", Confirmed:"nessun residuo",
        Export:"scrivi CSV", Again:"riprova solo il lavoro incompleto", Redo:"usa il checkpoint", Rank:"valuta una riga",
        Mail:"applica i criteri postali", End:"fine"
    })[action];
}
