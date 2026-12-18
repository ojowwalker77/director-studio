// Agents' side of Supabase, for the CLI: requests, and proposals with their media.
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

  async function uploadRound(number, round, media) {
    if (!media.length) throw new Error('A proposal needs at least one screenshot, clip or recording');
    const out = [];
    for (const f of media) {
      if (!fs.existsSync(f)) throw new Error(`No such file: ${f}`);
      const p = `${project}/proposals/p${number}/r${round}/${path.basename(f).replace(/[^\w.() -]+/g, '_')}`;
      must(await db.storage.from(BUCKET).upload(p, fs.readFileSync(f), { contentType: MIME[path.extname(f).toLowerCase()] || 'application/octet-stream', upsert: true }));
      out.push(p);
    }
    return out;
  }

  async function status(id) {
    let q = db.from('proposals').select('*, proposal_rounds(round, media, note, change, at), verdicts(round, status, note, at)').eq('project', project).order('number');
    if (id) q = q.eq('number', Number(String(id).replace(/\D/g, '')));
    return must(await q).map((p) => ({
      id: `p${p.number}`, model: p.model, slot: p.slot, status: p.status, by: p.by_name, request: p.request ? `r${p.request}` : null,
      rounds: (p.proposal_rounds || []).sort((a, b) => a.round - b.round),
      verdicts: (p.verdicts || []).sort((a, b) => (a.at < b.at ? -1 : 1)),
    }));
  }

  async function propose({ model, slot = 'look', media = [], note = '', change = '', by = 'agent' }) {
    if (!must(await db.from('models').select('id').eq('project', project).eq('id', model).maybeSingle())) {
      throw new Error(`No model ${model} in ${project}. Publish the models first if it is new.`);
    }
    const p = must(await db.from('proposals').insert({ project, model, slot, by_name: by }).select().single());
    try {
      const paths = await uploadRound(p.number, 1, media);
      must(await db.from('proposal_rounds').insert({ project, proposal: p.number, round: 1, media: paths, note, change }));
    } catch (e) {
      await db.from('proposals').delete().eq('project', project).eq('number', p.number);
      throw e;
    }
    return (await status(p.number))[0];
  }

  async function revise(id, { media = [], note = '', change = '' }) {
    const [p] = await status(id);
    if (!p) throw new Error(`No proposal ${id}`);
    if (p.status === 'approved' || p.status === 'rejected') throw new Error(`${id} is ${p.status}; propose again instead`);
    const n = Number(p.id.slice(1));
    const round = p.rounds.length + 1;
    const paths = await uploadRound(n, round, media);
    const last = p.rounds[p.rounds.length - 1];
    must(await db.from('proposal_rounds').insert({ project, proposal: n, round, media: paths, note, change: change || (last && last.change) || '' }));
    must(await db.rpc('reopen', { p: project, proposal_number: n }));
    return (await status(n))[0];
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

  return { db, status, propose, revise, todo, resolve, note, boards, board };
}

module.exports = { agent };
