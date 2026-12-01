import { configuredSharedTrackingIds } from '../utils/amazon.js';

export async function reserveSharedTrackingIds(client) {
    // Marketplace and partner allocations contend on the same primary key. Reservations
    // survive marketplace edits and deletions so late reports retain their original meaning.
    await client.query(`
        CREATE OR REPLACE FUNCTION reserve_shared_amazon_tag(shared_tag TEXT, market TEXT)
        RETURNS void LANGUAGE plpgsql AS $$
        DECLARE normalized TEXT := lower(trim(shared_tag));
        BEGIN
            INSERT INTO partner_amazon_tracking_ids (tag, country_code, user_id, active)
            VALUES (normalized, market, NULL, false)
            ON CONFLICT (tag) DO UPDATE SET country_code = EXCLUDED.country_code
                WHERE partner_amazon_tracking_ids.user_id IS NULL
                AND partner_amazon_tracking_ids.country_code IS NULL AND EXCLUDED.country_code IS NOT NULL;
            IF NOT FOUND AND EXISTS (
                SELECT 1 FROM partner_amazon_tracking_ids WHERE tag = normalized AND user_id IS NOT NULL
            ) THEN
                RAISE EXCEPTION 'This Amazon tracking ID already belongs to a partner.'
                    USING ERRCODE = '23514', CONSTRAINT = 'amazon_tracking_id_ownership';
            END IF;
        END;
        $$;

        CREATE OR REPLACE FUNCTION reserve_amazon_marketplace_tag()
        RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            PERFORM reserve_shared_amazon_tag(NEW.tag, NEW.country_code);
            RETURN NEW;
        END;
        $$;
    `);
    await client.query(`
        SELECT reserve_shared_amazon_tag(tag, country_code) FROM amazon_tags
        UNION ALL SELECT reserve_shared_amazon_tag(tag, NULL) FROM unnest($1::text[]) AS tags(tag)
    `, [configuredSharedTrackingIds()]);
    await client.query(`
        DO $$
        BEGIN
            IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'amazon_tags'::regclass
                AND tgname = 'reserve_marketplace_tracking_id') THEN
                -- Before partner IDs existed, every tag issued in a stored link was shared.
                INSERT INTO partner_amazon_tracking_ids (tag, active)
                SELECT DISTINCT tag, false FROM (
                    SELECT lower(substring(split_part(affiliate_url, '#', 1) FROM '[?&]tag=([^&]+)')) AS tag
                    FROM affiliate_links
                ) legacy WHERE tag IS NOT NULL ON CONFLICT (tag) DO NOTHING;

                CREATE TRIGGER reserve_marketplace_tracking_id BEFORE INSERT OR UPDATE OF tag ON amazon_tags
                    FOR EACH ROW EXECUTE FUNCTION reserve_amazon_marketplace_tag();
            END IF;
        END;
        $$;
    `);
}
