// Agents' side of Supabase, for the CLI: proposals with their media.
//
// Uses the project's secret key from SUPABASE_SECRET_KEY (or .env.local next to
// this repo's package.json). That key skips the database's rules, so it stays
// on the director's computer and in agent environments, never in the app.

const fs = require('fs');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');
const { config, root } = require('./config');

const BUCKET = 'studio';

function secret() {
  if (process.env.SUPABASE_SECRET_KEY) return process.env.SUPABASE_SECRET_KEY;
  const f = path.join(root, '.env.local');
  if (fs.existsSync(f)) {
    const m = fs.readFileSync(f, 'utf8').match(/^\s*SUPABASE_SECRET_KEY\s*=\s*"?([^"\s]+)"?\s*$/m);
    if (m) return m[1];
  }
  throw new Error('No SUPABASE_SECRET_KEY. Put it in the environment or in .env.local beside package.json.');
}

const MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.m4v': 'video/mp4',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4',
};

function agent(project) {
  if (!project) throw new Error('Name the project: --project <short-name> (e.g. godbox).');
  const db = createClient(config().supabaseUrl, secret(), { auth: { persistSession: false, autoRefreshToken: false } });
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
    must(await db.from('proposals').update({ status: 'pending' }).eq('project', project).eq('number', n));
    return (await status(n))[0];
  }

  return { db, status, propose, revise };
}

module.exports = { agent };
