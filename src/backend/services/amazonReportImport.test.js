import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveAmazonRecipient } from './amazonReportImport.js';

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
