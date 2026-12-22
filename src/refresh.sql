-- RWF owns the change log and notification protocol. NOTIFY carries an identifier rather than row data.
CREATE SCHEMA IF NOT EXISTS rwf_runtime;
CREATE UNLOGGED TABLE IF NOT EXISTS rwf_runtime.change_notifications (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  payload jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS change_notifications_created_at_idx
  ON rwf_runtime.change_notifications (created_at);
REVOKE ALL ON rwf_runtime.change_notifications FROM PUBLIC;

CREATE OR REPLACE FUNCTION rwf_notify_table_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  change_id bigint;
  relation_key text := CASE WHEN TG_TABLE_SCHEMA = 'public' THEN quote_ident(TG_TABLE_NAME)
                            ELSE format('%I.%I', TG_TABLE_SCHEMA, TG_TABLE_NAME) END;
BEGIN
  IF TG_LEVEL = 'STATEMENT' THEN
    PERFORM pg_notify('rwf_rattle', relation_key || chr(10));
    RETURN NULL;
  END IF;

  IF current_setting('rwf.refresh_pruned', true) IS DISTINCT FROM 'yes' THEN
    PERFORM set_config('rwf.refresh_pruned', 'yes', true);
    IF pg_try_advisory_xact_lock(728419323) THEN
      DELETE FROM rwf_runtime.change_notifications
      WHERE created_at < clock_timestamp() - interval '30 seconds';
    END IF;
  END IF;

  INSERT INTO rwf_runtime.change_notifications (payload) VALUES (jsonb_build_object(
    'table', relation_key,
    'op', lower(TG_OP),
    'old', CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END,
    'new', CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END
  )) RETURNING id INTO change_id;
  PERFORM pg_notify('rwf_rattle', relation_key || chr(10) || '@' || change_id::text);
  RETURN NULL;
END
$$;
REVOKE EXECUTE ON FUNCTION rwf_notify_table_change() FROM PUBLIC;

DO $$
DECLARE
  relation record;
  row_level boolean;
BEGIN
  FOR relation IN
    SELECT c.oid, c.oid::regclass AS qualified, c.relname, c.relkind, c.relispartition
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'p') AND n.nspname !~ '^pg_'
      AND n.nspname NOT IN ('information_schema', 'rwf_runtime')
      AND c.relname <> 'rwf_migrations'
      AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.classid = 'pg_class'::regclass
                      AND d.objid = c.oid AND d.deptype = 'e')
  LOOP
    row_level := relation.relkind = 'r' AND NOT relation.relispartition AND relation.relname <> 'rwf_sessions';
    IF NOT EXISTS (SELECT FROM pg_trigger t WHERE t.tgrelid = relation.oid AND t.tgname = 'rwf_rattle_changed'
                   AND t.tgfoid = 'rwf_notify_table_change()'::regprocedure
                   AND t.tgtype = CASE WHEN row_level THEN 29 ELSE 60 END AND t.tgnargs = 0) THEN
      IF row_level THEN
        EXECUTE format('CREATE OR REPLACE TRIGGER rwf_rattle_changed AFTER INSERT OR UPDATE OR DELETE ON %s
                        FOR EACH ROW EXECUTE FUNCTION rwf_notify_table_change()', relation.qualified);
      ELSE
        EXECUTE format('CREATE OR REPLACE TRIGGER rwf_rattle_changed AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON %s
                        FOR EACH STATEMENT EXECUTE FUNCTION rwf_notify_table_change()', relation.qualified);
        IF EXISTS (SELECT FROM pg_trigger t WHERE t.tgrelid = relation.oid AND t.tgname = 'rwf_rattle_truncated') THEN
          EXECUTE format('DROP TRIGGER rwf_rattle_truncated ON %s', relation.qualified);
        END IF;
      END IF;
    END IF;
    IF row_level AND NOT EXISTS (SELECT FROM pg_trigger t WHERE t.tgrelid = relation.oid AND t.tgname = 'rwf_rattle_truncated'
                                 AND t.tgfoid = 'rwf_notify_table_change()'::regprocedure AND t.tgtype = 32) THEN
      EXECUTE format('CREATE OR REPLACE TRIGGER rwf_rattle_truncated AFTER TRUNCATE ON %s
                      FOR EACH STATEMENT EXECUTE FUNCTION rwf_notify_table_change()', relation.qualified);
    END IF;
  END LOOP;
END
$$;
