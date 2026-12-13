// Dimensione JSON di TURBO_STATE.searches come lo costruisce startTurboV3 (area-search.js:1117-1127)
const kws = ['ristorante','pizzeria','hotel','bar','parrucchiere','dentista','avvocato','commercialista','idraulico'];
const n = 524; const searches = [];
for (let i = 0; i < n; i++) { const lat = 44 + Math.random(), lon = 10 + Math.random();
  for (const k of kws) searches.push({ url: `https://www.google.com/maps/search/${encodeURIComponent(k)}/@${lat.toFixed(6)},${lon.toFixed(6)},14z`, keyword: k, lat, lon }); }
const bytes = JSON.stringify(searches).length;
console.log({ searches: searches.length, jsonKB: Math.round(bytes/1024), perEntryB: Math.round(bytes/searches.length) });
