-- Roles are cluster-wide. Never elevate or alter an existing role.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'rwf_sync') THEN
    CREATE ROLE rwf_sync NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
END $$;
GRANT rwf_sync TO CURRENT_USER;
GRANT USAGE ON SCHEMA public TO rwf_sync;
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE articles ENABLE ROW LEVEL SECURITY;
ALTER TABLE article_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE article_favorites ENABLE ROW LEVEL SECURITY;
ALTER TABLE follows ENABLE ROW LEVEL SECURITY;

GRANT SELECT (id, username, bio, image) ON users TO rwf_sync;
GRANT SELECT (id, slug, author_id, title, description, body, tags, created_at, updated_at) ON articles TO rwf_sync;
GRANT SELECT (id, article_id, author_id, body, created_at) ON article_comments TO rwf_sync;
GRANT SELECT (user_id, article_id) ON article_favorites TO rwf_sync;
GRANT SELECT (follower, followed) ON follows TO rwf_sync;

CREATE POLICY public_profiles ON users FOR SELECT TO rwf_sync USING (true);
CREATE POLICY public_articles ON articles FOR SELECT TO rwf_sync USING (true);
CREATE POLICY public_comments ON article_comments FOR SELECT TO rwf_sync USING (true);
CREATE POLICY public_favorites ON article_favorites FOR SELECT TO rwf_sync USING (true);
CREATE POLICY own_follows ON follows FOR SELECT TO rwf_sync
  USING (follower = nullif(current_setting('rwf.user_id', true), '')::uuid);

CREATE FUNCTION journal_slug(title text, article_id uuid) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(nullif(trim(both '-' FROM left(regexp_replace(lower(title COLLATE "C"), '[^a-z0-9]+', '-', 'g'), 80)), ''),
    'article') || '-' || article_id::text
$$;

-- Body revisions must also match for an edit of a just-created offline
-- article. PostgreSQL and PGlite have different clocks.
CREATE FUNCTION journal_version(title text, description text, body text, tags text[]) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT encode(sha256(convert_to(jsonb_build_array(title, description, body, tags)::text, 'UTF8')), 'hex')
$$;
