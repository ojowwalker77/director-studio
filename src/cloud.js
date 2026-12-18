// Studio's shared data in Supabase: sign-in, the projects you're a member of,
// and each project's kinds and models. Runs in the app's main process.
//
// The app holds only the publishable key; the database's rules decide what a
// signed-in person may read or write (see supabase/migrations).

const fs = require('fs');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');

const BUCKET = 'studio';

// Keeps the signed-in session in one small file (the app's user data folder).
function fileStorage(file) {
  const read = () => {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      return {};
    }
  };
  const write = (all) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(all), { mode: 0o600 });
  };
  return {
    getItem: (k) => read()[k] ?? null,
    setItem: (k, v) => write({ ...read(), [k]: v }),
    removeItem: (k) => {
      const all = read();
      delete all[k];
      write(all);
    },
  };
}

function connect({ supabaseUrl, supabaseKey, sessionFile }) {
  const db = createClient(supabaseUrl, supabaseKey, {
    auth: { storage: fileStorage(sessionFile), persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
  });

  const must = ({ data, error }) => {
    if (error) throw new Error(error.message);
    return data;
  };

  async function me() {
    const { data } = await db.auth.getSession();
    const user = data.session?.user;
    if (!user) return null;
    const projects = must(await db.from('projects').select('id, title, members!inner(role, name)').eq('members.user_id', user.id).order('title'));
    return {
      email: user.email,
      projects: projects.map((p) => ({ id: p.id, title: p.title, role: p.members[0]?.role, name: p.members[0]?.name })),
    };
  }

  async function signIn(email, password) {
    must(await db.auth.signInWithPassword({ email, password }));
    return me();
  }

  async function signOut() {
    if (channel) db.removeChannel(channel);
    channel = watching = null;
    await db.auth.signOut();
  }

  // The project's shared data, shaped like the local catalog's, from the
  // cache's rows. Stored pictures and sounds load through studio-media:, which
  // keeps a copy on disk (see app/main.js).
  function shape(rows) {
    const media = (p) => `studio-media://m/${p.split('/').map(encodeURIComponent).join('/')}`;
    const kindOf = (f) => (/\.(png|jpe?g|webp|gif|svg|avif)$/i.test(f) ? 'image' : /\.(mp3|wav|ogg|m4a|aiff?|flac)$/i.test(f) ? 'sound' : /\.(mp4|mov|webm|m4v)$/i.test(f) ? 'video' : 'doc');
    const by = (k) => (a, b) => (a[k] < b[k] ? -1 : a[k] > b[k] ? 1 : 0);

    const kinds = [...rows.kinds].sort(by('position')).map((k) => ({ key: k.key, label: k.label, group: k.group, repo: k.repo }));
    const models = [...rows.models].sort(by('id')).map((m) => ({
      id: m.id, kind: m.kind, key: m.key, name: m.name, text: m.text, risk: m.risk, props: { ...m.props }, propDocs: m.prop_docs,
      links: (m.links || []).map((l) => ({ ...l })), source: m.source,
    }));
    const files = [...rows.files].sort(by('created_at'));
    const byFile = new Map(files.map((f) => [f.id, f]));
    const assets = files.map((f) => ({ id: f.id, model: f.model, name: f.name, kind: f.slot, file: f.path, url: media(f.path), by: f.by_name }));
    const requests = [...rows.requests].sort(by('number')).map((r) => ({
      id: `r${r.number}`, number: r.number, model: r.model, slot: r.slot, file: r.file ? byFile.get(r.file)?.path || null : null,
      note: r.note, status: r.status, by: r.by_name, opened: r.opened_at, resolved: r.resolved_at, resolved_by: r.resolved_by, how: r.how,
    }));
    const rounds = [...rows.proposal_rounds].sort(by('round'));
    const verdicts = [...rows.verdicts].sort(by('at'));
    const proposals = [...rows.proposals].sort(by('number')).map((p) => ({
      id: `p${p.number}`, number: p.number, model: p.model, slot: p.slot, status: p.status, by: p.by_name, opened: p.opened_at,
      request: p.request ? `r${p.request}` : null,
      rounds: rounds.filter((r) => r.proposal === p.number).map((r) => ({
        media: r.media, note: r.note, change: r.change, at: r.at,
        mediaInfo: r.media.map((f) => ({ file: f, name: f.split('/').pop(), url: media(f), kind: kindOf(f) })),
      })),
      verdicts: verdicts.filter((v) => v.proposal === p.number).map((v) => ({ status: v.status, note: v.note, round: v.round, at: v.at, by: v.by_name })),
    }));
    const docs = [...(rows.docs || [])].sort(by('title')).map((d) => ({
      id: d.id, slug: d.slug, title: d.title, shelf: d.shelf || 'Other', kind: d.kind, date: d.date, summary: d.summary,
      tags: d.tags || [], source: d.source_url, body: d.body, updated: d.updated_at,
    }));
    return { kinds, models, assets, requests, proposals, docs };
  }

  // Boards. An item keeps its place in columns and everything else (text,
  // points, src, url...) in data. Media sit at <project>/boards/<board>/<name>.
  const ITEM_COLS = ['id', 'type', 'x', 'y', 'w', 'h'];
  const toItem = (r) => ({ ...r.data, id: r.id, type: r.type, x: r.x, y: r.y, ...(r.w != null ? { w: r.w } : {}), ...(r.h != null ? { h: r.h } : {}) });
  function toRow(project, board, it, z) {
    const data = {};
    for (const [k, v] of Object.entries(it)) if (!ITEM_COLS.includes(k)) data[k] = v;
    return { id: it.id, board, project, type: it.type, x: it.x || 0, y: it.y || 0, w: it.w ?? null, h: it.h ?? null, z, data };
  }
  const by_ = (k) => (a, b) => (a[k] < b[k] ? -1 : a[k] > b[k] ? 1 : 0);

  function boardList(rows) {
    const n = new Map();
    for (const i of rows.board_items) n.set(i.board, (n.get(i.board) || 0) + 1);
    return [...rows.boards].sort(by_('updated_at')).reverse().map((b) => ({ id: b.id, name: b.name, items: n.get(b.id) || 0, updated: b.updated_at }));
  }

  function boardGet(rows, id) {
    const b = rows.boards.find((x) => x.id === id);
    if (!b) throw new Error(`No board ${id}`);
    const items = rows.board_items.filter((i) => i.board === id).sort(by_('z')).map(toItem);
    return { id, name: b.name, view: b.view, items, project: b.project };
  }

  async function boardCreate(project, name) {
    return must(await db.from('boards').insert({ project, name }).select().single());
  }

  // Writes only what changed since the rows we hold. Returns the rows written
  // and the ids removed, for the cache.
  async function boardSave(project, rows, id, board) {
    const b = rows.boards.find((x) => x.id === id);
    const out = { board: null, items: [], gone: [] };
    if (!b || b.name !== board.name || JSON.stringify(b.view) !== JSON.stringify(board.view)) {
      out.board = must(await db.from('boards').update({ name: board.name, view: board.view }).eq('id', id).select().single());
    }
    const had = new Map(rows.board_items.filter((i) => i.board === id).map((i) => [i.id, i]));
    const want = board.items.map((it, z) => toRow(project, id, it, z));
    const same = (a, r) => a && a.type === r.type && a.x === r.x && a.y === r.y && (a.w ?? null) === r.w && (a.h ?? null) === r.h && a.z === r.z && JSON.stringify(a.data) === JSON.stringify(r.data);
    const changed = want.filter((r) => !same(had.get(r.id), r));
    if (changed.length) out.items = must(await db.from('board_items').upsert(changed).select());
    const keepIds = new Set(want.map((r) => r.id));
    out.gone = [...had.keys()].filter((k) => !keepIds.has(k));
    if (out.gone.length) must(await db.from('board_items').delete().in('id', out.gone));
    return out;
  }

  async function boardUpload(project, id, name, bytes, contentType) {
    const safe = name.replace(/[^\w.() -]+/g, '_');
    const dir = `${project}/boards/${id}`;
    let p = `${dir}/${safe}`;
    let { error } = await db.storage.from(BUCKET).upload(p, bytes, { contentType, upsert: false });
    if (error && /exists|Duplicate/i.test(error.message)) {
      const dot = safe.lastIndexOf('.');
      p = `${dir}/${dot > 0 ? safe.slice(0, dot) : safe}-${Date.now()}${dot > 0 ? safe.slice(dot) : ''}`;
      ({ error } = await db.storage.from(BUCKET).upload(p, bytes, { contentType, upsert: false }));
    }
    if (error) throw new Error(error.message);
    return p.split('/').pop();
  }

  // A model's published source lines (for the Code section without the game repo).
  const code = (rows, id) => rows.models.find((m) => m.id === id)?.code || null;

  async function decide(project, number, status, note = '') {
    return must(await db.rpc('decide', { p: project, proposal_number: number, verdict: status, verdict_note: note }));
  }

  // <project>/models/<kind>/<key>/<name>, made unique if the name is taken.
  async function upload(project, modelId, name, bytes, contentType) {
    const [kind, ...rest] = modelId.split(':');
    const key = rest.join(':').replace(/[^A-Za-z0-9._-]/g, '_');
    const safe = name.replace(/[^\w.() -]+/g, '_');
    const dir = `${project}/models/${kind}/${key}`;
    let p = `${dir}/${safe}`;
    let { error } = await db.storage.from(BUCKET).upload(p, bytes, { contentType, upsert: false });
    if (error && /exists|Duplicate/i.test(error.message)) {
      const dot = safe.lastIndexOf('.');
      p = `${dir}/${dot > 0 ? safe.slice(0, dot) : safe}-${Date.now()}${dot > 0 ? safe.slice(dot) : ''}`;
      ({ error } = await db.storage.from(BUCKET).upload(p, bytes, { contentType, upsert: false }));
    }
    if (error) throw new Error(error.message);
    return p;
  }

  // A file onto a model, and the request it opens for agents.
  async function attach(project, by, { model, slot, name, bytes, contentType, note = '' }) {
    const p = await upload(project, model, name, bytes, contentType);
    const file = must(await db.from('files').insert({ project, model, slot, path: p, name: p.split('/').pop(), by_name: by }).select().single());
    const req = must(await db.from('requests').insert({ project, model, slot, file: file.id, note, by_name: by }).select().single());
    return { request: req, file };
  }

  async function note(project, by, model, text, slot = 'note') {
    return must(await db.from('requests').insert({ project, model, slot, note: text, by_name: by }).select().single());
  }

  async function resolve(project, by, number, { status = 'dropped', how = null } = {}) {
    return must(await db.from('requests').update({ status, how, resolved_by: by, resolved_at: new Date().toISOString() })
      .eq('project', project).eq('number', number).select().single());
  }

  // Take a file off a model. Its open requests close as dropped.
  async function detach(project, by, model, name) {
    const f = must(await db.from('files').select('id, path').eq('project', project).eq('model', model).eq('name', name).maybeSingle());
    if (!f) return;
    must(await db.from('requests').update({ status: 'dropped', resolved_by: by, resolved_at: new Date().toISOString() })
      .eq('project', project).eq('file', f.id).eq('status', 'open'));
    // An approved look points at the proposal's own picture: keep that one.
    if (!f.path.includes('/proposals/')) must(await db.storage.from(BUCKET).remove([f.path]));
    must(await db.from('files').delete().eq('id', f.id));
  }

  async function download(p) {
    const blob = must(await db.storage.from(BUCKET).download(p));
    return Buffer.from(await blob.arrayBuffer());
  }

  // Hands every change to the project's shared rows to onRow(table, payload).
  let channel = null;
  let watching = null;
  function watch(project, tables, onRow) {
    if (watching === project) return;
    watching = project;
    if (channel) db.removeChannel(channel);
    channel = db.channel(`studio:${project}`);
    for (const table of tables) {
      channel.on('postgres_changes', { event: '*', schema: 'public', table, filter: `project=eq.${project}` }, (payload) => onRow(table, payload));
    }
    channel.subscribe();
  }

  return { db, me, signIn, signOut, shape, code, decide, attach, note, resolve, detach, download, watch, boardList, boardGet, boardCreate, boardSave, boardUpload };
}

module.exports = { connect };
