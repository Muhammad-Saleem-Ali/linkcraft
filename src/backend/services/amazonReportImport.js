import { createHash } from 'node:crypto';
import { pool } from '../db/index.js';
import { amazonPartnerShare, parseAmazonCsv } from '../../utils/amazonCsv.js';

export class AmazonReportError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.status = status;
    }
}

export async function resolveAmazonRecipient(client, order, tagOwner) {
    const partnerFromTag = tagOwner?.id ? tagOwner : null;
    const subtag = (order.ascsubtag || order.subtag || '').trim();
    const trackingId = (order.trackingId || '').trim();
    // Some exports put the generated subtag in the Tracking ID column. Real Amazon tags
    // are resolved through their permanent registration, including retired tags.
    const identifiers = [subtag, trackingId].filter(value => value && value.toLowerCase() !== tagOwner?.tag);
    const compositeIds = identifiers.filter(value => value.includes('__'));
    const linkIds = new Set(compositeIds.map(value => value.slice(value.lastIndexOf('__') + 2)));
    for (const value of identifiers) {
        if (value.startsWith('lnk-') && !value.includes('__')) linkIds.add(value);
    }
    if (order.linkId) linkIds.add(String(order.linkId).trim());

    if (linkIds.size) {
        if (linkIds.size === 1) {
            const [linkId] = linkIds;
            const { rows: [owner] } = await client.query(`SELECT u.id, u.name, u.commission_rate
                FROM affiliate_links l JOIN users u ON u.id = l.user_id
                WHERE l.id = $1 AND u.role != 'admin'`, [linkId]);
            const matchesLink = owner && compositeIds.every(value => value === `${owner.id}__${linkId}`);
            if (matchesLink && (!partnerFromTag || partnerFromTag.id === owner.id)) {
                return { partner: owner, linkId, reason: 'Matched the creator of the generated link.' };
            }
        }
        return { reason: 'The link identifiers could not be verified against a single creator.' };
    }
    if (partnerFromTag) return { partner: partnerFromTag, reason: 'Matched the partner’s Amazon tracking ID.' };
    if (tagOwner || /^(other|unknown)$/i.test(trackingId || subtag)) {
        return { reason: 'This tracking ID groups sales without identifying a partner.' };
    }
    return { reason: 'The row has no recognized partner tracking ID or generated link ID.' };
}

function numberField(value, fallback) {
    if (value == null || value === '' || value === '-') return fallback;
    const number = Number(value);
    if (!Number.isFinite(number)) throw new AmazonReportError('One of the imported amounts or counts is invalid.');
    return number;
}

async function recordOrder(client, order, month, importKey, tagOwners, previous) {
    const trackingId = (order.trackingId || '').trim();
    const ascsubtag = (order.ascsubtag || order.subtag || '').trim();
    const sourceId = ascsubtag || trackingId || order.linkId || '';
    const tagOwner = tagOwners.get((trackingId || ascsubtag).toLowerCase());
    const rawCommission = numberField(order.commission ?? order.commissionAmount, 0);
    const revenue = numberField(order.revenue ?? order.revenueAmount, 0);
    const productName = order.productName || order.title || (sourceId ? `Amazon Store Summary (${sourceId})` : `Amazon Item (${order.asin || 'General'})`);
    // Retrying a file imported by the old recipient picker must preserve the original payout.
    const { partner, linkId = null, reason } = previous?.user_id
        ? { partner: previous, linkId: previous.link_id, reason: 'Previously credited to this partner.' }
        : await resolveAmazonRecipient(client, order, tagOwner);
    const alreadyRecorded = Boolean(previous && (previous.user_id || !partner));
    const rate = Number(partner?.commission_rate ?? 0.70);
    const partnerEarned = previous?.user_id
        ? Number(previous.commission_amount)
        : amazonPartnerShare(rawCommission, partner ? rate : 0);
    let owed = Number(previous?.currently_owed || 0);
    if (!alreadyRecorded) {
        if (previous) {
            // Claim a previously unassigned row in place so sales and shipped units are counted once.
            await client.query(`UPDATE earnings_reports SET user_id = $1, link_id = $2,
                commission_amount = $3, status = 'active', country = COALESCE($5, country) WHERE id = $4`,
                [partner.id, linkId, partnerEarned, previous.report_id, tagOwner?.country_code ?? null]);
        } else {
            const ordered = Math.max(0, Math.round(numberField(order.orderedCount ?? order.ordered, 1)));
            const shipped = Math.max(0, Math.round(numberField(order.shippedCount ?? order.shipped, ordered)));
            const returned = Math.max(0, Math.round(numberField(order.returnedCount ?? order.returned, 0)));
            const country = tagOwner?.country_code || order.country || 'US';
            await client.query(`INSERT INTO earnings_reports
                (user_id, link_id, month, product_name, ordered_count, shipped_count, returned_count,
                 revenue_amount, commission_amount, status, country, import_key)
                VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
                [partner?.id ?? null, linkId, month, productName, ordered, shipped, returned, revenue,
                    partner ? partnerEarned : rawCommission, partner ? 'active' : 'unattributed', country, importKey]);
        }
        if (partner) {
            const updated = await client.query(`UPDATE users SET currently_owed = currently_owed + $1,
                lifetime_earnings = lifetime_earnings + $1, updated_at = NOW()
                WHERE id = $2 RETURNING currently_owed`, [partnerEarned, partner.id]);
            owed = Number(updated.rows[0].currently_owed);
        }
    }
    return {
        asin: order.asin || '', productName, subtag: sourceId, ascsubtag, trackingId, reportedLinkId: order.linkId, linkId,
        userId: partner?.id, rawCommission, partnerEarned,
        attributionReason: reason,
        partnerName: partner?.name ?? 'Platform / Unattributed',
        commissionRate: partner && !alreadyRecorded ? `${Math.round(rate * 100)}%` : null,
        newCurrentlyOwed: owed, status: partner ? 'attributed' : 'unattributed_recorded', alreadyRecorded,
        addedRevenue: previous ? 0 : revenue,
    };
}

export async function saveAmazonReport({ orders, month, sourceCsv }) {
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
        orders = parseAmazonCsv(csv).orders;
        fileKey = createHash('sha256').update(JSON.stringify([reportMonth.toLowerCase(), csv])).digest('hex');
    }

    if (!Array.isArray(orders) || !orders.length || orders.some(row => !row || typeof row !== 'object')) {
        throw new AmazonReportError('The report must contain at least one order row.');
    }
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const recorded = new Map();
        if (fileKey) {
            // Serialize simultaneous confirmations of the same report, including late partner assignments.
            await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [fileKey]);
            const { rows } = await client.query(`SELECT e.import_key, e.id AS report_id, e.user_id,
                    e.link_id, e.commission_amount, u.id, u.name, u.commission_rate, u.currently_owed
                FROM earnings_reports e LEFT JOIN users u ON u.id = e.user_id
                WHERE e.import_key LIKE $1`, [`${fileKey}:%`]);
            for (const row of rows) recorded.set(row.import_key, row);
            // A newer parser can recognize previously skipped lines. The old ledger used row
            // ordinals, so applying a shifted ordinal could credit a sale a second time.
            if (rows.length && (rows.length !== orders.length || !orders.every((_, i) => recorded.has(`${fileKey}:${i}`)))) {
                throw new AmazonReportError('This file already has a different set of recorded rows for this month. Review the existing report before importing it again.', 409);
            }
        }
        const tagNames = orders.map(order => String(order.trackingId || order.ascsubtag || order.subtag || '').trim().toLowerCase());
        const tags = await client.query(`SELECT t.tag, t.country_code, u.id, u.name, u.commission_rate
            FROM partner_amazon_tracking_ids t LEFT JOIN users u ON u.id = t.user_id AND u.role != 'admin'
            WHERE t.tag = ANY($1::text[])`, [[...new Set(tagNames)]]);
        const tagOwners = new Map(tags.rows.map(row => [row.tag, row]));
        const results = [];
        for (const [index, order] of orders.entries()) {
            const importKey = fileKey && `${fileKey}:${index}`;
            results.push(await recordOrder(client, order, reportMonth, importKey, tagOwners, recorded.get(importKey)));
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
