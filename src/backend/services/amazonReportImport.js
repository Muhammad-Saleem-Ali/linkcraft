import { createHash } from 'node:crypto';
import { pool } from '../db/index.js';
import { amazonPartnerShare, convertToPkr, parseAmazonCsv } from '../../utils/amazonCsv.js';
import { AmazonReportError, currentPkrExchange, reportCurrency } from './amazonExchangeRate.js';

export { AmazonReportError };

function reportPeriod(order, month, country) {
    // A Tracking ID summary can cover its entire reporting month, even if a date column is present.
    const monthStart = /^[A-Za-z]{3} \d{4}$/.test(month) ? Date.parse(`1 ${month} 00:00:00 GMT`) : NaN;
    if (!Number.isFinite(monthStart)) return null;
    if (order.reportType === 'tracking-summary' || !order.date) {
        const end = new Date(monthStart);
        end.setUTCMonth(end.getUTCMonth() + 1);
        return { start: monthStart, end: end.getTime() };
    }

    let day = String(order.date).trim();
    const localDate = /^(\d{1,2})([/.])(\d{1,2})\2(\d{4})$/.exec(day);
    if (localDate) {
        const [, first, , second, year] = localDate;
        if (country === 'US') day = `${year}-${first.padStart(2, '0')}-${second.padStart(2, '0')}`;
        if (['GB', 'DE', 'FR', 'IT', 'ES'].includes(country)) day = `${year}-${second.padStart(2, '0')}-${first.padStart(2, '0')}`;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !new Date(monthStart).toISOString().startsWith(day.slice(0, 7))) return null;
    const start = Date.parse(day + 'T00:00:00Z');
    if (!Number.isFinite(start) || new Date(start).toISOString().slice(0, 10) !== day) return null;
    return { start, end: start + 86_400_000 };
}

export async function resolveAmazonRecipient(client, order, tagOwner, month, recordedAt) {
    const claimedAt = tagOwner?.platform_claimed_at;
    if (claimedAt && recordedAt && new Date(recordedAt) <= new Date(claimedAt)) {
        return { reason: 'This row was recorded as unassigned before the platform tracking ID was assigned to a partner.' };
    }
    const claimTime = claimedAt ? new Date(claimedAt).getTime() : null;
    const period = claimedAt ? reportPeriod(order, month, tagOwner.country_code) : null;
    const partnerFromTag = tagOwner?.id && (!claimedAt || period?.start > claimTime) ? tagOwner : null;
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
            const { rows: [owner] } = await client.query(`SELECT u.id, u.name, u.commission_rate, u.currently_owed
                FROM affiliate_links l JOIN users u ON u.id = l.user_id
                WHERE l.id = $1 AND u.role != 'admin'`, [linkId]);
            const matchesLink = owner && compositeIds.every(value => value === `${owner.id}__${linkId}`);
            const wasShared = claimedAt && period?.end <= claimTime;
            if (matchesLink && (!tagOwner?.id || tagOwner.id === owner.id || wasShared)) {
                return { partner: owner, linkId, reason: 'Matched the creator of the generated link.' };
            }
        }
        return { reason: 'The link identifiers could not be verified against a single creator.' };
    }
    if (partnerFromTag) return { partner: partnerFromTag, reason: 'Matched the partner’s Amazon tracking ID.' };
    if (claimedAt) return { reason: 'This row does not identify a reporting period entirely after the platform tracking ID was assigned.' };
    if (tagOwner || /^(other|unknown)$/i.test(trackingId || subtag)) {
        return { reason: 'This tracking ID groups sales without identifying a partner.' };
    }
    return { reason: 'The row has no recognized partner tracking ID or generated link ID.' };
}

function numberField(value, fallback) {
    if (value == null || value === '' || value === '-') return fallback;
    const number = Number(value);
    if (!Number.isSafeInteger(Math.round(Math.abs(number) * 100))) {
        throw new AmazonReportError('One of the imported amounts or counts is invalid or too large.');
    }
    return number;
}

async function reportExchange(currency, saved) {
    if (!saved) return currentPkrExchange(currency);
    if (saved.source_currency !== currency) {
        throw new AmazonReportError(`This report was already imported in ${saved.source_currency}. Select that currency to retry.`, 409);
    }
    return { sourceCurrency: currency, pkrPerUnit: Number(saved.pkr_per_unit),
        rateDate: saved.rate_date ?? null, rateSource: saved.rate_source ?? 'Previously recorded' };
}

async function recordOrder(client, order, month, importKey, tagOwners, previous, exchange) {
    const trackingId = (order.trackingId || '').trim();
    const ascsubtag = (order.ascsubtag || order.subtag || '').trim();
    const sourceId = ascsubtag || trackingId || order.linkId || '';
    const tagOwner = tagOwners.get((trackingId || ascsubtag).toLowerCase());
    const sourceCommission = numberField(order.commission ?? order.commissionAmount, 0);
    const revenue = convertToPkr(numberField(order.revenue ?? order.revenueAmount, 0), exchange.pkrPerUnit);
    const rawCommission = convertToPkr(sourceCommission, exchange.pkrPerUnit);
    const returnedEarnings = order.returnedEarnings == null ? null
        : convertToPkr(Math.abs(numberField(order.returnedEarnings, 0)), exchange.pkrPerUnit);
    const returnedRevenue = order.returnedRevenue == null ? null
        : convertToPkr(Math.abs(numberField(order.returnedRevenue, 0)), exchange.pkrPerUnit);
    const clicks = order.clicks == null ? null : Math.max(0, Math.round(numberField(order.clicks, 0)));
    const productName = order.productName || order.title || (sourceId ? `Amazon Store Summary (${sourceId})` : `Amazon Item (${order.asin || 'General'})`);
    // Retrying a file imported by the old recipient picker must preserve the original payout.
    const { partner, linkId = null, reason } = previous?.user_id
        ? { partner: previous, linkId: previous.link_id, reason: 'Previously credited to this partner.' }
        : await resolveAmazonRecipient(client, order, tagOwner, month, previous?.created_at);
    // Old imports saved source amounts directly into PKR columns. Only an exact replay
    // supplies the missing currency, rate and reported metrics for that ledger row.
    const corrected = Boolean(previous && previous.pkr_per_unit == null);
    const alreadyRecorded = Boolean(previous && !corrected && (previous.user_id || !partner));
    const rate = Number(partner?.commission_rate ?? 0.70);
    const oldCredit = previous?.user_id ? Number(previous.commission_amount) : 0;
    const sourceShare = corrected && previous.user_id ? oldCredit : amazonPartnerShare(sourceCommission, partner ? rate : 0);
    const partnerEarned = alreadyRecorded ? oldCredit : convertToPkr(sourceShare, exchange.pkrPerUnit);
    const creditedDelta = Number((partnerEarned - oldCredit).toFixed(2));
    let owed = Number(partner?.currently_owed || 0);
    if (!alreadyRecorded) {
        const country = tagOwner?.country_code || previous?.country || order.country || 'US';
        const status = previous?.user_id ? previous.status : partner ? 'active' : 'unattributed';
        const ordered = Math.max(0, Math.round(numberField(order.orderedCount ?? order.ordered, 1)));
        const shipped = Math.max(0, Math.round(numberField(order.shippedCount ?? order.shipped, ordered)));
        const returned = Math.max(0, Math.round(numberField(order.returnedCount ?? order.returned, 0)));
        const values = [partner?.id ?? null, linkId, revenue, partner ? partnerEarned : rawCommission,
            status, country, clicks, rawCommission, returnedEarnings,
            exchange.sourceCurrency, exchange.pkrPerUnit, returnedRevenue, exchange.rateDate, exchange.rateSource,
            ordered, shipped, returned];
        if (previous) {
            await client.query(`UPDATE earnings_reports SET user_id = $1, link_id = $2,
                revenue_amount = $3, commission_amount = $4, status = $5, country = $6,
                reported_clicks = $7, gross_earnings_amount = $8, returned_earnings_amount = $9,
                source_currency = $10, pkr_per_unit = $11, returned_revenue_amount = $12,
                rate_date = $13, rate_source = $14, ordered_count = $15, shipped_count = $16,
                returned_count = $17 WHERE id = $18`, [...values, previous.report_id]);
        } else {
            await client.query(`INSERT INTO earnings_reports
                (user_id, link_id, revenue_amount, commission_amount, status, country, reported_clicks,
                 gross_earnings_amount, returned_earnings_amount, source_currency, pkr_per_unit, returned_revenue_amount,
                 rate_date, rate_source, ordered_count, shipped_count, returned_count, month, product_name, import_key)
                VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)`,
                [...values, month, productName, importKey]);
        }
        if (partner && creditedDelta !== 0) {
            const updated = await client.query(`UPDATE users SET currently_owed = currently_owed + $1,
                lifetime_earnings = lifetime_earnings + $1, updated_at = NOW()
                WHERE id = $2 RETURNING currently_owed`, [creditedDelta, partner.id]);
            owed = Number(updated.rows[0].currently_owed);
        }
    }
    return {
        asin: order.asin || '', productName, subtag: sourceId, ascsubtag, trackingId, reportedLinkId: order.linkId, linkId,
        userId: partner?.id, rawCommission, partnerEarned,
        attributionReason: reason,
        partnerName: partner?.name ?? 'Platform / Unattributed',
        commissionRate: partner && !previous?.user_id ? `${Math.round(rate * 100)}%` : null,
        newCurrentlyOwed: owed, status: partner ? 'attributed' : 'unattributed_recorded', alreadyRecorded, corrected,
        creditedDelta, addedRevenue: alreadyRecorded ? 0 : Number((revenue - Number(previous?.revenue_amount || 0)).toFixed(2)),
    };
}

function reportingMonth(month) {
    const monthFormat = { month: 'short', year: 'numeric', timeZone: 'UTC' };
    let reportMonth = String(month || new Date().toLocaleString('en-US', monthFormat)).trim().replace(/\s+/g, ' ');
    if (!reportMonth || reportMonth.length > 50) throw new AmazonReportError('Enter the reporting month.');
    // The dashboard and older imports accept both "December 2026" and "Dec 2026".
    if (/^[a-z]+ \d{4}$/i.test(reportMonth)) {
        const period = new Date(`1 ${reportMonth} 00:00:00 GMT`);
        if (Number.isFinite(period.getTime())) reportMonth = period.toLocaleString('en-US', monthFormat);
    }
    return reportMonth;
}

function normalizedCsv(sourceCsv) {
    if (typeof sourceCsv !== 'string') throw new AmazonReportError('Invalid CSV content.');
    return sourceCsv.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
}

function reportKey(month, source) {
    return createHash('sha256').update(JSON.stringify([month.toLowerCase(), source])).digest('hex');
}

export async function getReportExchangeQuote({ month, sourceCsv, sourceCurrency }) {
    const currency = reportCurrency(sourceCurrency);
    const key = reportKey(reportingMonth(month), normalizedCsv(sourceCsv));
    const { rows } = await pool.query(`SELECT source_currency, pkr_per_unit, rate_date::text, rate_source
        FROM earnings_reports WHERE import_key = $1 AND pkr_per_unit IS NOT NULL`, [`${key}:0`]);
    return reportExchange(currency, rows[0]);
}

export async function saveAmazonReport({ orders, month, sourceCsv, sourceCurrency, pkrPerUnit }) {
    const currency = reportCurrency(sourceCurrency);
    const reportMonth = reportingMonth(month);
    let fileKey = null;
    if (sourceCsv !== undefined) {
        const csv = normalizedCsv(sourceCsv);
        try {
            orders = parseAmazonCsv(csv).orders;
        } catch (error) {
            if (error instanceof RangeError) throw new AmazonReportError(error.message);
            throw error;
        }
        fileKey = reportKey(reportMonth, csv);
    }

    if (!Array.isArray(orders) || !orders.length || orders.some(row => !row || typeof row !== 'object')) {
        throw new AmazonReportError('The report must contain at least one order row.');
    }
    if (!fileKey) fileKey = reportKey(reportMonth, orders);
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const recorded = new Map();
        // Serialize simultaneous confirmations of the same report, including late partner assignments.
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [fileKey]);
        const { rows } = await client.query(`SELECT e.import_key, e.id AS report_id, e.user_id, e.created_at,
                e.link_id, e.commission_amount, e.revenue_amount, e.country, e.status, e.source_currency, e.pkr_per_unit,
                e.rate_date::text, e.rate_source,
                u.id, u.name, u.commission_rate, u.currently_owed
            FROM earnings_reports e LEFT JOIN users u ON u.id = e.user_id
            WHERE e.import_key LIKE $1`, [`${fileKey}:%`]);
        for (const row of rows) recorded.set(row.import_key, row);
        // A newer parser can recognize previously skipped lines. The old ledger used row
        // ordinals, so applying a shifted ordinal could credit a sale a second time.
        if (rows.length && (rows.length !== orders.length || !orders.every((_, i) => recorded.has(`${fileKey}:${i}`)))) {
            throw new AmazonReportError('This file already has a different set of recorded rows for this month. Review the existing report before importing it again.', 409);
        }
        const exchange = await reportExchange(currency, rows.find(row => row.pkr_per_unit != null));
        // The browser can assert what the administrator previewed, but cannot set the ledger rate.
        if (pkrPerUnit != null && Number(pkrPerUnit) !== exchange.pkrPerUnit) {
            throw new AmazonReportError('The previewed exchange rate has changed. Refresh the rate and confirm the import again.', 409);
        }
        const tagNames = orders.map(order => String(order.trackingId || order.ascsubtag || order.subtag || '').trim().toLowerCase());
        const tags = await client.query(`SELECT t.tag, t.country_code, t.platform_claimed_at, u.id, u.name, u.commission_rate, u.currently_owed
            FROM partner_amazon_tracking_ids t LEFT JOIN users u ON u.id = t.user_id AND u.role != 'admin'
            WHERE t.tag = ANY($1::text[])`, [[...new Set(tagNames)]]);
        if (!month && tags.rows.some(row => row.platform_claimed_at)) {
            throw new AmazonReportError('Select the original reporting month for this previously shared tracking ID.');
        }
        const tagOwners = new Map(tags.rows.map(row => [row.tag, row]));
        const results = [];
        for (const [index, order] of orders.entries()) {
            const importKey = `${fileKey}:${index}`;
            results.push(await recordOrder(client, order, reportMonth, importKey, tagOwners, recorded.get(importKey), exchange));
        }
        const attributedCount = results.filter(row => row.status === 'attributed').length;
        const unattributedCount = results.length - attributedCount;
        const duplicateCount = results.filter(row => row.alreadyRecorded).length;
        const correctedCount = results.filter(row => row.corrected).length;
        const newCredit = results.reduce((sum, row) => sum + row.creditedDelta, 0);
        const newRevenue = results.reduce((sum, row) => sum + row.addedRevenue, 0);
        await client.query('COMMIT');
        return {
            success: true, month: reportMonth, ...exchange, attributedCount, unattributedCount, duplicateCount, correctedCount,
            totalRevenueImported: Number(newRevenue.toFixed(2)), totalCommissionImported: Number(newCredit.toFixed(2)),
            message: `${attributedCount} row(s) assigned to partners, ${unattributedCount} unassigned. New partner credit: ${newCredit.toFixed(2)}.`,
            orders: results, results,
        };
    } catch (error) {
        await client.query('ROLLBACK');
        if (error.code === '22003') throw new AmazonReportError('An amount or count exceeds the ledger limit. Check the report and exchange rate.');
        throw error;
    } finally {
        client.release();
    }
}
