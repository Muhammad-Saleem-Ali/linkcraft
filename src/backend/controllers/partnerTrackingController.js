import { query, withTransaction } from '../db/index.js';
import { assignPartnerTrackingId, parseTrackingAssignment, PartnerTrackingError } from '../services/partnerTrackingIds.js';

const listTrackingIds = `SELECT tag, country_code AS "countryCode", active
    FROM partner_amazon_tracking_ids WHERE user_id = $1 ORDER BY country_code, active DESC, tag`;

export async function getPartnerTrackingIds(req, res) {
    const { rows } = await query(listTrackingIds, [req.params.userId]);
    return res.json({ success: true, trackingIds: rows });
}

export async function setPartnerTrackingId(req, res) {
    const { userId } = req.params;
    try {
        const assignment = parseTrackingAssignment(req.body?.countryCode, req.body?.tag, { allowClear: true });
        const { rows } = await withTransaction(async client => {
            await assignPartnerTrackingId(client, userId, assignment);
            return client.query(listTrackingIds, [userId]);
        });
        return res.json({ success: true, trackingIds: rows });
    } catch (error) {
        if (error instanceof PartnerTrackingError) {
            return res.status(error.status).json({ success: false, error: error.message });
        }
        throw error;
    }
}
