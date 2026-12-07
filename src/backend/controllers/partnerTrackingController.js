import { query, withTransaction } from '../db/index.js';
import { assignPartnerTrackingIds, parseTrackingAssignment, parseTrackingAssignments, PartnerTrackingError } from '../services/partnerTrackingIds.js';

const listTrackingIds = `SELECT tag, country_code AS "countryCode", active
    FROM partner_amazon_tracking_ids WHERE user_id = $1 ORDER BY country_code, active DESC, tag`;

export async function getPartnerTrackingIds(req, res) {
    const { rows } = await query(listTrackingIds, [req.params.userId]);
    return res.json({ success: true, trackingIds: rows });
}

export async function setPartnerTrackingIds(req, res) {
    const { userId } = req.params;
    try {
        const { trackingIds, countryCode, tag, assignAllMainIds } = req.body || {};
        const allMainIds = assignAllMainIds === true;
        let assignments;
        if (!allMainIds) {
            assignments = trackingIds === undefined
                ? [parseTrackingAssignment(countryCode, tag, { allowClear: true })]
                : parseTrackingAssignments(trackingIds);
        }
        const { rows } = await withTransaction(async client => {
            await assignPartnerTrackingIds(client, userId, assignments, { allMainIds });
            return client.query(listTrackingIds, [userId]);
        });
        return res.json({ success: true, trackingIds: rows });
    } catch (error) {
        if (error instanceof PartnerTrackingError) {
            return res.status(error.status).json({ success: false, error: error.message });
        }
        if (error.constraint === 'amazon_tracking_id_ownership') {
            return res.status(409).json({ success: false, error: 'The tracking ID is reserved for another partner or marketplace.' });
        }
        throw error;
    }
}
