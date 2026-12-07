import assert from 'node:assert/strict';
import test from 'node:test';
import { buildLocalizedAffiliateUrl, detectMarketplace, MARKETPLACES, parseAmazonUrl, withAmazonTracking } from './amazon.js';

const link = {
    asin: 'B000000001',
    destinationUrl: 'https://www.amazon.com/dp/B000000001',
    userId: 'usr_1', linkId: 'lnk-1',
    partnerTags: new Map([['US', 'creator-us-20'], ['GB', 'creator-gb-21']]),
};

test('Link Studio can distinguish configured marketplaces that use the same flag', () => {
    const brazil = { code: 'BR', domain: 'www.amazon.com.br', flag: '🌐' };
    const australia = { code: 'AU', domain: 'www.amazon.com.au', flag: '🌐' };
    const markets = [MARKETPLACES.US, brazil, australia];
    assert.equal(detectMarketplace('AU', markets), australia);
    assert.equal(detectMarketplace('https://www.amazon.com.au/dp/B000000001', markets), australia);
    assert.equal(detectMarketplace('UK'), MARKETPLACES.GB);
});

test('the redirect uses the creator’s tracking ID for the actual Amazon marketplace', () => {
    for (const [countryCode, domain, tag] of [
        ['US', 'www.amazon.com', 'creator-us-20'],
        ['GB', 'www.amazon.co.uk', 'creator-gb-21'],
        ['CA', 'www.amazon.ca', null],
    ]) {
        const { url } = buildLocalizedAffiliateUrl({ ...link, countryCode });
        const parsed = new URL(url);
        assert.equal(parsed.hostname, domain);
        assert.equal(parsed.searchParams.get('tag'), tag);
        assert.equal(parsed.searchParams.get('ascsubtag'), tag ? 'usr_1__lnk-1' : null);
    }
});

test('untagged Amazon destinations remove a former owner and keep unrelated query parameters', () => {
    assert.equal(withAmazonTracking('https://www.amazon.com/s?k=lamp&tag=old-20&ascsubtag=old#results', null, link.userId, link.linkId),
        'https://www.amazon.com/s?k=lamp#results');
    assert.equal(parseAmazonUrl('https://www.amazon.com/dp/B000000001?tag=old-20').affiliateUrl,
        'https://www.amazon.com/dp/B000000001');
    assert.equal(parseAmazonUrl('https://www.amazon.com/s?tag=old-20&ascsubtag=old', null).affiliateUrl,
        'https://www.amazon.com/s');
});

test('a non-product link keeps its resolved marketplace and unrelated Amazon parameters', () => {
    const { url } = buildLocalizedAffiliateUrl({
        ...link, asin: 'amz-placeholder', countryCode: 'US', destinationUrl: 'https://amzn.to/short',
        fallbackAffiliateUrl: 'https://www.amazon.co.uk/s?k=lamp&tag=old-21#results',
    });
    assert.equal(url, 'https://www.amazon.co.uk/s?k=lamp&tag=creator-gb-21&ascsubtag=usr_1__lnk-1#results');
    assert.equal(withAmazonTracking('https://www.amazon.com/dp/B000000001?tag=x&tag=y&linkCode=abc',
        'creator-us-20', link.userId, link.linkId),
    'https://www.amazon.com/dp/B000000001?tag=creator-us-20&linkCode=abc&ascsubtag=usr_1__lnk-1');
});
