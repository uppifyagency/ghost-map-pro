export const title = "Opportuni e configurazione effettiva";
export const state = v => ({settings:v.ui ? (v.token ? "Abilitata con token":"Abilitata senza token"):(v.token?"Disattivata con token":"Disattivata"),read:"Snapshot richiesto",check:"Righe disponibili",disabled:v.ui&&v.token?"Ignorata anche se abilitata":"Sincronizzazione disattivata",auth:"Accesso mancante",post:"Invio richiesto"})[v.phase];
const labels = {
  "Enable": "abiliti la sincronizzazione",
  "EnterToken": "salvi un token di prova",
  "SyncNow": "richiedi lo snapshot",
  "ReadBatch": "il servizio recupera le righe",
  "Check": "legge la configurazione effettiva",
  "Done": "esito restituito"
};
export const step = action => labels[action] ?? action;
