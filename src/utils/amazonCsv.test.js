import assert from 'node:assert/strict';
import test from 'node:test';
import { amazonPartnerShare, parseAmazonCsv } from './amazonCsv.js';

test('tracking summaries retain net Amazon earnings and leave both rows available for assignment', () => {
    const { orders, detectedMonth } = parseAmazonCsv([
        'Tracking Id,Clicks,Items Ordered,Ordered Revenue,Items Shipped,Items Returned,Items Shipped Revenue,Items Returned Revenue,Total Earnings,Bonus,Items Shipped Earnings,Items Returned Earnings',
        'Other,42.0,8.0,351.88000000000005,11.0,1.0,494.35,53.99,12.87,0.0,15.030000000000001,2.16',
        'hk80c-20,62.0,5.0,223.95000000000002,-,-,-,-,-,0.0,-,-',
    ].join('\n'));

    assert.equal(detectedMonth, '');
    assert.deepEqual(orders.map(row => row.trackingId), ['Other', 'hk80c-20']);
    for (const row of orders) {
        assert.equal(row.reportType, 'tracking-summary');
        assert.equal(row.assignedUserId, '');
        assert.equal(row.ascsubtag, '');
    }
    const [other, store] = orders;
    assert.deepEqual([other.orderedCount, other.shippedCount, other.returnedCount], [8, 11, 1]);
    assert.equal(other.revenue, 494.35);
    assert.equal(other.commission, 12.87);
    assert.equal(amazonPartnerShare(other.commission, 0.70), 9.01);
    assert.equal(amazonPartnerShare(other.commission, 0), 0);
    assert.deepEqual([store.orderedCount, store.shippedCount, store.returnedCount], [5, 0, 0]);
    assert.equal(store.revenue, 0);
    assert.equal(store.commission, 0);
});

test('item reports retain the partner subtag, ASIN, explicit zero counts and fee aliases', () => {
    const { orders: [row] } = parseAmazonCsv([
        'Tracking_ID\tSubtag\tItem ID\tItem Name\tQuantity\tItems Shipped\tReferral Fees',
        'hk80c-20\tusr_1__lnk-1\tB000000001\tDesk lamp\t0\t0\t-2.16',
    ].join('\n'));
    assert.equal(row.reportType, undefined);
    assert.equal(row.ascsubtag, 'usr_1__lnk-1');
    assert.equal(row.asin, 'B000000001');
    assert.equal(row.productName, 'Desk lamp');
    assert.equal(row.orderedCount, 0);
    assert.equal(row.shippedCount, 0);
    assert.equal(row.commission, -2.16);
});

test('implicit unit counts apply to item records and never create rows from an unrelated CSV', () => {
    assert.deepEqual(parseAmazonCsv('Name,Email\nAlex,alex@example.com').orders, []);
    const { orders: [item] } = parseAmazonCsv('Item ID;Description;Price\nB000000001;Desk lamp;23.50');
    assert.equal(item.asin, 'B000000001');
    assert.equal(item.orderedCount, 1);
    assert.equal(item.revenue, 23.50);
});
