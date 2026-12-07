import jwt from 'jsonwebtoken';
import { query } from '../db/index.js';
const JWT_SECRET = process.env.JWT_SECRET || 'super_secret_jwt_key_ilearner_2026_xyz';

export async function authenticateToken(req, res, next) {
    req.user = undefined;
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) return next();

    let claims;
    try {
        claims = jwt.verify(header.slice(7), JWT_SECRET, { algorithms: ['HS256'] });
    } catch {
        return next();
    }
    if (typeof claims?.id !== 'string' || !claims.id) return next();

    let account;
    try {
        const { rows } = await query('SELECT role, status, session_version FROM users WHERE id = $1', [claims.id]);
        account = rows[0];
    } catch {
        return res.status(503).json({ success: false, error: 'Unable to verify your session. Please try again.' });
    }
    if (account?.status === 'suspended') {
        return res.status(403).json({ success: false, suspended: true, error: 'Your affiliate account has been suspended by administration.' });
    }
    if (!account || account.role !== claims.role || account.session_version !== (claims.sessionVersion ?? 0)) {
        return res.status(401).json({ success: false, error: 'Your session has expired. Please sign in again.' });
    }
    req.user = claims;
    return next();
}
export function requireAuth(req, res, next) {
    return authenticateToken(req, res, () => {
        if (!req.user) {
            return res.status(401).json({
                success: false,
                error: 'Authentication token required'
            });
        }
        return next();
    });
}
export function requireAdmin(req, res, next) {
    return authenticateToken(req, res, () => {
        if (req.user?.role !== 'admin') {
            return res.status(403).json({ success: false, error: 'Admin access privileges required' });
        }
        return next();
    });
}
export function generateToken(user) {
    const claims = { id: user.id, email: user.email, name: user.name, role: user.role, sessionVersion: user.session_version };
    return jwt.sign(claims, JWT_SECRET, { expiresIn: '30d' });
}
