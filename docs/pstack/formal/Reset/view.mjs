export const title = "Svuotamento e ripristino";
export const state = v => ({request:"Richiesta inviata",rejected:"Richiesta respinta",falseSuccess:"Successo annunciato con dati presenti",data:"Dati presenti",cancel:"Annullato",confirm:"Seconda conferma",cleared:"Aziende rimosse",failed:"Svuotamento fallito",stop:"Arresto dei job",clear:"Pulizia archivio",delete:"Rimozione database",local:"Pulizia preferenze",reinit:"Riapertura tentata",error:"Errore locale",success:"Reset riuscito",partial:"Pulizia non confermata"})[v.step];
const labels = {
  "Cancel": "annulli",
  "Storage": "scegli di svuotare i dati",
  "Clear": "confermi con DELETE ALL",
  "Route": "il servizio verifica il contesto",
  "Toast": "il pannello mostra la conferma",
  "Factory": "confermi il reset",
  "Stop": "si ferma la coda",
  "ClearStore": "si tenta lo svuotamento",
  "DeleteDB": "si tenta la rimozione",
  "Local": "si cancellano le preferenze",
  "Finish": "si valuta il risultato",
  "Done": "esito finale"
};
export const step = action => labels[action] ?? action;
