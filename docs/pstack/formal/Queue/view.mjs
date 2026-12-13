export const title = "Coda email - arresto e ultimo tentativo"
export function state(v) {
  if(v.early) return "Completamento prematuro"
  if(v.a === "timer") return "Attesa del nuovo tentativo"
  if(v.a === "persist") return "Salvataggio del tentativo"
  if(v.a === "success") return "Lavoro riuscito"
  if(v.a === "failed") return "Tentativi esauriti"
  if(v.a === "pending" || v.a === "retry") return v.mode === "running" ? "Da avviare" : "In pausa"
  if(v.mode !== "running") return "In corso dopo Stop"
  return "In corso"
}
export function step(a,f,t){
  if(t.early && !f.early) return "ultimo lavoro rilasciato con un tentativo in attesa"
  return {
    Dispatch:"avvio del lavoro", Pause:"premi Stop", LoopExit:"il ciclo si arresta",
    Resume:"riprendi", OtherDone:"finisce un altro lavoro", Fail:"errore",
    Expire:"tempo esaurito", LateResult:"risposta tardiva ignorata",
    Arm:"il timer è pronto", Requeue:"scade il timer", Succeed:"risposta valida", End:"fine"
  }[a]
}
