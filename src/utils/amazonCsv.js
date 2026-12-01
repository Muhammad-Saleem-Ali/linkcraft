export function amazonPartnerShare(earnings, rate) {
    // The ledger stores amounts to cents and rates to whole percentage points.
    const cents = Math.round(Math.abs(earnings) * 100);
    const percent = Math.round(Number(rate ?? 0.70) * 100);
    return Math.sign(earnings) * Math.round(cents * percent / 100) / 100;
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

    const subtagCol = findCol(['ascsubtag', 'subtag', 'tracking id / subtag', 'tracking id', 'tracking_id', 'tag']);
    const asinCol = findCol(['asin', 'item id', 'product id']);
    const titleCol = findCol(
        ['product title', 'item name', 'product name', 'title', 'description', 'category', 'name'],
        ['ordered', 'shipped', 'returned', 'count', 'qty', 'quantity', 'price', 'tracking', 'file']
    );
    const trackingIdCol = headers.findIndex(h => /^(?:tracking[\s_-]*id|tag)$/.test(h));
    const isTrackingSummary = trackingIdCol !== -1 && asinCol === -1 && titleCol === -1 &&
        !headers.some(h => h.includes('subtag'));
    const countExclusions = ['revenue', 'earnings', 'fee', 'date', 'price', 'rate', 'commission'];
    const orderedCol = findCol(['ordered items', 'items ordered', 'ordered', 'qty', 'quantity'], countExclusions);
    const shippedCol = findCol(['shipped items', 'items shipped', 'shipped'], countExclusions);
    const returnedCol = findCol(['returned items', 'items returned', 'returned'], countExclusions);
    const revenueCol = findCol(
        ['shipped revenue', 'revenue', 'gross sales', 'sales', 'item price', 'price', 'amount'],
        ['conversion', 'rate']
    );
    const commissionCol = findCol(
        ['total earnings', 'commission', 'earnings', 'advertising fee', 'ad fees', 'referral fees', 'referral fee', 'bounties', 'fees', 'fee'],
        ['rate']
    );
    const countryCol = findCol(['marketplace', 'country', 'locale', 'region']);
    const dateCol = findCol(['order date', 'shipped date', 'date', 'period']);

    const cleanNumber = (val) => {
        if (!val) return 0;
        const cleaned = String(val).replace(/[^0-9.-]/g, '');
        const num = parseFloat(cleaned);
        return isNaN(num) ? 0 : num;
    };

    const orders = [];
    let detectedMonth = '';

    for (let i = headerIdx + 1; i < lines.length; i++) {
        const row = parseRow(lines[i]);
        if (row.length === 0 || row.every(c => c === '')) continue;

        // Skip total / summary rows
        const firstVal = (row[0] || '').toLowerCase();
        if (firstVal === 'total' || firstVal.startsWith('total ') || firstVal.includes('summary')) continue;

        const trackingId = isTrackingSummary ? (row[trackingIdCol] || '').trim() : '';
        const subtag = !isTrackingSummary && subtagCol !== -1 ? (row[subtagCol] || '').trim() : '';
        const asin = asinCol !== -1 ? (row[asinCol] || '').trim() : '';
        const title = titleCol !== -1 ? (row[titleCol] || '').trim() : '';
        const orderedCount = orderedCol !== -1 ? Math.max(0, Math.round(cleanNumber(row[orderedCol]))) : (isTrackingSummary ? 0 : 1);
        const shippedCount = shippedCol !== -1 ? Math.max(0, Math.round(cleanNumber(row[shippedCol]))) : (isTrackingSummary ? 0 : orderedCount);
        const returnedCount = returnedCol !== -1 ? Math.max(0, Math.round(cleanNumber(row[returnedCol]))) : 0;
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
        if (trackingId || subtag || asin || hasProductTitle || commission !== 0 || revenue !== 0 || hasReportedUnits) {
            const displayAsin = asin || (isTrackingSummary ? '' : 'B0-AMAZON');
            const displayName = title || (isTrackingSummary || subtag
                ? `Amazon Store Summary (${trackingId || subtag || 'Unspecified'})`
                : `Amazon Item (${displayAsin})`);

            orders.push({
                ...(isTrackingSummary && { reportType: 'tracking-summary', trackingId }),
                asin: displayAsin,
                productName: displayName,
                ascsubtag: subtag,
                subtag: subtag,
                orderedCount,
                shippedCount,
                returnedCount,
                revenue,
                commission,
                country,
                date: dateStr,
                assignedUserId: '',
            });
        }
    }

    return { orders, detectedMonth };
}
