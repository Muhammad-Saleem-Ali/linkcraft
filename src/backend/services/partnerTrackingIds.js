import { mainTrackingEmail } from '../../utils/mainTrackingAccount.js';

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

export function parseTrackingAssignments(trackingIds) {
    if (!Array.isArray(trackingIds) || trackingIds.length === 0) {
        throw new PartnerTrackingError('Add at least one marketplace tracking ID.');
    }
    const countries = new Set();
    const tags = new Set();
    return trackingIds.map(entry => {
        const assignment = parseTrackingAssignment(entry?.countryCode, entry?.tag);
        if (countries.has(assignment.countryCode)) {
            throw new PartnerTrackingError(`Choose only one current tracking ID for ${assignment.countryCode}.`);
        }
        if (tags.has(assignment.tag)) {
            throw new PartnerTrackingError('Use a different tracking ID for each marketplace.');
        }
        countries.add(assignment.countryCode);
        tags.add(assignment.tag);
        return assignment;
    });
}

// Caller owns the transaction so a conflict rolls back every assignment and any new account.
export async function assignPartnerTrackingIds(client, userId, assignments, { allMainIds = false } = {}) {
    const partner = await client.query("SELECT email FROM users WHERE id = $1 AND role != 'admin' FOR UPDATE", [userId]);
    if (!partner.rowCount) throw new PartnerTrackingError('The partner could not be found.', 404);
    const canClaimMain = partner.rows[0].email.trim().toLowerCase() === mainTrackingEmail;
    if (allMainIds && !canClaimMain) {
        throw new PartnerTrackingError(`Main marketplace IDs can only be assigned to ${mainTrackingEmail}.`, 409);
    }
    // Lock marketplace configuration before adopting its tag. The all-main operation
    // includes inactive markets, so their IDs are still exclusive when re-enabled.
    const marketQuery = 'SELECT country_code, LOWER(TRIM(tag)) AS tag FROM amazon_tags';
    const markets = allMainIds
        ? await client.query(`${marketQuery} ORDER BY country_code FOR SHARE`)
        : await client.query(`${marketQuery} WHERE country_code = ANY($1::text[]) AND is_active ORDER BY country_code FOR SHARE`,
            [assignments.map(item => item.countryCode)]);
    if (allMainIds) {
        if (!markets.rowCount) throw new PartnerTrackingError('No main marketplace IDs are configured.', 404);
        assignments = markets.rows.map(row => ({ countryCode: row.country_code, tag: row.tag }));
    }
    const countries = assignments.map(assignment => assignment.countryCode);
    const tags = assignments.map(assignment => assignment.tag);
    if (markets.rowCount !== countries.length) {
        const available = new Set(markets.rows.map(row => row.country_code));
        const unavailable = countries.find(country => !available.has(country));
        throw new PartnerTrackingError(`The selected marketplace (${unavailable}) is unavailable.`, 404);
    }
    const mainIds = markets.rows.filter(row => assignments.some(item => item.countryCode === row.country_code && item.tag === row.tag));
    if (mainIds.length) {
        if (!canClaimMain) throw new PartnerTrackingError(`Main marketplace IDs can only be assigned to ${mainTrackingEmail}.`, 409);
        const mainTags = mainIds.map(row => row.tag);
        const { rows: reservations } = await client.query(`SELECT tag, user_id, country_code, platform_claimed_at
            FROM partner_amazon_tracking_ids WHERE tag = ANY($1::text[]) ORDER BY tag FOR UPDATE`, [mainTags]);
        const aliases = await client.query(`SELECT LOWER(TRIM(tag)) AS tag FROM amazon_tags
            WHERE LOWER(TRIM(tag)) = ANY($1::text[]) GROUP BY LOWER(TRIM(tag)) HAVING COUNT(*) > 1`, [mainTags]);
        if (aliases.rowCount) throw new PartnerTrackingError(`Tracking ID ${aliases.rows[0].tag} is configured for multiple marketplaces. Give each marketplace its own ID before assigning it.`, 409);
        for (const market of mainIds) {
            const reserved = reservations.find(row => row.tag === market.tag);
            if (!reserved || (reserved.country_code && reserved.country_code !== market.country_code)) {
                throw new PartnerTrackingError(`Tracking ID ${market.tag} has a conflicting marketplace registration.`, 409);
            }
            if (reserved.user_id === userId) continue;
            if (reserved.user_id || reserved.platform_claimed_at) {
                throw new PartnerTrackingError(`Tracking ID ${market.tag} is already reserved for another partner.`, 409);
            }
            await client.query(`UPDATE partner_amazon_tracking_ids SET user_id = $1, country_code = $2,
                platform_claimed_at = clock_timestamp() WHERE tag = $3`, [userId, market.country_code, market.tag]);
        }
    }
    await client.query(`UPDATE partner_amazon_tracking_ids current_id SET active = FALSE
        FROM unnest($2::text[], $3::text[]) AS requested(country_code, tag)
        WHERE current_id.user_id = $1 AND current_id.country_code = requested.country_code
          AND current_id.active AND current_id.tag <> requested.tag`, [userId, countries, tags]);

    // Acquire tag reservations in a consistent order across concurrent partner updates.
    const saved = await client.query(`INSERT INTO partner_amazon_tracking_ids (tag, user_id, country_code, active)
        SELECT tag, $1, country_code, TRUE FROM unnest($2::text[], $3::text[]) AS requested(country_code, tag)
        WHERE tag <> '' ORDER BY tag
        ON CONFLICT (tag) DO UPDATE SET active = TRUE
        WHERE partner_amazon_tracking_ids.user_id = EXCLUDED.user_id
          AND partner_amazon_tracking_ids.country_code = EXCLUDED.country_code
        RETURNING tag`, [userId, countries, tags]);
    if (saved.rowCount !== tags.filter(Boolean).length) {
        const accepted = new Set(saved.rows.map(row => row.tag));
        const conflict = tags.find(tag => tag && !accepted.has(tag));
        throw new PartnerTrackingError(`Tracking ID ${conflict} is already reserved. Use an ID dedicated to this partner and marketplace.`, 409);
    }
}
