import bcrypt from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import { AmazonReportError, getReportExchangeQuote, saveAmazonReport } from '../services/amazonReportImport.js';
import { assignPartnerTrackingIds, parseTrackingAssignments, PartnerTrackingError } from '../services/partnerTrackingIds.js';
import { partnerAwaitingConversion, unconvertedReport } from '../services/partnerPerformance.js';
import { query, withTransaction } from '../db/index.js';
import { formatPkr } from '../../utils/currency.js';
import { refreshMarketplacesFromDb, parseAmazonUrl, detectMarketplace } from '../utils/amazon.js';
import { getLinkTrackingTag, refreshStoredAffiliateUrls } from '../services/linkTracking.js';

const partnerClicks = `COALESCE(NULLIF(SUM(l.clicks), 0),
    (SELECT SUM(e.reported_clicks) FROM earnings_reports e WHERE e.user_id = u.id), 0)::int`;

export async function getAdminOverview(req, res) {
    try {
        // 1. User metrics
        const userStats = await query(`
      SELECT
        COUNT(*)::int as total_users,
        COUNT(CASE WHEN status = 'active' THEN 1 END)::int as active_users,
        COUNT(CASE WHEN status = 'pending' THEN 1 END)::int as pending_users,
        COUNT(CASE WHEN status = 'suspended' THEN 1 END)::int as suspended_users,
        EXISTS (SELECT 1 FROM earnings_reports e WHERE e.user_id IS NOT NULL AND ${unconvertedReport}) AS conversion_pending,
        COALESCE(SUM(currently_owed), 0)::numeric as total_currently_owed,
        COALESCE(SUM(lifetime_earnings), 0)::numeric as total_lifetime_earnings,
        COALESCE(SUM(total_paid_out), 0)::numeric as total_paid_out
      FROM users WHERE role != 'admin'
    `);
        // 2. Links metrics
        const linkStats = await query(`
      WITH local AS (
        SELECT user_id, COUNT(*) AS links, SUM(views) AS views, SUM(clicks) AS clicks
        FROM affiliate_links GROUP BY user_id
      ), amazon AS (
        SELECT user_id, SUM(reported_clicks) AS clicks FROM earnings_reports
        WHERE user_id IS NOT NULL GROUP BY user_id
      )
      SELECT COALESCE(SUM(local.links), 0)::int AS total_links,
        COALESCE(SUM(local.views), 0)::int AS total_views,
        COALESCE(SUM(local.clicks), 0)::int AS local_clicks,
        COALESCE(SUM(COALESCE(NULLIF(local.clicks, 0), amazon.clicks)), 0)::int AS total_clicks
      FROM local FULL JOIN amazon USING (user_id)
    `);
        // 3. Payouts metrics
        const payoutStats = await query(`
      SELECT
        COUNT(CASE WHEN status = 'pending' THEN 1 END)::int as pending_payouts_count,
        COALESCE(SUM(CASE WHEN status = 'pending' THEN amount ELSE 0 END), 0)::numeric as pending_payouts_amount
      FROM payouts
    `);
        // 4. Top performing partners
        const topPartners = await query(`
      SELECT
        u.id, u.name, u.email, u.status, u.commission_rate,
        u.currently_owed, u.lifetime_earnings, ${partnerAwaitingConversion} AS conversion_pending,
        COUNT(l.id)::int as links_count,
        ${partnerClicks} as clicks_count
      FROM users u
      LEFT JOIN affiliate_links l ON u.id = l.user_id AND l.status != 'revoked'
      WHERE u.role != 'admin'
      GROUP BY u.id
      ORDER BY clicks_count DESC, u.lifetime_earnings DESC
      LIMIT 5
    `);
        const u = userStats.rows[0];
        const l = linkStats.rows[0];
        const p = payoutStats.rows[0];
        const conversionRate = l.total_views > 0
            ? ((l.local_clicks / l.total_views) * 100).toFixed(1) + '%'
            : '0.0%';
        return res.json({
            success: true,
            metrics: {
                totalAffiliates: u.total_users,
                activeAffiliates: u.active_users,
                pendingAffiliates: u.pending_users,
                suspendedAffiliates: u.suspended_users,
                totalLinks: l.total_links,
                totalViews: l.total_views,
                totalClicks: l.total_clicks,
                conversionRate,
                totalCurrentlyOwed: u.conversion_pending ? null : Number(u.total_currently_owed),
                totalLifetimeEarnings: u.conversion_pending ? null : Number(u.total_lifetime_earnings),
                conversionPending: u.conversion_pending,
                totalPaidOut: parseFloat(u.total_paid_out),
                pendingPayoutsCount: p.pending_payouts_count,
                pendingPayoutsAmount: parseFloat(p.pending_payouts_amount),
                amazonPartnerTag: process.env.AMAZON_PARTNER_TAG || 'linkcraft-20',
            },
            topPartners: topPartners.rows.map(r => ({
                id: r.id,
                name: r.name,
                email: r.email,
                status: r.status,
                commissionRate: parseFloat(r.commission_rate),
                currentlyOwed: r.conversion_pending ? null : Number(r.currently_owed),
                lifetimeEarnings: r.conversion_pending ? null : Number(r.lifetime_earnings),
                linksCount: r.links_count,
                clicksCount: r.clicks_count,
            })),
        });
    }
    catch (err) {
        console.error('getAdminOverview error:', err);
        return res.status(500).json({ success: false, error: err.message });
    }
}
export async function getAllUsers(req, res) {
    try {
        const { status, search } = req.query;
        let sql = `
      SELECT
        u.id, u.name, u.email, u.phone, u.role, u.status,
        u.commission_rate, u.currently_owed, u.lifetime_earnings, u.total_paid_out,
        u.bank_name, u.account_title, u.iban, u.store_slug, u.is_page_live,
        u.created_at, ${partnerAwaitingConversion} AS conversion_pending,
        COUNT(l.id)::int as links_count,
        ${partnerClicks} as clicks_count
      FROM users u
      LEFT JOIN affiliate_links l ON u.id = l.user_id AND l.status != 'revoked'
      WHERE u.role != 'admin'
    `;
        const params = [];
        if (status && status !== 'all') {
            params.push(status);
            sql += ` AND u.status = $${params.length}`;
        }
        if (search) {
            params.push(`%${search}%`);
            sql += ` AND (u.name ILIKE $${params.length} OR u.email ILIKE $${params.length} OR u.store_slug ILIKE $${params.length})`;
        }
        sql += ` GROUP BY u.id ORDER BY u.created_at DESC`;
        const result = await query(sql, params);
        const users = result.rows.map(r => ({
            id: r.id,
            name: r.name,
            email: r.email,
            phone: r.phone,
            role: r.role,
            status: r.status,
            commissionRate: parseFloat(r.commission_rate),
            currentlyOwed: r.conversion_pending ? null : Number(r.currently_owed),
            lifetimeEarnings: r.conversion_pending ? null : Number(r.lifetime_earnings),
            totalPaidOut: parseFloat(r.total_paid_out),
            bankName: r.bank_name,
            accountTitle: r.account_title,
            iban: r.iban,
            storeSlug: r.store_slug,
            isPageLive: r.is_page_live,
            linksCount: r.links_count,
            clicksCount: r.clicks_count,
            createdAt: new Date(r.created_at).toLocaleDateString('en-US'),
        }));
        return res.json({ success: true, count: users.length, users });
    }
    catch (err) {
        console.error('getAllUsers error:', err);
        return res.status(500).json({ success: false, error: err.message });
    }
}
export async function updateUserStatus(req, res) {
    try {
        const id = req.params.id || req.params.userId || req.body?.userId;
        const { status } = req.body;
        const validStatuses = ['active', 'pending', 'suspended'];
        if (!status || !validStatuses.includes(status)) {
            return res.status(400).json({ success: false, error: 'Status must be one of: active, pending, suspended' });
        }
        const result = await query(`UPDATE users SET status = $1, updated_at = NOW() WHERE id = $2 RETURNING id, name, email, status`, [status, id]);
        if (result.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'User not found' });
        }
        const updatedUser = result.rows[0];
        return res.json({
            success: true,
            message: `User status updated to ${status}`,
            user: updatedUser,
        });
    }
    catch (err) {
        console.error('updateUserStatus error:', err);
        return res.status(500).json({ success: false, error: err.message });
    }
}
export async function updateUserCommission(req, res) {
    try {
        const id = req.params.id || req.params.userId || req.body?.userId;
        const { commissionRate } = req.body;
        const rate = parseFloat(commissionRate);
        if (isNaN(rate) || rate < 0 || rate > 1) {
            return res.status(400).json({ success: false, error: 'Commission rate must be a valid number between 0.00 and 1.00' });
        }
        const result = await query(`UPDATE users SET commission_rate = $1, updated_at = NOW() WHERE id = $2 RETURNING id, name, email, commission_rate`, [rate, id]);
        if (result.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'User not found' });
        }
        return res.json({
            success: true,
            message: `Commission rate updated to ${(rate * 100).toFixed(0)}%`,
            user: {
                id: result.rows[0].id,
                name: result.rows[0].name,
                email: result.rows[0].email,
                commissionRate: parseFloat(result.rows[0].commission_rate),
            },
        });
    }
    catch (err) {
        console.error('updateUserCommission error:', err);
        return res.status(500).json({ success: false, error: err.message });
    }
}
export async function resetPartnerPassword(req, res) {
    const password = req.body?.password;
    if (typeof password !== 'string' || password.length < 6) {
        return res.status(400).json({ success: false, error: 'Enter a password with at least 6 characters.' });
    }
    if (bcrypt.truncates(password)) {
        return res.status(400).json({ success: false, error: 'Use a password of 72 UTF-8 bytes or fewer.' });
    }

    const hash = await bcrypt.hash(password, 10);
    const result = await query(`UPDATE users SET password_hash = $1,
        session_version = session_version + 1, updated_at = NOW()
        WHERE id = $2 AND role != 'admin'`, [hash, req.params.userId]);
    if (!result.rowCount) {
        return res.status(404).json({ success: false, error: 'Partner account not found.' });
    }
    return res.json({ success: true });
}

export async function getPlatformReports(req, res) {
    try {
        // 1. Monthly Performance
        const monthlyReports = await query(`
      SELECT
        month,
        COALESCE(SUM(ordered_count), 0)::int as total_ordered,
        COALESCE(SUM(shipped_count), 0)::int as total_shipped,
        COALESCE(SUM(returned_count), 0)::int as total_returned,
        COUNT(*) FILTER (WHERE ${unconvertedReport})::int as pending_conversion_count,
        COALESCE(SUM(revenue_amount) FILTER (WHERE NOT (${unconvertedReport})), 0) as total_revenue,
        COALESCE(SUM(commission_amount) FILTER (WHERE user_id IS NOT NULL AND NOT (${unconvertedReport})), 0) as total_commission,
        COALESCE(SUM(commission_amount) FILTER (WHERE user_id IS NULL AND NOT (${unconvertedReport})), 0) as unassigned_earnings
      FROM earnings_reports e
      GROUP BY month
      ORDER BY MAX(created_at) DESC
    `);
        // 2. Country Breakdown
        const countryBreakdown = await query(`
      SELECT
        country,
        COALESCE(SUM(ordered_count), 0)::int as orders_count,
        COUNT(*) FILTER (WHERE ${unconvertedReport})::int as pending_conversion_count,
        COALESCE(SUM(revenue_amount) FILTER (WHERE NOT (${unconvertedReport})), 0) as revenue,
        COALESCE(SUM(commission_amount) FILTER (WHERE user_id IS NOT NULL AND NOT (${unconvertedReport})), 0) as commission,
        COALESCE(SUM(commission_amount) FILTER (WHERE user_id IS NULL AND NOT (${unconvertedReport})), 0) as unassigned_earnings
      FROM earnings_reports e
      GROUP BY country
      ORDER BY commission DESC, revenue DESC
    `);
        // 3. Top affiliate revenue drivers
        const topAffiliates = await query(`
      SELECT
        u.id, u.name, u.email,
        COALESCE(SUM(e.shipped_count), 0)::int as items_sold,
        COUNT(*) FILTER (WHERE ${unconvertedReport})::int as pending_conversion_count,
        COALESCE(SUM(e.revenue_amount) FILTER (WHERE NOT (${unconvertedReport})), 0) as revenue_generated,
        COALESCE(SUM(e.commission_amount) FILTER (WHERE NOT (${unconvertedReport})), 0) as commission_earned
      FROM users u
      JOIN earnings_reports e ON u.id = e.user_id
      WHERE u.role != 'admin'
      GROUP BY u.id
      ORDER BY commission_earned DESC, revenue_generated DESC
      LIMIT 10
    `);
        return res.json({
            success: true,
            monthly: monthlyReports.rows.map(r => ({
                month: r.month,
                pendingConversionCount: r.pending_conversion_count,
                totalOrdered: r.total_ordered,
                totalShipped: r.total_shipped,
                totalReturned: r.total_returned,
                totalRevenue: parseFloat(r.total_revenue),
                totalCommission: parseFloat(r.total_commission),
                unassignedEarnings: parseFloat(r.unassigned_earnings),
            })),
            byCountry: countryBreakdown.rows.map(r => ({
                country: r.country,
                pendingConversionCount: r.pending_conversion_count,
                ordersCount: r.orders_count,
                revenue: parseFloat(r.revenue),
                commission: parseFloat(r.commission),
                unassignedEarnings: parseFloat(r.unassigned_earnings),
            })),
            topAffiliates: topAffiliates.rows.map(r => ({
                id: r.id,
                name: r.name,
                email: r.email,
                itemsSold: r.items_sold,
                pendingConversionCount: r.pending_conversion_count,
                revenueGenerated: parseFloat(r.revenue_generated),
                commissionEarned: parseFloat(r.commission_earned),
            })),
        });
    }
    catch (err) {
        console.error('getPlatformReports error:', err);
        return res.status(500).json({ success: false, error: err.message });
    }
}
export async function getAllPayouts(req, res) {
    try {
        const { status } = req.query;
        let sql = `
      SELECT p.*, u.name as partner_name, u.email as partner_email, u.bank_name, u.account_title, u.iban
      FROM payouts p
      JOIN users u ON p.user_id = u.id
    `;
        const params = [];
        if (status && status !== 'all') {
            params.push(status);
            sql += ` WHERE p.status = $1`;
        }
        sql += ` ORDER BY p.created_at DESC`;
        const result = await query(sql, params);
        return res.json({
            success: true,
            count: result.rows.length,
            payouts: result.rows.map(r => ({
                id: r.id,
                payoutTag: r.payout_tag,
                userId: r.user_id,
                partnerName: r.partner_name,
                partnerEmail: r.partner_email,
                bankName: r.bank_name,
                accountTitle: r.account_title,
                iban: r.iban,
                amount: parseFloat(r.amount),
                status: r.status,
                monthCovered: r.month_covered,
                countries: r.countries,
                paymentMethod: r.payment_method,
                receiptTitle: r.receipt_title,
                paidAt: r.paid_at,
                createdAt: r.created_at,
            })),
        });
    }
    catch (err) {
        console.error('getAllPayouts error:', err);
        return res.status(500).json({ success: false, error: err.message });
    }
}
export async function processPayout(req, res) {
    try {
        const id = req.params.id || req.params.payoutId || req.body?.payoutId;
        const { receiptTitle } = req.body;
        const result = await withTransaction(async client => {
            const { rows: [payout] } = await client.query(`SELECT p.*, u.currently_owed,
                ${partnerAwaitingConversion} AS conversion_pending FROM payouts p JOIN users u ON u.id = p.user_id
                WHERE p.id = $1 FOR UPDATE OF p, u`, [id]);
            if (!payout) return { status: 404, error: 'Payout record not found' };
            if (payout.status === 'paid') return { status: 400, error: 'This payout has already been marked as paid' };
            if (payout.conversion_pending) return { status: 409, error: 'Convert the partner’s pending Amazon reports to PKR before paying.' };
            if (!Number.isFinite(Number(payout.amount)) || Number(payout.amount) <= 0) {
                return { status: 400, error: 'The payout must have a positive PKR amount.' };
            }
            if (Number(payout.amount) > Number(payout.currently_owed)) {
                return { status: 409, error: 'The requested payout exceeds the current PKR balance.' };
            }
            await client.query(`UPDATE payouts SET status = 'paid', paid_at = NOW(), receipt_title = $1
                WHERE id = $2`, [receiptTitle || `Payout receipt — ${payout.month_covered}`, id]);
            await client.query(`UPDATE users SET currently_owed = currently_owed - $1,
                total_paid_out = total_paid_out + $1, updated_at = NOW() WHERE id = $2`, [payout.amount, payout.user_id]);
            return { payout };
        });
        if (result.error) return res.status(result.status).json({ success: false, error: result.error });
        const payout = result.payout;
        const payoutAmount = Number(payout.amount);
        return res.json({
            success: true,
            message: `Payout of ${formatPkr(payoutAmount)} marked as paid successfully`,
        });
    }
    catch (err) {
        console.error('processPayout error:', err);
        return res.status(500).json({ success: false, error: err.message });
    }
}
export async function getAllLinks(req, res) {
    try {
        const { search, country, status } = req.query;
        let sql = `
      SELECT l.*, u.name as partner_name, u.email as partner_email
      FROM affiliate_links l
      JOIN users u ON l.user_id = u.id
      WHERE 1=1
    `;
        const params = [];
        if (status && status !== 'all') {
            params.push(status);
            sql += ` AND l.status = $${params.length}`;
        }
        if (country && country !== 'All countries') {
            params.push(`%${country}%`);
            sql += ` AND l.country ILIKE $${params.length}`;
        }
        if (search) {
            params.push(`%${search}%`);
            sql += ` AND (l.name ILIKE $${params.length} OR l.asin ILIKE $${params.length} OR u.name ILIKE $${params.length})`;
        }
        sql += ` ORDER BY l.created_at DESC`;
        const result = await query(sql, params);
        const currentRows = await refreshStoredAffiliateUrls(result.rows);
        return res.json({
            success: true,
            count: result.rows.length,
            links: currentRows.map(row => ({
                id: row.id,
                partnerId: row.user_id,
                partnerName: row.partner_name,
                partnerEmail: row.partner_email,
                name: row.name,
                destinationUrl: row.destination_url,
                affiliateUrl: row.affiliate_url,
                shortSlug: row.short_slug,
                shortUrl: row.short_url,
                showcaseUrl: row.showcase_url,
                country: row.country,
                views: row.views,
                clicks: row.clicks,
                rating: row.rating,
                price: row.price,
                originalPrice: row.original_price,
                imageUrl: row.image_url,
                asin: row.asin,
                status: row.status,
                createdAt: new Date(row.created_at).toLocaleDateString('en-US'),
            })),
        });
    }
    catch (err) {
        console.error('admin getAllLinks error:', err);
        return res.status(500).json({ success: false, error: err.message });
    }
}
export async function quoteAmazonReport(req, res) {
    try {
        const quote = await getReportExchangeQuote(req.body);
        return res.json({ success: true, ...quote });
    } catch (error) {
        if (error instanceof AmazonReportError) {
            return res.status(error.status).json({ success: false, error: error.message });
        }
        console.error('quoteAmazonReport error:', error);
        return res.status(500).json({ success: false, error: 'Could not load the exchange rate for this report.' });
    }
}

export async function importAmazonOrders(req, res) {
    try {
        const report = await saveAmazonReport(req.body);
        return res.json(report);
    } catch (error) {
        if (error instanceof AmazonReportError) {
            return res.status(error.status).json({ success: false, error: error.message });
        }
        console.error('importAmazonOrders error:', error);
        return res.status(500).json({ success: false, error: 'Could not save the Amazon report. Check the database connection and try again.' });
    }
}

/**
 * Admin: Create a new affiliate partner user account
 */
export async function createUserByAdmin(req, res) {
    try {
        const { name, email, password, commissionRate, status, phone, countryCode, trackingId, trackingIds } = req.body;
        if (!name || !name.trim()) {
            return res.status(400).json({ success: false, error: 'Full name is required' });
        }
        if (!email || !email.trim()) {
            return res.status(400).json({ success: false, error: 'Email address is required' });
        }
        if (!password || password.length < 6) {
            return res.status(400).json({ success: false, error: 'Password is required and must be at least 6 characters' });
        }

        const assignments = parseTrackingAssignments(trackingIds === undefined ? [{ countryCode, tag: trackingId }] : trackingIds);
        const cleanEmail = email.trim().toLowerCase();
        // Check for existing account
        const existing = await query('SELECT id FROM users WHERE LOWER(email) = $1', [cleanEmail]);
        if (existing.rows.length > 0) {
            return res.status(400).json({ success: false, error: 'An account with this email address already exists' });
        }

        const passwordHash = await bcrypt.hash(password, 10);
        const userId = `usr_${randomUUID()}`;
        const baseSlug = name.trim().toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 20) || 'partner';
        const userStatus = status === 'pending' ? 'pending' : 'active';
        const parsedCommission = commissionRate !== undefined && !isNaN(parseFloat(commissionRate))
            ? (parseFloat(commissionRate) > 1 ? parseFloat(commissionRate) / 100 : parseFloat(commissionRate))
            : 0.70;

        const newUser = await withTransaction(async client => {
            // A conflicting storefront slug can belong to another partner with the same name.
            for (let suffix = 0; ; suffix++) {
                const storeSlug = suffix ? `${baseSlug}${suffix}` : baseSlug;
                const { rows } = await client.query(`
                    INSERT INTO users (
                        id, name, email, password_hash, phone, role, status, commission_rate,
                        currently_owed, lifetime_earnings, total_paid_out, store_slug, is_page_live, created_at, updated_at
                    ) VALUES ($1, $2, $3, $4, $5, 'partner', $6, $7, 0, 0, 0, $8, true, NOW(), NOW())
                    ON CONFLICT (store_slug) DO NOTHING
                    RETURNING id, name, email, phone, role, status, commission_rate, currently_owed,
                              lifetime_earnings, total_paid_out, store_slug, is_page_live, created_at
                `, [userId, name.trim(), cleanEmail, passwordHash, phone || '', userStatus, parsedCommission, storeSlug]);
                if (rows.length) {
                    await assignPartnerTrackingIds(client, userId, assignments);
                    return rows[0];
                }
            }
        });

        return res.status(201).json({
            success: true,
            message: 'User account created successfully',
            user: {
                id: newUser.id,
                name: newUser.name,
                email: newUser.email,
                phone: newUser.phone,
                role: newUser.role,
                status: newUser.status,
                commissionRate: parseFloat(newUser.commission_rate),
                currentlyOwed: parseFloat(newUser.currently_owed),
                lifetimeEarnings: parseFloat(newUser.lifetime_earnings),
                totalPaidOut: parseFloat(newUser.total_paid_out),
                storeSlug: newUser.store_slug,
                isPageLive: newUser.is_page_live,
                createdAt: newUser.created_at,
                linksCount: 0,
                clicksCount: 0,
            }
        });
    } catch (err) {
        if (err instanceof PartnerTrackingError) {
            return res.status(err.status).json({ success: false, error: err.message });
        }
        if (err.constraint === 'amazon_tracking_id_ownership') {
            return res.status(409).json({ success: false, error: 'The tracking ID is reserved for another partner or marketplace.' });
        }
        if (err.code === '23505' && err.constraint === 'users_email_key') {
            return res.status(400).json({ success: false, error: 'An account with this email address already exists' });
        }
        console.error('createUserByAdmin error:', err);
        return res.status(500).json({ success: false, error: err.message });
    }
}

/**
 * Get all Amazon Affiliate Tags & Marketplaces
 */
export async function getAdminAmazonTags(req, res) {
    try {
        const result = await query(`
            SELECT
                id, country_code, country_name, flag, domain, match_domains,
                tag, currency_symbol, currency_code, default_price,
                default_original_price, is_active, is_primary, created_at, updated_at
            FROM amazon_tags
            ORDER BY is_primary DESC, country_name ASC
        `);

        return res.json({
            success: true,
            tags: result.rows.map(r => ({
                id: r.id,
                countryCode: r.country_code,
                countryName: r.country_name,
                flag: r.flag,
                domain: r.domain,
                matchDomains: typeof r.match_domains === 'string' ? JSON.parse(r.match_domains) : r.match_domains,
                tag: r.tag,
                currencySymbol: r.currency_symbol,
                currencyCode: r.currency_code,
                defaultPrice: r.default_price,
                defaultOriginalPrice: r.default_original_price,
                isActive: Boolean(r.is_active),
                isPrimary: Boolean(r.is_primary),
                createdAt: r.created_at,
                updatedAt: r.updated_at,
            })),
            totalTags: result.rows.length,
            activeCount: result.rows.filter(r => r.is_active).length,
        });
    } catch (err) {
        console.error('getAdminAmazonTags error:', err);
        return res.status(500).json({ success: false, error: err.message });
    }
}

/**
 * Create a new Amazon Affiliate Tag / Marketplace
 */
export async function createAdminAmazonTag(req, res) {
    try {
        const {
            countryCode,
            countryName,
            flag,
            domain,
            matchDomains,
            tag,
            currencySymbol,
            currencyCode,
            defaultPrice,
            defaultOriginalPrice,
            isActive,
            isPrimary,
        } = req.body;

        if (!countryCode || !countryName || !domain || !tag) {
            return res.status(400).json({
                success: false,
                error: 'Country code, country name, domain, and affiliate tracking tag are required.',
            });
        }

        const cleanCode = countryCode.trim().toUpperCase();
        const cleanDomain = domain.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, '');
        const cleanTag = tag.trim();

        let parsedMatch = [];
        if (Array.isArray(matchDomains) && matchDomains.length > 0) {
            parsedMatch = matchDomains;
        } else {
            const nakedDomain = cleanDomain.replace(/^www\./, '');
            parsedMatch = [nakedDomain];
        }

        const result = await query(`
            WITH previous_primary AS (
                UPDATE amazon_tags SET is_primary = false WHERE $12::boolean AND is_primary
            )
            INSERT INTO amazon_tags (
                country_code, country_name, flag, domain, match_domains,
                tag, currency_symbol, currency_code, default_price,
                default_original_price, is_active, is_primary, created_at, updated_at
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, NOW(), NOW())
            RETURNING *
        `, [
            cleanCode,
            countryName.trim(),
            flag ? flag.trim() : '🌐',
            cleanDomain,
            JSON.stringify(parsedMatch),
            cleanTag,
            currencySymbol ? currencySymbol.trim() : '$',
            currencyCode ? currencyCode.trim().toUpperCase() : 'USD',
            defaultPrice || '$29.99',
            defaultOriginalPrice || '$39.99',
            isActive !== false,
            Boolean(isPrimary),
        ]);

        // Refresh in-memory marketplaces and tags immediately
        await refreshMarketplacesFromDb(query);

        const row = result.rows[0];
        return res.status(201).json({
            success: true,
            message: `Amazon tag for ${row.country_name} (${row.country_code}) added successfully!`,
            tag: {
                id: row.id,
                countryCode: row.country_code,
                countryName: row.country_name,
                flag: row.flag,
                domain: row.domain,
                matchDomains: typeof row.match_domains === 'string' ? JSON.parse(row.match_domains) : row.match_domains,
                tag: row.tag,
                currencySymbol: row.currency_symbol,
                currencyCode: row.currency_code,
                defaultPrice: row.default_price,
                defaultOriginalPrice: row.default_original_price,
                isActive: Boolean(row.is_active),
                isPrimary: Boolean(row.is_primary),
            },
        });
    } catch (err) {
        console.error('createAdminAmazonTag error:', err);
        if (err.constraint === 'amazon_tracking_id_ownership') {
            return res.status(409).json({ success: false, error: err.message });
        }
        if (err.message && err.message.includes('unique constraint')) {
            return res.status(400).json({
                success: false,
                error: 'An Amazon tag for this country code already exists. Please edit the existing entry instead.',
            });
        }
        return res.status(500).json({ success: false, error: err.message });
    }
}

/**
 * Update an existing Amazon Affiliate Tag / Marketplace
 */
export async function updateAdminAmazonTag(req, res) {
    try {
        const id = req.params.id || req.body.id;
        if (!id) {
            return res.status(400).json({ success: false, error: 'Tag ID is required.' });
        }

        const {
            countryName,
            flag,
            domain,
            matchDomains,
            tag,
            currencySymbol,
            currencyCode,
            defaultPrice,
            defaultOriginalPrice,
            isActive,
            isPrimary,
        } = req.body;

        const currentRes = await query('SELECT * FROM amazon_tags WHERE id = $1', [id]);
        if (currentRes.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Amazon tag entry not found.' });
        }
        const current = currentRes.rows[0];

        const updatedCountryName = countryName !== undefined ? countryName.trim() : current.country_name;
        const updatedFlag = flag !== undefined ? flag.trim() : current.flag;
        const updatedDomain = domain !== undefined
            ? domain.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, '')
            : current.domain;
        const updatedTag = tag !== undefined ? tag.trim() : current.tag;
        const updatedSymbol = currencySymbol !== undefined ? currencySymbol.trim() : current.currency_symbol;
        const updatedCurrency = currencyCode !== undefined ? currencyCode.trim().toUpperCase() : current.currency_code;
        const updatedPrice = defaultPrice !== undefined ? defaultPrice.trim() : current.default_price;
        const updatedOrigPrice = defaultOriginalPrice !== undefined ? defaultOriginalPrice.trim() : current.default_original_price;
        const updatedActive = isActive !== undefined ? Boolean(isActive) : current.is_active;
        const updatedPrimary = isPrimary !== undefined ? Boolean(isPrimary) : current.is_primary;

        let parsedMatch = current.match_domains;
        if (matchDomains !== undefined) {
            if (Array.isArray(matchDomains) && matchDomains.length > 0) {
                parsedMatch = matchDomains;
            } else {
                parsedMatch = [updatedDomain.replace(/^www\./, '')];
            }
        }

        const updateResult = await query(`
            WITH previous_primary AS (
                UPDATE amazon_tags SET is_primary = false WHERE $11::boolean AND is_primary AND id <> $12
            )
            UPDATE amazon_tags SET
                country_name = $1,
                flag = $2,
                domain = $3,
                match_domains = $4,
                tag = $5,
                currency_symbol = $6,
                currency_code = $7,
                default_price = $8,
                default_original_price = $9,
                is_active = $10,
                is_primary = $11,
                updated_at = NOW()
            WHERE id = $12
            RETURNING *
        `, [
            updatedCountryName,
            updatedFlag,
            updatedDomain,
            JSON.stringify(parsedMatch),
            updatedTag,
            updatedSymbol,
            updatedCurrency,
            updatedPrice,
            updatedOrigPrice,
            updatedActive,
            updatedPrimary,
            id,
        ]);

        // Refresh in-memory marketplaces and tags immediately
        await refreshMarketplacesFromDb(query);

        const row = updateResult.rows[0];
        return res.json({
            success: true,
            message: `Tag for ${row.country_name} updated to "${row.tag}" successfully!`,
            tag: {
                id: row.id,
                countryCode: row.country_code,
                countryName: row.country_name,
                flag: row.flag,
                domain: row.domain,
                matchDomains: typeof row.match_domains === 'string' ? JSON.parse(row.match_domains) : row.match_domains,
                tag: row.tag,
                currencySymbol: row.currency_symbol,
                currencyCode: row.currency_code,
                defaultPrice: row.default_price,
                defaultOriginalPrice: row.default_original_price,
                isActive: Boolean(row.is_active),
                isPrimary: Boolean(row.is_primary),
            },
        });
    } catch (err) {
        console.error('updateAdminAmazonTag error:', err);
        if (err.constraint === 'amazon_tracking_id_ownership') {
            return res.status(409).json({ success: false, error: err.message });
        }
        return res.status(500).json({ success: false, error: err.message });
    }
}

/**
 * Delete an Amazon Affiliate Tag
 */
export async function deleteAdminAmazonTag(req, res) {
    try {
        const id = req.params.id || req.body.id;
        if (!id) {
            return res.status(400).json({ success: false, error: 'Tag ID is required.' });
        }

        const check = await query('SELECT * FROM amazon_tags WHERE id = $1', [id]);
        if (check.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Amazon tag entry not found.' });
        }

        const tagToDelete = check.rows[0];
        if (tagToDelete.is_primary) {
            return res.status(400).json({
                success: false,
                error: 'Cannot delete the primary master marketplace (US). You can edit its tag instead.',
            });
        }

        await query('DELETE FROM amazon_tags WHERE id = $1', [id]);

        // Refresh in-memory marketplaces and tags immediately
        await refreshMarketplacesFromDb(query);

        return res.json({
            success: true,
            message: `Amazon tag for ${tagToDelete.country_name} (${tagToDelete.country_code}) deleted successfully.`,
            id,
        });
    } catch (err) {
        console.error('deleteAdminAmazonTag error:', err);
        return res.status(500).json({ success: false, error: err.message });
    }
}

/**
 * Test URL Resolution against current database tags
 */
export async function testAmazonTagResolution(req, res) {
    try {
        const { url } = req.body;
        if (!url) {
            return res.status(400).json({ success: false, error: 'Product URL is required for testing.' });
        }

        const market = detectMarketplace(url);
        const tag = await getLinkTrackingTag(market);
        const parsed = parseAmazonUrl(url, tag);

        return res.json({
            success: true,
            testUrl: url,
            detectedMarketplace: market.name,
            countryCode: market.code,
            flag: market.flag,
            domain: market.domain,
            activeTag: tag,
            affiliateUrl: parsed.affiliateUrl,
            asin: parsed.asin,
            title: parsed.title,
        });
    } catch (err) {
        console.error('testAmazonTagResolution error:', err);
        return res.status(500).json({ success: false, error: err.message });
    }
}

/**
 * Public endpoint to get active marketplaces list for Link Studio & storefronts
 */
export async function getActiveMarketplaces(req, res) {
    try {
        await refreshMarketplacesFromDb(query);
        const result = await query(`
            SELECT country_code, country_name, flag, domain, currency_symbol, currency_code, is_primary
            FROM amazon_tags
            WHERE is_active = true
            ORDER BY is_primary DESC, country_name ASC
        `);

        return res.json({
            success: true,
            marketplaces: result.rows.map(r => ({
                code: r.country_code,
                name: r.country_name,
                flag: r.flag,
                domain: r.domain,
                currencySymbol: r.currency_symbol,
                currencyCode: r.currency_code,
                isPrimary: Boolean(r.is_primary),
            })),
        });
    } catch (err) {
        console.error('getActiveMarketplaces error:', err);
        return res.status(500).json({ success: false, error: err.message });
    }
}
