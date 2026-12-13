/**
 * Archive backup file format: pure serialization and boundary validation.
 *
 * A backup is JSON Lines (one JSON value per line, UTF-8):
 *
 *   line 1   header  { format, formatVersion, extensionVersion, dbSchemaVersion,
 *                      store, createdAt, rowCount }
 *   line 2…  one `businesses` record per line, exactly as stored in IndexedDB.
 *
 * One record per line lets both directions stream: the backup appends a Blob
 * part per page of rows, the restore reads the file stream line by line, and a
 * damaged line costs that one record instead of the whole file.
 */

export const BACKUP_FORMAT = 'ghost-map-pro-archive';
export const BACKUP_FORMAT_VERSION = 1;
export const BACKUP_STORE = 'businesses';
export const BACKUP_KEY_PATH = 'googleMapsUrl';
export const BACKUP_MIME = 'application/x-ndjson';

const FORBIDDEN_KEYS = ['__proto__', 'constructor', 'prototype'];

export function buildHeader({ extensionVersion, dbSchemaVersion, rowCount, createdAt = new Date().toISOString() }) {
    return {
        format: BACKUP_FORMAT,
        formatVersion: BACKUP_FORMAT_VERSION,
        extensionVersion,
        dbSchemaVersion,
        store: BACKUP_STORE,
        createdAt,
        rowCount
    };
}

export function serializeHeader(header) {
    return JSON.stringify(header) + '\n';
}

/** One page of records as newline-terminated lines (one Blob part). */
export function serializeRecords(records) {
    let out = '';
    for (const record of records) out += JSON.stringify(record) + '\n';
    return out;
}

const isPlainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * Validate the header line against what this build can restore.
 * @returns {{ok: true, header: object} | {ok: false, error: string}}
 */
export function parseHeader(line, { dbSchemaVersion }) {
    let header;
    try {
        header = JSON.parse(line);
    } catch {
        return { ok: false, error: 'Not a Ghost Map Pro backup: the first line is not JSON.' };
    }
    if (!isPlainObject(header) || header.format !== BACKUP_FORMAT) {
        return { ok: false, error: 'Not a Ghost Map Pro backup: unknown file format.' };
    }
    if (!Number.isInteger(header.formatVersion) || header.formatVersion < 1) {
        return { ok: false, error: 'Damaged backup: missing format version.' };
    }
    if (header.formatVersion > BACKUP_FORMAT_VERSION) {
        return {
            ok: false,
            error: `Backup format v${header.formatVersion} comes from a newer Ghost Map Pro ` +
                `(${header.extensionVersion || 'unknown version'}); this build reads up to v${BACKUP_FORMAT_VERSION}. Update the extension first.`
        };
    }
    if (!Number.isInteger(header.dbSchemaVersion) || header.dbSchemaVersion < 1) {
        return { ok: false, error: 'Damaged backup: missing database schema version.' };
    }
    if (header.dbSchemaVersion > dbSchemaVersion) {
        return {
            ok: false,
            error: `Backup database schema v${header.dbSchemaVersion} is newer than this build's v${dbSchemaVersion} ` +
                `(${header.extensionVersion || 'unknown version'}). Update the extension first.`
        };
    }
    if (header.store !== BACKUP_STORE) {
        return { ok: false, error: `Backup holds store "${header.store}", expected "${BACKUP_STORE}".` };
    }
    if (!Number.isInteger(header.rowCount) || header.rowCount < 0) {
        return { ok: false, error: 'Damaged backup: missing row count.' };
    }
    return { ok: true, header };
}

/**
 * Shape check for one record. Only what a write needs is enforced: a plain
 * object keyed by a non-empty `googleMapsUrl`, with no prototype keys. Field
 * types are not policed, so legacy rows (string ratings, old fields) survive.
 * @returns {string|null} reason the record is invalid, or null when valid
 */
export function recordProblem(record) {
    if (!isPlainObject(record)) return 'not an object';
    const key = record[BACKUP_KEY_PATH];
    if (typeof key !== 'string' || key.trim() === '') return `missing ${BACKUP_KEY_PATH}`;
    if (FORBIDDEN_KEYS.some(k => Object.hasOwn(record, k))) return 'forbidden key';
    return null;
}

/** @returns {{ok: true, record: object} | {ok: false, reason: string}} */
export function parseRecordLine(line) {
    let record;
    try {
        record = JSON.parse(line);
    } catch {
        return { ok: false, reason: 'invalid JSON' };
    }
    const problem = recordProblem(record);
    return problem ? { ok: false, reason: problem } : { ok: true, record };
}

/** Split an async iterable of text chunks into lines (without terminators). */
export async function* readLines(chunks) {
    let rest = '';
    for await (const chunk of chunks) {
        rest += chunk;
        let start = 0;
        let nl;
        while ((nl = rest.indexOf('\n', start)) !== -1) {
            yield rest.slice(start, nl).replace(/\r$/, '');
            start = nl + 1;
        }
        rest = rest.slice(start);
    }
    if (rest !== '') yield rest.replace(/\r$/, '');
}

/**
 * Restore modes. `replace` writes records verbatim with add(), so it can never
 * overwrite a row, and it only starts on an empty archive. `merge` sends each
 * record through discovery: holes are filled, populated fields are kept.
 */
export const RESTORE_MODES = ['replace', 'merge'];

export function pickRestoreMode(archiveCount) {
    return archiveCount === 0 ? 'replace' : 'merge';
}

export function emptyOutcome() {
    return { imported: 0, merged: 0, unchanged: 0, skipped: 0, failed: 0 };
}

/** Map a discoverBusiness result to its outcome bucket. */
export function discoveryOutcome(result) {
    if (result?.status === 'saved') return 'imported';
    return result?.merged ? 'merged' : 'unchanged';
}

export function addOutcome(total, part) {
    for (const k of Object.keys(total)) total[k] += part[k] || 0;
    return total;
}
