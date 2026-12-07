import bcrypt from 'bcryptjs';
import { pool } from './index.js';

export async function seedDatabase() {
    console.log('Ensuring default admin account exists...');
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const { rows: [existing] } = await client.query(`SELECT
            EXISTS (SELECT 1 FROM users WHERE id = 'usr_admin') AS has_admin,
            EXISTS (SELECT 1 FROM amazon_tags) AS has_tags`);
        if (!existing.has_admin) {
            const adminPasswordHash = await bcrypt.hash('admin123', 10);
            await client.query(`
              INSERT INTO users (
                id, name, email, password_hash, phone, role, status,
                commission_rate, currently_owed, lifetime_earnings, total_paid_out,
                bank_name, account_title, iban, store_slug, is_page_live, two_factor_enabled
              ) VALUES (
                'usr_admin',
                'Platform Admin',
                'admin@ilearner.dev',
                $1,
                '+1 800 555 0199',
                'admin',
                'active',
                1.00,
                0.00,
                0.00,
                0.00,
                'State Bank',
                'Platform Admin LLC',
                'PK36SCBL0000001123456701',
                'admin',
                true,
                true
              )
              ON CONFLICT (id) DO NOTHING;
            `, [adminPasswordHash]);
        }

        // Seed Default Amazon Tags if not already present
        if (!existing.has_tags) {
            console.log('Seeding initial Amazon Associate tags into amazon_tags table...');
            const defaultTags = [
                {
                    code: 'US',
                    name: 'United States',
                    flag: '🇺🇸',
                    domain: 'www.amazon.com',
                    matchDomains: ['amazon.com'],
                    tag: process.env.AMAZON_TAG_US || process.env.AMAZON_PARTNER_TAG || 'hk80c-20',
                    symbol: '$',
                    curr: 'USD',
                    price: '$29.99',
                    origPrice: '$39.99',
                    isPrimary: true,
                },
                {
                    code: 'GB',
                    name: 'United Kingdom',
                    flag: '🇬🇧',
                    domain: 'www.amazon.co.uk',
                    matchDomains: ['amazon.co.uk'],
                    tag: process.env.AMAZON_TAG_UK || 'hk08f1-21',
                    symbol: '£',
                    curr: 'GBP',
                    price: '£24.99',
                    origPrice: '£34.99',
                    isPrimary: false,
                },
                {
                    code: 'CA',
                    name: 'Canada',
                    flag: '🇨🇦',
                    domain: 'www.amazon.ca',
                    matchDomains: ['amazon.ca'],
                    tag: process.env.AMAZON_TAG_CA || 'hk80a-20',
                    symbol: 'CDN$',
                    curr: 'CAD',
                    price: 'CDN$ 34.99',
                    origPrice: 'CDN$ 44.99',
                    isPrimary: false,
                },
                {
                    code: 'DE',
                    name: 'Germany',
                    flag: '🇩🇪',
                    domain: 'www.amazon.de',
                    matchDomains: ['amazon.de'],
                    tag: process.env.AMAZON_TAG_DE || 'hk80e-21',
                    symbol: '€',
                    curr: 'EUR',
                    price: '€29.99',
                    origPrice: '€39.99',
                    isPrimary: false,
                },
                {
                    code: 'FR',
                    name: 'France',
                    flag: '🇫🇷',
                    domain: 'www.amazon.fr',
                    matchDomains: ['amazon.fr'],
                    tag: process.env.AMAZON_TAG_FR || 'hk807-21',
                    symbol: '€',
                    curr: 'EUR',
                    price: '€29.99',
                    origPrice: '€39.99',
                    isPrimary: false,
                },
                {
                    code: 'IT',
                    name: 'Italy',
                    flag: '🇮🇹',
                    domain: 'www.amazon.it',
                    matchDomains: ['amazon.it'],
                    tag: process.env.AMAZON_TAG_IT || 'hk80ce-21',
                    symbol: '€',
                    curr: 'EUR',
                    price: '€29.99',
                    origPrice: '€39.99',
                    isPrimary: false,
                },
                {
                    code: 'ES',
                    name: 'Spain',
                    flag: '🇪🇸',
                    domain: 'www.amazon.es',
                    matchDomains: ['amazon.es'],
                    tag: process.env.AMAZON_TAG_ES || 'hk80a-21',
                    symbol: '€',
                    curr: 'EUR',
                    price: '€29.99',
                    origPrice: '€39.99',
                    isPrimary: false,
                },
            ];

            for (const item of defaultTags) {
                await client.query(`
                  INSERT INTO amazon_tags (
                    country_code, country_name, flag, domain, match_domains,
                    tag, currency_symbol, currency_code, default_price,
                    default_original_price, is_active, is_primary
                  ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, true, $11)
                  ON CONFLICT (country_code) DO NOTHING
                `, [
                    item.code,
                    item.name,
                    item.flag,
                    item.domain,
                    JSON.stringify(item.matchDomains),
                    item.tag,
                    item.symbol,
                    item.curr,
                    item.price,
                    item.origPrice,
                    item.isPrimary,
                ]);
            }
        }

        await client.query('COMMIT');
        console.log('Database initialized successfully with clean admin account.');
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Seed error:', err);
        throw err;
    } finally {
        client.release();
    }
}

import { fileURLToPath } from 'url';

const isDirectRun = Boolean(
    process.argv[1] && (
        fileURLToPath(import.meta.url) === process.argv[1] ||
        process.argv[1].endsWith('seed.js')
    )
);

if (isDirectRun) {
    seedDatabase()
        .then(() => process.exit(0))
        .catch((err) => {
            console.error(err);
            process.exit(1);
        });
}

