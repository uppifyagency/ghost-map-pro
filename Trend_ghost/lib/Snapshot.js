/**
 * TREND_GHOST - Snapshot Module
 * Immutable snapshot capsule with cryptographic integrity
 */

const SCHEMA_VERSION = '1.0.0';
const YAML_REGEX = /^---\n([\s\S]*?)\n---/;
const JSON_REGEX = /<!-- GHOST_DATA_START -->\n```json\n([\s\S]*?)\n```\n<!-- GHOST_DATA_END -->/;

export class Snapshot {
    constructor(meta, businesses) {
        this.meta = Object.freeze({ ...meta });
        this.businesses = Object.freeze([...businesses]);
        this._businessMap = new Map(businesses.map(b => [b.id, b]));
        Object.freeze(this);
    }

    get(id) { return this._businessMap.get(id); }
    has(id) { return this._businessMap.has(id); }

    get filename() {
        const date = this.meta.capturedAt.split('T')[0].replace(/-/g, '');
        const city = this.meta.city.toLowerCase().replace(/[^a-z0-9]/g, '_');
        return `snapshot_v1_${city}_${date}_${this.meta.contentHash.slice(0, 8)}.ghost.md`;
    }

    async verify() {
        const computed = await Snapshot.computeHash(this.businesses);
        return computed === this.meta.contentHash;
    }

    serialize() {
        const date = this.meta.capturedAt.split('T')[0];
        const json = JSON.stringify(this.businesses, null, 2);

        return `---
@context: "https://ghostmap.pro/schema/snapshot/v1"
@type: "MarketSnapshot"
schemaVersion: "${this.meta.schemaVersion}"
city: "${this.meta.city}"
keyword: "${this.meta.keyword}"
capturedAt: "${this.meta.capturedAt}"
businessCount: ${this.meta.businessCount}
contentHash: "${this.meta.contentHash}"
---

# 📍 ${this.meta.city}: ${this.meta.keyword}

**Captured:** ${date} | **Count:** ${this.meta.businessCount} | **Hash:** ${this.meta.contentHash.slice(0, 8)}

<!-- GHOST_DATA_START -->
\`\`\`json
${json}
\`\`\`
<!-- GHOST_DATA_END -->
`;
    }

    static async create(options, rawBusinesses) {
        const businesses = rawBusinesses.map(b => Snapshot.normalize(b));
        const contentHash = await Snapshot.computeHash(businesses);

        const meta = {
            schemaVersion: SCHEMA_VERSION,
            city: options.city || 'unknown',
            keyword: options.keyword || '',
            capturedAt: new Date().toISOString(),
            businessCount: businesses.length,
            contentHash
        };

        return new Snapshot(meta, businesses);
    }

    static parse(markdown) {
        const yamlMatch = markdown.match(YAML_REGEX);
        if (!yamlMatch) throw new Error('Missing YAML frontmatter');

        const meta = Snapshot.parseYaml(yamlMatch[1]);

        const jsonMatch = markdown.match(JSON_REGEX);
        if (!jsonMatch) throw new Error('Missing JSON data block');

        const businesses = JSON.parse(jsonMatch[1]);
        return new Snapshot(meta, businesses);
    }

    static async computeHash(businesses) {
        const sorted = [...businesses].sort((a, b) => a.id.localeCompare(b.id));
        const canonical = JSON.stringify(sorted);
        const data = new TextEncoder().encode(canonical);
        const buffer = await crypto.subtle.digest('SHA-256', data);
        return Array.from(new Uint8Array(buffer)).map(b => b.toString(16).padStart(2, '0')).join('');
    }

    static normalize(raw) {
        return {
            id: Snapshot.stableId(raw.googleMapsUrl || raw.id || raw.title),
            title: raw.title || '',
            category: raw.category || null,
            rating: raw.rating != null ? parseFloat(raw.rating) : null,
            reviews: raw.reviews != null ? parseInt(raw.reviews, 10) : null,
            phone: raw.phone || null,
            email: raw.email || null,
            website: raw.website || null,
            address: raw.address || null
        };
    }

    static stableId(input) {
        if (!input) return 'u_' + Date.now();
        const match = input.match?.(/place\/([^/]+)/);
        if (match) return match[1].replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
        let h = 0;
        for (let i = 0; i < input.length; i++) h = ((h << 5) - h) + input.charCodeAt(i) | 0;
        return 'b_' + Math.abs(h).toString(36);
    }

    static parseYaml(yaml) {
        const result = {};
        for (const line of yaml.split('\n')) {
            const i = line.indexOf(':');
            if (i === -1) continue;
            let k = line.slice(0, i).trim().replace(/^@/, '');
            let v = line.slice(i + 1).trim().replace(/^["']|["']$/g, '');
            if (/^\d+$/.test(v)) v = parseInt(v, 10);
            result[k] = v;
        }
        return result;
    }
}

export default Snapshot;
