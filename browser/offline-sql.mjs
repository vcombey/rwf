// Preserve PostgreSQL's wire representation for the shared TypedSQL decoders.
const parsers = Object.fromEntries([16,17,20,21,23,25,26,700,701,1009,1043,1082,1114,1184,1700,2950,3802]
  .map(oid => [oid, value => value]));
const encoder = new TextEncoder(), decoder = new TextDecoder();

export async function render(wasm, tx, request) {
  let input = request;
  for (let first = true; ; first = false) {
    let bytes = encoder.encode(JSON.stringify(input));
    // Oversized local batches use the same full GET as a recovery request.
    if (first && request.events && bytes.length > 65536) {
      bytes = encoder.encode(JSON.stringify({...request,events:undefined}));
    }
    const offset = wasm.reserve(bytes.length);
    new Uint8Array(wasm.memory.buffer, offset, bytes.length).set(bytes);
    const ptr = wasm.step(first);
    const output = JSON.parse(decoder.decode(new Uint8Array(wasm.memory.buffer, ptr, wasm.length())));
    if (!output.sql) return output;
    const result = await tx.query(output.sql, output.params, {rowMode: 'array', parsers});
    input = result.rows;
  }
}

export async function setup(db, plan) {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS _rwf_meta (id int PRIMARY KEY, state jsonb NOT NULL);
    CREATE TABLE IF NOT EXISTS _rwf_outbox (
      seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      request jsonb NOT NULL, failure int, created_at timestamptz NOT NULL DEFAULT now()
    );`);
  const {rows} = await db.query('SELECT state FROM _rwf_meta WHERE id=1');
  return rows[0]?.state;
}

export async function apply(commit, plan, snapshot, pins, previous) {
  const {schema,epoch,cursor,changes} = snapshot;
  if (schema !== plan.schema) throw Error('RWF schema changed');
  const known = structuredClone(previous?.known ?? {});
  const origins = Object.values(plan.tables).some(t=>t.rules) ? structuredClone(previous?.origins ?? {}) : undefined;
  const next = {schema,epoch,cursor,pins,known,...(origins?{origins}:{})};
  await commit(async tx => {
    if (!previous) {
      // Reset only application tables. Preserve queued and quarantined requests.
      await tx.exec('DROP SCHEMA IF EXISTS replica CASCADE; CREATE SCHEMA replica; SET LOCAL search_path=replica,public; ' + plan.ddl);
      await tx.exec(`
        CREATE TABLE replica._changes (event jsonb NOT NULL);
        CREATE FUNCTION replica._capture() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          INSERT INTO replica._changes VALUES (jsonb_build_object(
            'table', TG_TABLE_NAME, 'op', lower(TG_OP), 'old', to_jsonb(OLD), 'new', to_jsonb(NEW)));
          RETURN NULL;
        END $$;`);
      for (const table of Object.keys(plan.tables)) {
        await tx.exec(`CREATE TRIGGER _capture AFTER INSERT OR UPDATE OR DELETE ON replica.${table}
          FOR EACH ROW WHEN (current_setting('rwf.collect',true)='yes') EXECUTE FUNCTION replica._capture()`);
      }
    }
    for (const {tbl,k,v,revision,origins:rules} of changes) {
      if (!Object.hasOwn(plan.tables,tbl)) throw Error('Unexpected sync table');
      const {columns,pk} = plan.tables[tbl];
      const versions = known[tbl] ??= {};
      if (origins) {
        const byKey=origins[tbl] ??= {};
        if (v) byKey[k]=rules;
        else delete byKey[k];
      }
      if (!v) {
        const where = pk.map((c,i) => c + '=$' + (i+1)).join(' AND ');
        await tx.query('DELETE FROM replica.' + tbl + ' WHERE ' + where, JSON.parse(k));
        delete versions[k];
      } else {
        const args = columns.map((_,i) => '$'+(i+1));
        const values = columns.filter(c => !pk.includes(c)).map(c => c+'=excluded.'+c);
        await tx.query('INSERT INTO replica.' + tbl + '(' + columns + ') VALUES (' + args +
          ') ON CONFLICT (' + pk + ') DO ' + (values.length ? 'UPDATE SET '+values : 'NOTHING'), v);
        versions[k] = revision;
      }
    }
    await tx.query('INSERT INTO public._rwf_meta VALUES(1,$1) ON CONFLICT(id) DO UPDATE SET state=excluded.state',
      [JSON.stringify(next)]);
  });
  return next;
}
