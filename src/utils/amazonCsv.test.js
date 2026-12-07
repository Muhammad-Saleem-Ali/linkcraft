import assert from 'node:assert/strict';
import test from 'node:test';
import { amazonPartnerShare, convertToPkr, parseAmazonCsv } from './amazonCsv.js';

test('tracking summaries retain net earnings and leave the shared store tag separate from link IDs', () => {
    const { orders, detectedMonth } = parseAmazonCsv([
        'Tracking Id,Clicks,Items Ordered,Ordered Revenue,Items Shipped,Items Returned,Items Shipped Revenue,Items Returned Revenue,Total Earnings,Bonus,Items Shipped Earnings,Items Returned Earnings',
        'Other,42.0,8.0,351.88000000000005,11.0,1.0,494.35,53.99,12.87,0.0,15.030000000000001,2.16',
        'hk80c-20,62.0,5.0,223.95000000000002,-,-,-,-,-,0.0,-,-',
    ].join('\n'));

    assert.equal(detectedMonth, '');
    assert.deepEqual(orders.map(row => row.trackingId), ['Other', 'hk80c-20']);
    for (const row of orders) {
        assert.equal(row.reportType, 'tracking-summary');
        assert.equal(row.ascsubtag, '');
        assert.equal(row.linkId, '');
    }
    const [other, store] = orders;
    assert.deepEqual([other.orderedCount, other.shippedCount, other.returnedCount], [8, 11, 1]);
    assert.equal(other.revenue, 494.35);
    assert.equal(other.commission, 12.87);
    assert.equal(other.clicks, 42);
    assert.equal(other.returnedEarnings, 2.16);
    assert.equal(other.returnedRevenue, 53.99);
    assert.equal(amazonPartnerShare(other.commission, 0.70), 9.01);
    assert.equal(amazonPartnerShare(other.commission, 0), 0);
    assert.deepEqual([store.orderedCount, store.shippedCount, store.returnedCount], [5, 0, 0]);
    assert.equal(store.revenue, 0);
    assert.equal(store.commission, 0);
    assert.equal(store.returnedEarnings, null);
    assert.equal(store.returnedRevenue, null);
});

test('item reports retain the partner subtag, ASIN, explicit zero counts and fee aliases', () => {
    const { orders: [row] } = parseAmazonCsv([
        'Tracking_ID\tSubtag\tItem ID\tItem Name\tQuantity\tItems Shipped\tReferral Fees',
        'hk80c-20\tusr_1__lnk-1\tB000000001\tDesk lamp\t0\t0\t-2.16',
    ].join('\n'));
    assert.equal(row.reportType, undefined);
    assert.equal(row.trackingId, 'hk80c-20');
    assert.equal(row.ascsubtag, 'usr_1__lnk-1');
    assert.equal(row.asin, 'B000000001');
    assert.equal(row.productName, 'Desk lamp');
    assert.equal(row.orderedCount, 0);
    assert.equal(row.shippedCount, 0);
    assert.equal(row.commission, -2.16);
    assert.equal(row.clicks, null);
    assert.equal(row.returnedEarnings, null);
});

test('PKR conversion uses source cents and the supplied rate for sales, refunds and partner shares', () => {
    const rate = 280.123456;
    assert.equal(convertToPkr(800.8200000000002, rate), 224328.47);
    assert.equal(convertToPkr(-2.4, rate), -672.30);
    assert.equal(convertToPkr(amazonPartnerShare(26.72, 0.70), rate), 5238.31);
    const [reported, missing] = parseAmazonCsv('Tracking ID,Clicks,Items Returned Earnings\na-20,0,0\nb-20,-,-').orders;
    assert.equal(reported.clicks, 0);
    assert.equal(reported.returnedEarnings, 0);
    assert.equal(missing.clicks, null);
    assert.equal(missing.returnedEarnings, null);
});

test('return-only columns are distinct from sales and net earnings, and overflow is rejected', () => {
    const row = parseAmazonCsv('Tracking ID,Items Returned Revenue,Items Returned Earnings\ncreator-20,79.98,2.4').orders[0];
    assert.deepEqual([row.revenue, row.commission, row.returnedRevenue, row.returnedEarnings], [0, 0, 79.98, 2.4]);
    assert.throws(() => parseAmazonCsv('Tracking ID,Total Earnings\ncreator-20,' + '9'.repeat(310)), /too large/);
});

test('subtag aliases and explicit Link ID are preserved alongside the store tracking ID', () => {
    for (const header of ['AscSubtag', 'ASC Sub Tag', 'Sub Tag', 'Sub-Tag', 'Sub_ID']) {
        const { orders: [row] } = parseAmazonCsv([
            `Tracking ID,${header},Link ID,Total Earnings`,
            'hk80c-20,usr_1__lnk-2,lnk-2,12.87',
        ].join('\n'));
        assert.equal(row.ascsubtag, 'usr_1__lnk-2');
        assert.equal(row.trackingId, 'hk80c-20');
        assert.equal(row.linkId, 'lnk-2');
        assert.equal(row.orderedCount, 0);
        assert.equal(row.shippedCount, 0);
    }
});

test('combined and tracking-only columns preserve the original source identifiers', () => {
    const { orders: [identified, shared] } = parseAmazonCsv([
        'Tracking ID / Subtag,Total Earnings',
        'usr_1__lnk-2,2.15',
        'hk80c-20,1.20',
    ].join('\n'));
    assert.equal(identified.ascsubtag, 'usr_1__lnk-2');
    assert.equal(shared.trackingId, 'hk80c-20');
    assert.equal(shared.ascsubtag, '');
    const { orders: [byLink] } = parseAmazonCsv('Tracking ID,Total Earnings\nusr_1__lnk-2,5');
    assert.equal(byLink.trackingId, 'usr_1__lnk-2');
    assert.equal(byLink.orderedCount, 0);
});

test('implicit unit counts apply to item records and never create rows from an unrelated CSV', () => {
    assert.deepEqual(parseAmazonCsv('Name,Email\nAlex,alex@example.com').orders, []);
    const { orders: [item] } = parseAmazonCsv('Item ID;Description;Price\nB000000001;Desk lamp;23.50');
    assert.equal(item.asin, 'B000000001');
    assert.equal(item.orderedCount, 1);
    assert.equal(item.revenue, 23.50);
});

test('Amazon affiliate URLs supply missing subtag and store IDs while explicit columns take priority', () => {
    for (const heading of ['Affiliate URL', 'Link URL']) {
        const { orders: [fromLink, fromColumns, otherDomain] } = parseAmazonCsv([
            `${heading},Subtag,Tracking ID,Total Earnings`,
            'https://www.amazon.co.uk/dp/B000000001?tag=store-21&ascsubtag=usr_1%5F%5Flnk-1,,,1.20',
            'https://amazon.com/dp/B000000001?tag=store-20&ascsubtag=usr_1__lnk-1,usr_2__lnk-2,another-20,1',
            'https://amazon.com.example.org/?ascsubtag=usr_1__lnk-1,,,2',
        ].join('\n'));
        assert.equal(fromLink.trackingId, 'store-21');
        assert.equal(fromLink.ascsubtag, 'usr_1__lnk-1');
        assert.equal(fromColumns.trackingId, 'another-20');
        assert.equal(fromColumns.ascsubtag, 'usr_2__lnk-2');
        assert.equal(otherDomain.ascsubtag, '');
        assert.equal(otherDomain.trackingId, '');
    }
});
