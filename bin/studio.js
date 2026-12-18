#!/usr/bin/env node
// studio: the same catalog the app shows, for Claude and other agents.
// Every command prints JSON with --json, plain lines otherwise.

const path = require('path');
const { build, KINDS, ASSETS } = require('../src/catalog');
const store = require('../src/store');
const { agent } = require('../src/agent');
const { config } = require('../src/config');

const HELP = `studio: game models, their props, links and assets

  studio kinds                         kinds of model and how many of each
  studio list [kind] [--missing SLOT]  models, optionally only those without an image|sound|model|doc
  studio show <id>                     one model: props, links, assets, requests
  studio gaps                          asset coverage per kind
  Requests and added work live in Supabase: add --project <name> (or set
  STUDIO_PROJECT). The CLI acts through your sign-in on this computer
  (studio login), or SUPABASE_SECRET_KEY (environment or .env.local).
  studio login [--email E]             sign in once on this computer (asks for the password)
  studio logout                        forget that sign-in
  studio todo                          open requests from the director
  studio note <id> <text>              ask for something in words (opens a request)
  studio done <request..> [--how T]    mark requests done, saying what changed
  studio drop <request..> [--how T]    close requests without doing them

  Adding work: pictures, clips, sounds or docs of a change go straight onto
  the model, in the catalog at once. There is no review: the director asks
  for changes in a note when he wants them (they show up in todo).
  studio add <id> <files..> [--change URL] [--note T]
                                       files: screenshots, clips, recordings or docs
                                       of it in the game; change: the PR or branch
  studio propose ...                   the old name for add; does the same

  The director's boards (images, video, sound, notes and sketches pasted freely):
  studio boards                        list boards
  studio board <id>                    one board's items, with their paths in the studio bucket

  Ids look like kind:key, e.g. card:quiet_feet, plant:oak, number:world.rain.
  Add --json to any command for machine-readable output.`;

function args(argv) {
  const pos = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      if (k === 'json') flags.json = true;
      else flags[k] = argv[++i];
    } else pos.push(a);
  }
  return { pos, flags };
}

// A line typed at the terminal; hidden for a password.
function ask(q, hidden = false) {
  const readline = require('readline');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  if (hidden) rl._writeToOutput = (s) => { if (s.startsWith(q)) process.stdout.write(q); };
  return new Promise((resolve) => rl.question(q, (a) => { rl.close(); if (hidden) process.stdout.write('\n'); resolve(a); }));
}

async function main(argv) {
  const { pos, flags } = args(argv);
  const project = flags.project || process.env.STUDIO_PROJECT;
  const cfg = config();
  const cat = () => build(cfg);
  const out = (data, text) => console.log(flags.json ? JSON.stringify(data, null, 2) : text(data));
  const find = (c, id) => {
    const m = c.models.find((x) => x.id === id);
    if (!m) throw new Error(`No model ${id}. Try: studio list`);
    return m;
  };
  const brief = (m) => ({ id: m.id, name: m.name, text: m.text, props: m.props });
  const reqLine = (r) => `${r.id}  ${r.status.padEnd(7)} ${r.model}  ${r.slot}${r.file ? '  ' + r.file : ''}${r.note ? '  “' + r.note + '”' : ''}`;

  switch (pos[0]) {
    case 'login': {
      const { connect } = require('../src/cloud');
      const { sessionFile, fileStorage } = require('../src/session');
      const email = flags.email || await ask('Email: ');
      const password = process.env.STUDIO_PASSWORD || await ask('Password: ', true);
      const c = connect({ ...cfg, storage: fileStorage(sessionFile()) });
      const me = await c.signIn(email.trim(), password);
      return out(me, (d) => `Signed in as ${d.email} (${d.projects.map((p) => `${p.id}: ${p.role}`).join(', ') || 'no projects'}). Saved in ${sessionFile()}`);
    }
    case 'logout': {
      const { connect } = require('../src/cloud');
      const { sessionFile, fileStorage } = require('../src/session');
      await connect({ ...cfg, storage: fileStorage(sessionFile()) }).signOut();
      return out({ ok: true }, () => 'Signed out.');
    }
    case 'kinds': {
      const c = cat();
      const rows = KINDS.map((k) => ({ ...k, count: c.models.filter((m) => m.kind === k.key).length }));
      return out({ kinds: rows, errors: c.errors }, (d) => [...d.kinds.map((k) => `${k.key.padEnd(8)} ${String(k.count).padStart(3)}  ${k.label} (${k.group})`), ...d.errors.map((e) => `! ${e}`)].join('\n'));
    }
    case 'list': {
      const c = cat();
      let ms = c.models;
      if (pos[1]) ms = ms.filter((m) => m.kind === pos[1]);
      if (flags.missing) ms = ms.filter((m) => !m.props[`has_${flags.missing}`]);
      return out(ms.map(brief), (r) => r.map((m) => `${m.id.padEnd(34)} ${m.name}`).join('\n'));
    }
    case 'show': {
      const m = find(cat(), pos[1]);
      const data = { ...m, assetDir: path.relative(process.cwd(), m.assetDir) };
      return out(data, (d) => [
        `${d.name}  (${d.id})`,
        d.text,
        d.risk ? `Risk: ${d.risk}` : '',
        '',
        ...Object.entries(d.props).map(([k, v]) => `  ${k}: ${v}`),
        '',
        ...d.links.map((l) => `  → ${l.rel} ${l.to}${l.missing ? ' (missing)' : ''}`),
        ...d.backlinks.map((l) => `  ← ${l.rel} ${l.from}`),
        ...d.assets.map((a) => `  ${a.kind}: ${a.file}`),
        ...d.requests.map((r) => '  ' + reqLine(r)),
        `  source: ${d.source.repo}/${d.source.file}`,
      ].filter((x, i, a) => x !== '' || a[i - 1] !== '').join('\n'));
    }
    case 'gaps': {
      const c = cat();
      const rows = KINDS.map((k) => {
        const ms = c.models.filter((m) => m.kind === k.key);
        const row = { kind: k.key, total: ms.length };
        for (const s of Object.keys(ASSETS)) row[s] = ms.filter((m) => m.props[`has_${s}`]).length;
        return row;
      });
      return out(rows, (r) => ['kind      total  image sound model doc', ...r.map((x) => `${x.kind.padEnd(9)} ${String(x.total).padStart(5)}  ${[x.image, x.sound, x.model, x.doc].map((n) => String(n).padStart(5)).join(' ')}`)].join('\n'));
    }
    case 'todo': {
      const rs = await (await agent(project)).todo();
      return out(rs, (d) => (d.length ? d.map(reqLine).join('\n') : 'Nothing open.'));
    }
    case 'note': {
      const r = await (await agent(project)).note(pos[1], pos.slice(2).join(' '), flags.by || 'agent');
      return out(r, reqLine);
    }
    case 'done':
    case 'drop': {
      const rs = await (await agent(project)).resolve(pos.slice(1), { status: pos[0] === 'done' ? 'done' : 'dropped', how: flags.how || '', by: flags.by || 'agent' });
      return out(rs, (d) => d.map(reqLine).join('\n'));
    }
    case 'attach':
      throw new Error('Attach files in Studio, or upload with the Storage API (see CLAUDE.md).');
    case 'add':
    case 'propose': {
      const files = await (await agent(project)).add({
        model: pos[1], media: pos.slice(2).map((f) => path.resolve(f)),
        note: flags.note || '', change: flags.change || '', by: flags.by || 'agent',
      });
      return out(files, (d) => d.map((f) => `added  ${f.model}  ${f.slot}  ${f.name}`).join('\n'));
    }
    case 'revise':
    case 'status':
      throw new Error('Studio has no reviews any more. Add new work with: studio add <id> <files..> --note "<what changed>"');
    case 'boards': {
      const bs = await (await agent(project)).boards();
      return out(bs, (d) => (d.length ? d.map((b) => `${b.id.padEnd(20)} ${String(b.items).padStart(3)} items  ${b.name}`).join('\n') : 'No boards.'));
    }
    case 'board': {
      const b = await (await agent(project)).board(pos[1]);
      return out(b, (d) => [`${d.name}  (${d.id})`, ...d.items.map((i) => `  ${i.type.padEnd(6)} ${i.type === 'note' ? '“' + i.text + '”' : i.path || `${i.points} points`}`)].join('\n'));
    }
    default:
      console.log(HELP);
  }
}

main(process.argv.slice(2)).catch((e) => {
  console.error(e.message);
  process.exit(1);
});
