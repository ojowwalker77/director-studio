#!/usr/bin/env node
// One-time move of the local library/ folder up to Supabase: the files
// attached to models and every request in requests.json. Proposals and boards
// move in later steps.
//
// It acts as you, through the session Studio saved when you signed in, so it
// needs no secret key. Safe to run twice: files and requests already there
// are skipped.
//
//   node bin/import-library.js --project godbox [--dry-run]

const fs = require('fs');
const os = require('os');
const path = require('path');
const { connect } = require('../src/cloud');
const { config } = require('../src/config');
const { assetKind, slug } = require('../src/catalog');

const args = process.argv.slice(2);
const opt = (n) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
const project = opt('project');
const dry = args.includes('--dry-run');
if (!project) {
  console.error('Usage: import-library.js --project <short-name> [--session <file>] [--dry-run]');
  process.exit(1);
}
const sessionFile = opt('session') || path.join(os.homedir(), 'Library', 'Application Support', 'director-studio', 'session.json');
const cfg = config();
const lib = cfg.libraryDir;
const MIME = { image: 'image/*', sound: 'audio/*', doc: 'text/plain', model: 'application/octet-stream' };

(async () => {
  const cloud = connect({ ...cfg, sessionFile });
  const me = await cloud.me();
  if (!me) throw new Error(`Not signed in. Open Studio and sign in first (session file: ${sessionFile}).`);
  const member = me.projects.find((p) => p.id === project);
  if (!member) throw new Error(`You are not a member of ${project}.`);
  const by = member.name || me.email;
  const { db } = cloud;
  const must = ({ data, error }) => { if (error) throw new Error(error.message); return data; };

  const models = must(await db.from('models').select('id, kind, key').eq('project', project));
  const modelFor = (kind, dir) => models.find((m) => m.kind === kind && slug(m.key) === dir)?.id || `${kind}:${dir}`;

  // Files: library/<kind>/<key>/<name>
  const fileIds = new Map(); // library-relative path -> files.id
  const existing = must(await db.from('files').select('id, path').eq('project', project));
  const kinds = fs.existsSync(lib) ? fs.readdirSync(lib).filter((d) => !['proposals', 'boards'].includes(d) && fs.statSync(path.join(lib, d)).isDirectory()) : [];
  let nFiles = 0;
  for (const kind of kinds) {
    for (const dir of fs.readdirSync(path.join(lib, kind))) {
      const full = path.join(lib, kind, dir);
      if (!fs.statSync(full).isDirectory()) continue;
      for (const name of fs.readdirSync(full)) {
        const slot = assetKind(name);
        if (!slot || name.startsWith('.')) continue;
        const rel = `${kind}/${dir}/${name}`;
        const dest = `${project}/models/${rel}`;
        const had = existing.find((f) => f.path === dest);
        if (had) { fileIds.set(rel, had.id); continue; }
        nFiles++;
        console.log(`file ${rel} -> ${modelFor(kind, dir)}`);
        if (dry) continue;
        must(await db.storage.from('studio').upload(dest, fs.readFileSync(path.join(full, name)), { contentType: MIME[slot], upsert: false }));
        const row = must(await db.from('files').insert({ project, model: modelFor(kind, dir), slot, path: dest, name, by_name: by }).select('id').single());
        fileIds.set(rel, row.id);
      }
    }
  }

  // Requests keep their numbers, so r12 stays r12.
  const reqFile = path.join(lib, 'requests.json');
  const requests = fs.existsSync(reqFile) ? JSON.parse(fs.readFileSync(reqFile, 'utf8')) : [];
  const have = new Set(must(await db.from('requests').select('number').eq('project', project)).map((r) => r.number));
  let nReq = 0;
  for (const r of requests) {
    const number = Number(String(r.id).replace(/\D/g, ''));
    if (!number || have.has(number)) continue;
    nReq++;
    console.log(`request r${number} ${r.status} ${r.model}`);
    if (dry) continue;
    must(await db.from('requests').insert({
      project, number, model: r.model, slot: r.slot || 'note', file: r.file ? fileIds.get(r.file) || null : null,
      note: r.note || '', status: r.status || 'open', by_name: r.by === 'director' ? by : r.by || '',
      opened_at: r.opened || new Date().toISOString(), resolved_at: r.resolved || null, resolved_by: r.resolved_by || null, how: r.how || null,
    }));
  }
  console.log(`${dry ? 'Would move' : 'Moved'} ${nFiles} files and ${nReq} requests to ${project}.`);
  process.exit(0);
})().catch((e) => { console.error(e.message); process.exit(1); });
