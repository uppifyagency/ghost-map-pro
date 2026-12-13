export const title = "Dalla scoperta al file";
export const state = v => ({Fase:["","Discover","Extract","Export"][v.screen],Azienda:({none:"Archivio vuoto",base:"Solo scheda",site:"Sito disponibile",mail:"Email trovata",empty:"Nessuna email trovata"})[v.row],Esito:({none:"Nessun file",csv:"Riga CSV",discard:"Riga fuori raggio",md:"Elenco email",noMail:"Nessuna email da esportare"})[v.file]});
const labels = {
  "Maps": "arriva una scheda da Maps",
  "Import": "confermi il file di siti",
  "Website": "recuperi il sito mancante",
  "Open": "cambi fase",
  "Scrape": "termina un tentativo",
  "Retry": "richiedi un altro tentativo",
  "Csv": "esporti in CSV",
  "Markdown": "richiedi gli indirizzi"
};
export const step = action => labels[action] ?? action;
