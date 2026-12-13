export const title = "Worker MV3 e allarme condiviso";
export const state = v => ({Servizio:v.ready?"Pronto":"Avvio o sospensione",Area:v.area?"Ricerca attiva":"Area ferma",Email:({idle:"Coda vuota",active:"In corso",backoff:"Attesa retry",circuit:"Circuito aperto",paused:"In pausa"})[v.mail],Timer:v.alarm?"Armato":"Spento"});
const labels = {
  "Boot": "inizializzazione riuscita",
  "Evict": "Chrome sospende il worker",
  "StartArea": "avvii la ricerca",
  "StartMail": "avvii o riprendi",
  "Wait": "il servizio attende",
  "Retry": "il servizio riprova",
  "EndArea": "termina la ricerca",
  "EndMail": "fermi o completi la coda",
  "Tick": "si spegne il timer inattivo"
};
export const step = action => labels[action] ?? action;
