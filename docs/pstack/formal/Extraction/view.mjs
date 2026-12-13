export const title = "Dal sito mancante al contatto"
export function state(v) {
  if(v.phase==="sites") return v.intent==="stop" ? "Arresto richiesto" : v.paused ? "In pausa" : v.intent==="pause" ? "Pausa persa" : "Sito mancante"
  if(v.phase==="popup" && v.intent==="pause") return "Scheda aperta senza ripresa"
  if(v.phase==="end") return {pending:"Nessun sito",ok:"Email trovata",empty:"Nessuna email",error:"Errore registrato"}[v.status]
  return {sleep:"Worker sospeso",popup:"Scheda attività",ready:"Sito disponibile",gate:"Verifica dominio",
    retry:"Rinvio alla coda",html:"Pagine del sito",offscreen:"Analisi fuori schermo",direct:"Analisi diretta",
    tab:"Verifica nella scheda",merge:"Aggiornamento dati"}[v.phase]
}
export function step(a,f,t){
  if(a==="Commit") return {ok:"salva il contatto",error:"salva il motivo",empty:"salva ricerca vuota"}[t.status]
  if(a==="Drain") return "arresto rispettato"
  return {Pause:"pausa",Resume:"riprendi",Stop:"ferma",Evict:"worker scaricato",Wake:"riavvio del worker",
    Popup:"inizia la ricerca",NotFound:"nessun sito o blocco",Found:"salva il sito",
    StartMail:"avvia ricerca email",Circuit:"dominio in pausa",Fetch:"dominio disponibile",Send:"invia HTML",
    Fallback:"parser indisponibile o risposta non valida",StaticMail:"email nel testo",NoMail:"nessuna email statica",
    TabMail:"email trovata",TabEmpty:"nessun risultato",End:"fine"}[a]
}
