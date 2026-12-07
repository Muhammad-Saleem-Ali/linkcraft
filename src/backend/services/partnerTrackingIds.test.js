import assert from 'node:assert/strict';
import test from 'node:test';
import { assignPartnerTrackingIds, parseTrackingAssignment, parseTrackingAssignments, PartnerTrackingError } from './partnerTrackingIds.js';

test('a partner can start with one or more normalized marketplace IDs', () => {
    const us = { countryCode: ' us ', tag: ' Creator-US-20 ' };
    const uk = { countryCode: 'GB', tag: 'creator-gb-21' };
    const normalizedUs = { countryCode: 'US', tag: 'creator-us-20' };
    assert.deepEqual(parseTrackingAssignments([us]), [normalizedUs]);
    assert.deepEqual(parseTrackingAssignments([us, uk]), [normalizedUs, uk]);
});

test('a batch rejects missing IDs, repeated marketplaces, and repeated IDs', () => {
    const us = { countryCode: 'US', tag: 'creator-us-20' };
    for (const invalid of [
        undefined, {}, [], [null], [us, { countryCode: 'GB', tag: '' }],
        [us, { countryCode: ' us ', tag: 'another-20' }],
        [us, { countryCode: 'GB', tag: 'CREATOR-US-20' }],
        [{ countryCode: '', tag: 'creator-us-20' }], [{ countryCode: 'GB', tag: 'no-suffix' }],
    ]) {
        assert.throws(() => parseTrackingAssignments(invalid), PartnerTrackingError);
    }
});

test('an explicit single-market clear is still supported', () => {
    assert.deepEqual(parseTrackingAssignment('US', '', { allowClear: true }), { countryCode: 'US', tag: '' });
    assert.throws(() => parseTrackingAssignment('US', ''), PartnerTrackingError);
});

test('an ordinary partner cannot claim a configured main ID individually or in bulk', async () => {
    const client = { async query(sql) {
        if (sql.includes('FROM users')) return { rowCount: 1, rows: [{ email: 'another@example.com' }] };
        if (sql.includes('FROM amazon_tags')) return { rowCount: 1, rows: [{ country_code: 'GB', tag: 'ukmain-21' }] };
        assert.fail('A refused claim must leave tracking IDs untouched');
    } };
    const error = { status: 409, message: /checker@gmail\.com/ };
    await assert.rejects(assignPartnerTrackingIds(client, 'other', [{ countryCode: 'GB', tag: 'ukmain-21' }]), error);
    await assert.rejects(assignPartnerTrackingIds(client, 'other', undefined, { allMainIds: true }), error);
});
