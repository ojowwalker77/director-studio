// Boards: free space for the director to think in. Paste or drop images,
// video files and sounds, write notes, sketch over them.
//
// library/boards/<id>/board.json   the items and where they sit
// library/boards/<id>/<files>      the media pasted or dropped on it
//
// Item: { id, type, x, y, w, h, ... }
//   image | video | audio: src (file name in the board's folder)
//   note: text
//   stroke: points [[x, y], ...] in board space, width

const fs = require('fs');
const path = require('path');

const dir = (lib, id) => path.join(lib, 'boards', id);

const MEDIA = {
  image: ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.avif'],
  video: ['.mp4', '.mov', '.webm', '.m4v'],
  audio: ['.mp3', '.wav', '.ogg', '.m4a', '.aif', '.aiff', '.flac'],
};

function mediaType(name) {
  const ext = path.extname(name).toLowerCase();
  return Object.keys(MEDIA).find((k) => MEDIA[k].includes(ext)) || null;
}

function slugify(s) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'board';
}

function list(lib) {
  const root = path.join(lib, 'boards');
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root)
    .filter((d) => fs.existsSync(path.join(root, d, 'board.json')))
    .map((d) => {
      const b = get(lib, d);
      return { id: d, name: b.name, items: b.items.length, updated: b.updated };
    })
    .sort((a, b) => (a.updated < b.updated ? 1 : -1));
}

function get(lib, id) {
  const f = path.join(dir(lib, id), 'board.json');
  if (!fs.existsSync(f)) throw new Error(`No board ${id}`);
  return JSON.parse(fs.readFileSync(f, 'utf8'));
}

function create(lib, name) {
  let id = slugify(name);
  for (let n = 2; fs.existsSync(dir(lib, id)); n++) id = `${slugify(name)}-${n}`;
  const b = { id, name, items: [], view: { x: 0, y: 0, zoom: 1 }, updated: new Date().toISOString() };
  fs.mkdirSync(dir(lib, id), { recursive: true });
  fs.writeFileSync(path.join(dir(lib, id), 'board.json'), JSON.stringify(b, null, 2) + '\n');
  return b;
}

function save(lib, id, board) {
  const b = { ...board, id, updated: new Date().toISOString() };
  fs.writeFileSync(path.join(dir(lib, id), 'board.json'), JSON.stringify(b, null, 2) + '\n');
  return b;
}

function unique(lib, id, name) {
  const ext = path.extname(name);
  const base = path.basename(name, ext).replace(/[^\w.-]+/g, '-') || 'pasted';
  let out = `${base}${ext}`;
  for (let n = 2; fs.existsSync(path.join(dir(lib, id), out)); n++) out = `${base}-${n}${ext}`;
  return out;
}

// Copy a dropped file in. Returns its name in the board folder and its type.
function addFile(lib, id, file) {
  const type = mediaType(file);
  if (!type) throw new Error(`Boards take images, video files and sounds, not ${path.basename(file)}`);
  const name = unique(lib, id, path.basename(file));
  fs.copyFileSync(file, path.join(dir(lib, id), name));
  return { src: name, type };
}

// Save pasted bytes (an image from the clipboard).
function addBytes(lib, id, name, bytes) {
  const type = mediaType(name);
  if (!type) throw new Error(`Can't paste ${name}`);
  const out = unique(lib, id, name);
  fs.writeFileSync(path.join(dir(lib, id), out), Buffer.from(bytes));
  return { src: out, type };
}

module.exports = { list, get, create, save, addFile, addBytes, mediaType, dir };
