#!/usr/bin/env node
// studio: the same catalog the app shows, for Claude and other agents.
// Every command prints JSON with --json, plain lines otherwise.

const path = require('path');
const { build, KINDS, ASSETS } = require('../src/catalog');
const store = require('../src/store');
const proposals = require('../src/proposals');
const boards = require('../src/boards');
const { config } = require('../src/config');

const HELP = `studio: game models, their props, links and assets

  studio kinds                         kinds of model and how many of each
  studio list [kind] [--missing SLOT]  models, optionally only those without an image|sound|model|doc
  studio show <id>                     one model: props, links, assets, requests
  studio gaps                          asset coverage per kind
  studio todo                          open requests from the director
  studio attach <id> <file> [--note T] attach a file to a model (opens a request)
  studio note <id> <text>              ask for something in words (opens a request)
  studio done <request> [--how T]      mark a request done, saying what changed
  studio drop <request> [--how T]      close a request without doing it

  Proposals: a look you offer for a model, with media that show it in the
  game. The director approves it in the app; until then it is not in the catalog.
  studio propose <id> <media..> [--slot S] [--change URL] [--note T]
                                       media: screenshots, clips, recordings of it
                                       in the game; slot: look (default), sound,
                                       camera, shader...; change: the PR or branch
  studio revise <proposal> <media..> [--change URL] [--note T]
                                       a new round after the director asked for changes
  studio status [proposal]             proposals and the director's verdicts

  The director's boards (images, video, sound, notes and sketches pasted freely):
  studio boards                        list boards
  studio board <id>                    one board's items, with file paths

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

function main(argv) {
  const { pos, flags } = args(argv);
  const cfg = config();
  const cat = () => build(cfg);
  const out = (data, text) => console.log(flags.json ? JSON.stringify(data, null, 2) : text(data));
  const find = (c, id) => {
    const m = c.models.find((x) => x.id === id);
    if (!m) throw new Error(`No model ${id}. Try: studio list`);
    return m;
  };
  const brief = (m) => ({ id: m.id, name: m.name, text: m.text, props: m.props });
  const propLine = (p) => {
    const v = p.verdicts[p.verdicts.length - 1];
    return `${p.id}  ${p.status.padEnd(8)} ${p.model}  ${p.slot}  round ${p.rounds.length}${v && v.note ? `  director: “${v.note}”` : ''}`;
  };
  const reqLine = (r) => `${r.id}  ${r.status.padEnd(7)} ${r.model}  ${r.slot}${r.file ? '  ' + r.file : ''}${r.note ? '  “' + r.note + '”' : ''}`;

  switch (pos[0]) {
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
      const open = store.loadRequests(cfg.libraryDir).filter((r) => r.status === 'open');
      const c = cat();
      const data = open.map((r) => ({ ...r, path: r.file ? path.join(cfg.libraryDir, r.file) : null, model_info: (() => { const m = c.models.find((x) => x.id === r.model); return m ? { name: m.name, source: m.source } : null; })() }));
      return out(data, (d) => (d.length ? d.map(reqLine).join('\n') : 'Nothing open.'));
    }
    case 'attach': {
      find(cat(), pos[1]);
      const r = store.attach(cfg.libraryDir, pos[1], path.resolve(pos[2]), { note: flags.note || '', by: flags.by || 'agent' });
      return out(r, reqLine);
    }
    case 'note': {
      find(cat(), pos[1]);
      const r = store.note(cfg.libraryDir, pos[1], pos.slice(2).join(' '), { by: flags.by || 'agent' });
      return out(r, reqLine);
    }
    case 'done':
    case 'drop': {
      const r = store.resolve(cfg.libraryDir, pos[1], { how: flags.how || '', by: flags.by || 'agent', status: pos[0] === 'done' ? 'done' : 'dropped' });
      return out(r, reqLine);
    }
    case 'propose': {
      find(cat(), pos[1]);
      const p = proposals.propose(cfg.libraryDir, {
        model: pos[1], slot: flags.slot || 'look', media: pos.slice(2).map((f) => path.resolve(f)),
        note: flags.note || '', change: flags.change || '', by: flags.by || 'agent',
      });
      return out(p, propLine);
    }
    case 'revise': {
      const p = proposals.revise(cfg.libraryDir, pos[1], { media: pos.slice(2).map((f) => path.resolve(f)), note: flags.note || '', change: flags.change || '' });
      return out(p, propLine);
    }
    case 'status': {
      let ps = proposals.load(cfg.libraryDir);
      if (pos[1]) ps = ps.filter((p) => p.id === pos[1]);
      return out(ps, (d) => (d.length ? d.map(propLine).join('\n') : 'No proposals.'));
    }
    case 'boards': {
      const bs = boards.list(cfg.libraryDir);
      return out(bs, (d) => (d.length ? d.map((b) => `${b.id.padEnd(20)} ${String(b.items).padStart(3)} items  ${b.name}`).join('\n') : 'No boards.'));
    }
    case 'board': {
      const b = boards.get(cfg.libraryDir, pos[1]);
      const dir = boards.dir(cfg.libraryDir, pos[1]);
      const items = b.items.map((i) => ({ ...i, ...(i.src ? { path: path.join(dir, i.src) } : {}), ...(i.points ? { points: i.points.length } : {}) }));
      return out({ ...b, items }, (d) => [`${d.name}  (${d.id})`, ...d.items.map((i) => `  ${i.type.padEnd(6)} ${i.type === 'note' ? '“' + i.text + '”' : i.path || `${i.points} points`}`)].join('\n'));
    }
    default:
      console.log(HELP);
  }
}

try {
  main(process.argv.slice(2));
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
