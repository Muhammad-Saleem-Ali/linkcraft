import assert from 'node:assert/strict';
import test from 'node:test';
import { pool } from '../db/index.js';
import { generateToken, requireAdmin, requireAuth } from './auth.js';

function requestWith(token, middleware = requireAuth) {
    const req = { headers: { authorization: `Bearer ${token}` } };
    const res = { status: code => ({ json: () => code }) };
    return middleware(req, res, () => 200);
}

test('a password reset invalidates existing and legacy sessions for that partner', async t => {
    const partner = { id: 'partner', role: 'partner', status: 'active', session_version: 0 };
    t.mock.method(pool, 'query', async () => ({ rows: [partner] }));
    const original = generateToken(partner);
    const legacy = generateToken({ id: partner.id, role: partner.role });
    for (const token of [original, legacy]) assert.equal(await requestWith(token), 200);

    partner.session_version++;
    for (const token of [original, legacy]) assert.equal(await requestWith(token), 401);
    const current = generateToken(partner);
    assert.equal(await requestWith(current), 200);
    assert.equal(await requestWith(current, requireAdmin), 403);
});

test('an admin session requires a current, active admin account', async t => {
    const account = { id: 'admin', role: 'admin', session_version: 0, status: 'active' };
    t.mock.method(pool, 'query', async () => ({ rows: [account] }));
    const token = generateToken(account);
    assert.equal(await requestWith(token, requireAdmin), 200);
    account.status = 'suspended';
    assert.equal(await requestWith(token, requireAdmin), 403);
    account.status = 'active';
    account.role = 'partner';
    assert.equal(await requestWith(token, requireAdmin), 401);
});
