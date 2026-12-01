export class PartnerTrackingError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.status = status;
    }
}

export function parseTrackingAssignment(countryCode, value, { allowClear = false } = {}) {
    const country = typeof countryCode === 'string' ? countryCode.trim().toUpperCase() : '';
    const tag = typeof value === 'string' ? value.trim().toLowerCase() : null;
    if (tag === null || (!tag && !allowClear)) {
        throw new PartnerTrackingError('An Amazon tracking ID is required.');
    }
    if (!country) throw new PartnerTrackingError('Select the marketplace for this tracking ID.');
    if (tag && (tag.length > 100 || !/^[a-z0-9][a-z0-9-]*-\d+$/.test(tag))) {
        throw new PartnerTrackingError('Enter a valid Amazon-issued tracking ID, including its numeric suffix.');
    }
    return { countryCode: country, tag };
}

// Called in the same transaction as account creation or a change to the partner's current ID.
export async function assignPartnerTrackingId(client, userId, { countryCode, tag }) {
    const partner = await client.query("SELECT id FROM users WHERE id = $1 AND role != 'admin' FOR UPDATE", [userId]);
    if (!partner.rowCount) throw new PartnerTrackingError('The partner could not be found.', 404);
    const market = await client.query('SELECT country_code FROM amazon_tags WHERE country_code = $1 AND is_active FOR SHARE', [countryCode]);
    if (!market.rowCount) throw new PartnerTrackingError('The selected marketplace is unavailable.', 404);
    await client.query(`UPDATE partner_amazon_tracking_ids SET active = FALSE
        WHERE user_id = $1 AND country_code = $2 AND active AND tag <> $3`, [userId, countryCode, tag]);
    if (!tag) return;
    const saved = await client.query(`INSERT INTO partner_amazon_tracking_ids (tag, user_id, country_code, active)
        VALUES ($1, $2, $3, TRUE)
        ON CONFLICT (tag) DO UPDATE SET active = TRUE
        WHERE partner_amazon_tracking_ids.user_id = EXCLUDED.user_id
          AND partner_amazon_tracking_ids.country_code = EXCLUDED.country_code
        RETURNING tag`, [tag, userId, countryCode]);
    if (!saved.rowCount) {
        throw new PartnerTrackingError('That tracking ID already belongs to the platform, another partner, or another marketplace. Use an ID dedicated to this partner and marketplace.', 409);
    }
}
