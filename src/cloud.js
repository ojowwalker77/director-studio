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

  // Kinds and models of one project, shaped like the local catalog's.
  async function models(project) {
    const [kinds, rows] = await Promise.all([
      db.from('kinds').select('key, label, group, repo').eq('project', project).order('position'),
      db.from('models').select('id, kind, key, name, text, risk, props, prop_docs, links, source').eq('project', project).order('id'),
    ]);
    return {
      kinds: must(kinds),
      models: must(rows).map((m) => ({ ...m, propDocs: m.prop_docs, links: (m.links || []).map((l) => ({ ...l })) })),
    };
  }

  // Files on models and requests, shaped like the local library's.
  async function library(project) {
    const [files, reqs] = await Promise.all([
      db.from('files').select('id, model, slot, path, name, by_name, created_at').eq('project', project).order('created_at'),
      db.from('requests').select('*').eq('project', project).order('number'),
    ]);
    const fileRows = must(files);
    const urls = await sign(fileRows.map((f) => f.path));
    const byFile = new Map(fileRows.map((f) => [f.id, f]));
    return {
      assets: fileRows.map((f) => ({ id: f.id, model: f.model, name: f.name, kind: f.slot, file: f.path, url: urls.get(f.path) || '', by: f.by_name })),
      requests: must(reqs).map((r) => ({
        id: `r${r.number}`, number: r.number, model: r.model, slot: r.slot, file: r.file ? byFile.get(r.file)?.path || null : null,
        note: r.note, status: r.status, by: r.by_name, opened: r.opened_at, resolved: r.resolved_at, resolved_by: r.resolved_by, how: r.how,
      })),
    };
  }

  async function sign(paths) {
    const urls = new Map();
    const list = [...new Set(paths)];
    if (!list.length) return urls;
    const signed = must(await db.storage.from(BUCKET).createSignedUrls(list, 6 * 3600));
    for (const s of signed) if (s.signedUrl) urls.set(s.path, s.signedUrl);
    return urls;
  }

  // Proposals with their rounds and verdicts, shaped like the local ones.
  async function proposals(project) {
    const [ps, rs, vs] = await Promise.all([
      db.from('proposals').select('*').eq('project', project).order('number'),
      db.from('proposal_rounds').select('*').eq('project', project).order('round'),
      db.from('verdicts').select('*').eq('project', project).order('at'),
    ]);
    const rounds = must(rs);
    const urls = await sign(rounds.flatMap((r) => r.media));
    const kindOf = (f) => (/\.(png|jpe?g|webp|gif|svg|avif)$/i.test(f) ? 'image' : /\.(mp3|wav|ogg|m4a|aiff?|flac)$/i.test(f) ? 'sound' : /\.(mp4|mov|webm|m4v)$/i.test(f) ? 'video' : 'doc');
    const verdicts = must(vs);
    return must(ps).map((p) => ({
      id: `p${p.number}`, number: p.number, model: p.model, slot: p.slot, status: p.status, by: p.by_name, opened: p.opened_at,
      request: p.request ? `r${p.request}` : null,
      rounds: rounds.filter((r) => r.proposal === p.number).map((r) => ({
        media: r.media, note: r.note, change: r.change, at: r.at,
        mediaInfo: r.media.map((f) => ({ file: f, name: f.split('/').pop(), url: urls.get(f) || '', kind: kindOf(f) })),
      })),
      verdicts: verdicts.filter((v) => v.proposal === p.number).map((v) => ({ status: v.status, note: v.note, round: v.round, at: v.at, by: v.by_name })),
    }));
  }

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
    return must(await db.from('requests').insert({ project, model, slot, file: file.id, note, by_name: by }).select().single());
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

  // Calls back (debounced) whenever the project's shared data changes.
  let channel = null;
  let watching = null;
  function watch(project, onChange) {
    if (watching === project) return;
    watching = project;
    if (channel) db.removeChannel(channel);
    let timer;
    const changed = () => {
      clearTimeout(timer);
      timer = setTimeout(onChange, 300);
    };
    channel = db.channel(`studio:${project}`);
    for (const table of ['kinds', 'models', 'files', 'requests', 'proposals', 'proposal_rounds', 'verdicts']) {
      channel.on('postgres_changes', { event: '*', schema: 'public', table, filter: `project=eq.${project}` }, changed);
    }
    channel.subscribe();
  }

  return { db, me, signIn, signOut, models, library, proposals, decide, attach, note, resolve, detach, download, watch };
}

module.exports = { connect };
