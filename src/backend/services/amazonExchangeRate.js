export class AmazonReportError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.status = status;
    }
}

export function reportCurrency(value) {
    const code = String(value ?? '').trim().toUpperCase();
    if (!Intl.supportedValuesOf('currency').includes(code)) {
        throw new AmazonReportError('Select the source currency of the Amazon report.');
    }
    return code;
}

const cache = new Map();
const day = 86_400_000;

export async function currentPkrExchange(sourceCurrency) {
    if (sourceCurrency === 'PKR') {
        return { sourceCurrency, pkrPerUnit: 1, rateDate: null, rateSource: 'PKR' };
    }
    const now = Date.now();
    const cached = cache.get(sourceCurrency);
    if (cached && cached.expires > now) return cached.exchange;

    let quote;
    try {
        const response = await fetch(`https://api.frankfurter.dev/v2/rate/${sourceCurrency}/PKR`, {
            signal: AbortSignal.timeout(6000), cache: 'no-store', headers: { Accept: 'application/json' },
        });
        if (!response.ok) throw new Error('FX service unavailable');
        quote = await response.json();
    } catch {
        throw new AmazonReportError(`Could not obtain the latest ${sourceCurrency} to PKR rate. Please retry the upload.`, 503);
    }
    const today = Math.floor(now / day) * day;
    const date = Date.parse(`${quote?.date}T00:00:00Z`);
    const rate = Math.round(Number(quote?.rate) * 1_000_000) / 1_000_000;
    if (quote?.base !== sourceCurrency || quote?.quote !== 'PKR' || typeof quote.rate !== 'number' || !Number.isFinite(rate) || rate <= 0 || rate >= 100_000_000 ||
        !Number.isFinite(date) || new Date(date).toISOString().slice(0, 10) !== quote.date || date > today || today - date > 7 * day) {
        throw new AmazonReportError(`A current, valid ${sourceCurrency} to PKR rate is unavailable. Please retry the upload.`, 503);
    }
    const exchange = { sourceCurrency, pkrPerUnit: rate, rateDate: quote.date, rateSource: 'Frankfurter' };
    // Reuse a recently fetched quote across preview and confirmation. Never serve a
    // previous day's cache across midnight; weekends can use the last published rate.
    cache.set(sourceCurrency, { exchange, expires: Math.min(now + 5 * 60_000, today + day) });
    return exchange;
}
