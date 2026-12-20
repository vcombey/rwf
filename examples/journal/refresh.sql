-- Keep these keys in sync with the subscriptions in refresh.rt.
CREATE OR REPLACE FUNCTION journal_changes() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE keys text[] := '{}';
BEGIN
    IF TG_TABLE_NAME = 'articles' THEN
        IF TG_OP <> 'INSERT' THEN
            keys := ARRAY['existing:', 'slug:' || OLD.slug, 'author:' || OLD.author_id];
        END IF;
        IF TG_OP <> 'DELETE' THEN
            keys := keys || ARRAY['slug:' || NEW.slug, 'author:' || NEW.author_id];
        END IF;
        IF coalesce(OLD.tags, '{}') IS DISTINCT FROM coalesce(NEW.tags, '{}') THEN
            keys := array_append(keys, 'tags:');
        END IF;
        -- Avoid expanding unbounded tag arrays when only a table signal fits.
        IF coalesce(pg_column_size(OLD.tags),0) + coalesce(pg_column_size(NEW.tags),0) > 7800 THEN
            PERFORM rwf_notify(TG_TABLE_NAME);
            RETURN NULL;
        END IF;
        keys := keys || ARRAY(SELECT DISTINCT 'tag:' || tag
                              FROM unnest(OLD.tags || NEW.tags) AS tag
                              WHERE tag IS NOT NULL);
    ELSIF TG_TABLE_NAME IN ('article_comments','article_favorites') THEN
        keys := ARRAY['article:' || OLD.article_id, 'article:' || NEW.article_id];
    ELSIF TG_TABLE_NAME = 'users' THEN
        keys := ARRAY['id:' || OLD.id, 'id:' || NEW.id];
    ELSIF TG_TABLE_NAME = 'follows' THEN
        keys := ARRAY['viewer:' || OLD.follower, 'viewer:' || NEW.follower,
                      'pair:' || OLD.follower || '/' || OLD.followed,
                      'pair:' || NEW.follower || '/' || NEW.followed];
    END IF;
    PERFORM rwf_notify(TG_TABLE_NAME, keys);
    RETURN NULL;
END $$;

SELECT rwf_watch('journal_changes', 'users', 'articles', 'article_favorites', 'follows', 'article_comments');
