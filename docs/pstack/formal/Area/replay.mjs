// Dal checkout, eseguire in un processo Node dedicato. Nessuna richiesta HTTP.
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';

const load = path => import(pathToFileURL(resolve(path)));
globalThis.chrome = {
    storage: {session: {get: async () => ({}), set: async () => {}}},
    runtime: {sendMessage: async () => ({})}
};
const geocodes = [];
globalThis.fetch = () => new Promise(resolve => geocodes.push(resolve));
const db = (await load('lib/db.js')).default;
const {startTurboV3, getTurboStatus} = await load('background/area-search.js');
await new Promise(resolve => setImmediate(resolve));
let entered = 0;
// Ferma ogni ciclo sul primo await del lotto, prima di qualsiasi popup.
db.countBusinesses = () => { entered++; return new Promise(() => {}); };
const start = city => startTurboV3({city, radiusKm: 5, spacingKm: 8, keywords: ['fixture'], parallelTabs: 1});
const finish = (i, lat) => geocodes[i]({ok: true, json: async () => [
    {lat, lon: '12', addresstype: 'city', class: 'place'}
]});
const a = start('Fixture A');
const b = start('Fixture B');
assert.equal(geocodes.length, 2, 'Due geocodifiche in attesa');
finish(0, '45');
const first = await a;
assert.equal(first.status, 'started');
assert.equal(entered, 1);
assert.equal(getTurboStatus().isRunning, true);
finish(1, '46');
const second = await b;
console.log(JSON.stringify({first: first.status, second: second.status, loops: entered}));
assert.equal(second.status, 'already_running', 'Il secondo avvio deve essere respinto');
assert.equal(entered, 1);
