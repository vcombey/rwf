-- RWF sets the visitor and requested keys locally to each sync transaction.
CREATE SCHEMA offline;
GRANT USAGE ON SCHEMA offline TO rwf_sync;

CREATE VIEW offline.articles WITH (security_invoker = true) AS
SELECT id, slug, author_id, title, description, body, tags, created_at, updated_at
FROM public.articles
WHERE id IN (
    SELECT id FROM public.articles
    ORDER BY created_at DESC, id DESC LIMIT 50
)
OR author_id = nullif(current_setting('rwf.user_id', true), '')::uuid
OR id IN (
    SELECT id FROM jsonb_to_recordset(
        nullif(current_setting('rwf.requested', true), '')::jsonb -> 'articles'
    ) AS requested(id uuid)
);

CREATE VIEW offline.article_comments WITH (security_invoker = true) AS
SELECT id, article_id, author_id, body, created_at
FROM public.article_comments
WHERE article_id IN (SELECT id FROM offline.articles);

CREATE VIEW offline.article_favorites WITH (security_invoker = true) AS
SELECT user_id, article_id
FROM public.article_favorites
WHERE article_id IN (SELECT id FROM offline.articles);

-- The own_follows row policy already restricts this table to the viewer.
CREATE VIEW offline.follows WITH (security_invoker = true) AS
SELECT follower, followed FROM public.follows;

CREATE VIEW offline.users WITH (security_invoker = true) AS
SELECT id, username, bio, image
FROM public.users
WHERE id = nullif(current_setting('rwf.user_id', true), '')::uuid
OR id IN (
    SELECT id FROM jsonb_to_recordset(
        nullif(current_setting('rwf.requested', true), '')::jsonb -> 'users'
    ) AS requested(id uuid)
    UNION ALL SELECT author_id FROM offline.articles
    UNION ALL SELECT author_id FROM offline.article_comments
    UNION ALL SELECT user_id FROM offline.article_favorites
    UNION ALL SELECT follower FROM offline.follows
    UNION ALL SELECT followed FROM offline.follows
);

GRANT SELECT ON offline.articles, offline.article_comments, offline.article_favorites,
    offline.follows, offline.users TO rwf_sync;
