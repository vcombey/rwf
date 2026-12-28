-- Extend Journal fixtures in a disposable offline browser test database.
INSERT INTO articles(author_id,slug,title,body,created_at)
SELECT (SELECT id FROM users WHERE username='camille'),
       'test-window-'||n,'Window '||n,'A test article',now()-n*interval '1 minute'
FROM generate_series(1,60) n;
