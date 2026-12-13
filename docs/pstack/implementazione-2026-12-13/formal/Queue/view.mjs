export const title = "Coda email e ripresa"

export function state(v) {
  const {scenario,stage,data} = v
  if (scenario === "batch") {
    if (v.credit > 1) return "Lavoro contato due volte"
    if (v.credit && !["success", "failed"].includes(v.a)) return "Risposta tardiva conteggiata"
    if (v.notices > 1) return "Riepilogo duplicato"
    if (v.notices && v.mode !== "running") return "Fine durante la pausa"
    if (v.notices) return v.producer === "closed" ? "Riepilogo" : "Fine con lavoro residuo"
    if (v.mode !== "running") return "In pausa"
    if (v.a === "timer") return "Riprova in attesa"
    if (v.credit && !v.b) return v.producer === "closed" ? "Lotto concluso" : "Ultima riga da registrare"
    return "Lavori in corso"
  }
  if (scenario === "panel") {
    if (stage === "start") return "Riapri il pannello"
    if (stage === "end" && data.visible !== "idle") return "Pannello bloccato"
    return data.visible === "idle" ? "Pannello libero" : "Pannello occupato"
  }
  if (scenario === "empty") {
    if (stage !== "end") return "Solo scarti"
    return data.visible === "no_targets" ? "Nessun sito idoneo" : "Nessun esito"
  }
  if (scenario === "retry") {
    if (stage !== "end") return "Ripeti due schede"
    if (data.queued !== data.ready) return "Scheda pronta persa"
    return data.failed ? "Seconda fallita" : "Entrambe accodate"
  }
  if (stage === "end") {
    if (data.cleared) return data.total ? "Lavoro eliminato ricomparso" : "Coda vuota"
    return data.total ? "Lavoro recuperato" : "Totale mancante"
  }
  return {start:"Lotto da salvare",pendingSave:"Salvataggio in corso",cleared:"Cancellazione",
    afterSave:"Cancellazione",noSession:"Sessione persa"}[stage]
}

export function step(a, f, t) {
  if (a === "Panel") return {reading:"leggi lo stato",finished:"arriva la fine",end:"arriva la lettura tardiva"}[t.stage]
  if (a === "Retry") return {prepared:"prepara la prima",partial:"errore sulla seconda",
    complete:"prepara la seconda",end:"accoda le schede pronte"}[t.stage]
  if (a === "Storage") return {pendingSave:"salva",cleared:"cancella",afterSave:"scrittura tardiva",
    noSession:"riavvia",end:"ricostruisci il totale"}[t.stage]
  if (a === "EmptyBatch") return t.stage === "end" ? "registra lo scarto" : "escludi il sito"
  return {LoopExit:"uscita",Expire:"tempo scaduto",LateResult:"risposta tardiva",End:"fine",ProbeEnd:"fine",
    Dispatch:"avvio",Pause:"Stop",Resume:"Resume",OtherDone:"termina un altro lavoro",Fail:"errore",
    Succeed:"risposta valida",Arm:"arma il timer",Requeue:"scade il timer",Admit:"accoda",
    CommitTail:"conferma scrittura",Finish:"pubblica"}[a]
}
