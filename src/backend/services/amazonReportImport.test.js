import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { pool } from '../db/index.js';
import { getReportExchangeQuote, resolveAmazonRecipient, saveAmazonReport } from './amazonReportImport.js';
import { currentPkrExchange } from './amazonExchangeRate.js';

const owner = { id: 'usr_1', name: 'Partner', commission_rate: '0.70' };
const client = {
    async query(_sql, [linkId]) {
        return { rows: linkId === 'lnk-123' ? [owner] : [] };
    },
};

test('the generated link identifies its stored owner in either identifier column', async () => {
    for (const row of [
        { trackingId: 'hk80c-20', ascsubtag: 'usr_1__lnk-123' },
        { trackingId: 'usr_1__lnk-123' },
        { linkId: 'lnk-123' },
    ]) {
        const match = await resolveAmazonRecipient(client, row);
        assert.equal(match.partner?.id, 'usr_1');
        assert.equal(match.linkId, 'lnk-123');
    }
});

test('unknown, mismatched and ambiguous identifiers cannot credit another creator', async () => {
    for (const row of [
        { ascsubtag: 'usr_wrong__lnk-123' },
        { ascsubtag: 'usr_1__lnk-missing' },
        { ascsubtag: 'usr_1__lnk-123', linkId: 'lnk-999' },
        { trackingId: 'Other', assignedUserId: 'usr_1' },
        { trackingId: 'hk80c-20', asin: 'B000000001' },
    ]) {
        assert.equal((await resolveAmazonRecipient(client, row)).partner, undefined);
    }
    const anotherOwner = { tag: 'dedicated-20', id: 'usr_2' };
    const conflict = { trackingId: anotherOwner.tag, ascsubtag: 'usr_1__lnk-123' };
    assert.equal((await resolveAmazonRecipient(client, conflict, anotherOwner)).partner, undefined);
});

test('dedicated summary IDs keep their owner after retirement and shared IDs stay unassigned', async () => {
    const dedicated = { ...owner, tag: 'creator-20', active: false };
    const match = await resolveAmazonRecipient(client, { trackingId: dedicated.tag }, dedicated);
    assert.equal(match.partner?.id, owner.id);
    const shared = { tag: 'store-20', id: null };
    assert.equal((await resolveAmazonRecipient(client, { trackingId: shared.tag }, shared)).partner, undefined);
});

const claimedTag = { ...owner, tag: 'main-20', country_code: 'US', platform_claimed_at: new Date('2026-12-07T11:30:00Z') };

test('a claimed platform ID identifies its owner only for rows wholly after the claim', async () => {
    for (const [month, detail, expectedOwner] of [
        ['Nov 2026', {}, undefined],
        ['Dec 2026', {}, undefined],
        ['Jan 2027', {}, owner.id],
        ['Custom period', {}, undefined],
        ['Dec 2026', { date: '2026-12-06' }, undefined],
        ['Dec 2026', { date: '2026-12-07' }, undefined],
        ['Dec 2026', { date: '12/08/2026' }, owner.id],
        ['Dec 2026', { date: '2026-12-08' }, owner.id],
        ['Dec 2026', { date: '2027-01-04' }, undefined],
        ['Feb 2027', { date: '2027-02-30' }, undefined],
        ['Dec 2026', { reportType: 'tracking-summary', date: '2026-12-31' }, undefined],
    ]) {
        const match = await resolveAmazonRecipient(client, { trackingId: claimedTag.tag, ...detail }, claimedTag, month);
        assert.equal(match.partner?.id, expectedOwner, JSON.stringify([month, detail]));
    }
    for (const [country, date, expected] of [['GB', '08/12/2026', owner.id], ['DE', '08.12.2026', owner.id],
        ['FR', '05/12/2026', undefined], ['CA', '2026-12-08', owner.id], ['CA', '08/12/2026', undefined]]) {
        const tag = { ...claimedTag, country_code: country };
        const match = await resolveAmazonRecipient(client, { trackingId: tag.tag, date }, tag, 'Dec 2026');
        assert.equal(match.partner?.id, expected);
    }
});

test('verified links identify their historical creator and conflicting links during exclusive use are held', async () => {
    const newOwner = { ...claimedTag, id: 'usr_2' };
    const order = { trackingId: newOwner.tag, ascsubtag: 'usr_1__lnk-123' };
    const december = date => resolveAmazonRecipient(client, { ...order, date }, newOwner, 'Dec 2026');
    assert.equal((await resolveAmazonRecipient(client, order, newOwner, 'Nov 2026')).partner?.id, owner.id);
    assert.equal((await december('2026-12-06')).partner?.id, owner.id);
    assert.equal((await december('2026-12-07')).partner, undefined);
    assert.equal((await december('2026-12-08')).partner, undefined);
    assert.equal((await resolveAmazonRecipient(client, order, newOwner, 'Jan 2027')).partner, undefined);
    assert.equal((await resolveAmazonRecipient(client, order, claimedTag, 'Dec 2026')).partner?.id, owner.id);
});

test('replaying a previously unassigned main ID keeps its balance on the platform', async t => {
    const sourceCsv = 'Tracking ID,Clicks,Total Earnings\nmain-20,24,50';
    const key = createHash('sha256').update(JSON.stringify(['jan 2027', sourceCsv])).digest('hex');
    const ledger = { import_key: key + ':0', user_id: null, created_at: '2026-12-01T07:00:00Z',
        commission_amount: '50.00', source_currency: 'PKR', pkr_per_unit: '1.000000' };
    let recorded = [ledger];
    const credits = [];
    t.mock.method(pool, 'connect', async () => ({
        release() {},
        async query(sql, values) {
            if (sql.includes('FROM earnings_reports e')) return { rows: recorded };
            if (sql.includes('FROM partner_amazon_tracking_ids')) return { rows: [claimedTag] };
            if (sql.includes('UPDATE users SET')) {
                credits.push(values);
                return { rows: [{ currently_owed: values[0] }] };
            }
            assert.ok(!sql.startsWith('UPDATE earnings_reports'), 'An old platform row must not be reassigned.');
            return { rows: [] };
        },
    }));
    const payload = { sourceCsv, month: 'Jan 2027', sourceCurrency: 'PKR' };
    const replay = await saveAmazonReport(payload);
    assert.equal(replay.duplicateCount, 1);
    assert.equal(replay.attributedCount, 0);
    assert.equal(replay.totalCommissionImported, 0);
    assert.deepEqual(credits, []);

    recorded = [];
    const fresh = await saveAmazonReport(payload);
    assert.equal(fresh.attributedCount, 1);
    assert.equal(fresh.totalCommissionImported, 35);
    assert.deepEqual(credits, [[35, owner.id]]);
    await assert.rejects(saveAmazonReport({ ...payload, month: undefined }), /original reporting month/);
    assert.deepEqual(credits, [[35, owner.id]]);
});

const request = {
    month: 'Dec 2026', sourceCurrency: 'USD', pkrPerUnit: 280,
    sourceCsv: 'Tracking ID,Clicks,Items Ordered,Items Shipped,Items Returned,Items Shipped Revenue,Total Earnings,Items Returned Earnings,Items Returned Revenue\ncreator-20,90,23,23,1,800.8200000000002,26.72,2.4,79.98',
};

test('an exact legacy replay converts the original share and credits only the PKR difference, once', async t => {
    const today = new Date().toISOString().slice(0, 10);
    const provider = t.mock.method(globalThis, 'fetch', async () =>
        Response.json({ base: 'USD', quote: 'PKR', date: today, rate: 280 }));
    const fileKey = createHash('sha256').update(JSON.stringify(['dec 2026', request.sourceCsv])).digest('hex');
    const ledger = {
        ...owner, user_id: owner.id, report_id: 100, import_key: fileKey + ':0', link_id: null,
        // This partner received 70% originally; their current commission setting is higher.
        commission_rate: 0.9, currently_owed: 10, commission_amount: 18.70, revenue_amount: 800.82,
        source_currency: null, pkr_per_unit: null, country: 'US', status: 'paid',
    };
    const credits = [];
    const writes = [];
    t.mock.method(pool, 'connect', async () => ({
        release() {},
        async query(sql, values) {
            if (sql.includes('FROM earnings_reports e')) return { rows: [ledger] };
            if (sql.includes('FROM partner_amazon_tracking_ids')) return { rows: [] };
            if (sql.includes('UPDATE earnings_reports SET')) writes.push(values);
            if (sql.includes('UPDATE users SET')) {
                credits.push(values);
                return { rows: [{ currently_owed: 10 + values[0] }] };
            }
            return {rows: []};
        },
    }));
    const receipt = await saveAmazonReport(request);
    assert.equal(receipt.correctedCount, 1);
    assert.equal(receipt.totalCommissionImported, 5217.30);
    assert.equal(receipt.orders[0].partnerEarned, 5236);
    assert.equal(receipt.orders[0].rawCommission, 7481.60);
    assert.equal(receipt.orders[0].newCurrentlyOwed, 5227.30);
    assert.deepEqual(credits, [[5217.30, owner.id]]);
    assert.deepEqual(writes, [[owner.id, null, 224229.60, 5236, 'paid', 'US', 90, 7481.60, 672, 'USD', 280, 22394.40, today, 'Frankfurter', 23, 23, 1, 100]]);

    Object.assign(ledger, { source_currency: 'USD', pkr_per_unit: '280.000000', commission_amount: 5236,
        revenue_amount: 224229.60, rate_date: '2024-01-05', rate_source: 'Frankfurter' });
    const retry = await saveAmazonReport(request);
    assert.equal(retry.duplicateCount, 1);
    assert.equal(retry.totalCommissionImported, 0);
    assert.equal(retry.totalRevenueImported, 0);
    assert.equal(retry.rateDate, '2024-01-05');
    await assert.rejects(saveAmazonReport({ ...request, pkrPerUnit: 281 }), { status: 409 });
    assert.equal(writes.length, 1);
    assert.equal(credits.length, 1);
    assert.equal(provider.mock.callCount(), 1);
});

test('an exact previously converted file can be quoted during a provider outage', async t => {
    const provider = t.mock.method(globalThis, 'fetch', async () => { throw new Error('offline'); });
    const query = t.mock.method(pool, 'query', async () => ({ rows: [
        { source_currency: 'GBP', pkr_per_unit: '355.511111', rate_date: '2024-01-05', rate_source: 'Frankfurter' },
    ] }));
    const quote = await getReportExchangeQuote({ ...request, month: 'December 2026', sourceCurrency: 'GBP' });
    const key = createHash('sha256').update(JSON.stringify(['dec 2026', request.sourceCsv])).digest('hex');
    assert.deepEqual(query.mock.calls[0].arguments[1], [key + ':0']);
    assert.deepEqual(quote, { sourceCurrency: 'GBP', pkrPerUnit: 355.511111, rateDate: '2024-01-05', rateSource: 'Frankfurter' });
    await assert.rejects(getReportExchangeQuote(request), { status: 409 });
    assert.equal(provider.mock.callCount(), 0);
});

test('foreign currency previews use a recent published PKR rate and PKR files convert at one', async t => {
    const previousBusinessDay = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);
    const provider = t.mock.method(globalThis, 'fetch', async url => {
        assert.equal(url, 'https://api.frankfurter.dev/v2/rate/EUR/PKR');
        return Response.json({ base: 'EUR', quote: 'PKR', date: previousBusinessDay, rate: 324.12345679 });
    });
    t.mock.method(pool, 'query', async () => ({ rows: [] }));
    assert.deepEqual(await getReportExchangeQuote({ ...request, sourceCurrency: 'eur' }), {
        sourceCurrency: 'EUR', pkrPerUnit: 324.123457, rateDate: previousBusinessDay, rateSource: 'Frankfurter',
    });
    assert.equal((await currentPkrExchange('EUR')).pkrPerUnit, 324.123457);
    assert.equal((await getReportExchangeQuote({ ...request, sourceCurrency: 'PKR' })).pkrPerUnit, 1);
    assert.equal(provider.mock.callCount(), 1);
});

test('a missing report currency or invalid provider quote cannot set a financial rate', async t => {
    for (const sourceCurrency of [undefined, '', 'Fiat']) {
        await assert.rejects(saveAmazonReport({ ...request, sourceCurrency }), { status: 400 });
    }
    const dateWithOffset = days => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
    const valid = { base: 'GBP', quote: 'PKR', date: dateWithOffset(0), rate: 355 };
    let response;
    t.mock.method(globalThis, 'fetch', async () => response);
    for (const patch of [{ date: dateWithOffset(-8) }, { date: dateWithOffset(1) }, { date: 'yesterday' },
        { base: 'USD' }, { quote: 'EUR' }, { rate: 0 }, { rate: -1 }, { rate: true }, { rate: 'junk' }, { rate: 1e10 }]) {
        response = Response.json({ ...valid, ...patch });
        await assert.rejects(currentPkrExchange('GBP'), { status: 503 });
    }
    response = new Response('unavailable', { status: 503 });
    await assert.rejects(currentPkrExchange('GBP'), { status: 503 });
});
