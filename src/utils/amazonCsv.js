export function amazonPartnerShare(earnings, rate) {
    // The ledger stores amounts to cents and rates to whole percentage points.
    const cents = Math.round(Math.abs(earnings) * 100);
    const percent = Math.round(Number(rate ?? 0.70) * 100);
    return Math.sign(earnings) * Math.round(cents * percent / 100) / 100;
}

// Settle the source amount to cents first, then apply the report's six-decimal rate.
export function convertToPkr(amount, pkrPerUnit) {
    const cents = BigInt(Math.round(Math.abs(amount) * 100));
    const rate = BigInt(Math.round(pkrPerUnit * 1_000_000));
    return Math.sign(amount) * Number((cents * rate + 500_000n) / 1_000_000n) / 100;
}

function amazonLinkParams(value) {
    if (!value) return null;
    try {
        const url = new URL(value);
        if (['http:', 'https:'].includes(url.protocol) &&
            /(^|\.)amazon\.(?:com|[a-z]{2}|(?:co|com)\.[a-z]{2})$/i.test(url.hostname)) {
            return url.searchParams;
        }
    } catch {
        // A broken URL cannot identify a creator. Other columns in the row may still do so.
    }
    return null;
}

/**
 * Robust CSV / TSV Line Parser that handles commas, tabs, semicolons, and quotes
 */
export function parseAmazonCsv(text) {
    const lines = text.split(/\r?\n/).filter(line => line.trim().length > 0);
    if (lines.length < 2) return { orders: [], detectedMonth: '' };

    // Detect delimiter from sample lines (tab vs semicolon vs comma)
    const sample = lines.slice(0, Math.min(lines.length, 6)).join('\n');
    const tabCount = (sample.match(/\t/g) || []).length;
    const commaCount = (sample.match(/,/g) || []).length;
    const semiCount = (sample.match(/;/g) || []).length;
    const delimiter = tabCount > commaCount && tabCount >= semiCount ? '\t' : (semiCount > commaCount ? ';' : ',');

    const parseRow = (str) => {
        if (delimiter === '\t') {
            return str.split('\t').map(c => c.trim().replace(/^["']|["']$/g, ''));
        }
        const result = [];
        let cur = '';
        let inQuotes = false;
        for (let i = 0; i < str.length; i++) {
            const char = str[i];
            if (char === '"') {
                inQuotes = !inQuotes;
            } else if (char === delimiter && !inQuotes) {
                result.push(cur.trim().replace(/^["']|["']$/g, ''));
                cur = '';
            } else {
                cur += char;
            }
        }
        result.push(cur.trim().replace(/^["']|["']$/g, ''));
        return result;
    };

    // Find header line (supports both Item-level and Tracking ID Summary reports)
    let headerIdx = -1;
    const headerKeywords = [
        'subtag', 'ascsubtag', 'tracking id', 'tag',
        'asin', 'product', 'title', 'item name',
        'ordered', 'shipped', 'clicks', 'revenue',
        'earnings', 'commission', 'ad fees', 'advertising fee', 'referral fee', 'fees', 'fee'
    ];
    for (let i = 0; i < Math.min(lines.length, 15); i++) {
        const cols = parseRow(lines[i]).map(c => c.toLowerCase());
        if (cols.length < 2) continue;
        const matches = cols.filter(c => headerKeywords.some(k => c.includes(k)));
        if (matches.length >= 2) {
            headerIdx = i;
            break;
        }
    }

    if (headerIdx === -1) {
        headerIdx = 0;
    }

    const headers = parseRow(lines[headerIdx]).map(h => h.toLowerCase().trim());

    // Helper to find column index in priority order with optional exclusion patterns
    const findCol = (keywords, exclude = []) => {
        for (const k of keywords) {
            const idx = headers.findIndex(h => h.includes(k) && !exclude.some(ex => h.includes(ex)));
            if (idx !== -1) return idx;
        }
        return -1;
    };

    // Match identifier headers exactly so a store tracking ID and a link subtag can coexist.
    const identifierHeaders = headers.map(h => h.replace(/[^a-z0-9]/g, ''));
    const subtagCol = identifierHeaders.findIndex(h => ['ascsubtag', 'subtag', 'subid'].includes(h));
    const trackingIdCol = identifierHeaders.findIndex(h => ['trackingid', 'tag', 'associatestag'].includes(h));
    const combinedCol = identifierHeaders.indexOf('trackingidsubtag');
    const linkIdCol = identifierHeaders.indexOf('linkid');
    const linkUrlCol = identifierHeaders.findIndex(h => ['affiliateurl', 'linkurl', 'affiliatelinkurl'].includes(h));
    const asinCol = findCol(['asin', 'item id', 'product id']);
    const titleCol = findCol(
        ['product title', 'item name', 'product name', 'title', 'description', 'category', 'name'],
        ['ordered', 'shipped', 'returned', 'count', 'qty', 'quantity', 'price', 'tracking', 'file']
    );
    const hasAttributionColumn = [trackingIdCol, subtagCol, linkIdCol, combinedCol, linkUrlCol].some(col => col !== -1);
    const countExclusions = ['revenue', 'earnings', 'fee', 'date', 'price', 'rate', 'commission'];
    const orderedCol = findCol(['ordered items', 'items ordered', 'ordered', 'qty', 'quantity'], countExclusions);
    const shippedCol = findCol(['shipped items', 'items shipped', 'shipped'], countExclusions);
    const returnedCol = findCol(['returned items', 'items returned', 'returned'], countExclusions);
    const clicksCol = identifierHeaders.findIndex(h => ['clicks', 'totalclicks', 'clickcount'].includes(h));
    const returnedEarningsCol = findCol(['items returned earnings', 'returned earnings', 'returned commission']);
    const returnedRevenueCol = findCol(['items returned revenue', 'returned revenue']);
    const revenueCol = findCol(
        ['shipped revenue', 'revenue', 'gross sales', 'sales', 'item price', 'price', 'amount'],
        ['conversion', 'rate', 'return']
    );
    const commissionCol = findCol(
        ['total earnings', 'commission', 'earnings', 'advertising fee', 'ad fees', 'referral fees', 'referral fee', 'bounties', 'fees', 'fee'],
        ['rate', 'return']
    );
    const countryCol = findCol(['marketplace', 'country', 'locale', 'region']);
    const dateCol = findCol(['order date', 'shipped date', 'date', 'period']);

    const cleanNumber = (val) => {
        if (!val) return 0;
        const cleaned = String(val).replace(/[^0-9.-]/g, '');
        const num = parseFloat(cleaned);
        if (Number.isNaN(num)) return 0;
        if (!Number.isSafeInteger(Math.round(Math.abs(num) * 100))) {
            throw new RangeError('A CSV amount or count is too large. Check the report values.');
        }
        return num;
    };

    const orders = [];
    let detectedMonth = '';

    for (let i = headerIdx + 1; i < lines.length; i++) {
        const row = parseRow(lines[i]);
        if (row.length === 0 || row.every(c => c === '')) continue;

        // Skip total / summary rows
        const firstVal = (row[0] || '').toLowerCase();
        if (firstVal === 'total' || firstVal === 'grand total' || firstVal.startsWith('total ') || firstVal === 'summary') continue;

        const combined = row[combinedCol] || '';
        const combinedIsSubtag = combined.includes('__') || Boolean(row[trackingIdCol]);
        const linkParams = amazonLinkParams(row[linkUrlCol]);
        const trackingId = row[trackingIdCol] || (combinedIsSubtag ? '' : combined) || linkParams?.get('tag') || '';
        const subtag = row[subtagCol] || (combinedIsSubtag ? combined : '') || linkParams?.get('ascsubtag') || '';
        const linkId = row[linkIdCol] || '';
        const asin = asinCol !== -1 ? (row[asinCol] || '').trim() : '';
        const title = titleCol !== -1 ? (row[titleCol] || '').trim() : '';
        const isTrackingSummary = hasAttributionColumn && !asin && (!title || headers[titleCol] === 'category');
        const orderedCount = orderedCol !== -1 ? Math.max(0, Math.round(cleanNumber(row[orderedCol]))) : (isTrackingSummary ? 0 : 1);
        const shippedCount = shippedCol !== -1 ? Math.max(0, Math.round(cleanNumber(row[shippedCol]))) : (isTrackingSummary ? 0 : orderedCount);
        const returnedCount = returnedCol !== -1 ? Math.max(0, Math.round(cleanNumber(row[returnedCol]))) : 0;
        const clicks = /\d/.test(row[clicksCol] || '') ? Math.max(0, Math.round(cleanNumber(row[clicksCol]))) : null;
        const returnedEarnings = /\d/.test(row[returnedEarningsCol] || '') ? Math.abs(cleanNumber(row[returnedEarningsCol])) : null;
        const returnedRevenue = /\d/.test(row[returnedRevenueCol] || '') ? Math.abs(cleanNumber(row[returnedRevenueCol])) : null;
        const revenue = revenueCol !== -1 ? cleanNumber(row[revenueCol]) : 0;
        const commission = commissionCol !== -1 ? cleanNumber(row[commissionCol]) : 0;
        const country = countryCol !== -1 ? (row[countryCol] || 'US').trim() : 'US';
        const dateStr = dateCol !== -1 ? (row[dateCol] || '').trim() : '';

        if (!detectedMonth && dateStr) {
            try {
                const d = new Date(dateStr);
                if (!isNaN(d.getTime())) {
                    detectedMonth = d.toLocaleString('en-US', { month: 'short', year: 'numeric' });
                }
            } catch {
                // ignore
            }
        }

        // Item exports may imply one unit, but that default is not evidence of a report row.
        const hasReportedUnits = (orderedCol !== -1 && orderedCount > 0) ||
            (shippedCol !== -1 && shippedCount > 0) || returnedCount > 0;
        const hasProductTitle = title && /^(product title|product name|item name)$/.test(headers[titleCol]);
        if (trackingId || subtag || linkId || asin || hasProductTitle || commission !== 0 || revenue !== 0 || hasReportedUnits || clicks > 0) {
            const displayAsin = asin || (isTrackingSummary ? '' : 'B0-AMAZON');
            const displayName = title || (isTrackingSummary || subtag
                ? `Amazon Store Summary (${trackingId || subtag || linkId || 'Unspecified'})`
                : `Amazon Item (${displayAsin})`);

            orders.push({
                ...(isTrackingSummary && { reportType: 'tracking-summary' }),
                trackingId,
                linkId,
                asin: displayAsin,
                productName: displayName,
                ascsubtag: subtag,
                subtag: subtag,
                orderedCount,
                shippedCount,
                returnedCount,
                clicks,
                returnedEarnings,
                returnedRevenue,
                revenue,
                commission,
                country,
                date: dateStr,
            });
        }
    }

    return { orders, detectedMonth };
}
