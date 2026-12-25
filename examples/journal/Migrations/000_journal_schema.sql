CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  username text NOT NULL UNIQUE DEFAULT 'user_' || replace(gen_random_uuid()::text, '-', ''),
  bio text,
  image text
);

-- Only explicit bindings can sign in. Email addresses are not account keys.
CREATE TABLE journal_logins (
  issuer text COLLATE "C" NOT NULL,
  subject text COLLATE "C" NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (issuer, subject)
);

CREATE TABLE articles (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  author_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (length(trim(title)) > 0 AND length(title) <= 200),
  body text NOT NULL CHECK (length(body) <= 20000),
  created_at timestamptz NOT NULL DEFAULT now(),
  slug text NOT NULL UNIQUE DEFAULT gen_random_uuid()::text,
  description text NOT NULL DEFAULT '',
  tags text[] NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX articles_timeline ON articles (created_at DESC, id DESC);
CREATE INDEX articles_tags ON articles USING gin (tags);

CREATE TABLE follows (
  follower uuid REFERENCES users(id) ON DELETE CASCADE,
  followed uuid REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (follower, followed),
  CHECK (follower <> followed)
);
CREATE INDEX follows_followed ON follows (followed);

CREATE TABLE article_favorites (
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  article_id uuid REFERENCES articles(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, article_id)
);
CREATE INDEX article_favorites_article ON article_favorites (article_id);

CREATE TABLE article_comments (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  article_id uuid NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 20000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX article_comments_article ON article_comments (article_id, id);

CREATE FUNCTION journal_slug(title text) RETURNS text
LANGUAGE sql VOLATILE AS $$
  SELECT coalesce(nullif(trim(both '-' FROM left(regexp_replace(lower(title), '[^a-z0-9]+', '-', 'g'), 80)), ''),
    'article') || '-' || gen_random_uuid()::text
$$;

CREATE FUNCTION journal_tags(tags text) RETURNS text[]
LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY(SELECT DISTINCT btrim(tag) FROM unnest(string_to_array(tags, ',')) tag
    WHERE btrim(tag) <> '' ORDER BY btrim(tag))
$$;
