import { configuredSharedTrackingIds } from '../utils/amazon.js';
import { mainTrackingEmail } from '../../utils/mainTrackingAccount.js';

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
                SELECT 1 FROM partner_amazon_tracking_ids WHERE tag = normalized
                AND ((platform_claimed_at IS NULL AND user_id IS NOT NULL)
                    OR (platform_claimed_at IS NOT NULL AND market IS NOT NULL AND country_code IS DISTINCT FROM market))
            ) THEN
                RAISE EXCEPTION 'This Amazon tracking ID already belongs to a partner.'
                    USING ERRCODE = '23514', CONSTRAINT = 'amazon_tracking_id_ownership';
            END IF;
        END;
        $$;

        CREATE OR REPLACE FUNCTION protect_main_amazon_tag_claim()
        RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF TG_OP = 'UPDATE' THEN
                IF OLD.platform_claimed_at IS NOT NULL THEN
                    IF NEW.tag IS DISTINCT FROM OLD.tag OR NEW.country_code IS DISTINCT FROM OLD.country_code
                        OR NEW.platform_claimed_at IS DISTINCT FROM OLD.platform_claimed_at
                        OR (NEW.user_id IS NOT NULL AND NEW.user_id IS DISTINCT FROM OLD.user_id) THEN
                        RAISE EXCEPTION 'This Amazon tracking ID has already been assigned to a partner.'
                            USING ERRCODE = '23514', CONSTRAINT = 'amazon_tracking_id_ownership';
                    END IF;
                    -- The FK clears the owner when deleted, but the claim remains reserved.
                    IF NEW.user_id IS NULL THEN NEW.active := false; END IF;
                    RETURN NEW;
                END IF;
                IF OLD.user_id IS NULL AND NEW.user_id IS NOT NULL AND NEW.platform_claimed_at IS NULL THEN
                    RAISE EXCEPTION 'This reserved Amazon tracking ID requires a marketplace claim.'
                        USING ERRCODE = '23514', CONSTRAINT = 'amazon_tracking_id_ownership';
                END IF;
            END IF;
            IF NEW.platform_claimed_at IS NULL THEN RETURN NEW; END IF;
            PERFORM 1 FROM users WHERE id = NEW.user_id AND role <> 'admin'
                AND lower(trim(email)) = '${mainTrackingEmail.replaceAll("'", "''")}' FOR SHARE;
            IF NOT FOUND THEN
                RAISE EXCEPTION 'Only the designated partner can claim a main marketplace tracking ID.'
                    USING ERRCODE = '23514', CONSTRAINT = 'amazon_tracking_id_ownership';
            END IF;
            PERFORM 1 FROM amazon_tags WHERE country_code = NEW.country_code
                AND lower(trim(tag)) = NEW.tag FOR SHARE;
            IF NOT FOUND OR EXISTS (
                SELECT 1 FROM amazon_tags WHERE country_code <> NEW.country_code AND lower(trim(tag)) = NEW.tag
            ) THEN
                RAISE EXCEPTION 'The tracking ID must be the configured main ID for a single marketplace.'
                    USING ERRCODE = '23514', CONSTRAINT = 'amazon_tracking_id_ownership';
            END IF;
            RETURN NEW;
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
            END IF;
            IF NOT EXISTS (SELECT 1 FROM pg_trigger t
                JOIN pg_attribute a ON a.attrelid = t.tgrelid AND a.attname = 'country_code'
                WHERE t.tgrelid = 'amazon_tags'::regclass AND t.tgname = 'reserve_marketplace_tracking_id'
                AND a.attnum = ANY(t.tgattr)) THEN
                DROP TRIGGER IF EXISTS reserve_marketplace_tracking_id ON amazon_tags;
                CREATE TRIGGER reserve_marketplace_tracking_id BEFORE INSERT OR UPDATE OF tag, country_code ON amazon_tags
                    FOR EACH ROW EXECUTE FUNCTION reserve_amazon_marketplace_tag();
            END IF;
            IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'partner_amazon_tracking_ids'::regclass
                AND tgname = 'protect_main_tracking_id_claim') THEN
                CREATE TRIGGER protect_main_tracking_id_claim
                    BEFORE INSERT OR UPDATE OF tag, country_code, platform_claimed_at, user_id ON partner_amazon_tracking_ids
                    FOR EACH ROW EXECUTE FUNCTION protect_main_amazon_tag_claim();
            END IF;
        END;
        $$;
    `);
}
