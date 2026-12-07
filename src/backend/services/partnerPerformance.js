import { query } from '../db/index.js';

export const unconvertedReport = 'e.import_key IS NOT NULL AND e.pkr_per_unit IS NULL';
export const partnerAwaitingConversion = `EXISTS (SELECT 1 FROM earnings_reports e WHERE e.user_id = u.id AND ${unconvertedReport})`;

export async function getPartnerPerformance(userId) {
    // Keep balances and their conversion status in the same database snapshot.
    const { rows: [row] } = await query(`SELECT u.currently_owed, u.lifetime_earnings, u.total_paid_out,
            links.*, amazon.*
        FROM users u
        CROSS JOIN (SELECT COUNT(*)::int AS link_count, COALESCE(SUM(views), 0) AS views,
            COALESCE(SUM(clicks), 0) AS local_clicks,
            COUNT(*) FILTER (WHERE created_at >= CURRENT_DATE)::int AS today_links
            FROM affiliate_links WHERE user_id = $1 AND status != 'revoked') links
        CROSS JOIN (SELECT COUNT(*)::int AS report_count, SUM(reported_clicks) AS reported_clicks,
            COUNT(*) FILTER (WHERE reported_clicks IS NULL)::int AS missing_clicks,
            SUM(ordered_count) FILTER (WHERE reported_clicks IS NOT NULL) AS ordered,
            BOOL_OR(import_key IS NOT NULL AND pkr_per_unit IS NULL) AS conversion_pending
            FROM earnings_reports WHERE user_id = $1) amazon
        WHERE u.id = $1`, [userId]);
    if (!row) return null;

    const views = Number(row.views);
    const localClicks = Number(row.local_clicks);
    const useReport = localClicks === 0 && row.report_count > 0;
    const reportedClicks = row.reported_clicks == null ? null : Number(row.reported_clicks);
    const clicks = useReport ? reportedClicks : localClicks;
    const numerator = useReport ? row.ordered : localClicks;
    const denominator = useReport ? reportedClicks : views;
    return {
        views,
        clicks,
        clicksSource: useReport ? 'amazon' : 'linkcraft',
        partialAmazonClicks: useReport && clicks != null && row.missing_clicks > 0,
        links: row.link_count,
        todayLinks: row.today_links,
        conversion: denominator > 0 && numerator != null ? (100 * Number(numerator) / denominator).toFixed(1) + '%' : null,
        conversionPending: Boolean(row.conversion_pending),
        currentlyOwed: row.conversion_pending ? null : Number(row.currently_owed),
        lifetimeEarnings: row.conversion_pending ? null : Number(row.lifetime_earnings),
        totalPaidOut: Number(row.total_paid_out || 0),
    };
}
