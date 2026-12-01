import bcrypt from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import { AmazonReportError, saveAmazonReport } from '../services/amazonReportImport.js';
import { assignPartnerTrackingId, parseTrackingAssignment, PartnerTrackingError } from '../services/partnerTrackingIds.js';
import { query, withTransaction } from '../db/index.js';
import { realtimeHub } from '../utils/realtime.js';
import { refreshMarketplacesFromDb, parseAmazonUrl, detectMarketplace, getAffiliateTagForMarketplace } from '../utils/amazon.js';
export async function getAdminOverview(req, res) {
    try {
        // 1. User metrics
        const userStats = await query(`
      SELECT
        COUNT(*)::int as total_users,
        COUNT(CASE WHEN status = 'active' THEN 1 END)::int as active_users,
        COUNT(CASE WHEN status = 'pending' THEN 1 END)::int as pending_users,
        COUNT(CASE WHEN status = 'suspended' THEN 1 END)::int as suspended_users,
        COALESCE(SUM(currently_owed), 0)::numeric as total_currently_owed,
        COALESCE(SUM(lifetime_earnings), 0)::numeric as total_lifetime_earnings,
        COALESCE(SUM(total_paid_out), 0)::numeric as total_paid_out
      FROM users WHERE role != 'admin'
    `);
        // 2. Links metrics
        const linkStats = await query(`
      SELECT
        COUNT(*)::int as total_links,
        COALESCE(SUM(views), 0)::int as total_views,
        COALESCE(SUM(clicks), 0)::int as total_clicks
      FROM affiliate_links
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
        u.currently_owed, u.lifetime_earnings,
        COUNT(l.id)::int as links_count,
        COALESCE(SUM(l.clicks), 0)::int as clicks_count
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
            ? ((l.total_clicks / l.total_views) * 100).toFixed(1) + '%'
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
                totalCurrentlyOwed: parseFloat(u.total_currently_owed),
                totalLifetimeEarnings: parseFloat(u.total_lifetime_earnings),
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
                currentlyOwed: parseFloat(r.currently_owed),
                lifetimeEarnings: parseFloat(r.lifetime_earnings),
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
        u.created_at,
        COUNT(l.id)::int as links_count,
        COALESCE(SUM(l.clicks), 0)::int as clicks_count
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
            currentlyOwed: parseFloat(r.currently_owed),
            lifetimeEarnings: parseFloat(r.lifetime_earnings),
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
        realtimeHub.broadcast({
            type: 'USER_STATUS_CHANGED',
            userId: updatedUser.id,
            status: updatedUser.status,
            user: updatedUser,
        });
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
export async function getPlatformReports(req, res) {
    try {
        // 1. Monthly Performance
        const monthlyReports = await query(`
      SELECT
        month,
        COALESCE(SUM(ordered_count), 0)::int as total_ordered,
        COALESCE(SUM(shipped_count), 0)::int as total_shipped,
        COALESCE(SUM(returned_count), 0)::int as total_returned,
        COALESCE(SUM(revenue_amount), 0)::numeric as total_revenue,
        COALESCE(SUM(commission_amount) FILTER (WHERE user_id IS NOT NULL), 0) as total_commission,
        COALESCE(SUM(commission_amount) FILTER (WHERE user_id IS NULL), 0) as unassigned_earnings
      FROM earnings_reports
      GROUP BY month
      ORDER BY MAX(created_at) DESC
    `);
        // 2. Country Breakdown
        const countryBreakdown = await query(`
      SELECT
        country,
        COALESCE(SUM(ordered_count), 0)::int as orders_count,
        COALESCE(SUM(revenue_amount), 0)::numeric as revenue,
        COALESCE(SUM(commission_amount) FILTER (WHERE user_id IS NOT NULL), 0) as commission,
        COALESCE(SUM(commission_amount) FILTER (WHERE user_id IS NULL), 0) as unassigned_earnings
      FROM earnings_reports
      GROUP BY country
      ORDER BY commission DESC, revenue DESC
    `);
        // 3. Top affiliate revenue drivers
        const topAffiliates = await query(`
      SELECT
        u.id, u.name, u.email,
        COALESCE(SUM(e.shipped_count), 0)::int as items_sold,
        COALESCE(SUM(e.revenue_amount), 0)::numeric as revenue_generated,
        COALESCE(SUM(e.commission_amount), 0)::numeric as commission_earned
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
                totalOrdered: r.total_ordered,
                totalShipped: r.total_shipped,
                totalReturned: r.total_returned,
                totalRevenue: parseFloat(r.total_revenue),
                totalCommission: parseFloat(r.total_commission),
                unassignedEarnings: parseFloat(r.unassigned_earnings),
            })),
            byCountry: countryBreakdown.rows.map(r => ({
                country: r.country,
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
        const client = await query('SELECT * FROM payouts WHERE id = $1', [id]);
        if (client.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Payout record not found' });
        }
        const payout = client.rows[0];
        if (payout.status === 'paid') {
            return res.status(400).json({ success: false, error: 'This payout has already been marked as paid' });
        }
        const payoutAmount = parseFloat(payout.amount);
        // Update payout status to paid
        await query(`UPDATE payouts
       SET status = 'paid', paid_at = NOW(), receipt_title = $1
       WHERE id = $2`, [receiptTitle || `Payout receipt — ${payout.month_covered}`, id]);
        // Deduct from user currently_owed, add to total_paid_out
        await query(`UPDATE users
       SET currently_owed = GREATEST(0, currently_owed - $1),
           total_paid_out = total_paid_out + $1,
           updated_at = NOW()
       WHERE id = $2`, [payoutAmount, payout.user_id]);
        realtimeHub.broadcast({
            type: 'PAYOUT_PROCESSED',
            payoutId: id,
            userId: payout.user_id,
            amount: payoutAmount,
        });
        return res.json({
            success: true,
            message: `Payout of Rs. ${payoutAmount.toLocaleString()} marked as paid successfully`,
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
        return res.json({
            success: true,
            count: result.rows.length,
            links: result.rows.map(row => ({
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
export async function importAmazonOrders(req, res) {
    try {
        const report = await saveAmazonReport(req.body);
        if (report.duplicateCount < report.orders.length) {
            realtimeHub.broadcast({
                type: 'EARNINGS_UPDATED', month: report.month,
                attributedCount: report.attributedCount, unattributedCount: report.unattributedCount,
            });
        }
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
        const { name, email, password, commissionRate, status, phone, countryCode, trackingId } = req.body;
        if (!name || !name.trim()) {
            return res.status(400).json({ success: false, error: 'Full name is required' });
        }
        if (!email || !email.trim()) {
            return res.status(400).json({ success: false, error: 'Email address is required' });
        }
        if (!password || password.length < 6) {
            return res.status(400).json({ success: false, error: 'Password is required and must be at least 6 characters' });
        }

        const assignment = parseTrackingAssignment(countryCode, trackingId);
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
                    await assignPartnerTrackingId(client, userId, assignment);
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
        const tag = getAffiliateTagForMarketplace(market);
        const parsed = parseAmazonUrl(url);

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
