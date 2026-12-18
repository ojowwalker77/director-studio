// A local copy of one project's shared rows, kept in step with Supabase.
//
// Studio draws from this copy at once on start, then asks Supabase only for
// rows changed since the last look (updated_at) and rows deleted since
// (tombstones). While it runs, live changes arrive over Realtime with the
// changed row in them, so nothing is fetched again.
//
// Where the copy is kept is up to the caller: persist.read(project) gives the
// saved copy (or a promise of it, as IndexedDB does in the browser) and
// persist.write(project, copy) keeps one. src/file-cache.js keeps it in a JSON
// file per project, for Node.

// Each table and how its rows are keyed (the same key tombstones carry).
const TABLES = {
  kinds: (r) => r.key,
  models: (r) => r.id,
  files: (r) => r.id,
  requests: (r) => String(r.number),
  proposals: (r) => String(r.number),
  proposal_rounds: (r) => `${r.proposal}:${r.round}`,
  verdicts: (r) => String(r.id),
  docs: (r) => r.id,
  boards: (r) => r.id,
  board_items: (r) => r.id,
};

// Look back a little past the last sync, so a clock that runs a bit off on
// either side can't make us miss a change. Rows seen twice just overwrite.
const SHAPE = Object.keys(TABLES).join(',');
const OVERLAP_MS = 2 * 60 * 1000;
const PAGE = 1000;

function createCache({ db, persist }) {
  const projects = new Map(); // project -> { syncedAt, rows: { table: Map } }
  const timers = new Map();

  function get(project) {
    if (projects.has(project)) return projects.get(project);
    const saved = persist.read(project);
    if (saved && typeof saved.then === 'function') throw new Error(`Open the cache for ${project} first.`);
    return init(project, saved);
  }

  // Reads the saved copy, however long that takes. Call before the first look.
  async function open(project) {
    if (!projects.has(project)) init(project, await persist.read(project));
  }

  // No saved copy (null): the first sync fetches everything.
  function init(project, saved) {
    // A copy made before a table was added has none of that table's old rows:
    // fetch everything again rather than only what changed.
    const same = saved?.tables === SHAPE;
    const state = { syncedAt: (same && saved?.syncedAt) || null, rows: {} };
    for (const t of Object.keys(TABLES)) state.rows[t] = new Map((saved?.rows?.[t] || []).map((r) => [TABLES[t](r), r]));
    projects.set(project, state);
    return state;
  }

  function save(project) {
    clearTimeout(timers.get(project));
    timers.set(project, setTimeout(() => {
      const s = get(project);
      const rows = {};
      for (const t of Object.keys(TABLES)) rows[t] = [...s.rows[t].values()];
      Promise.resolve(persist.write(project, { tables: SHAPE, syncedAt: s.syncedAt, rows })).catch(() => {});
    }, 500));
  }

  const hasCopy = (project) => get(project).syncedAt !== null;

  async function fetchAll(query) {
    const out = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await query().range(from, from + PAGE - 1);
      if (error) throw new Error(error.message);
      out.push(...data);
      if (data.length < PAGE) return out;
    }
  }

  // Brings the copy up to date. Returns how many rows changed.
  async function sync(project) {
    await open(project);
    const s = get(project);
    const started = new Date();
    const since = s.syncedAt ? new Date(new Date(s.syncedAt).getTime() - OVERLAP_MS).toISOString() : null;
    let changed = 0;
    await Promise.all(Object.keys(TABLES).map(async (t) => {
      const rows = await fetchAll(() => {
        let q = db.from(t).select('*').eq('project', project).order('updated_at');
        if (since) q = q.gt('updated_at', since);
        return q;
      });
      if (!since) s.rows[t].clear();
      for (const r of rows) s.rows[t].set(TABLES[t](r), r);
      changed += rows.length;
    }));
    if (since) {
      const gone = await fetchAll(() => db.from('tombstones').select('tbl, key, at').eq('project', project).gt('at', since).order('at'));
      for (const g of gone) if (s.rows[g.tbl]?.delete(g.key)) changed++;
    }
    s.syncedAt = started.toISOString();
    save(project);
    return changed;
  }

  // A Realtime change. Deletes come through their tombstone, which carries the key.
  function apply(project, table, payload) {
    const s = get(project);
    if (table === 'tombstones') {
      const g = payload.new;
      if (g && s.rows[g.tbl]) s.rows[g.tbl].delete(g.key);
    } else if (TABLES[table] && payload.new && Object.keys(payload.new).length) {
      s.rows[table].set(TABLES[table](payload.new), payload.new);
    } else {
      return false;
    }
    save(project);
    return true;
  }

  // Plain arrays of every table's rows.
  function rows(project) {
    const s = get(project);
    const out = {};
    for (const t of Object.keys(TABLES)) out[t] = [...s.rows[t].values()];
    return out;
  }

  function forget(project) {
    projects.delete(project);
    clearTimeout(timers.get(project));
    return persist.remove && persist.remove(project);
  }

  return { open, sync, apply, rows, hasCopy, forget, tables: [...Object.keys(TABLES), 'tombstones'] };
}

module.exports = { createCache, TABLES };
