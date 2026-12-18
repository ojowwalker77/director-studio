// Proposals: a look an agent offers for a model, waiting for the director's eye.
//
// The games draw their art in code, so a proposal is not an asset file. It is
// the change (a branch or PR in a game repo) plus media that show how it looks
// and sounds in the game: screenshots, clips, recordings.
//
// library/proposals/<id>/r<n>/     media for each round
// library/proposals.json           every proposal and its verdicts
//
// Nothing here is in the catalog until the director approves it in the app.
// Approving copies the proposal's first image onto the model as its approved
// look (so has_image turns on) and opens a request to ship the change.
// Agents can still run a pending change in the game to make its media.
//
// Status: pending -> approved | changes | rejected. After "changes" the agent
// sends a new round and it goes back to pending.

const fs = require('fs');
const path = require('path');
const store = require('./store');
const { assetKind } = require('./catalog');

const file = (lib) => path.join(lib, 'proposals.json');

function load(lib) {
  return fs.existsSync(file(lib)) ? JSON.parse(fs.readFileSync(file(lib), 'utf8')) : [];
}

function save(lib, list) {
  fs.mkdirSync(lib, { recursive: true });
  fs.writeFileSync(file(lib), JSON.stringify(list, null, 2) + '\n');
}

function find(list, id) {
  const p = list.find((x) => x.id === id);
  if (!p) throw new Error(`No proposal ${id}`);
  return p;
}

function round(lib, id, n, media, note, change) {
  if (!media.length) throw new Error('A proposal needs at least one screenshot, clip or recording');
  const dir = path.join(lib, 'proposals', id, `r${n}`);
  fs.mkdirSync(dir, { recursive: true });
  const files = media.map((f) => {
    if (!fs.existsSync(f)) throw new Error(`No such file: ${f}`);
    const dest = path.join(dir, path.basename(f));
    fs.copyFileSync(f, dest);
    return path.relative(lib, dest);
  });
  return { media: files, note, change, at: new Date().toISOString() };
}

// slot: what needs art direction: look (default), sound, camera, shader, ...
// change: where the work lives, e.g. a PR link.
function propose(lib, { model, slot = 'look', media = [], note = '', change = '', by = 'agent' }) {
  const list = load(lib);
  const n = list.reduce((m, p) => Math.max(m, Number(p.id.slice(1)) || 0), 0) + 1;
  const id = `p${n}`;
  const p = { id, model, slot, status: 'pending', by, opened: new Date().toISOString(), rounds: [round(lib, id, 1, media, note, change)], verdicts: [] };
  list.push(p);
  save(lib, list);
  return p;
}

function revise(lib, id, { media = [], note = '', change = '' }) {
  const list = load(lib);
  const p = find(list, id);
  if (p.status === 'approved' || p.status === 'rejected') throw new Error(`${id} is ${p.status}; propose again instead`);
  const last = p.rounds[p.rounds.length - 1];
  p.rounds.push(round(lib, id, p.rounds.length + 1, media, note, change || last.change));
  p.status = 'pending';
  save(lib, list);
  return p;
}

// The director's call. Only the app does this.
function decide(lib, id, status, note = '') {
  if (!['approved', 'changes', 'rejected'].includes(status)) throw new Error(`Unknown verdict ${status}`);
  const list = load(lib);
  const p = find(list, id);
  if (p.status !== 'pending') throw new Error(`${id} is ${p.status}, not waiting for a verdict`);
  p.status = status;
  p.verdicts.push({ status, note, round: p.rounds.length, at: new Date().toISOString() });
  save(lib, list);
  if (status === 'approved') {
    const last = p.rounds[p.rounds.length - 1];
    const img = last.media.find((f) => assetKind(f) === 'image');
    const ask = `Approved proposal ${id} (${p.slot}). Ship it${last.change ? `: ${last.change}` : ''}${note ? `. Director: ${note}` : ''}`;
    let req;
    if (img) {
      // Keep the approved look on the model under a name that says where it came from.
      const tmp = path.join(path.dirname(path.join(lib, img)), `${id}-${path.basename(img)}`);
      fs.copyFileSync(path.join(lib, img), tmp);
      req = store.attach(lib, p.model, tmp, { note: ask, by: p.by });
      fs.unlinkSync(tmp);
    } else {
      req = store.note(lib, p.model, ask, { slot: p.slot, by: p.by });
    }
    const fresh = load(lib);
    find(fresh, id).request = req.id;
    save(lib, fresh);
    return find(fresh, id);
  }
  return p;
}

module.exports = { load, propose, revise, decide };
