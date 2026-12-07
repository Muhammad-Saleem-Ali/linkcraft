import { query } from '../db/index.js';
import { getPartnerPerformance } from '../services/partnerPerformance.js';
import { formatPkr } from '../../utils/currency.js';

export async function getOverviewStats(req, res) {
    try {
        const userId = req.user?.id;
        if (!userId) {
            return res.json({
                success: true,
                stats: {
                    views: 0,
                    clicks: 0,
                    links: 0,
                    conversion: '0.0%',
                    currentlyOwed: 0.0,
                    lifetimeEarnings: 0.0,
                    totalPaidOut: 0.0,
                    todayViews: 0,
                    todayClicks: 0,
                    todayLinks: 0,
                    last7DaysViews: 0,
                    last7DaysClicks: 0,
                    monthlyPending: [],
                    bestPerformers: [],
                    recentLinks: [],
                },
            });
        }
        const performance = await getPartnerPerformance(userId);
        if (!performance) return res.status(404).json({ success: false, error: 'User not found' });
        const { rows: [traffic] } = await query(`SELECT COUNT(*)::int AS last_week_clicks,
            COUNT(*) FILTER (WHERE created_at >= CURRENT_DATE)::int AS today_clicks
            FROM link_clicks WHERE user_id = $1 AND created_at >= CURRENT_DATE - 6`, [userId]);
        // 3. Best performers for this user
        const bestPerformersRes = await query(`SELECT name as title, clicks, views,
        CASE WHEN views > 0 THEN ROUND((clicks::numeric / views::numeric * 100), 1) || '%' ELSE '0.0%' END as conv
       FROM affiliate_links
       WHERE user_id = $1 AND status != 'revoked'
       ORDER BY clicks DESC, views DESC
       LIMIT 7`, [userId]);
        // 4. Recent links for this user
        const recentLinksRes = await query(`SELECT id, short_slug as "shortSlug", name as title, views, clicks, country
       FROM affiliate_links
       WHERE user_id = $1 AND status != 'revoked'
       ORDER BY created_at DESC
       LIMIT 5`, [userId]);
        // 5. Monthly breakdown from real earnings reports
        const monthlyReports = await query(`SELECT month, status,
            CASE WHEN NOT BOOL_OR(import_key IS NOT NULL AND pkr_per_unit IS NULL)
                THEN SUM(commission_amount) END AS amount
       FROM earnings_reports
       WHERE user_id = $1
       GROUP BY month, status
       ORDER BY MAX(created_at) DESC LIMIT 5`, [userId]);
        const monthlyPending = monthlyReports.rows.map(r => ({
            month: r.month,
            status: r.status === 'paid' ? 'Paid' : 'Pending',
            amount: r.amount === null ? null : Number(r.amount),
            statusType: r.status === 'paid' ? 'success' : 'warning',
        }));
        return res.json({
            success: true,
            stats: {
                ...performance,
                todayClicks: traffic.today_clicks,
                last7DaysClicks: traffic.last_week_clicks,
                monthlyPending,
                bestPerformers: bestPerformersRes.rows,
                recentLinks: recentLinksRes.rows,
            },
        });
    }
    catch (err) {
        console.error('getOverviewStats error:', err);
        return res.status(500).json({ success: false, error: err.message });
    }
}
export async function getChartData(req, res) {
    try {
        const userId = req.user?.id;
        const { range = '7-Day Trends' } = req.query;
        let labels;
        let series1;
        let series2;
        const monthlyLocal = range === 'Monthly'
            ? await query(`SELECT date_trunc('month', created_at) AS period,
                    to_char(date_trunc('month', created_at), 'Mon YYYY') AS label, COUNT(*)::int AS clicks
                FROM link_clicks WHERE user_id = $1 GROUP BY period ORDER BY period DESC LIMIT 6`, [userId])
            : null;
        if (monthlyLocal?.rows.length) {
            const periods = monthlyLocal.rows.reverse();
            labels = periods.map(row => row.label);
            series1 = { name: 'LinkCraft clicks', color: '#06B6D4', values: periods.map(row => row.clicks) };
        } else if (range === 'Revenue' || range === 'Monthly') {
            // Tracking-ID summaries have a reporting month, but no day or per-product breakdown.
            const { rows } = await query(`SELECT month, SUM(reported_clicks) AS clicks,
                    SUM(revenue_amount) AS revenue, SUM(commission_amount) AS commission,
                    BOOL_OR(import_key IS NOT NULL AND pkr_per_unit IS NULL) AS conversion_pending,
                    MAX(created_at) AS imported_at
                FROM earnings_reports WHERE user_id = $1
                GROUP BY month`, [userId]);
            const dateFor = row => {
                const month = Date.parse('1 ' + row.month);
                return Number.isFinite(month) ? month : new Date(row.imported_at).getTime();
            };
            const periods = rows.filter(row => range === 'Revenue' ? !row.conversion_pending : row.clicks !== null)
                .sort((a, b) => dateFor(a) - dateFor(b)).slice(-6);
            labels = periods.map(row => row.month);
            if (range === 'Revenue') {
                series1 = { name: 'Reported sales (PKR)', color: '#10B981', values: periods.map(row => Number(row.revenue)) };
                series2 = { name: 'Your commission (PKR)', color: '#06B6D4', values: periods.map(row => Number(row.commission)) };
            } else {
                series1 = { name: 'Amazon-reported clicks', color: '#06B6D4', values: periods.map(row => Number(row.clicks)) };
            }
        } else if (range === 'Top Products') {
            const { rows } = await query(`SELECT name, clicks FROM affiliate_links
                WHERE user_id = $1 AND status != 'revoked' ORDER BY clicks DESC, name LIMIT 6`, [userId]);
            labels = rows.map(row => row.name);
            series1 = { name: 'Product clicks', color: '#06B6D4', values: rows.map(row => Number(row.clicks)) };
        } else {
            const { rows } = await query(`SELECT TO_CHAR(d.day, 'Mon DD') AS label, COUNT(c.id)::int AS clicks
                FROM generate_series(CURRENT_DATE - 6, CURRENT_DATE, INTERVAL '1 day') AS d(day)
                LEFT JOIN link_clicks c ON c.user_id = $1 AND c.created_at >= d.day
                    AND c.created_at < d.day + INTERVAL '1 day'
                GROUP BY d.day ORDER BY d.day`, [userId]);
            labels = rows.map(row => row.label);
            series1 = { name: 'LinkCraft clicks', color: '#06B6D4', values: rows.map(row => row.clicks) };
        }
        const values = [...series1.values, ...(series2?.values || [])];
        const minY = Math.min(0, ...values);
        const maxY = Math.max(minY === 0 ? 1 : 0, ...values);
        return res.json({ success: true, data: {
            labels, minY, maxY, series1, series2,
            yTicks: [1, 0.75, 0.5, 0.25, 0].map(part => Number((minY + (maxY - minY) * part).toFixed(2))),
        } });
    }
    catch (err) {
        console.error('getChartData error:', err);
        return res.status(500).json({ success: false, error: err.message });
    }
}
const countryAliases = {
    US: ['US', 'USA', 'UNITED STATES', 'UNITED STATES OF AMERICA', '🇺🇸'],
    GB: ['GB', 'UK', 'UNITED KINGDOM', '🇬🇧'],
};
function reportCountry(value) {
    const raw = String(value || '').trim();
    return Object.keys(countryAliases).find(code => countryAliases[code].includes(raw.toUpperCase())) || raw || 'Unspecified';
}

export async function getEarnings(req, res) {
    try {
        const userId = req.user?.id;
        if (!userId) {
            return res.json({ success: true, reports: [], availableMonths: [] });
        }
        const { month, country = 'All countries' } = req.query;
        let sql = `SELECT * FROM earnings_reports WHERE user_id = $1`;
        const params = [userId];
        if (month && month !== 'All months' && month !== 'all') {
            // Support matching both full month ("December 2026") and short month ("Dec 2026")
            const parts = String(month).trim().split(/\s+/);
            const shortMonthPrefix = parts[0] ? parts[0].slice(0, 3) : '';
            const yearPart = parts[1] || '';
            if (shortMonthPrefix && yearPart) {
                params.push(`${shortMonthPrefix}%${yearPart}`);
                sql += ` AND month ILIKE $${params.length}`;
            } else {
                params.push(month);
                sql += ` AND LOWER(month) = LOWER($${params.length})`;
            }
        }
        if (country && country !== 'All countries') {
            const code = reportCountry(country);
            params.push(countryAliases[code] || [code.toUpperCase()]);
            sql += ` AND COALESCE(NULLIF(UPPER(TRIM(country)), ''), 'UNSPECIFIED') = ANY($${params.length}::text[])`;
        }
        sql += ` ORDER BY created_at DESC`;
        const result = await query(sql, params);

        const monthsRes = await query(
            `SELECT month, country FROM earnings_reports WHERE user_id = $1 GROUP BY month, country ORDER BY MAX(created_at) DESC`,
            [userId]
        );

        return res.json({
            success: true,
            month: month || 'All months',
            country,
            availableMonths: [...new Set(monthsRes.rows.map(r => r.month))],
            availableCountries: [...new Set(monthsRes.rows.map(r => reportCountry(r.country)))].sort(),
            reports: result.rows.map(r => {
                const conversionPending = r.import_key != null && r.pkr_per_unit == null;
                return {
                    id: r.id,
                    month: r.month,
                    productName: r.product_name,
                    orderedCount: r.ordered_count,
                    shippedCount: r.shipped_count,
                    returnedCount: r.returned_count,
                    reportedClicks: r.reported_clicks == null ? null : Number(r.reported_clicks),
                    revenueAmount: conversionPending || r.revenue_amount == null ? null : Number(r.revenue_amount),
                    commissionAmount: conversionPending || r.commission_amount == null ? null : Number(r.commission_amount),
                    grossEarningsAmount: conversionPending || r.gross_earnings_amount == null ? null : Number(r.gross_earnings_amount),
                    returnedRevenueAmount: conversionPending || r.returned_revenue_amount == null ? null : Number(r.returned_revenue_amount),
                    returnedEarningsAmount: conversionPending || r.returned_earnings_amount == null ? null : Number(r.returned_earnings_amount),
                    conversionPending,
                    status: r.status,
                    country: reportCountry(r.country),
                };
            }),
        });
    }
    catch (err) {
        console.error('getEarnings error:', err);
        return res.status(500).json({ success: false, error: err.message });
    }
}
export async function getPayouts(req, res) {
    try {
        const userId = req.user?.id;
        if (!userId) {
            return res.json({ success: true, totalPaidOut: 0, payouts: [] });
        }
        const result = await query(`SELECT * FROM payouts WHERE user_id = $1 ORDER BY created_at DESC`, [userId]);
        const userRes = await query('SELECT total_paid_out FROM users WHERE id = $1', [userId]);
        const totalPaid = userRes.rows.length > 0 ? parseFloat(userRes.rows[0].total_paid_out || 0) : 0;
        return res.json({
            success: true,
            totalPaidOut: totalPaid,
            payouts: result.rows.map(r => ({
                id: r.id,
                payoutTag: r.payout_tag,
                amount: formatPkr(r.amount),
                amountPkr: Number(r.amount),
                paidAt: r.paid_at,
                status: r.status === 'paid' ? 'Paid' : 'Pending',
                date: r.paid_at ? new Date(r.paid_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'Pending',
                flags: r.countries,
                covers: `Covers ${r.month_covered}`,
                receiptTitle: r.receipt_title,
            })),
        });
    }
    catch (err) {
        console.error('getPayouts error:', err);
        return res.status(500).json({ success: false, error: err.message });
    }
}
export async function requestPayout(req, res) {
    try {
        const userId = req.user?.id;
        if (!userId) {
            return res.status(401).json({ success: false, error: 'Unauthorized: Please log in' });
        }
        const { amount, monthCovered = 'Current Owed' } = req.body;
        const userRes = await query(`SELECT currently_owed, EXISTS (
            SELECT 1 FROM earnings_reports WHERE user_id = $1 AND import_key IS NOT NULL AND pkr_per_unit IS NULL
        ) AS conversion_pending FROM users WHERE id = $1`, [userId]);
        if (userRes.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'User not found' });
        }
        if (userRes.rows[0].conversion_pending) {
            return res.status(409).json({ success: false, error: 'A report is awaiting PKR conversion. Ask your administrator to re-import it before requesting a payout.' });
        }
        const currentlyOwed = parseFloat(userRes.rows[0].currently_owed || 0);
        const requestedAmount = Number(amount ?? currentlyOwed);
        if (!Number.isFinite(requestedAmount) || requestedAmount <= 0) {
            return res.status(400).json({ success: false, error: 'A payout requires a positive PKR balance.' });
        }
        if (requestedAmount > currentlyOwed) {
            return res.status(409).json({ success: false, error: 'The requested payout exceeds your current PKR balance.' });
        }
        const payoutId = `tx-${Date.now()}`;
        const payoutTag = `PAYOUT#${Math.floor(200 + Math.random() * 800)}`;
        await query(`INSERT INTO payouts (id, payout_tag, user_id, amount, status, month_covered, countries, payment_method, receipt_title)
       VALUES ($1, $2, $3, $4, 'pending', $5, '🇺🇸 US', 'Direct Bank Transfer', $6)`, [payoutId, payoutTag, userId, requestedAmount, monthCovered, `Payout request — ${payoutTag}`]);
        return res.status(201).json({
            success: true,
            message: 'Payout request submitted successfully and queued for admin review',
            payoutId,
            payoutTag,
        });
    }
    catch (err) {
        console.error('requestPayout error:', err);
        return res.status(500).json({ success: false, error: err.message });
    }
}
export async function updateProfile(req, res) {
    try {
        const userId = req.user?.id;
        if (!userId) {
            return res.status(401).json({ success: false, error: 'Unauthorized: Please log in' });
        }
        const { fullName, phone, bankName, accountTitle, iban, storeSlug, isPageLive } = req.body;
        const updates = [];
        const values = [];
        if (fullName !== undefined) {
            values.push(fullName);
            updates.push(`name = $${values.length}`);
        }
        if (phone !== undefined) {
            values.push(phone);
            updates.push(`phone = $${values.length}`);
        }
        if (bankName !== undefined) {
            values.push(bankName);
            updates.push(`bank_name = $${values.length}`);
        }
        if (accountTitle !== undefined) {
            values.push(accountTitle);
            updates.push(`account_title = $${values.length}`);
        }
        if (iban !== undefined) {
            values.push(iban);
            updates.push(`iban = $${values.length}`);
        }
        if (storeSlug !== undefined) {
            values.push(storeSlug.toLowerCase().replace(/[^a-z0-9]/g, ''));
            updates.push(`store_slug = $${values.length}`);
        }
        if (isPageLive !== undefined) {
            values.push(Boolean(isPageLive));
            updates.push(`is_page_live = $${values.length}`);
        }
        if (updates.length === 0) {
            return res.status(400).json({ success: false, error: 'No fields provided to update' });
        }
        values.push(userId);
        const sql = `UPDATE users SET ${updates.join(', ')}, updated_at = NOW() WHERE id = $${values.length} RETURNING *`;
        const result = await query(sql, values);
        return res.json({ success: true, message: 'Profile updated successfully', user: result.rows[0] });
    }
    catch (err) {
        console.error('updateProfile error:', err);
        return res.status(500).json({ success: false, error: err.message });
    }
}
export async function generatePairingCode(req, res) {
    try {
        const userId = req.user?.id;
        if (!userId) {
            return res.status(401).json({ success: false, error: 'Unauthorized: Please log in' });
        }
        const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
        let code = '';
        for (let i = 0; i < 6; i++) {
            code += chars.charAt(Math.floor(Math.random() * chars.length));
        }
        const expiresAt = new Date(Date.now() + 120 * 1000); // 2 minutes
        await query(`INSERT INTO pairing_codes (user_id, code, expires_at) VALUES ($1, $2, $3)`, [userId, code, expiresAt]);
        return res.json({
            success: true,
            code,
            expiresAt: expiresAt.toISOString(),
            expiresInSeconds: 120,
        });
    }
    catch (err) {
        console.error('generatePairingCode error:', err);
        return res.status(500).json({ success: false, error: err.message });
    }
}
export async function getLinkedWhatsAppAccounts(req, res) {
    try {
        const userId = req.user?.id;
        if (!userId) {
            return res.json({ success: true, accounts: [] });
        }
        const result = await query(`SELECT id, name, phone_or_lid as phone, tag, status, created_at as "createdAt"
       FROM linked_accounts
       WHERE user_id = $1
       ORDER BY created_at DESC`, [userId]);
        return res.json({ success: true, accounts: result.rows });
    }
    catch (err) {
        console.error('getLinkedWhatsAppAccounts error:', err);
        return res.status(500).json({ success: false, error: err.message });
    }
}
export async function deleteLinkedWhatsAppAccount(req, res) {
    try {
        const userId = req.user?.id;
        if (!userId) {
            return res.status(401).json({ success: false, error: 'Unauthorized' });
        }
        const { id } = req.params;
        const result = await query(`DELETE FROM linked_accounts WHERE id = $1 AND user_id = $2 RETURNING id`, [id, userId]);
        if (result.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Linked account not found' });
        }
        return res.json({ success: true, message: 'Account unlinked successfully' });
    }
    catch (err) {
        console.error('deleteLinkedWhatsAppAccount error:', err);
        return res.status(500).json({ success: false, error: err.message });
    }
}
