import { createHash } from 'node:crypto';
import { pool } from '../db/index.js';
import { amazonPartnerShare, parseAmazonCsv } from '../../utils/amazonCsv.js';

export class AmazonReportError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.status = status;
    }
}

async function findPartner(client, id) {
    const { rows } = await client.query(
        "SELECT id, name, commission_rate, currently_owed FROM users WHERE id = $1 AND role != 'admin'",
        [id]
    );
    return rows[0];
}

async function resolveRecipient(client, order, fallbackId, marketplaceTags) {
    const subtag = (order.ascsubtag || order.subtag || '').trim();
    const [userToken, linkToken] = subtag.split('__');
    const summary = order.reportType === 'tracking-summary';
    let partner;
    let link;
    if (!summary && linkToken) {
        const { rows } = await client.query('SELECT id, user_id FROM affiliate_links WHERE id = $1', [linkToken]);
        link = rows[0];
    }
    if (order.assignedUserId) {
        partner = await findPartner(client, order.assignedUserId);
        if (!partner) throw new AmazonReportError('The selected partner could not be found. Select a current partner and try again.');
    } else if (!summary) {
        // Older clients sent store-wide tracking IDs in the subtag field.
        if (userToken && userToken.toLowerCase() !== 'other' && !marketplaceTags.has(userToken.toLowerCase())) {
            const { rows } = await client.query(`SELECT id, name, commission_rate, currently_owed FROM users
                WHERE role != 'admin' AND (id = $1 OR LOWER(store_slug) = LOWER($1)
                    OR LOWER(email) = LOWER($1) OR LOWER(name) = LOWER($1))
                ORDER BY (id = $1) DESC LIMIT 2`, [userToken]);
            if (rows.length === 1 || rows[0]?.id === userToken) partner = rows[0];
        }
        if (!partner && link) partner = await findPartner(client, link.user_id);
        if (!partner && /^[A-Z0-9]{10}$/i.test(order.asin || '')) {
            // An item can be promoted by several partners. Only a single owner identifies a recipient.
            const { rows } = await client.query(`SELECT user_id, MIN(id) AS id FROM affiliate_links
                WHERE UPPER(asin) = UPPER($1) GROUP BY user_id LIMIT 2`, [order.asin]);
            if (rows.length === 1) {
                link = rows[0];
                partner = await findPartner(client, link.user_id);
            }
        }
    }
    if (!partner && fallbackId) {
        partner = await findPartner(client, fallbackId);
        if (!partner) throw new AmazonReportError('The default partner could not be found. Choose a current partner and try again.');
    }
    return { partner, linkId: partner && link?.user_id === partner.id ? link.id : null };
}

function numberField(value, fallback) {
    if (value == null || value === '' || value === '-') return fallback;
    const number = Number(value);
    if (!Number.isFinite(number)) throw new AmazonReportError('One of the imported amounts or counts is invalid.');
    return number;
}

async function recordOrder(client, order, month, importKey, fallbackId, marketplaceTags) {
    const { partner, linkId } = await resolveRecipient(client, order, fallbackId, marketplaceTags);
    const subtag = (order.trackingId || order.ascsubtag || order.subtag || '').trim();
    const rawCommission = numberField(order.commission ?? order.commissionAmount, 0);
    const revenue = numberField(order.revenue ?? order.revenueAmount, 0);
    const productName = order.productName || order.title || (subtag ? `Amazon Store Summary (${subtag})` : `Amazon Item (${order.asin || 'General'})`);
    const rate = Number(partner?.commission_rate ?? 0.70);
    let partnerEarned = partner ? amazonPartnerShare(rawCommission, rate) : 0;
    let owed = Number(partner?.currently_owed || 0);
    let previous;
    if (importKey) {
        const { rows } = await client.query(
            'SELECT id, user_id, commission_amount FROM earnings_reports WHERE import_key = $1', [importKey]
        );
        previous = rows[0];
    }
    if (previous?.user_id && previous.user_id !== partner?.id) {
        throw new AmazonReportError(`The row for ${subtag || productName} has already been credited to another recipient. Review the reporting period and partner selection.`, 409);
    }
    const alreadyRecorded = Boolean(previous && previous.user_id === (partner?.id ?? null));
    if (alreadyRecorded) {
        partnerEarned = partner ? Number(previous.commission_amount) : 0;
    } else {
        if (previous) {
            // Claim a previously unassigned row in place so sales and shipped units are counted once.
            await client.query(`UPDATE earnings_reports SET user_id = $1, link_id = $2,
                commission_amount = $3, status = 'active' WHERE id = $4`,
                [partner.id, linkId, partnerEarned, previous.id]);
        } else {
            const ordered = Math.max(0, Math.round(numberField(order.orderedCount ?? order.ordered, 1)));
            const shipped = Math.max(0, Math.round(numberField(order.shippedCount ?? order.shipped, ordered)));
            const returned = Math.max(0, Math.round(numberField(order.returnedCount ?? order.returned, 0)));
            const country = marketplaceTags.get(subtag.toLowerCase()) || order.country || 'US';
            await client.query(`INSERT INTO earnings_reports
                (user_id, link_id, month, product_name, ordered_count, shipped_count, returned_count,
                 revenue_amount, commission_amount, status, country, import_key)
                VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
                [partner?.id ?? null, linkId, month, productName, ordered, shipped, returned, revenue,
                    partner ? partnerEarned : rawCommission, partner ? 'active' : 'unattributed', country, importKey]);
        }
        if (partner && partnerEarned !== 0) {
            const updated = await client.query(`UPDATE users SET currently_owed = currently_owed + $1,
                lifetime_earnings = lifetime_earnings + $1, updated_at = NOW()
                WHERE id = $2 RETURNING currently_owed`, [partnerEarned, partner.id]);
            owed = Number(updated.rows[0].currently_owed);
        }
    }
    return {
        asin: order.asin || '', productName, subtag, userId: partner?.id, rawCommission, partnerEarned,
        partnerName: partner?.name ?? 'Platform / Unattributed',
        commissionRate: partner ? `${Math.round(rate * 100)}%` : null,
        newCurrentlyOwed: owed, status: partner ? 'attributed' : 'unattributed_recorded', alreadyRecorded,
        addedRevenue: previous ? 0 : revenue,
    };
}

export async function saveAmazonReport({ orders, month, sourceCsv, fallbackUserId }) {
    if (!Array.isArray(orders) || !orders.length || orders.some(row => !row || typeof row !== 'object')) {
        throw new AmazonReportError('The report must contain at least one order row.');
    }
    const monthFormat = { month: 'short', year: 'numeric', timeZone: 'UTC' };
    let reportMonth = String(month || new Date().toLocaleString('en-US', monthFormat)).trim().replace(/\s+/g, ' ');
    if (!reportMonth || reportMonth.length > 50) throw new AmazonReportError('Enter the reporting month.');
    // The dashboard and older imports accept both "December 2026" and "Dec 2026".
    if (/^[a-z]+ \d{4}$/i.test(reportMonth)) {
        const period = new Date(`1 ${reportMonth} 00:00:00 GMT`);
        if (Number.isFinite(period.getTime())) reportMonth = period.toLocaleString('en-US', monthFormat);
    }
    let fileKey = null;
    if (sourceCsv !== undefined) {
        if (typeof sourceCsv !== 'string') throw new AmazonReportError('Invalid CSV content.');
        const csv = sourceCsv.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
        const parsed = parseAmazonCsv(csv).orders;
        if (parsed.length !== orders.length) throw new AmazonReportError('The CSV and preview differ. Load the file again.');
        orders = parsed.map((row, i) => ({ ...row, assignedUserId: orders[i].assignedUserId }));
        fileKey = createHash('sha256').update(JSON.stringify([reportMonth.toLowerCase(), csv])).digest('hex');
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        if (fileKey) {
            // Serialize simultaneous confirmations of the same report, including late partner assignments.
            await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [fileKey]);
        }
        const tags = await client.query('SELECT country_code, tag FROM amazon_tags');
        const marketplaceTags = new Map(tags.rows.map(row => [row.tag.toLowerCase(), row.country_code]));
        const results = [];
        for (const [index, order] of orders.entries()) {
            results.push(await recordOrder(client, order, reportMonth, fileKey && `${fileKey}:${index}`, fallbackUserId, marketplaceTags));
        }
        const attributedCount = results.filter(row => row.status === 'attributed').length;
        const unattributedCount = results.length - attributedCount;
        const duplicateCount = results.filter(row => row.alreadyRecorded).length;
        const newCredit = results.reduce((sum, row) => sum + (row.alreadyRecorded ? 0 : row.partnerEarned), 0);
        const newRevenue = results.reduce((sum, row) => sum + row.addedRevenue, 0);
        await client.query('COMMIT');
        return {
            success: true, month: reportMonth, attributedCount, unattributedCount, duplicateCount,
            totalRevenueImported: Number(newRevenue.toFixed(2)), totalCommissionImported: Number(newCredit.toFixed(2)),
            message: `${attributedCount} row(s) assigned to partners, ${unattributedCount} unassigned. New partner credit: ${newCredit.toFixed(2)}.`,
            orders: results, results,
        };
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
}
