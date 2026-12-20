-- RWF owns the notification protocol. Apps pass only subscription keys.
CREATE OR REPLACE FUNCTION rwf_notify(relation text, keys text[] DEFAULT '{}')
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    payload text := relation;
    item text;
BEGIN
    FOREACH item IN ARRAY keys LOOP
        CONTINUE WHEN item IS NULL;
        payload := payload || E'\n' || replace(replace(replace(replace(
            item, '%', '%25'), E'\n', '%0A'), E'\r', '%0D'), E'\t', '%09');
        -- A table notification invalidates all subscriptions on this table.
        IF octet_length(payload) >= 7900 THEN
            payload := relation;
            EXIT;
        END IF;
    END LOOP;
    PERFORM pg_notify('rwf_rattle', payload);
END $$;

CREATE OR REPLACE FUNCTION rwf_truncated() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM rwf_notify(TG_TABLE_NAME);
    RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION rwf_watch(handler regproc, VARIADIC relations regclass[])
RETURNS void LANGUAGE plpgsql AS $$
DECLARE tab regclass;
BEGIN
    FOREACH tab IN ARRAY relations LOOP
        EXECUTE format('CREATE OR REPLACE TRIGGER rwf_rattle_changed
            AFTER INSERT OR UPDATE OR DELETE ON %s
            FOR EACH ROW EXECUTE FUNCTION %s()', tab, handler);
        EXECUTE format('CREATE OR REPLACE TRIGGER rwf_rattle_truncated
            AFTER TRUNCATE ON %s
            FOR EACH STATEMENT EXECUTE FUNCTION rwf_truncated()', tab);
    END LOOP;
END $$;
