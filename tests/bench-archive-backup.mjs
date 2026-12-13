// Cost of the pure backup logic on 50,000 full-schema records (Node only: no
// IndexedDB, no structured clone across contexts, no download).
// Run: node --expose-gc tests/bench-archive-backup.mjs [rows]
import { fullRecord } from './fixtures/archive-backup-records.mjs';
import { buildHeader, parseRecordLine, readLines, serializeHeader, serializeRecords } from '../lib/archiveBackup.js';

const ROWS = Number(process.argv[2] || 50000);
const PAGE = 500;
const mb = n => (n / 1048576).toFixed(1) + ' MB';
const gc = () => globalThis.gc?.();

// Pages are generated on demand, as the modal gets them from readBusinessPage,
// so the measured heap is the serializer's, not a 50k-record source array.
const page = start => Array.from({ length: Math.min(PAGE, ROWS - start) }, (_, i) => fullRecord(start + i));

gc();
const base = process.memoryUsage();
let peakHeap = base.heapUsed;
let peakRss = base.rss;
const sample = () => {
    const m = process.memoryUsage();
    peakHeap = Math.max(peakHeap, m.heapUsed);
    peakRss = Math.max(peakRss, m.rss);
};

let t = performance.now();
const parts = [];
for (let start = 0; start < ROWS; start += PAGE) {
    parts.push(new Blob([serializeRecords(page(start))]));
    sample();
}
const blob = new Blob([serializeHeader(buildHeader({ extensionVersion: 'bench', dbSchemaVersion: 6, rowCount: ROWS })), ...parts]);
const backupMs = performance.now() - t;
sample();
console.log(`backup  rows=${ROWS} file=${mb(blob.size)} time=${backupMs.toFixed(0)} ms ` +
    `peakHeapDelta=${mb(peakHeap - base.heapUsed)} peakRssDelta=${mb(peakRss - base.rss)}`);

gc();
const base2 = process.memoryUsage();
peakHeap = base2.heapUsed;
peakRss = base2.rss;
t = performance.now();
let ok = 0;
let first = true;
const decoded = blob.stream().pipeThrough(new TextDecoderStream());
for await (const line of readLines(decoded)) {
    if (first) { first = false; continue; }
    if (parseRecordLine(line).ok) ok++;
    if (ok % PAGE === 0) sample();
}
console.log(`restore-parse rows=${ok} time=${(performance.now() - t).toFixed(0)} ms ` +
    `peakHeapDelta=${mb(peakHeap - base2.heapUsed)} peakRssDelta=${mb(peakRss - base2.rss)}`);
