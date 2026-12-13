import { appendFileSync, existsSync, readFileSync } from 'node:fs';

export function loadCache(path, keyOf) {
    const cache = new Map();
    const text = existsSync(path) ? readFileSync(path, 'utf8') : '';
    for (const line of text.split('\n')) {
        if (!line.trim()) continue;
        let record;
        try {
            record = JSON.parse(line);
        } catch {
            continue; // An interrupted write can leave a partial record.
        }
        const key = keyOf(record);
        if (key) cache.set(key, record);
    }

    // All workers share the first separator. Reading alone leaves the file untouched.
    let prefix = text && !text.endsWith('\n') ? '\n' : '';
    function append(record) {
        appendFileSync(path, `${prefix}${JSON.stringify(record)}\n`);
        prefix = '';
    }
    return { cache, append };
}
