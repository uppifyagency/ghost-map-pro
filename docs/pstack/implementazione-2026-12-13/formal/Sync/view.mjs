export const title = "Sincronizzazione manuale e revoca";
export function state(v) {
    if (v.requests && !v.ui) return "Invio dopo revoca";
    if (v.requests && !v.token) return "Invio senza token";
    if (v.requests && v.sent !== "A") return "Destinazione inattesa";
    if (v.phase === "disabled" && v.ui && v.token) return "Opzione ignorata";
    if (v.phase === "settings") {
        if (v.panel && !v.ui) return "Consenso revocato";
        if (!v.ui) return "Sincronizzazione spenta";
        return v.token ? "Abilitata con token" : "Abilitata senza token";
    }
    if (v.phase === "read" || v.phase === "check") {
        if (!v.ui) return "Richiesta senza consenso";
        if (!v.token) return "Richiesta senza token";
        if (v.destination !== "A") return "Destinazione cambiata";
        return "Richiesta autorizzata";
    }
    return {
        disabled:"Nessun invio", auth:"Accesso mancante", confirm:"Richiesta nuova conferma",
        post:"Richiesta inviata", accepted:"Consegna confermata", error:"Consegna non confermata"
    }[v.phase];
}
const labels = {
    Enable:"abiliti la sincronizzazione", EnterToken:"salvi il token", Revoke:"revochi in un altro pannello",
    ForgetToken:"rimuovi il token", ChangeEndpoint:"cambi destinazione",
    SyncNow:"premi Sync", ReadBatch:"si prepara lo snapshot",
    Check:"il worker rilegge le preferenze", Respond:"arriva l'esito", Done:"fine"
};
export const step = action => labels[action] ?? action;
