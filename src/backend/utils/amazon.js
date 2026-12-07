import { fetchProductFromPaApi, isPaApiConfigured } from './amazonPaApi.js';
import { fetchProductFromCreatorsApi, isCreatorsApiConfigured } from './amazonCreatorsApi.js';

/**
 * Dynamic affiliate tags cache loaded from PostgreSQL
 */
export const DYNAMIC_TAGS = {};

/**
 * Comprehensive global catalog of official Amazon marketplaces worldwide
 */
export const MARKETPLACES = {
    US: {
        code: 'US',
        flag: '🇺🇸',
        name: 'United States',
        domain: 'www.amazon.com',
        matchDomains: ['amazon.com'],
        tagEnv: 'AMAZON_TAG_US',
        defaultTag: 'hk80c-20',
        currencySymbol: '$',
        currencyCode: 'USD',
        defaultPrice: '$29.99',
        defaultOriginalPrice: '$39.99',
    },
    GB: {
        code: 'GB',
        flag: '🇬🇧',
        name: 'United Kingdom',
        domain: 'www.amazon.co.uk',
        matchDomains: ['amazon.co.uk'],
        tagEnv: 'AMAZON_TAG_UK',
        defaultTag: 'hk08f1-21',
        currencySymbol: '£',
        currencyCode: 'GBP',
        defaultPrice: '£24.99',
        defaultOriginalPrice: '£34.99',
    },
    CA: {
        code: 'CA',
        flag: '🇨🇦',
        name: 'Canada',
        domain: 'www.amazon.ca',
        matchDomains: ['amazon.ca'],
        tagEnv: 'AMAZON_TAG_CA',
        defaultTag: 'hk80a-20',
        currencySymbol: 'CDN$',
        currencyCode: 'CAD',
        defaultPrice: 'CDN$ 34.99',
        defaultOriginalPrice: 'CDN$ 44.99',
    },
    DE: {
        code: 'DE',
        flag: '🇩🇪',
        name: 'Germany',
        domain: 'www.amazon.de',
        matchDomains: ['amazon.de'],
        tagEnv: 'AMAZON_TAG_DE',
        defaultTag: 'hk80e-21',
        currencySymbol: '€',
        currencyCode: 'EUR',
        defaultPrice: '€29.99',
        defaultOriginalPrice: '€39.99',
    },
    FR: {
        code: 'FR',
        flag: '🇫🇷',
        name: 'France',
        domain: 'www.amazon.fr',
        matchDomains: ['amazon.fr'],
        tagEnv: 'AMAZON_TAG_FR',
        defaultTag: 'hk807-21',
        currencySymbol: '€',
        currencyCode: 'EUR',
        defaultPrice: '€29.99',
        defaultOriginalPrice: '€39.99',
    },
    IT: {
        code: 'IT',
        flag: '🇮🇹',
        name: 'Italy',
        domain: 'www.amazon.it',
        matchDomains: ['amazon.it'],
        tagEnv: 'AMAZON_TAG_IT',
        defaultTag: 'hk80ce-21',
        currencySymbol: '€',
        currencyCode: 'EUR',
        defaultPrice: '€29.99',
        defaultOriginalPrice: '€39.99',
    },
    ES: {
        code: 'ES',
        flag: '🇪🇸',
        name: 'Spain',
        domain: 'www.amazon.es',
        matchDomains: ['amazon.es'],
        tagEnv: 'AMAZON_TAG_ES',
        defaultTag: 'hk80a-21',
        currencySymbol: '€',
        currencyCode: 'EUR',
        defaultPrice: '€29.99',
        defaultOriginalPrice: '€39.99',
    },
};

// Aliases
MARKETPLACES.UK = MARKETPLACES.GB;

/**
 * Array of all supported marketplaces
 */
export const MARKETPLACE_LIST = Object.values(MARKETPLACES).filter(
    (item, index, self) => index === self.findIndex((t) => t.code === item.code)
);

// Capture built-ins before the catalog is refreshed from the database.
const builtInTrackingIds = Object.fromEntries(MARKETPLACE_LIST.map(market => [market.code, market.defaultTag]));
export function regionalFallbackTags(code) {
    const tags = [process.env[`AMAZON_TAG_${code === 'GB' ? 'UK' : code}`]];
    if (code === 'GB') tags.push(process.env.AMAZON_TAG_GB);
    if (code === 'US') tags.push(process.env.AMAZON_PARTNER_TAG);
    tags.push(builtInTrackingIds[code]);
    return [...new Set(tags.filter(Boolean).map(tag => tag.trim().toLowerCase()).filter(Boolean))];
}
export function configuredSharedTrackingIds() {
    const environmentTags = Object.entries(process.env)
        .filter(([key]) => key === 'AMAZON_PARTNER_TAG' || key.startsWith('AMAZON_TAG_'))
        .map(([, value]) => value);
    return [...new Set([...Object.values(builtInTrackingIds), ...environmentTags].map(tag => tag.trim().toLowerCase()).filter(Boolean))];
}

// Backward compatibility with REGIONAL_MARKETPLACES
export const REGIONAL_MARKETPLACES = MARKETPLACES;

/**
 * Loads dynamic marketplaces and custom tags from PostgreSQL amazon_tags table
 */
export async function refreshMarketplacesFromDb(queryFn, { throwOnError = false } = {}) {
    if (!queryFn) return MARKETPLACE_LIST;
    try {
        const res = await queryFn('SELECT * FROM amazon_tags WHERE is_active = true ORDER BY is_primary DESC, country_name ASC');
        if (res && res.rows && res.rows.length > 0) {
            for (const row of res.rows) {
                DYNAMIC_TAGS[row.country_code] = row.tag;

                let matchDomains = [];
                try {
                    matchDomains = typeof row.match_domains === 'string'
                        ? JSON.parse(row.match_domains)
                        : (Array.isArray(row.match_domains) ? row.match_domains : [row.domain.replace('www.', '')]);
                } catch {
                    matchDomains = [row.domain.replace('www.', '')];
                }

                MARKETPLACES[row.country_code] = {
                    id: row.id,
                    code: row.country_code,
                    flag: row.flag || '🌐',
                    name: row.country_name,
                    domain: row.domain,
                    matchDomains,
                    tagEnv: `AMAZON_TAG_${row.country_code}`,
                    defaultTag: row.tag,
                    tag: row.tag,
                    currencySymbol: row.currency_symbol || '$',
                    currencyCode: row.currency_code || 'USD',
                    defaultPrice: row.default_price || '$29.99',
                    defaultOriginalPrice: row.default_original_price || '$39.99',
                    isPrimary: Boolean(row.is_primary),
                    isActive: Boolean(row.is_active),
                };
            }
            if (MARKETPLACES.GB) MARKETPLACES.UK = MARKETPLACES.GB;

            const newMarketplaces = Object.values(MARKETPLACES).filter(
                (item, index, self) => index === self.findIndex((t) => t.code === item.code)
            );
            MARKETPLACE_LIST.length = 0;
            MARKETPLACE_LIST.push(...newMarketplaces);
            return MARKETPLACE_LIST;
        }
    } catch (err) {
        // Table may not exist yet during initial boot
        if (throwOnError) throw err;
    }
    return MARKETPLACE_LIST;
}

/**
 * Detect which Amazon marketplace a given URL, domain, or country string belongs to
 */
export function detectMarketplace(input, marketplaces = MARKETPLACE_LIST) {
    if (!input) return MARKETPLACES.US;
    const clean = String(input).trim().toLowerCase();

    // 1. Direct 2-letter country code match (e.g. 'US', 'GB', 'CA', 'DE')
    const code = clean === 'uk' ? 'GB' : clean.toUpperCase();
    const matchByCode = marketplaces.find(market => market.code === code);
    if (matchByCode) return matchByCode;

    // 2. Flag emoji match (e.g. '🇬🇧', '🇨🇦', '🇩🇪')
    const matchByFlag = marketplaces.find((m) => m.flag && clean.includes(m.flag));
    if (matchByFlag) {
        return matchByFlag;
    }

    // 3. Domain match from URL (multi-part TLDs checked first to avoid false '.com' matches)
    const prioritizedMarketplaces = [...marketplaces].sort((a, b) => {
        // Compound domains like .co.uk or .com.au checked before simple .com
        if (a.domain.includes('.com') && !a.domain.match(/\.com\.[a-z]+/i)) return 1;
        if (b.domain.includes('.com') && !b.domain.match(/\.com\.[a-z]+/i)) return -1;
        return 0;
    });

    for (const item of prioritizedMarketplaces) {
        for (const pattern of item.matchDomains || [item.domain.replace('www.', '')]) {
            if (clean.includes(pattern)) {
                return item;
            }
        }
    }

    return MARKETPLACES.US;
}

/**
 * Get the proper Amazon affiliate tag for a given marketplace
 * Prioritizes tags configured dynamically in the Admin Panel / PostgreSQL database!
 */
export function getAffiliateTagForMarketplace(market) {
    const masterTag = (DYNAMIC_TAGS.US || process.env.AMAZON_PARTNER_TAG || 'hk80c-20').trim();
    if (!market) return masterTag;

    // 1. Direct tag from Database / Admin Panel (highest priority)
    if (DYNAMIC_TAGS[market.code]) {
        return DYNAMIC_TAGS[market.code].trim();
    }
    if (market.tag && market.tag.trim()) {
        return market.tag.trim();
    }

    // 2. Direct environment variable for this marketplace
    const regionalTag = market.tagEnv ? process.env[market.tagEnv] : null;
    if (regionalTag && regionalTag.trim()) {
        return regionalTag.trim();
    }

    if (market.code === 'GB' && process.env.AMAZON_TAG_GB && process.env.AMAZON_TAG_GB.trim()) {
        return process.env.AMAZON_TAG_GB.trim();
    }
    if (market.code === 'US' && process.env.AMAZON_TAG_US && process.env.AMAZON_TAG_US.trim()) {
        return process.env.AMAZON_TAG_US.trim();
    }

    // 3. Official Associate Tracking IDs per marketplace (default fallback)
    switch (market.code) {
        case 'CA':
            return 'hk80a-20';
        case 'GB':
        case 'UK':
            return 'hk08f1-21';
        case 'DE':
            return 'hk80e-21';
        case 'ES':
            return 'hk80a-21';
        case 'FR':
            return 'hk807-21';
        case 'IT':
            return 'hk80ce-21';
        case 'US':
        default:
            return market.defaultTag || masterTag;
    }
}

/**
 * Expand short links like amzn.to, a.co, amzn.eu, amzn.asia to full destination URLs
 */
export async function unshortenUrl(url) {
    const trimmed = (url || '').trim();
    const isShortLink =
        trimmed.includes('amzn.to') ||
        trimmed.includes('a.co') ||
        trimmed.includes('amzn.eu') ||
        trimmed.includes('amzn.asia') ||
        trimmed.includes('amzn.in') ||
        trimmed.includes('amz.run');

    if (!isShortLink) {
        return trimmed;
    }
    try {
        const fullUrl = trimmed.startsWith('http') ? trimmed : `https://${trimmed}`;
        const res = await fetch(fullUrl, {
            method: 'GET',
            redirect: 'follow',
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
            },
        });
        if (res.url && res.url !== fullUrl) {
            return res.url;
        }
    } catch (err) {
        console.warn('Could not unshorten Amazon link:', err.message);
    }
    return trimmed;
}

/**
 * Extract clean, authentic ASIN (10 alphanumeric chars)
 */
export function extractAsin(url) {
    if (!url) return null;
    const clean = url.trim();

    // 1. Direct 10-char ASIN input (e.g. B09B8V1LZ3 or ISBN)
    if (/^[A-Z0-9]{10}$/i.test(clean)) {
        return clean.toUpperCase();
    }

    // 2. Standard product paths: /dp/ASIN, /gp/product/ASIN, /gp/aw/d/ASIN, /d/ASIN, /product/ASIN
    const pathMatch = clean.match(/(?:\/dp\/|\/gp\/product\/|\/gp\/aw\/d\/|\/d\/|\/product\/|\/ASIN\/)([A-Z0-9]{10})(?:[/?&#]|$)/i);
    if (pathMatch) {
        return pathMatch[1].toUpperCase();
    }

    // 3. Query param asin=ASIN
    const queryMatch = clean.match(/[?&]asin=([A-Z0-9]{10})(?:[&#]|$)/i);
    if (queryMatch) {
        return queryMatch[1].toUpperCase();
    }

    // 4. Any Amazon B0 standard ASIN in path (starts with B0 followed by 8 chars)
    const b0Match = clean.match(/\/(B0[0-9A-Z]{8})(?:[/?&#]|$)/i) || clean.match(/\b(B0[0-9A-Z]{8})\b/i);
    if (b0Match) {
        return b0Match[1].toUpperCase();
    }

    return null;
}

/**
 * Parse an Amazon URL and extract title, marketplace domain, clean affiliate URL, and CDN image
 * Automatically checks where the link is from and generates the affiliate link according to that country.
 */
export function parseAmazonUrl(url, associateTag = null) {
    const cleanUrl = (url || '').trim();

    // 1. Detect which marketplace / country this URL belongs to
    const market = detectMarketplace(cleanUrl);
    const domain = market.domain;
    const country = market.flag;
    const countryCode = market.code;

    // 2. Extract genuine ASIN
    const asin = extractAsin(cleanUrl);

    // 3. Build authentic affiliate destination URL for that country
    let affiliateUrl;
    if (asin) {
        affiliateUrl = withAmazonTracking(`https://${domain}/dp/${asin}`, associateTag);
    } else {
        try {
            const u = new URL(cleanUrl.startsWith('http') ? cleanUrl : `https://${cleanUrl}`);
            affiliateUrl = withAmazonTracking(u.toString(), associateTag);
        } catch {
            affiliateUrl = withAmazonTracking(cleanUrl, associateTag);
        }
    }

    // 4. Extract real product title from URL path
    let title = `${market.name} Amazon Product`;
    try {
        const u = new URL(cleanUrl.startsWith('http') ? cleanUrl : `https://${cleanUrl}`);
        const pathname = u.pathname;
        const segment = pathname.split('/dp/')[0] || pathname.split('/gp/product/')[0];
        const cleanSegment = segment.replace(/^\//, '').replace(/-/g, ' ').trim();
        if (cleanSegment && cleanSegment.length > 3 && !cleanSegment.toLowerCase().startsWith('dp')) {
            title = cleanSegment
                .split(' ')
                .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
                .join(' ');
        }
    } catch {
        // Fallback title
    }

    if (asin && title === `${market.name} Amazon Product`) {
        title = `Amazon ${market.name} Choice (ASIN: ${asin})`;
    }

    const imageUrl = asin
        ? `https://images-na.ssl-images-amazon.com/images/P/${asin}.01._SCLZZZZZZZ_.jpg`
        : 'https://images.unsplash.com/photo-1523275335684-37898b6baf30?w=600&auto=format&fit=crop&q=80';

    return {
        asin: asin || `amz-${Date.now().toString(36)}`,
        title,
        domain,
        country,
        countryCode,
        countryName: market.name,
        currencySymbol: market.currencySymbol,
        currencyCode: market.currencyCode,
        affiliateUrl,
        associateTag,
        imageUrl,
        price: market.defaultPrice,
        originalPrice: market.defaultOriginalPrice,
        rating: '4.8 ★',
        reviewsCount: 1420,
        features: [
            `Official Amazon ${market.name} authentic quality product`,
            `Eligible for Amazon Prime fast & reliable delivery in ${market.name}`,
            'Top-rated choice with verified customer reviews',
            'Covered by standard Amazon 30-day return policy',
        ],
        source: 'parser_canonical',
    };
}

/**
 * High-level resolver:
 * 1. Unshortens link (a.co / amzn.to / amzn.eu / amzn.asia)
 * 2. Checks where the destination link is from (all global countries supported)
 * 3. Tries Amazon Creators API (OAuth2) with live catalog data
 * 4. Tries legacy PA-API v5
 * 5. Falls back to canonical Amazon URL parsing with authentic country tag & CDN image
 */
export async function resolveAmazonProduct(url, tagOverride) {
    const unshortened = await unshortenUrl(url);
    const tag = typeof tagOverride === 'function' ? await tagOverride(detectMarketplace(unshortened)) : tagOverride;
    const fallback = parseAmazonUrl(unshortened, tag);
    if (!fallback.associateTag) return fallback;

    // 1. Try Amazon Creators API (OAuth2)
    if (isCreatorsApiConfigured() && fallback.asin && !fallback.asin.startsWith('amz-')) {
        try {
            const liveProduct = await fetchProductFromCreatorsApi(fallback.asin, fallback.domain, fallback.associateTag);
            if (liveProduct && liveProduct.title) {
                return {
                    ...fallback,
                    ...liveProduct,
                    domain: fallback.domain,
                    country: fallback.country,
                    countryCode: fallback.countryCode,
                    countryName: fallback.countryName,
                    currencySymbol: fallback.currencySymbol,
                    imageUrl: liveProduct.imageUrl || fallback.imageUrl,
                    affiliateUrl: withAmazonTracking(liveProduct.affiliateUrl || fallback.affiliateUrl, fallback.associateTag),
                };
            }
        } catch (err) {
            console.warn('[Amazon Resolver] Creators API query error, falling back:', err.message);
        }
    }

    // 2. Try legacy PA-API v5 (AWS SigV4) if configured
    if (isPaApiConfigured() && fallback.asin && !fallback.asin.startsWith('amz-')) {
        try {
            const liveProduct = await fetchProductFromPaApi(fallback.asin, fallback.domain, fallback.associateTag);
            if (liveProduct && liveProduct.title) {
                return {
                    ...fallback,
                    ...liveProduct,
                    domain: fallback.domain,
                    country: fallback.country,
                    countryCode: fallback.countryCode,
                    countryName: fallback.countryName,
                    currencySymbol: fallback.currencySymbol,
                    imageUrl: liveProduct.imageUrl || fallback.imageUrl,
                    affiliateUrl: withAmazonTracking(liveProduct.affiliateUrl || fallback.affiliateUrl, fallback.associateTag),
                    source: 'pa-api',
                };
            }
        } catch (err) {
            console.warn('[Amazon Resolver] Legacy PA-API failed, falling back:', err.message);
        }
    }

    return fallback;
}

/**
 * Detect visitor country from real proxy headers (Cloudflare, Vercel, AWS CloudFront, Fastly) or manual query override.
 * Preserves the product origin country when no real CDN geolocation header is present.
 */
export function detectVisitorCountry(req, fallbackCountry = 'US') {
    if (!req) return fallbackCountry;

    // 1. Manual query override (?country=GB or ?geo=CA) for testing
    const queryCountry = req.query?.country || req.query?.geo;
    if (queryCountry && typeof queryCountry === 'string' && queryCountry.length === 2) {
        return queryCountry.toUpperCase();
    }

    // 2. Real edge CDN / proxy geolocation headers
    const headers = req.headers || {};
    const rawCountry =
        headers['cf-ipcountry'] ||               // Cloudflare
        headers['x-vercel-ip-country'] ||        // Vercel Edge
        headers['cloudfront-viewer-country'] ||  // AWS CloudFront
        headers['x-country-code'] ||             // Fastly / Nginx GeoIP
        headers['x-geo-country'];

    if (rawCountry && typeof rawCountry === 'string' && rawCountry.length === 2 && rawCountry !== 'XX') {
        return rawCountry.toUpperCase();
    }

    // Never use browser accept-language to hijack an amazon.com product to amazon.co.uk or vice-versa,
    // because language preferences (like en-GB) do not determine target store inventory.
    return fallbackCountry;
}

export function withAmazonTracking(url, tag, userId, linkId) {
    const hashIndex = url.indexOf('#');
    const base = hashIndex < 0 ? url : url.slice(0, hashIndex);
    const hash = hashIndex < 0 ? '' : url.slice(hashIndex);
    const queryIndex = base.indexOf('?');
    const path = queryIndex < 0 ? base : base.slice(0, queryIndex);
    const params = new URLSearchParams(queryIndex < 0 ? '' : base.slice(queryIndex + 1));
    if (tag) params.set('tag', tag);
    else params.delete('tag');
    if (tag && userId && linkId) params.set('ascsubtag', `${userId}__${linkId}`);
    else params.delete('ascsubtag');
    const query = params.toString();
    return `${path}${query ? '?' + query : ''}${hash}`;
}

// Pick the Amazon destination first; the caller resolves ownership for that exact country.
export function getLocalizedDestination({ asin, destinationUrl, fallbackAffiliateUrl, countryCode }) {
    // 1. Identify product origin marketplace from destinationUrl or stored affiliate URL
    // The resolved URL includes the actual marketplace for shortened links and raw ASINs.
    const originMarket = detectMarketplace(fallbackAffiliateUrl || destinationUrl);

    // 2. Target market: defaults to the product's own marketplace
    const targetCode = (countryCode || originMarket.code || 'US').toUpperCase();
    const market = MARKETPLACES[targetCode] || (targetCode === 'UK' ? MARKETPLACES.GB : null) || originMarket;
    const hasAsin = /^[A-Z0-9]{10}$/i.test(asin || '');
    const targetMarket = hasAsin ? market : originMarket;
    const targetUrl = hasAsin
        ? `https://${targetMarket.domain}/dp/${asin}`
        : fallbackAffiliateUrl || destinationUrl || `https://${originMarket.domain}`;
    return {
        url: targetUrl,
        countryCode: targetMarket.code,
        domain: targetMarket.domain,
        flag: targetMarket.flag,
        isLocalized: targetMarket.code !== originMarket.code,
    };
}

export function buildLocalizedAffiliateUrl(options) {
    const destination = getLocalizedDestination(options);
    const tag = options.partnerTags?.get(destination.countryCode);
    return { ...destination, url: withAmazonTracking(destination.url, tag, options.userId, options.linkId) };
}
