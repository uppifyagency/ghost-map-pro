#!/usr/bin/env node
/**
 * Ghost Map Pro — Dev Log Bridge Server
 *
 * Local HTTP sink the extension POSTs every log/console/error to in dev
 * mode. Writes append-only to gmp-debug.log AND mirrors to stdout so an
 * external watcher (tail -f, Monitor) sees events live.
 *
 * Usage:
 *   node dev-log-server.mjs                    # default port 9876, ./gmp-debug.log
 *   GMP_LOG_PORT=9999 node dev-log-server.mjs  # custom port
 *   GMP_LOG_FILE=/tmp/x.log node ...           # custom file
 *
 * Endpoint:
 *   POST /log  body: [{ ts, source, level, msg }, ...]   -> 204
 *   GET  /ping                                          -> 200 "pong"
 *
 * The extension uses /ping with a short timeout on each batch to decide
 * whether the bridge is up; if down, it queues then drops (no spam).
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.GMP_LOG_PORT || 9876);
const LOG_FILE = path.resolve(process.env.GMP_LOG_FILE || './gmp-debug.log');

const COLORS = {
    error: '\x1b[31m', warn: '\x1b[33m', info: '\x1b[36m',
    debug: '\x1b[90m', log: '\x1b[37m', reset: '\x1b[0m'
};
const SOURCE_TAG = {
    SW: '\x1b[35m[SW]\x1b[0m',
    UI: '\x1b[34m[UI]\x1b[0m',
    CS: '\x1b[32m[CS]\x1b[0m',
    MW: '\x1b[36m[MW]\x1b[0m'
};

function format(e) {
    const t = new Date(e.ts).toISOString().slice(11, 23); // HH:MM:SS.mmm
    const src = SOURCE_TAG[e.source] || `[${e.source}]`;
    const color = COLORS[e.level] || COLORS.log;
    const lvl = `${color}${(e.level || 'log').padEnd(5)}${COLORS.reset}`;
    return `${t} ${src} ${lvl} ${e.msg}`;
}
function formatPlain(e) {
    return `${new Date(e.ts).toISOString()} [${e.source}] [${e.level}] ${e.msg}`;
}

const server = http.createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

    if (req.url === '/ping') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('pong');
        return;
    }

    if (req.url === '/log' && req.method === 'POST') {
        const chunks = [];
        req.on('data', c => chunks.push(c));
        req.on('end', () => {
            try {
                const events = JSON.parse(Buffer.concat(chunks).toString('utf-8'));
                if (!Array.isArray(events)) throw new Error('expected array');
                const fileLines = events.map(formatPlain).join('\n') + '\n';
                fs.appendFile(LOG_FILE, fileLines, () => { });
                for (const e of events) console.log(format(e));
                res.writeHead(204); res.end();
            } catch (err) {
                res.writeHead(400, { 'Content-Type': 'text/plain' });
                res.end('bad request: ' + err.message);
            }
        });
        return;
    }

    res.writeHead(404); res.end();
});

server.listen(PORT, '127.0.0.1', () => {
    console.error(
        `\x1b[1m\x1b[32m[gmp-dev-log]\x1b[0m listening on http://127.0.0.1:${PORT}`
    );
    console.error(`              writing to ${LOG_FILE}`);
    console.error(`              endpoints: POST /log  GET /ping`);
    console.error(`              tail file:  tail -f ${LOG_FILE}\n`);
});

process.on('SIGINT', () => { console.error('\n[gmp-dev-log] bye'); process.exit(0); });
