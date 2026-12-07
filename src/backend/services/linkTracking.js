import { query } from '../db/index.js';
import { detectMarketplace, regionalFallbackTags, withAmazonTracking } from '../utils/amazon.js';

// Look up each owner/market pair once, even when a listing contains many links.
// Current ownership comes from PostgreSQL so a warm server sees a new claim immediately.
async function resolveLinkTags(requests) {
    if (!requests.length) return [];
    const pairs = new Map();
    const keys = requests.map(({ country, creator }) => {
        const key = JSON.stringify([country, creator ?? null]);
        if (!pairs.has(key)) pairs.set(key, { key, country, creator, fallbacks: regionalFallbackTags(country) });
        return key;
    });
    const { rows } = await query(`SELECT requested.key, choice.tag
        FROM jsonb_to_recordset($1::jsonb) AS requested(key text, country text, creator text, fallbacks text[])
        LEFT JOIN LATERAL (
            WITH candidates(tag, priority) AS (
                SELECT lower(trim(tag)), 1 FROM amazon_tags WHERE country_code = requested.country AND is_active
                UNION ALL
                SELECT tag, 1 + ordinal FROM unnest(requested.fallbacks) WITH ORDINALITY AS fallback(tag, ordinal)
            )
            SELECT tag, 0 AS priority FROM partner_amazon_tracking_ids
                WHERE country_code = requested.country AND user_id = requested.creator AND active
            UNION ALL
            SELECT candidate.tag, candidate.priority FROM candidates candidate
                JOIN partner_amazon_tracking_ids registration USING (tag)
                WHERE registration.user_id IS NULL AND registration.platform_claimed_at IS NULL
                    AND (registration.country_code = requested.country OR registration.country_code IS NULL)
            ORDER BY priority LIMIT 1
        ) choice ON TRUE`, [JSON.stringify([...pairs.values()])]);
    const tags = new Map(rows.map(row => [row.key, row.tag]));
    return keys.map(key => tags.get(key) ?? null);
}

export async function getLinkTrackingTag(market, userId = null) {
    const [tag] = await resolveLinkTags([{ country: market.code, creator: userId }]);
    return tag;
}

export async function refreshStoredAffiliateUrls(rows) {
    const tags = await resolveLinkTags(rows.map(row => ({
        country: detectMarketplace(row.affiliate_url || row.destination_url).code,
        creator: row.user_id,
    })));
    return rows.map((row, index) => ({
        ...row,
        affiliate_url: withAmazonTracking(row.affiliate_url || row.destination_url, tags[index], row.user_id, row.id),
    }));
}
