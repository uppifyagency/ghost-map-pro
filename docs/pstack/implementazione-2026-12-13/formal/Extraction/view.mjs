export const title = "Recupero siti e ricerca email"
export function state(v) {
  if (v.summaries > 1) return "Riepilogo duplicato"
  if (v.displayed === "success" && v.result === "aborted") return "Successo dopo interruzione"
  if (v.displayed === "success" && v.result === "stopped") return "Successo dopo Stop"
  if (v.phase === "refused" && v.locked) return "Avvio ancora bloccato"
  if (v.phase === "refused" && v.result !== "error") return "Rifiuto scambiato per lista vuota"
  if (v.visible > v.completed) return "Progresso anticipato"
  if (v.phase === "end" && v.email && v.status === "empty") return "Email persa"
  if (v.phase === "sites") return v.intent === "stop" ? "Arresto richiesto" : v.paused ? "In pausa" : v.intent === "pause" ? "Pausa persa" : "In attesa"
  if (v.phase === "popup" && v.intent === "pause") return "Scheda aperta senza ripresa"
  if (v.phase === "end") {
    if (v.result !== "saved") return {aborted:"Recupero interrotto",empty:"Nessun candidato",missing:"Sito assente",stopped:"Arresto rispettato"}[v.result]
    return {ok:"Email trovata",empty:"Nessuna email",error:"Errore registrato"}[v.status]
  }
  return {idle:"Disponibile",starting:"Avvio",refused:"Avvio fallito",sleep:"Worker sospeso",popup:"Scheda attività",writing:"Salvataggio sito",ready:"Sito salvato",gate:"Verifica dominio",retry:"Rinvio alla coda",html:"Analisi",offscreen:"Analisi",direct:"Analisi",tab:"Verifica nella scheda",merge:"Aggiornamento dati"}[v.phase]
}
export function step(a,f,t) {
  if (a === "Commit") return {ok:"salva il contatto",error:"salva il motivo",empty:"salva ricerca vuota"}[t.status]
  return {Start:"avvia",Reject:"scrittura rifiutata",RetryStart:"riprova",Accept:"scrittura riuscita",Empty:"nessun candidato",
    Pause:"pausa",Resume:"riprendi",Stop:"ferma",Evict:"worker scaricato",Wake:"riavvio del worker",
    Drain:"arresto rispettato",Popup:"inizia la ricerca",NotFound:"nessun sito",Found:"sito disponibile",Save:"commit riuscito",
    Abort:"interruzione",Deliver:"arriva il riepilogo",StartMail:"avvia ricerca email",Circuit:"dominio in pausa",
    Fetch:"dominio disponibile",Send:"invia HTML",Fallback:"parser indisponibile",StaticMail:"email nel testo",
    NoMail:"nessuna email statica",TabMail:"email trovata",TabEmpty:"nessun risultato",End:"fine"}[a]
}
