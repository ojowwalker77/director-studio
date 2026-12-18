// The director's side of the contract: files attached to models, notes, and the
// requests they open for agents.
//
// library/<kind>/<key>/            the files attached to one model
// library/requests.json            every request, open or done
//
// A request says "use this file as this model's <slot>" (or, for a note,
// "make this model so"). An agent reads the open ones, does the work in the
// game repo, and marks each done with a line saying what it changed.

const fs = require('fs');
const path = require('path');
const { assetKind, slug } = require('./catalog');

function requestsFile(libraryDir) {
  return path.join(libraryDir, 'requests.json');
}

function loadRequests(libraryDir) {
  const f = requestsFile(libraryDir);
  if (!fs.existsSync(f)) return [];
  return JSON.parse(fs.readFileSync(f, 'utf8'));
}

function saveRequests(libraryDir, list) {
  fs.mkdirSync(libraryDir, { recursive: true });
  fs.writeFileSync(requestsFile(libraryDir), JSON.stringify(list, null, 2) + '\n');
}

function nextId(list) {
  const n = list.reduce((m, r) => Math.max(m, Number(String(r.id).replace(/\D/g, '')) || 0), 0);
  return `r${n + 1}`;
}

function modelDir(libraryDir, modelId) {
  const [kind, ...rest] = modelId.split(':');
  return path.join(libraryDir, kind, slug(rest.join(':')));
}

// Copy a file onto a model and open a request for it.
function attach(libraryDir, modelId, sourceFile, { note = '', by = 'director' } = {}) {
  const slot = assetKind(sourceFile);
  if (!slot) throw new Error(`Not an image, sound, model or doc: ${path.basename(sourceFile)}`);
  const dir = modelDir(libraryDir, modelId);
  fs.mkdirSync(dir, { recursive: true });
  let name = path.basename(sourceFile);
  if (fs.existsSync(path.join(dir, name)) && path.resolve(path.join(dir, name)) !== path.resolve(sourceFile)) {
    const ext = path.extname(name);
    name = `${path.basename(name, ext)}-${Date.now()}${ext}`;
  }
  const dest = path.join(dir, name);
  if (path.resolve(dest) !== path.resolve(sourceFile)) fs.copyFileSync(sourceFile, dest);
  const list = loadRequests(libraryDir);
  const req = {
    id: nextId(list), model: modelId, slot, file: path.relative(libraryDir, dest),
    note, status: 'open', by, opened: new Date().toISOString(),
  };
  list.push(req);
  saveRequests(libraryDir, list);
  return req;
}

// A wish in words, with no file: "the oak should creak in wind".
function note(libraryDir, modelId, text, { slot = 'note', by = 'director' } = {}) {
  const list = loadRequests(libraryDir);
  const req = { id: nextId(list), model: modelId, slot, file: null, note: text, status: 'open', by, opened: new Date().toISOString() };
  list.push(req);
  saveRequests(libraryDir, list);
  return req;
}

function resolve(libraryDir, id, { how = '', by = 'agent', status = 'done' } = {}) {
  const list = loadRequests(libraryDir);
  const req = list.find((r) => r.id === id);
  if (!req) throw new Error(`No request ${id}`);
  Object.assign(req, { status, resolved: new Date().toISOString(), resolved_by: by, how });
  saveRequests(libraryDir, list);
  return req;
}

// Take a file off a model. Its requests close as dropped.
function detach(libraryDir, modelId, fileName) {
  const dir = modelDir(libraryDir, modelId);
  const f = path.join(dir, path.basename(fileName));
  if (fs.existsSync(f)) fs.unlinkSync(f);
  const rel = path.relative(libraryDir, f);
  const list = loadRequests(libraryDir);
  for (const r of list) if (r.file === rel && r.status === 'open') Object.assign(r, { status: 'dropped', resolved: new Date().toISOString() });
  saveRequests(libraryDir, list);
}

module.exports = { loadRequests, attach, note, resolve, detach, modelDir };
