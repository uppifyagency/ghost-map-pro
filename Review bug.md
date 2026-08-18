Review completo pipeline dati → CSV — mappatura verificata, testata, con review avversariale
TLDR
L'exporter CSV è fedele al DB (probe eseguibili sui moduli reali: 43/43 ✅, allineamento 53/53 colonne perfetto). Le colonne vuote hanno tre famiglie di cause, tutte a monte o by-design:

Vuoto strutturale: ~30 colonne dipendono da sorgenti che spesso non girano (catalogo JSPB assente per ~25% delle card; detail-panel solo se apri la scheda; email-scraper solo se lanciato). Un record "feed-only" popola 9 colonne su 53 — misurato con probe.
4 bug dati reali trovati e confermati (2 non tracciati prima): rating troncato all'intero, reviews col numero sbagliato, social azzerati retroattivamente ad ogni re-scrape, race full-put che regredisce i campi enrichment.
Scelte deliberate che svuotano/scartano a export-time: rollback DEBT-CSV-1 (Opening Hours/Reviews non usano hoursRaw/reviewCount), filtro email blacklist applicato in export, righe out-of-radius scartate in silenzio (il count mostrato è pre-filtro).
Suite esistente 104/104 ✅ (quindi tutto ciò che segue è comportamento codificato, non regressione). Probe riproducibile: node <scratchpad>/probe-csv-pipeline.mjs.

1. La mappa del flusso (4 stadi, 3 confini)

[STADIO 1 — ACQUISIZIONE, content-script]
  feed card DOM (SelectorEngine.extractAll)  ─┐
  catalogo JSPB (maps-state-watcher, MAIN)   ─┼→ observer.extractBusinessData → business_found
  detail-fetcher rete (/preview/place, MAIN) ─┐
  detail-panel DOM (R-DETAIL)                ─┼→ business_enrichment {googleMapsUrl, fields}
                 │ CONFINE 1: whitelist forwarder observer (chiuso 2026-06-11, DEBT-CSV-1)
[STADIO 2 — PERSISTENZA, background]
  business_found      → fillHolesMerge (sanitize.js:102)   ✅ merge-safe
  business_enrichment → _doEnrichmentMerge (index.js:1592) ✅ merge-safe
  email-scraper / website-extractor / retry / DLQ → updateBusiness = FULL PUT ⚠ (db.js:1344 → store.put db.js:576)
                 │ CONFINE 2: il merge (o il full-put che lo bypassa)
[STADIO 3 — DB]  IndexedDB store 'businesses', keyPath googleMapsUrl — getBusinesses() legge TUTTO, zero filtri ✅
                 │ CONFINE 3: lista colonne + filtri di generateCSV
[STADIO 4 — EXPORT] UI → {action:'export_data'} → data-exporter.generateCSV (53 col) → Blob+BOM ✅
Verificato dall'agente UI-path: l'unico CSV raggiungibile dalla UI è data-exporter.js. lib/ExportAPI.js exportAsCSV (13 colonne, filtro email col vecchio bug substring, niente wrapper Excel su Phone/P.IVA) non è collegato a nessun bottone — è una trappola latente solo per consumer programmatici con API key. Il failed-modal ha un terzo CSV a 6 colonne costruito client-side, senza guard formula-injection.

2. Mappatura colonna per colonna (53 colonne)
Blocco A — core da feed (sempre popolabili al primo scrape) — le uniche 9 colonne piene su un record feed-only (probe P2):

Colonna	Campo	Scritto da	Vuota quando
Title	title	DOM card → fallback JSPB → 'Unknown' (observer.js:1143)	mai (fallback)
Category	category	DOM → JSPB [13][0] → 'Uncategorized' (:1154)	mai (fallback)
Phone	phone	DOM → mappa CID JSPB → regex fallback (:1152,1216)	nessuna sorgente; isValidPhone fallisce → null
Website	website	DOM → JSPB [7][0] (:1146)	attività senza sito
Rating / Reviews	rating/reviews	DOM → JSPB [4][7]/[4][8] (:1144-1145)	vedi BUG-1/BUG-2; inoltre 0 → '' (falsy, probe P6)
Address	address	DOM → JSPB [39] (:1153)	entrambe assenti
Scrape Status	emailScraped+email	derivata in export (data-exporter.js:356)	mai — ma può mentire (vedi BUG-7/BUG-8)
Google Maps URL	googleMapsUrl	keyPath	mai
Blocco B — solo email-scraper (vuote finché non lanci lo scraping email su quel record): Email, Partita IVA, Codice Fiscale, Facebook/Instagram/Twitter/LinkedIn, Scraped At. Scritte esclusivamente da buildBusinessUpdates (businessUpdates.js:29) su dati di offscreen/parser.js/TabScraperFallback. Nota: Scraped At non è "quando è stato scrapato da Maps" — è "quando è girato l'email-scraper"; per i record mai passati di lì è sempre vuota (il timestamp di scoperta, timestamp, non è esportato).

Blocco C — solo catalogo JSPB (vuote se la card non era nel feed JSPB — card sponsorizzate, top-2 da cache, watcher non installato): Knowledge Graph ID, Latitude, Longitude, Postcode, Comune, Province, Address (Formatted), Country Code, Timezone, Admin Regions, Category Names, Category Codes, Search Result Type, Price Range, Price Histogram, Open Status (Short/Full), Hours Weekly, Reservation URL/Domain, Primary Photo URL, Owner Name/ID/Photo, Review Snippet, Service Options, Website Domain — 27 colonne da un singolo bridge MAIN-world (observer.js:1162-1191). Se findJspbPayload fallisce, il blocco intero è sistematicamente vuoto, senza telemetria in export.

Blocco D — solo detail-panel DOM (R-DETAIL) (vuote se nessuno apre la scheda del posto): Place ID¹, Description, Claim Status, Last Updated By Owner, Review Distribution, Review Themes (SelectorEngine.js:573-758 → business_enrichment). ¹Place ID arriva anche dal JSPB [78].

Blocco E — export-time: Opening Hours (solo regex DOM sulla card, observer.js:1228-1255 — il hoursRaw del detail-fetcher resta DB/JSON-only per il rollback DEBT-CSV-1), Distance From Center (km) + Out Of Radius (solo record da area-search con coordinate).

3. Punti di perdita — verificati con probe + review avversariale
Ogni finding è passato da un agente avversariale indipendente (verdetti con file:linea; F8 parzialmente refutato — corretto sotto).

BUG-1 — Rating troncato all'intero (root cause di RATING-LOCALE-1, finora aperto senza causa). Le strategie rating SelectorEngine.js:137-139 (aria-label "stars"/"stelle", content su span[aria-hidden]) non hanno validator e vincono per ordine su quelle validate (141-142): su Maps italiano catturano "4,7" grezza → observer.js:1144 parseFloat("4,7") = 4. Il numero storato è un intero: il danno avviene all'acquisizione, non nel CSV.

BUG-2 — Reviews col numero sbagliato. Tre meccanismi, tutti dimostrati in probe: (a) strategy greedy 147 \(?(\d+)\)? sull'intero testo card → cattura il primo numero: "88TRE Pub" → 88, "Art Café 4,6 (163)" → 4 (spiega il pattern rating==reviews del run Verona a livello card, oltre a DF-PARSE-1 nel detail-fetcher); (b) pattern aria-label 145-146: "1.234 recensioni" → cattura 234 (separatore migliaia); (c) DF-PARSE-1 (anchor first-match su body interi — già tracciato, probe P10 dimostra il meccanismo).

BUG-3 — Social azzerati retroattivamente (nuovo, non tracciato). extractSocialLinks ritorna sempre un oggetto a 6 chiavi con null (parser.js:444-481) → il guard Object.keys(socialLinks).length > 0 di businessUpdates.js:46 è sempre vero → ogni re-scrape riuscito su un sito senza social scrive social = {facebook: null, …} e il full-put cancella i social dei run precedenti. È la stessa classe di bug che PIVA-01 aveva chiuso per P.IVA/C.F. — il commento lo promette, il codice non lo mantiene per social. Anche il merge intra-job email-scraper-v2.js:1952-1954 spreada chiavi null sopra valori trovati.

BUG-4 — Race full-put con snapshot stale (probe P8). email-scraper-v2 legge lo snapshot a inizio job (index.js:210) e a fine job fa updateBusiness({...snapshot, ...updates}) = full-put (email-scraper-v2.js:2010-2011, db.js:1344). Il detail-fetch è ON di default (config.js:371-377): se un enrichment atterra durante il job (secondi/minuti, worker concorrenti, nessun lock), placeId/description/coordinate/hoursRaw/reviewCount/claimStatus/reviewThemes regrediscono allo snapshot. Stesso pattern in website-extractor:273, retry_failed (index.js:928), back-fill URL invalidi (index.js:1867) e replay DLQ (rimette in DB lo snapshot congelato al fallimento, fino a 14 giorni prima, senza re-merge).

BUG-5 — Email: status che mente + filtro a export-time (probe P4). La cella Email è filtrata da cleanEmailsForCsv, lo status usa il raw: email in DB tutta blacklistata ⇒ Scrape Status = success con Email vuota. Gap blacklist: office@yourcompany.com passa (yourcompany.com non è in lista; leggimenu/bookta/superagenda idem — già annotati come candidati in FINDINGS).

BUG-6 — Righe scartate in silenzio + count bugiardo. DISCARD_OUT_OF_RADIUS=true scarta righe intere (data-exporter.js:345-347) ma il toast mostra count pre-filtro (data-exporter.js:39 → sidepanel.js:1114): "Exported 56 records" può corrispondere a meno righe nel file.

BUG-7 — skipped_invalid_url = vuoto permanente mascherato. index.js:1867-1871 marca emailScraped: true senza scrapedAt: il record esce per sempre dal giro scraping/retry, con Email/Social/P.IVA/Scraped At strutturalmente vuoti ma status non-pending.

BUG-8 — P.IVA annullata all'ingest, senza traccia in export. Checksum invalido ⇒ partitaIva = null, il grezzo va su partitaIvaRaw (sanitize.js:244-254) che non è tra le 53 colonne: un falso negativo del validatore svuota la colonna invisibilmente.

Rischio residuo (F8, parzialmente refutato): Rating/Reviews entrano nella riga senza escapeCsv; un rating stringa "4,4" produce column shift (dimostrato: 54 celle, Reviews finisce in Address). Nessun percorso attuale stora stringhe — ma _doEnrichmentMerge type-guarda reviewCount e non rating (accetta != null, index.js:1629-1631) su un bridge postMessage dichiarato page-forgeable, e i record legacy pre-v9 in DB non sono migrati.

4. Cosa è risultato SANO (ipotesi refutate)
getBusinesses() legge l'intero store senza filtri/limiti — nessuna perdita in lettura.
formatPhoneForCsv/formatPartitaIvaForCsv non svuotano mai un valore storato non-vuoto (probe P5) — cella Phone vuota ⇔ DB vuoto.
fillHolesMerge non sovrascrive mai un campo popolato (probe P9); il fix EXP-02 suffix-match funziona (negoziowix.com sopravvive).
Escaping RFC, BOM UTF-8, wrapper Excel ="…" su Phone/P.IVA: corretti sul percorso UI.
Righe senza coordinate non vengono mai scartate dal filtro radius (probe P7).
5. Priorità di fix consigliate
BUG-3 social clobber (perdita retroattiva di dati già acquisiti — la più grave): filtrare le chiavi null prima del guard in buildBusinessUpdates, o normalizzare extractSocialLinks a oggetto sparso.
BUG-1+2 rating/reviews (chiude RATING-LOCALE-1 e metà DF-PARSE-1): aggiungere validate:'rating'/'integer' alle strategie 137-139/147 e sistemare i pattern migliaia (145-146).
BUG-4 race: sostituire i full-put dei 4 scrittori con re-read+merge (o passare per fillHolesMerge-style patch); re-merge nel drain DLQ.
BUG-6: count post-filtro + riga di log/toast "N scartate out-of-radius".
Minori: type-guard su f.rating (simmetria con reviewCount), colonna o fallback per partitaIvaRaw, blacklist estesa, scrapedAt anche per skipped.