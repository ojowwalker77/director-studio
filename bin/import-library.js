#!/usr/bin/env node
// One-time move of the local library/ folder up to Supabase: the files
// attached to models, every request in requests.json and every proposal in
// proposals.json, and the boards in library/boards/.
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
const { sessionFile: defaultSession, fileStorage } = require('../src/session');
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
const sessionFile = opt('session') || defaultSession();
const cfg = config();
const lib = cfg.libraryDir;
const TYPES = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.m4v': 'video/mp4',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.aif': 'audio/aiff', '.aiff': 'audio/aiff', '.flac': 'audio/flac',
  '.md': 'text/markdown', '.txt': 'text/plain', '.pdf': 'application/pdf',
};
const type = (f) => TYPES[path.extname(f).toLowerCase()] || 'application/octet-stream';

(async () => {
  const cloud = connect({ ...cfg, storage: fileStorage(sessionFile) });
  const me = await cloud.me();
  if (!me) throw new Error(`Not signed in. Run `studio login` first (session file: ${sessionFile}).`);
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
        must(await db.storage.from('studio').upload(dest, fs.readFileSync(path.join(full, name)), { contentType: type(name), upsert: false }));
        const row = must(await db.from('files').insert({ project, model: modelFor(kind, dir), slot, path: dest, name, by_name: by }).select('id').single());
        fileIds.set(rel, row.id);
      }
    }
  }

  // Requests keep their numbers, so r12 stays r12.
  const reqFile = path.join(lib, 'requests.json');
  const requests = fs.existsSync(reqFile) ? JSON.parse(fs.readFileSync(reqFile, 'utf8')) : [];
  const cloudReqs = must(await db.from('requests').select('number, model, note').eq('project', project));
  const have = new Map(cloudReqs.map((r) => [r.number, r]));
  const same = (a, b) => a.model === b.model && (a.note || '') === (b.note || '');
  const reqNumber = new Map(); // local number -> cloud number
  let nReq = 0;
  for (const r of requests) {
    let number = Number(String(r.id).replace(/\D/g, ''));
    if (!number) continue;
    const there = have.get(number);
    if (there && same(there, r)) { reqNumber.set(number, number); continue; }
    const already = cloudReqs.find((c) => same(c, r));
    if (already) { reqNumber.set(number, already.number); continue; }
    const local = number;
    if (there) number = undefined; // taken by a newer request made in the app: take the next number
    nReq++;
    console.log(`request r${local}${number ? '' : ' (new number)'} ${r.status} ${r.model}`);
    if (dry) continue;
    const row = must(await db.from('requests').insert({
      project, number, model: r.model, slot: r.slot || 'note', file: r.file ? fileIds.get(r.file) || null : null,
      note: r.note || '', status: r.status || 'open', by_name: r.by === 'director' ? by : r.by || '',
      opened_at: r.opened || new Date().toISOString(), resolved_at: r.resolved || null, resolved_by: r.resolved_by || null, how: r.how || null,
    }).select('number').single());
    reqNumber.set(local, row.number);
  }

  // Proposals: media go up with your sign-in; the rows need the owner's rights
  // (only agents and decide() write proposals), so they come out as SQL to run
  // with `npx supabase db query --linked -f <file>` or the MCP's execute_sql.
  const propFile = path.join(lib, 'proposals.json');
  const props = fs.existsSync(propFile) ? JSON.parse(fs.readFileSync(propFile, 'utf8')) : [];
  const cloudProps = new Set(must(await db.from('proposals').select('number').eq('project', project)).map((p) => p.number));
  const q = (v) => (v == null ? 'null' : `'${String(v).replace(/'/g, "''")}'`);
  const sql = [];
  let nProp = 0;
  for (const p of props) {
    const n = Number(String(p.id).replace(/\D/g, ''));
    if (!n || cloudProps.has(n)) continue;
    nProp++;
    console.log(`proposal p${n} ${p.status} ${p.model} (${p.rounds.length} rounds)`);
    const request = p.request ? reqNumber.get(Number(String(p.request).replace(/\D/g, ''))) : null;
    sql.push(`insert into public.proposals (project, number, model, slot, status, by_name, opened_at, request) values (${q(project)}, ${n}, ${q(p.model)}, ${q(p.slot || 'look')}, ${q(p.status)}, ${q(p.by || 'agent')}, ${q(p.opened)}, ${request || 'null'});`);
    for (const [i, r] of p.rounds.entries()) {
      const media = [];
      for (const f of r.media) {
        const dest = `${project}/proposals/p${n}/r${i + 1}/${path.basename(f)}`;
        media.push(dest);
        if (dry) continue;
        const up = await db.storage.from('studio').upload(dest, fs.readFileSync(path.join(lib, f)), { upsert: true, contentType: type(f) });
        if (up.error) throw new Error(up.error.message);
      }
      sql.push(`insert into public.proposal_rounds (project, proposal, round, media, note, change, at) values (${q(project)}, ${n}, ${i + 1}, array[${media.map(q).join(', ')}]::text[], ${q(r.note || '')}, ${q(r.change || '')}, ${q(r.at)});`);
    }
    for (const v of p.verdicts || []) {
      sql.push(`insert into public.verdicts (project, proposal, round, status, note, by_name, at) values (${q(project)}, ${n}, ${v.round || p.rounds.length}, ${q(v.status)}, ${q(v.note || '')}, ${q(by)}, ${q(v.at)});`);
    }
  }
  // Boards: library/boards/<slug>/board.json and its media. A board whose name
  // is already in the project is skipped, so running twice changes nothing.
  const boardsDir = path.join(lib, 'boards');
  const haveBoards = new Set(must(await db.from('boards').select('name').eq('project', project)).map((b) => b.name));
  let nBoards = 0;
  for (const slugDir of fs.existsSync(boardsDir) ? fs.readdirSync(boardsDir) : []) {
    const f = path.join(boardsDir, slugDir, 'board.json');
    if (!fs.existsSync(f)) continue;
    const b = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (haveBoards.has(b.name)) { console.log(`board "${b.name}" already there`); continue; }
    nBoards++;
    console.log(`board "${b.name}" (${b.items.length} items)`);
    if (dry) continue;
    const row = must(await db.from('boards').insert({ project, name: b.name, view: b.view || { x: 0, y: 0, zoom: 1 } }).select().single());
    const sent = new Set();
    const items = [];
    for (const [z, it] of b.items.entries()) {
      if (it.src && !sent.has(it.src)) {
        const src = path.join(boardsDir, slugDir, it.src);
        if (fs.existsSync(src)) {
          const up = await db.storage.from('studio').upload(`${project}/boards/${row.id}/${it.src}`, fs.readFileSync(src), { upsert: true, contentType: type(it.src) });
          if (up.error) throw new Error(up.error.message);
        }
        sent.add(it.src);
      }
      const { id, type: t, x, y, w, h, ...data } = it;
      items.push({ board: row.id, project, type: t, x: x || 0, y: y || 0, w: w ?? null, h: h ?? null, z, data });
    }
    for (let i = 0; i < items.length; i += 200) must(await db.from('board_items').insert(items.slice(i, i + 200)));
  }

  if (sql.length) {
    const out = opt('sql') || path.join(os.tmpdir(), `studio-proposals-${project}.sql`);
    fs.writeFileSync(out, `begin;\n${sql.join('\n')}\ncommit;\n`);
    console.log(`Proposal rows written to ${out}`);
  }
  console.log(`${dry ? 'Would move' : 'Moved'} ${nFiles} files, ${nReq} requests, ${nProp} proposals and ${nBoards} boards to ${project}.`);
  process.exit(0);
})().catch((e) => { console.error(e.message); process.exit(1); });
