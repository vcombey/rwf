CREATE OR REPLACE FUNCTION rwf_rattle_key(value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT AS $$
    SELECT replace(replace(replace(replace(value, '%', '%25'), E'\n', '%0A'), E'\r', '%0D'), E'\t', '%09')
$$;

-- Project only subscription keys. Never serialize a whole OLD/NEW record.
CREATE OR REPLACE FUNCTION rwf_rattle_changed() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    keys text[] := '{}';
    payload text;
BEGIN
    IF TG_OP = 'TRUNCATE' THEN
        PERFORM pg_notify('rwf_rattle', TG_TABLE_NAME);
        RETURN NULL;
    END IF;
    IF TG_TABLE_NAME = 'articles' THEN
        IF TG_OP <> 'INSERT' THEN
            keys := keys || ARRAY['existing:', 'slug:' || rwf_rattle_key(OLD.slug),
                                  'author:' || rwf_rattle_key(OLD.author_id::text)];
        END IF;
        IF TG_OP <> 'DELETE' THEN
            keys := keys || ARRAY['slug:' || rwf_rattle_key(NEW.slug),
                                  'author:' || rwf_rattle_key(NEW.author_id::text)];
        END IF;
        IF coalesce(OLD.tags, '{}') IS DISTINCT FROM coalesce(NEW.tags, '{}') THEN
            keys := array_append(keys, 'tags:');
        END IF;
        IF coalesce(pg_column_size(OLD.tags),0) + coalesce(pg_column_size(NEW.tags),0) > 7800 THEN
            PERFORM pg_notify('rwf_rattle', TG_TABLE_NAME);
            RETURN NULL;
        END IF;
        keys := keys || ARRAY(SELECT DISTINCT 'tag:' || rwf_rattle_key(tag)
                              FROM (SELECT unnest(OLD.tags) AS tag
                                    UNION ALL SELECT unnest(NEW.tags)) AS tags
                              WHERE tag IS NOT NULL);
    ELSIF TG_TABLE_NAME IN ('article_comments','article_favorites') THEN
        keys := ARRAY['article:' || rwf_rattle_key(OLD.article_id::text),
                      'article:' || rwf_rattle_key(NEW.article_id::text)];
    ELSIF TG_TABLE_NAME = 'users' THEN
        keys := ARRAY['id:' || rwf_rattle_key(OLD.id::text),
                      'id:' || rwf_rattle_key(NEW.id::text)];
    ELSIF TG_TABLE_NAME = 'follows' THEN
        keys := ARRAY['viewer:' || rwf_rattle_key(OLD.follower::text),
                      'viewer:' || rwf_rattle_key(NEW.follower::text),
                      'pair:' || rwf_rattle_key(OLD.follower::text || '/' || OLD.followed::text),
                      'pair:' || rwf_rattle_key(NEW.follower::text || '/' || NEW.followed::text)];
    END IF;
    -- The name type would truncate individual keys at 63 bytes.
    payload := array_to_string(array_prepend(TG_TABLE_NAME::text, keys), E'\n');
    PERFORM pg_notify('rwf_rattle', CASE WHEN octet_length(payload) >= 7900 THEN TG_TABLE_NAME::text ELSE payload END);
    RETURN NULL;
END $$;

DO $$
DECLARE tab text;
BEGIN
    FOREACH tab IN ARRAY ARRAY['users','articles','article_favorites','follows','article_comments'] LOOP
        EXECUTE format('CREATE OR REPLACE TRIGGER rwf_rattle_changed
            AFTER INSERT OR UPDATE OR DELETE ON %I
            FOR EACH ROW EXECUTE FUNCTION rwf_rattle_changed()', tab);
        EXECUTE format('CREATE OR REPLACE TRIGGER rwf_rattle_truncated
            AFTER TRUNCATE ON %I
            FOR EACH STATEMENT EXECUTE FUNCTION rwf_rattle_changed()', tab);
    END LOOP;
END $$;
