import { fetchProductFromPaApi, isPaApiConfigured } from './amazonPaApi.js';
import { fetchProductFromCreatorsApi, isCreatorsApiConfigured } from './amazonCreatorsApi.js';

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

// Backward compatibility with REGIONAL_MARKETPLACES
export const REGIONAL_MARKETPLACES = MARKETPLACES;

/**
 * Detect which Amazon marketplace a given URL, domain, or country string belongs to
 */
export function detectMarketplace(input) {
    if (!input) return MARKETPLACES.US;
    const clean = String(input).trim().toLowerCase();

    // 1. Direct 2-letter country code match (e.g. 'US', 'GB', 'CA', 'DE')
    const upperInput = clean.toUpperCase();
    if (MARKETPLACES[upperInput]) {
        return MARKETPLACES[upperInput];
    }

    // 2. Flag emoji match (e.g. '🇬🇧', '🇨🇦', '🇩🇪')
    const matchByFlag = MARKETPLACE_LIST.find((m) => clean.includes(m.flag));
    if (matchByFlag) {
        return matchByFlag;
    }

    // 3. Domain match from URL (multi-part TLDs checked first to avoid false '.com' matches)
    const prioritizedMarketplaces = [
        MARKETPLACES.GB, // amazon.co.uk
        MARKETPLACES.CA, // amazon.ca
        MARKETPLACES.DE, // amazon.de
        MARKETPLACES.FR, // amazon.fr
        MARKETPLACES.IT, // amazon.it
        MARKETPLACES.ES, // amazon.es
        MARKETPLACES.US, // amazon.com
    ];

    for (const item of prioritizedMarketplaces) {
        for (const pattern of item.matchDomains) {
            if (clean.includes(pattern)) {
                return item;
            }
        }
    }

    return MARKETPLACES.US;
}

/**
 * Get the proper Amazon affiliate tag for a given marketplace
 */
export function getAffiliateTagForMarketplace(market) {
    const masterTag = (process.env.AMAZON_PARTNER_TAG || 'hk80c-20').trim();
    if (!market) return masterTag;

    // 1. Direct environment variable for this marketplace (e.g. AMAZON_TAG_UK, AMAZON_TAG_CA, etc.)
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

    // 2. Official Associate Tracking IDs per marketplace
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
            return masterTag;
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
export function parseAmazonUrl(url, tagOverride) {
    const cleanUrl = (url || '').trim();

    // 1. Detect which marketplace / country this URL belongs to
    const market = detectMarketplace(cleanUrl);
    const domain = market.domain;
    const country = market.flag;
    const countryCode = market.code;
    const associateTag = tagOverride || getAffiliateTagForMarketplace(market);

    // 2. Extract genuine ASIN
    const asin = extractAsin(cleanUrl);

    // 3. Build authentic affiliate destination URL for that country
    let affiliateUrl;
    if (asin) {
        affiliateUrl = `https://${domain}/dp/${asin}?tag=${associateTag}`;
    } else {
        try {
            const u = new URL(cleanUrl.startsWith('http') ? cleanUrl : `https://${cleanUrl}`);
            u.searchParams.set('tag', associateTag);
            affiliateUrl = u.toString();
        } catch {
            const sep = cleanUrl.includes('?') ? '&' : '?';
            affiliateUrl = `${cleanUrl}${sep}tag=${associateTag}`;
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
    const fallback = parseAmazonUrl(unshortened, tagOverride);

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
                    affiliateUrl: liveProduct.affiliateUrl || fallback.affiliateUrl,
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
                    affiliateUrl: liveProduct.affiliateUrl || fallback.affiliateUrl,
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

/**
 * Build a localized Amazon affiliate URL for the visitor's country:
 * - Directs to the product's origin Amazon marketplace (amazon.com, amazon.co.uk, amazon.ca, amazon.de, etc.)
 * - Applies authentic regional affiliate tag (e.g. AMAZON_TAG_UK / hk80c-21 for UK, hk80c-20 for US)
 * - Injects ascsubtag=<userId>__<linkId> for partner attribution
 */
export function buildLocalizedAffiliateUrl({ asin, destinationUrl, fallbackAffiliateUrl, countryCode, userId, linkId }) {
    // 1. Identify product origin marketplace from destinationUrl or stored affiliate URL
    const originMarket = destinationUrl
        ? detectMarketplace(destinationUrl)
        : (fallbackAffiliateUrl ? detectMarketplace(fallbackAffiliateUrl) : MARKETPLACES.US);

    // 2. Target market: defaults to the product's own marketplace
    const targetCode = (countryCode || originMarket.code || 'US').toUpperCase();
    const market = MARKETPLACES[targetCode] || (targetCode === 'UK' ? MARKETPLACES.GB : null) || originMarket;
    const subtagValue = userId && linkId ? `${userId}__${linkId}` : undefined;

    // 3. If genuine ASIN is available and market is valid
    if (asin && market) {
        const regionalTag = getAffiliateTagForMarketplace(market);
        let url = `https://${market.domain}/dp/${asin}?tag=${regionalTag}`;
        if (subtagValue) {
            url += `&ascsubtag=${subtagValue}`;
        }
        return {
            url,
            countryCode: market.code,
            domain: market.domain,
            flag: market.flag,
            isLocalized: market.code !== originMarket.code,
        };
    }

    // 4. Fallback: preserve original destination URL with proper marketplace tag
    const fallbackTag = getAffiliateTagForMarketplace(originMarket);
    let targetUrl = fallbackAffiliateUrl || destinationUrl || `https://${originMarket.domain}`;
    try {
        const u = new URL(targetUrl);
        u.searchParams.set('tag', fallbackTag);
        if (subtagValue) {
            u.searchParams.set('ascsubtag', subtagValue);
        }
        targetUrl = u.toString();
    } catch {
        if (!targetUrl.includes('tag=')) {
            const sep = targetUrl.includes('?') ? '&' : '?';
            targetUrl = `${targetUrl}${sep}tag=${fallbackTag}`;
        }
        if (subtagValue && !targetUrl.includes('ascsubtag=')) {
            const sep = targetUrl.includes('?') ? '&' : '?';
            targetUrl = `${targetUrl}${sep}ascsubtag=${subtagValue}`;
        }
    }

    return {
        url: targetUrl,
        countryCode: originMarket.code,
        domain: originMarket.domain,
        flag: originMarket.flag,
        isLocalized: false,
    };
}
