export const title = "Persistenza e dettagli in anticipo";
export const state = v => ({Base:({new:"Scheda in ingresso",saved:"Salvata",quota:"Spazio esaurito",transient:"Scrittura fallita",queued:"Recuperabile",dropped:"Accodamento fallito",recovered:"Recuperata",expired:"Scrittura scaduta"})[v.base],Dettaglio:({new:"In viaggio",early:"In attesa",ready:"Base presente",expired:"Dettaglio scaduto",written:"Arricchita"})[v.detail]});
const labels = {
  "Save": "provi il salvataggio",
  "QueueWrite": "tenti di accodare",
  "Recover": "riesamini la scrittura",
  "Read": "arriva il dettaglio",
  "Take": "ritrovi la scheda",
  "Expire": "scade il dettaglio",
  "Merge": "tenti la fusione",
  "Done": "esito finale"
};
export const step = action => labels[action] ?? action;
