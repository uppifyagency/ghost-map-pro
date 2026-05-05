# Maps `APP_INITIALIZATION_STATE` Field Catalog

Audit reverse-engineered on live Google Maps IT (search "pizzerie milano",
"pub milano", "uffici comunali milano") on **2026-05-05**. Every field is
extracted **without opening any detail tab** — the data is already
embedded in the search-page JS state.

## Ingestion path

1. `window.APP_INITIALIZATION_STATE` (typed Array, ~600KB–1MB)
2. Find largest XSSI-prefixed payload (`)]}'\n…`, ~890KB for IT pizzeria)
3. Strip the prefix, `JSON.parse` the rest
4. Walk the tree; each business entry has shape `[_, inner]` where
   `inner` is an Array with these fixed numeric indices:

## Per-business field index

`inner[N]` paths:

| Path | Field | Type | Example |
|---|---|---|---|
| `[10]` | **cid** | string | `0x4786c19359126e15:0x2797dfe4c7ad7f12` |
| `[11]` | **title** | string | `Mani in Pasta` |
| `[78]` | **placeId** (Places API) | string | `ChIJFW4SWZPBhkcREn-tx-Tflyc` |
| `[89]` | **knowledgeGraphId** | string | `/g/11t6ttgf2k` |
| `[227][0]` | **allIdentifiers** | array | `[cid, _, _, kgId, placeId, ownerId1, ownerId2]` |
| `[2][0]` | addressLine1 | string | `Via Giovanni da Procida, 1` |
| `[2][1]` | addressLine2 | string | `20149 Milano MI` |
| `[18]` | addressFull | string | `Mani in Pasta, Via Giovanni…` |
| `[39]` | addressFormatted | string | `Via Giovanni da Procida, 1, 20149 Milano MI` |
| `[82][1]` | street | string | `Via Giovanni da Procida, 1` |
| `[166]` | city | string | `Milano MI` |
| `[183][1][4]` | postcode | string | `20149` |
| `[183][1][5]` | province | string | `Città metropolitana di Milano` |
| `[243]` | countryCode | string | `IT` |
| `[110]` | languageCode | string | `it` |
| `[30]` | timezone | string | `Europe/Rome` |
| `[245][0][*][2][0][0]` | adminRegions | string[] | `[Eurasia, Italia, Lombardia, …]` |
| `[9][2]` | latitude | number | `45.4790387` |
| `[9][3]` | longitude | number | `9.1628567` |
| `[178][0][3]` | **phone.digits** | string | `3342887151` |
| `[178][0][1][i].[1]==2` | **phone.e164** | string | `+39 334 288 7151` |
| `[178][0][0]` | phone.display | string | `334 288 7151` |
| `[178][0][5][0]` | phone.tel | string | `tel:3342887151` |
| `[7][0]` | **website** | string | `https://www.maniinpastagroup.com/` |
| `[7][1]` | websiteDomain | string | `maniinpastagroup.com` |
| `[46][0][0]` | reservationUrl | string | `https://maninpasta.guestplan.io/` |
| `[46][0][1]` | reservationDomain | string | `guestplan.io` |
| `[13]` | categoryNames | string[] | `[Pizzeria, Ristorante italiano, …]` |
| `[13][0]` | primaryCategory | string | `Pizzeria` |
| `[76]` | categoryCodes | array | `[[pizza_restaurant, Pizza, 2], …]` |
| `[88][1]` | searchResultType | string | `SearchResult.TYPE_PIZZA_RESTAURANT` |
| `[4][7]` | **ratingDecimal** | number | `4.8` |
| `[4][8]` | **reviewsCount** | number | `3898` |
| `[4][3][1]` | reviewsText | string | `3.898 recensioni` |
| `[4][3][0]` | reviewsUrl | string | `https://search.google.com/local/reviews?placeid=…` |
| `[4][2]` | priceRangeText | string | `20-30 €` |
| `[4][9][0]` | **priceHistogram** | array | `[{bucket, longLabel, reviewCount, ratio, isPrimary}, …]` |
| `[142][1][0][1][0][0]` | reviewSnippet | string | `"Simpatici e alla mano…"` |
| `[203][1][8][0]` | **openStatusShort** | string | `Aperto` / `Chiuso` |
| `[203][1][4][0]` | openStatusFull | string | `Aperto · Chiude alle ore 23` |
| `[203][0]` | hoursWeekly | array | per-day `{dayName, dayIdx, date, periods}` |
| `[118]` | diningPeriods | array | `[[Pranzo,…], [Cena,…]]` |
| `[37][0][0][6][0]` | primaryPhotoUrl | string | `https://lh3.googleusercontent.com/gps-cs-s/…` |
| `[157]` | ownerPhotoUrl | string | `https://lh3.googleusercontent.com/-…/photo.jpg` |
| `[57][1]` | ownerName | string | `Mani in Pasta (Proprietario)` |
| `[57][2]` | ownerId | string | `114910747184612631499` |
| `[100][1]` | **serviceOptions** | array | flat → `[{category, name, present}]` (~50 flags) |

## Service option categories (from `[100][1]`)

Each is `[code, displayName, options[]]`. Live IT examples:

- `Servizio` (4 opts): `Tavoli all'aperto`, `Consegna a domicilio`, `Asporto`, `Consumazione sul posto`
- `In evidenza` (2): `Ottimi dessert`, `Ottimo caffè`
- `Consigliato per` (3): `Pranzo`, `Cena`, `Mangiare da soli`
- `Accessibilità` (5): `Bagno/Tavoli/Ingresso/Parcheggio accessibile in sedia a rotelle`, `Hearing loop`
- `Proposte` (12): `Alcolici`, `Birra`, `Caffè`, `Cibo sano`, `Cocktail`, `Offre piatti vegani`, `Pasto veloce`, `Piatti biologici`, `Piatti vegetariani`, `Superalcolici`, `Vino`, `Assaggi`
- `Ristorazione` (5): `Pranzo`, `Cena`, `Dessert`, `Posti a sedere`
- `Servizi` (1): typically `Wi-Fi`
- `Ambiente` (4): `Casual`, `Romantico`, `Trendy`, `Vivace`
- `Frequentazione` (3): `Famiglie`, `Gruppi`, `Turisti`
- `Pianificazione` (3): `Indicato per pranzo veloce`, `Prenotazioni accettate`, …
- `Pagamenti` (4): `Carte di credito`, `NFC`, `Mobile`, …
- `Bambini` (1): `Adatto ai bambini`
- `Parcheggio` (3): `Strada gratuito`, `Parcheggio in zona`, …

Total typically ~50 distinct boolean flags per restaurant.

## Price histogram structure

Each bucket: `[[code, label, longLabel], [reviewCount, ratio, isPrimaryFlag], …]`

Live for "Mani in Pasta":

| Bucket | Reviews | Ratio | Primary |
|---|---|---|---|
| 10-20 € | 581 | 29.4% | false |
| **20-30 €** | **1021** | **51.6%** | **true** |
| 30-40 € | 225 | 11.4% | false |

Sum < 100% — Maps shows only the top 3 brackets even when more exist.

## Coverage and limits

Empirical measurement — single search "pizzerie milano":

- Visible list-cards: 12 (after one scroll)
- State-mapped CIDs: 18 (Maps prefetches 3-6 ahead of viewport)
- **9 of 12 list-cards mapped (~75%)**
- 3 misses: 1 sponsored ad + top-2 organic (loaded from a separate cache
  that omits phone). For these, fall back to the detail-panel back-fill
  in `extractDetailFields` when the user clicks into them.

## NOT available without opening a detail tab

These require navigating to `/maps/place/X`:

- Plus Code (`F53C+5W Milano`)
- Full owner-published description
- Most-cited review themes (radio chips: `pizza al trancio (187)`)
- Per-star review distribution (`5⭐: 2213, 4⭐: 789, …`)
- Detailed gallery (more than the primary photo)
- Reservation system third-party widget data
- `claimStatus` (`claimed`/`unclaimed`/`unknown`)
- `lastUpdatedByOwner` ("Aggiornato 5 settimane fa")
- Email — Maps NEVER exposes email; would require website scraping

## Tested fields

See `tests/test_maps_state_parser.js` (79 assertions, 100% pass) covering
every column above with synthetic + live-shape fixtures.
