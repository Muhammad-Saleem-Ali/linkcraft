import { NextResponse } from 'next/server';
import { authenticateToken, requireAdmin, requireAuth } from './middleware/auth.js';
import { runMigrations } from './db/migrate.js';
import { seedDatabase } from './db/seed.js';
import { query as dbQuery } from './db/index.js';
import { refreshMarketplacesFromDb } from './utils/amazon.js';

// Production route bundles in the same process can share schema setup. Each
// bundle still needs to populate its own in-memory marketplace catalog.
const schemaSetup = process.env.NODE_ENV === 'production'
    ? (globalThis.linkcraftSchemaSetup ??= {})
    : {};
let catalogReady;

function ensureDbInit() {
    if (!process.env.DATABASE_URL || catalogReady) return catalogReady;

    schemaSetup.ready ??= runMigrations().then(seedDatabase).catch(error => {
        delete schemaSetup.ready;
        throw error;
    });
    catalogReady = schemaSetup.ready.then(() => refreshMarketplacesFromDb(dbQuery, { throwOnError: true })).catch(error => {
        catalogReady = undefined;
        console.warn('DB auto-initialization message:', error.message);
    });
    return catalogReady;
}

export async function handleApi(request, controllerFn, options = {}) {
    await ensureDbInit();

    const url = new URL(request.url);
    const query = Object.fromEntries(url.searchParams.entries());

    let params = {};
    if (options.context && options.context.params) {
        params = await options.context.params;
        if (params.userId && !params.id) params.id = params.userId;
        if (params.payoutId && !params.id) params.id = params.payoutId;
        if (params.id && !params.userId) params.userId = params.id;
        if (params.id && !params.payoutId) params.payoutId = params.id;
    }

    const headersObj = {};
    request.headers.forEach((value, key) => {
        headersObj[key.toLowerCase()] = value;
    });

    let body = {};
    const method = request.method.toUpperCase();
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
        const contentType = headersObj['content-type'] || '';
        if (contentType.includes('application/json')) {
            try {
                body = await request.json();
            } catch {
                body = {};
            }
        } else if (contentType.includes('application/x-www-form-urlencoded')) {
            try {
                const text = await request.text();
                const search = new URLSearchParams(text);
                body = Object.fromEntries(search.entries());
            } catch {
                body = {};
            }
        } else {
            try {
                body = await request.text();
            } catch {
                body = {};
            }
        }
    }

    const clientIp = headersObj['x-forwarded-for']?.split(',')[0]?.trim() || '127.0.0.1';

    const req = {
        method,
        url: request.url,
        headers: headersObj,
        query,
        params,
        body,
        ip: clientIp,
        socket: { remoteAddress: clientIp },
        get: (headerName) => headersObj[headerName.toLowerCase()],
    };

    let responseData = null;
    let responseStatus = 200;
    const responseHeaders = new Headers();

    const res = {
        status(code) {
            responseStatus = code;
            return res;
        },
        setHeader(name, val) {
            responseHeaders.set(name, val);
            return res;
        },
        json(data) {
            responseData = NextResponse.json(data, {
                status: responseStatus,
                headers: responseHeaders,
            });
            return responseData;
        },
        send(data) {
            responseData = new Response(data, {
                status: responseStatus,
                headers: responseHeaders,
            });
            return responseData;
        },
        redirect(targetUrl, code = 302) {
            try {
                const parsed = new URL(targetUrl, request.url);
                responseData = NextResponse.redirect(parsed.toString(), { status: code });
            } catch {
                responseData = new Response(null, {
                    status: code,
                    headers: { Location: targetUrl },
                });
            }
            return responseData;
        },
    };

    try {
        const authorize = options.requireAdmin ? requireAdmin : options.requireAuth ? requireAuth : authenticateToken;
        const result = await authorize(req, res, () => controllerFn(req, res));
        return responseData || result;
    } catch (err) {
        console.error('API Error in handler:', err);
        return NextResponse.json({ success: false, error: err.message }, { status: 500 });
    }
}
