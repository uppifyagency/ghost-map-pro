export const title = "Campagna regionale e lista postale";
export const state = v => ({plan:"Piano",preview:"Sola anteprima",work:v.todo.length===0?"Passaggio finale":"Raccolta",csv:v.failed.length?"CSV con lacune":"CSV completo per le unità",error:"Export fallito",ranked:["A","B"].includes(v.tier)?"Fascia A o B":"Altra fascia",letter:"In lista",skip:"Esclusa"})[v.phase];
const labels = {
  "DryRun": "chiedi solo il piano",
  "Run": "avvii la campagna",
  "Unit": "registri l’esito di una unità",
  "Export": "termina il passaggio finale",
  "Again": "rilanci con il profilo salvato",
  "Rank": "valuti una riga",
  "Mail": "applichi i criteri postali",
  "End": "esito finale"
};
export const step = action => labels[action] ?? action;
