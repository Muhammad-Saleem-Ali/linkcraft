import assert from 'node:assert/strict';
import test from 'node:test';
import { buildLocalizedAffiliateUrl, getAffiliateTagForMarketplace, MARKETPLACES, withAmazonTracking } from './amazon.js';

const link = {
    asin: 'B000000001',
    destinationUrl: 'https://www.amazon.com/dp/B000000001',
    userId: 'usr_1', linkId: 'lnk-1',
    partnerTags: new Map([['US', 'creator-us-20'], ['GB', 'creator-gb-21']]),
};

test('the redirect uses the creator’s tracking ID for the actual Amazon marketplace', () => {
    for (const [countryCode, domain, tag] of [
        ['US', 'www.amazon.com', 'creator-us-20'],
        ['GB', 'www.amazon.co.uk', 'creator-gb-21'],
        ['CA', 'www.amazon.ca', getAffiliateTagForMarketplace(MARKETPLACES.CA)],
    ]) {
        const { url } = buildLocalizedAffiliateUrl({ ...link, countryCode });
        const parsed = new URL(url);
        assert.equal(parsed.hostname, domain);
        assert.equal(parsed.searchParams.get('tag'), tag);
        assert.equal(parsed.searchParams.get('ascsubtag'), 'usr_1__lnk-1');
    }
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
