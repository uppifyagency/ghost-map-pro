# Benchmark esterno (piattaforma Chrome MV3 e categoria lead da Google Maps)

Fonti lette il 2026-12-13: ciò che cito è **documentato** (URL), ciò che deduco è **stima**. Di Ghost Map ho letto solo README (righe 1-200), manifest e ENRICHMENT_CANDIDATES: ogni affermazione sul codice è `ipotesi`.

## Intento
Ghost Map deve trasformare una ricerca su Google Maps in un elenco di aziende con contatti utilizzabili (telefono, sito, email, indirizzo, P.IVA) ed esportarlo per CRM e campagne (README.md:59, README.md:68). "Top tier": allineata a ciò che Chrome garantisce e chiede, e alla pari con la categoria sulle funzioni utili alle lettere per provincia.

## Come funziona oggi
- `https://*/*` è host obbligatorio (manifest.json:22).
- Service worker modulo `background/sw.js` (manifest.json:25), con keepalive vincolato allo start (README.md:14).
- Parsing HTML delle email nell'offscreen (README.md:194).
- Side panel globale `ui/sidepanel.html` (manifest.json:37).
- Due content script statici, uno ISOLATED e uno MAIN a `document_start` (manifest.json:45, manifest.json:57).
- Email da home e pagine contatti, con filtri (README.md:66, README.md:83).
- Export CSV, Markdown solo email, solo URL, righe fallite (README.md:95-98); JSON citato (README.md:17).
- Griglia geografica come "workflow avanzato" (README.md:155).
- Distribuzione solo non pacchettizzata (README.md:116); README dice Chrome ≥ 116 (README.md:6), il manifest non ha `minimum_chrome_version`.

## Benchmark esterno

### Piattaforma (documentato)
- **Ciclo di vita SW**: terminato dopo 30 s di inattività, dopo 5 min su una singola richiesta, o se una `fetch()` impiega più di 30 s a rispondere. Le chiamate alle API di estensione resettano il timer (Chrome 110), così come i messaggi da un documento offscreen (109). Consiglia "avoid keeping your service worker alive indefinitely". https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle
- **Offscreen**: un solo documento aperto per estensione; l'unica API di estensione disponibile è `runtime`; solo `AUDIO_PLAYBACK` ha un limite di vita (30 s), `DOM_PARSER` no. https://developer.chrome.com/docs/extensions/reference/api/offscreen
- **Storage**: `storage.local` e `storage.session` 10 MB ciascuno. https://developer.chrome.com/docs/extensions/reference/api/storage
- **Alarms**: la reference oggi dice minimo 1 s; la pagina sul ciclo di vita dice minimo 30 s da Chrome 120. Discordanti. Nuovo flag `persistAcrossSessions` (Chrome 150), da impostare esplicitamente; controllare con `alarms.get` a ogni avvio del SW. https://developer.chrome.com/docs/extensions/reference/api/alarms
- **Side panel**: `setOptions({tabId})` per pannelli per scheda, eventi `onOpened` (141) e `onClosed` (142). https://developer.chrome.com/docs/extensions/reference/api/sidePanel
- **Permessi opzionali**: `optional_host_permissions` con `https://*/*` per host scoperti a runtime, `permissions.request()` dentro un gesto utente. https://developer.chrome.com/docs/extensions/reference/api/permissions , https://developer.chrome.com/docs/extensions/develop/concepts/declare-permissions
- **userScripts**: per script forniti dall'utente, da Chrome 138 serve il toggle "Allow User Scripts". Inutile per Ghost Map (stima). https://developer.chrome.com/docs/extensions/reference/api/userScripts
- **declarativeNetRequest**: agisce anche sulle `fetch()` del SW; nessun caso d'uso per Ghost Map (stima). https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest
- **Store, dati utente**: lo scraping è "user data" anche in locale; servono privacy policy, informativa in UI con azione esplicita, dichiarazione Limited Use, permessi "narrowest". https://developer.chrome.com/docs/webstore/program-policies/user-data-faq , https://developer.chrome.com/docs/webstore/program-policies/limited-use , https://developer.chrome.com/docs/webstore/program-policies/permissions

### Categoria (documentato)
- **gosom/google-maps-scraper** (MIT, 8,8k stelle): CLI, web UI, REST, MCP; 37 colonne; email opzionale da sito più 3 link, senza JS; CSV, JSONL, PostgreSQL; `-resume` salta i posti già scritti; griglia `-grid-bbox`. https://github.com/gosom/google-maps-scraper
- **Apify compass/crawler-google-places**: contatti e social dal sito, Impressum (P.IVA DACH), lead nominativi con verifica email; esclude catene; poligoni; aggira il tetto di 120 posti per ricerca; JSON/CSV/Excel, API, webhook, Zapier, Sheets, MCP; da 1,50 $/1000 posti; nessuna ripresa dichiarata. https://apify.com/compass/crawler-google-places
- **Outscraper**: cloud; email 1-3, social, tecnologie del sito; CSV/Excel/Parquet/JSON, Zapier, HubSpot, webhook; selezione colonne; validatore separato; 500 posti gratis, poi 3 $/1000. https://outscraper.com/google-maps-scraper/
- **G Maps Extractor**: estensione più cloud; 31 campi con email e social; CSV/Excel/JSON, API, MCP; campi export scelti; email decisori verificate; estensione 39 $/mese per 100k record. https://www.gmapsextractor.com/ , https://www.gmapsextractor.com/pricing
- Le schede Chrome Web Store di "Google Maps Scraper" e "Maps Scraper & Map data extractor" non si sono aperte (redirect a consent.google.com).

| Funzione | Chi la offre | Ghost Map |
|---|---|---|
| Email dal sito ufficiale | tutti e 4 | sì (README.md:66) |
| Profili social | Apify, Outscraper, G Maps Extractor | ipotesi sì (README.md:15) |
| Verifica deliverability email | Apify, G Maps Extractor, Outscraper (a parte) | no (README.md:83, solo filtri) |
| ID fiscale | Apify (solo DACH) | sì, P.IVA italiana (README.md:89) |
| Griglia o poligono | gosom, Apify | ipotesi: esiste, non in UI (README.md:155) |
| Ripresa dopo interruzione | gosom | ipotesi: verifica (README.md:14) |
| Scelta colonne all'export | Outscraper, G Maps Extractor | ipotesi no |
| Excel/Parquet | Apify, Outscraper, G Maps Extractor | no |
| API, webhook, Zapier, MCP | Apify, Outscraper, gosom, G Maps Extractor | no |
| Esclusione catene | Apify | ipotesi no |
| Esecuzione senza browser aperto | Apify, Outscraper, G Maps Extractor, gosom | no (scelta locale) |

## Proposte
- [M1] | Province come griglia con ripresa per cella | README.md:155 | `Per coprire una città intera con grid geografico` | https://github.com/gosom/google-maps-scraper (grid-bbox, -resume con query completate) e https://apify.com/compass/crawler-google-places (poligoni, tetto 120 per ricerca) | portare l'area search in UI con confini di provincia, salvare in IndexedDB lo stato di ogni cella (fatta, in corso, da fare) e riprendere dalle celle mancanti | provincia coperta per intero (stima) | L | medio: più ricerche su Maps, ritmo da governare | contare le celle completate dopo chiusura e riapertura del browser a metà provincia
- [M2] | Preset di export per lettere e scelta colonne | README.md:30 | `colonne CSV** (era 24): aggiunte Knowledge Graph ID` | https://outscraper.com/google-maps-scraper/ (selezione colonne) e https://www.gmapsextractor.com/pricing (custom export fields) | preset "Lettere" (ragione sociale, indirizzo, CAP, comune, provincia, P.IVA) e selezione colonne salvata, al posto delle 49 colonne fisse | CSV pronto per stampa unione (stima) | S | basso | export di una provincia e stampa unione di prova
- [R1] | Host di tutti i siti come permesso opzionale | manifest.json:22 | `"https://*/*"` | https://developer.chrome.com/docs/extensions/reference/api/permissions e https://developer.chrome.com/docs/webstore/program-policies/permissions | spostare `https://*/*` in `optional_host_permissions` e chiederlo con `permissions.request()` al click su "Extract Websites", con `permissions.contains()` prima di ogni giro | avviso d'installazione limitato a Maps | M | medio: gestire il rifiuto | installare da zero, verificare l'avviso e il prompt al primo Extract Websites
- [R2] | Pipeline email resistente alla terminazione del SW | README.md:14 | `keepalive del service worker vincolato allo start confermato` | https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle (30 s idle, 5 min, fetch 30 s, evitare keepalive indefinito) | ogni sito come unità con checkpoint persistente, `AbortController` sotto i 30 s per fetch, ripresa guidata da `chrome.alarms` invece che dal keepalive | lavori lunghi che riprendono da soli dopo un kill (stima) | M | medio | fermare il SW da chrome://serviceworker-internals durante Extract Websites e verificare che riparta dal sito successivo
- [O1] | Ciclo fetch e parse dentro l'offscreen | README.md:194 | `Service Worker non ha accesso al DOM API` | https://developer.chrome.com/docs/extensions/reference/api/offscreen (DOM_PARSER senza limite di vita) e lifecycle (messaggi offscreen resettano il timer, Chrome 109) | far eseguire fetch più parse al documento offscreen, che invia al SW solo i risultati | meno HTML in transito, SW vivo per costruzione (stima) | M | medio: un solo offscreen per estensione | misurare messaggi e byte scambiati per 100 siti prima e dopo
- [M3] | Stato di consegnabilità dell'email | README.md:83 | `regex pattern multipli con confidence score` | https://apify.com/compass/crawler-google-places (verifica ok/invalid/disposable) | colonna "stato email": ruolo, provider gratuito, dominio usa e getta (lista vendorata, vedi docs/research/ENRICHMENT_CANDIDATES.md §2.3), poi MX via DNS over HTTPS | meno rimbalzi (stima) | M | basso offline, medio per DoH (terza parte) | confronto su un campione con esiti di invio reali
- [M4] | Informativa e consenso nella UI | README.md:59 | `Ghost Map Pro trasforma una sessione di ricerca su Google Maps` | https://developer.chrome.com/docs/webstore/program-policies/user-data-faq e https://developer.chrome.com/docs/webstore/program-policies/limited-use | schermata al primo avvio con dati raccolti e uso, accettazione esplicita, privacy policy con dichiarazione Limited Use | requisito per pubblicare sullo Store anche con dati solo locali | S | basso | revisione della checklist privacy della dashboard dello Store
- [O2] | Side panel solo sulle schede Maps | manifest.json:37 | `"default_path": "ui/sidepanel.html"` | https://developer.chrome.com/docs/extensions/reference/api/sidePanel (setOptions per tabId, onOpened 141, onClosed 142) | abilitare il pannello per scheda solo su Maps e sospendere l'invio delle statistiche quando `onClosed` scatta, con controllo di disponibilità | meno messaggi a pannello chiuso (stima) | S | basso | contare i messaggi verso il pannello con pannello chiuso
- [R3] | Versione minima dichiarata nel manifest | README.md:6 | `Chrome ≥ 116 · Aggiornato 2026-07-22` | https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle (consiglia una versione minima nel manifest) | aggiungere `minimum_chrome_version` e trattare con controllo di disponibilità le API più recenti (eventi side panel, `persistAcrossSessions`) | il README e il runtime dicono la stessa cosa | S | basso | caricare su un Chrome più vecchio e leggere l'errore
- [R4] | Allarmi verificati a ogni avvio | README.md:14 | `Concorrenza & lifecycle MV3` | https://developer.chrome.com/docs/extensions/reference/api/alarms (persistAcrossSessions esplicito, alarms.get all'avvio; minimo 1 s o 30 s, pagine discordanti) | all'avvio del SW ricreare gli allarmi mancanti con `persistAcrossSessions` esplicito e periodo non sotto 30 s | nessun job orfano dopo riavvio del browser o aggiornamento (stima) | S | basso | riavviare Chrome con un job in corso e leggere `chrome.alarms.getAll()`
- [S1] | Numero colonne coerente nel README | README.md:68 | `Output: CSV pronto per CRM/HubSpot/Salesforce con 24 colonne strutturate` | https://outscraper.com/google-maps-scraper/ (elenco campi pubblico e unico) | allineare a 49 il testo (anche README.md:95) e generare l'elenco colonne dal codice di export | documentazione che non contraddice il prodotto | S | nessuno | confronto fra intestazione del CSV esportato e README

## Cosa non toccare
- Raccolta passiva dallo stato JSPB, senza schede di dettaglio (README.md:22, README.md:28): zero richieste extra a Maps.
- Content script statici in MAIN world (manifest.json:57): `userScripts` richiederebbe un toggle utente da Chrome 138 senza vantaggi.
- P.IVA con checksum (README.md:89): solo Apify ha un ID fiscale, e solo per DACH.
- Tutto in locale con IndexedDB (README.md:181): niente costi per record né trasferimenti a terzi.
- Restrizione delle web accessible resources alle origini Google (manifest.json:63).

## Domande aperte per Vlad
1. Ghost Map resterà non pacchettizzata per uso interno o andrà sul Chrome Web Store? Da qui dipendono R1 e M4.
2. Una verifica email che interroga un servizio DNS esterno (DoH) è accettabile, o la ricerca deve restare senza terze parti?
3. Le campagne servono solo come CSV per stampa unione, o serve un'integrazione (webhook, Sheets, CRM) come offrono i concorrenti?
