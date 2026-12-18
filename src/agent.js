// Agents' side of Supabase, for the CLI: requests, and work added to models.
//
// On a computer where someone has signed in to Studio, the CLI acts through
// that saved sign-in, as that member, within the database's rules. Elsewhere it
// uses the project's secret key from SUPABASE_SECRET_KEY (or .env.local next to
// this repo's package.json), which skips the rules, so that key stays on the
// director's computer and in agent environments, never in the app.

const fs = require('fs');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');
const os = require('os');
const { config, root } = require('./config');
const { connect } = require('./cloud');

const BUCKET = 'studio';

function secret() {
  if (process.env.SUPABASE_SECRET_KEY) return process.env.SUPABASE_SECRET_KEY;
  const f = path.join(root, '.env.local');
  if (fs.existsSync(f)) {
    const m = fs.readFileSync(f, 'utf8').match(/^\s*SUPABASE_SECRET_KEY\s*=\s*"?([^"\s]+)"?\s*$/m);
    if (m) return m[1];
  }
  return null;
}

// Studio's saved sign-in on this computer (macOS, Linux, Windows).
function sessionFile() {
  if (process.env.STUDIO_SESSION) return process.env.STUDIO_SESSION;
  const base = process.platform === 'darwin' ? path.join(os.homedir(), 'Library', 'Application Support')
    : process.platform === 'win32' ? process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
      : process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(base, 'director-studio', 'session.json');
}

async function client() {
  const f = sessionFile();
  if (fs.existsSync(f)) {
    const c = connect({ ...config(), sessionFile: f });
    const { data } = await c.db.auth.getSession();
    if (data.session) return { db: c.db, as: data.session.user.email };
  }
  const key = secret();
  if (key) return { db: createClient(config().supabaseUrl, key, { auth: { persistSession: false, autoRefreshToken: false } }), as: 'secret key' };
  throw new Error('No way into Supabase here: sign in to Studio on this computer, or set SUPABASE_SECRET_KEY (environment or .env.local).');
}

const MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.m4v': 'video/mp4',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4',
};

async function agent(project) {
  if (!project) throw new Error('Name the project: --project <short-name> (e.g. godbox).');
  const { db } = await client();
  const must = ({ data, error }) => {
    if (error) throw new Error(error.message);
    return data;
  };

  // What kind of file this is on a model. Clips show with the pictures.
  const slotOf = (f) => {
    const e = path.extname(f).toLowerCase();
    if (/^\.(mp3|wav|ogg|m4a|aiff?|flac)$/.test(e)) return 'sound';
    if (/^\.(md|txt|pdf|html)$/.test(e)) return 'doc';
    if (/^\.(glb|gltf|blend|vox|obj|fbx)$/.test(e)) return 'model';
    if (/^\.(png|jpe?g|webp|gif|svg|avif|mp4|mov|webm|m4v)$/.test(e)) return 'image';
    return null;
  };

  // <project>/models/<kind>/<key>/<name>, made unique if the name is taken.
  async function upload(model, f) {
    const [kind, ...rest] = model.split(':');
    const dir = `${project}/models/${kind}/${rest.join(':').replace(/[^A-Za-z0-9._-]/g, '_')}`;
    const safe = path.basename(f).replace(/[^\w.() -]+/g, '_');
    const opts = { contentType: MIME[path.extname(f).toLowerCase()] || 'application/octet-stream', upsert: false };
    const bytes = fs.readFileSync(f);
    let p = `${dir}/${safe}`;
    let { error } = await db.storage.from(BUCKET).upload(p, bytes, opts);
    if (error && /exists|Duplicate/i.test(error.message)) {
      const dot = safe.lastIndexOf('.');
      p = `${dir}/${dot > 0 ? safe.slice(0, dot) : safe}-${Date.now()}${dot > 0 ? safe.slice(dot) : ''}`;
      ({ error } = await db.storage.from(BUCKET).upload(p, bytes, opts));
    }
    if (error) throw new Error(error.message);
    return p;
  }

  // Work goes straight onto the model: no review. The director asks for
  // changes in a note when he wants them.
  async function add({ model, media = [], note = '', change = '', by = 'agent' }) {
    if (!media.length) throw new Error('Name at least one picture, clip, sound or doc to add');
    for (const f of media) {
      if (!fs.existsSync(f)) throw new Error(`No such file: ${f}`);
      if (!slotOf(f)) throw new Error(`Not a picture, clip, sound, model or doc: ${path.basename(f)}`);
    }
    if (!must(await db.from('models').select('id').eq('project', project).eq('id', model).maybeSingle())) {
      throw new Error(`No model ${model} in ${project}. Publish the models first if it is new.`);
    }
    const out = [];
    for (const f of media) {
      const p = await upload(model, f);
      const row = must(await db.from('files').insert({ project, model, slot: slotOf(f), path: p, name: p.split('/').pop(), by_name: by, note, change }).select().single());
      out.push({ model, slot: row.slot, name: row.name, path: row.path, note: row.note, change: row.change, by: row.by_name });
    }
    return out;
  }

  // Requests: what the director asked for, and closing them.
  const reqOut = (r, files) => ({
    id: `r${r.number}`, model: r.model, slot: r.slot, note: r.note, status: r.status, by: r.by_name,
    file: r.file ? files.get(r.file) || null : null, how: r.how, resolved_by: r.resolved_by,
  });
  async function todo() {
    const [rs, fs_] = await Promise.all([
      db.from('requests').select('*').eq('project', project).eq('status', 'open').order('number'),
      db.from('files').select('id, path').eq('project', project),
    ]);
    const files = new Map(must(fs_).map((f) => [f.id, f.path]));
    return must(rs).map((r) => reqOut(r, files));
  }
  async function resolve(ids, { status = 'done', how = '', by = 'agent' }) {
    const nums = ids.map((i) => Number(String(i).replace(/\D/g, ''))).filter(Boolean);
    if (!nums.length) throw new Error('Name the requests, e.g. r12 r13');
    const rows = must(await db.from('requests').update({ status, how, resolved_by: by, resolved_at: new Date().toISOString() })
      .eq('project', project).in('number', nums).select());
    if (rows.length !== nums.length) throw new Error(`Only ${rows.length} of ${nums.length} requests found`);
    return rows.map((r) => reqOut(r, new Map()));
  }
  async function note(model, text, by = 'agent') {
    return reqOut(must(await db.from('requests').insert({ project, model, slot: 'note', note: text, by_name: by }).select().single()), new Map());
  }

  // Boards are the director's: read them, never write them.
  async function boards() {
    const bs = must(await db.from('boards').select('id, name, updated_at, board_items(count)').eq('project', project).order('updated_at', { ascending: false }));
    return bs.map((b) => ({ id: b.id, name: b.name, items: b.board_items?.[0]?.count || 0, updated: b.updated_at }));
  }

  async function board(id) {
    const b = must(await db.from('boards').select('id, name, view').eq('project', project).eq('id', id).single());
    const rows = must(await db.from('board_items').select('*').eq('board', id).order('z'));
    const items = rows.map((r) => ({ ...r.data, id: r.id, type: r.type, x: r.x, y: r.y, w: r.w, h: r.h,
      ...(r.data.src ? { path: `${project}/boards/${id}/${r.data.src}` } : {}), ...(r.data.points ? { points: r.data.points.length } : {}) }));
    return { ...b, items };
  }

  return { db, add, todo, resolve, note, boards, board };
}

module.exports = { agent };
