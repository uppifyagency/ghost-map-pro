export const title = "Consultazione e integrazioni MV3";
export const state = v => ({request:"Richiesta interna",ready:"Servizio pronto",unavailable:"Avvio in corso",rejected:"Messaggio respinto",registered:"Iscrizione registrata",removed:"Iscrizione rimossa",listed:"Iscrizioni lette",error:"Operazione fallita",response:"Risposta dati",query:"Consultazione ammessa",denied:"Consultazione negata",filtered:"Record selezionati",paged:"Pagina pronta",file:"Esportazione prodotta"})[v.phase];
const labels = {
  "Accept": "verifichi disponibilità e origine",
  "Route": "il servizio instrada la richiesta",
  "Read": "filtri e ordini i record",
  "One": "leggi il dato",
  "Page": "applichi offset e limite",
  "Output": "ricevi il risultato",
  "Done": "fine"
};
export const step = action => labels[action] ?? action;
