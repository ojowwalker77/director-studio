// Studio in the browser: the same window.studio the pages in app/ call, made
// of Supabase alone. The signed-in session sits in localStorage, each
// project's rows in IndexedDB (kept in step by the same cache as before), and
// stored pictures, clips and sounds load from signed URLs, since the bucket is
// private. The Code section reads the lines published with the models and
// links to the file on GitHub; it does not edit.

const { connect } = require('../src/cloud');
const { createCache } = require('../src/cache');
const { decorate, assetKind, extOf } = require('../src/decorate');
const { SUPABASE_URL, SUPABASE_KEY, REPOS } = require('../src/project');

const cloud = connect({ supabaseUrl: SUPABASE_URL, supabaseKey: SUPABASE_KEY, detectSessionInUrl: true });

// ---------- small things kept in the browser ----------

const PREFS = 'studio:prefs';
const prefs = () => { try { return JSON.parse(localStorage.getItem(PREFS)) || {}; } catch { return {}; } };
const setPrefs = (p) => localStorage.setItem(PREFS, JSON.stringify({ ...prefs(), ...p }));

// One IndexedDB store, a saved copy of each project's rows under its id.
function idb() {
  let opening = null;
  const open = () => (opening ||= new Promise((resolve, reject) => {
    const req = indexedDB.open('director-studio', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('cache');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
  const run = async (mode, fn) => {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('cache', mode);
      const r = fn(tx.objectStore('cache'));
      tx.oncomplete = () => resolve(r && r.result);
      tx.onerror = () => reject(tx.error);
    });
  };
  return {
    read: (project) => run('readonly', (s) => s.get(project)).then((v) => v || null, () => null),
    write: (project, copy) => run('readwrite', (s) => s.put(copy, project)),
    remove: (project) => run('readwrite', (s) => s.delete(project)),
    clear: () => run('readwrite', (s) => s.clear()),
  };
}
const store = idb();
const cache = createCache({ db: cloud.db, persist: store });

// Signed addresses for stored files, kept a week and reused while they have
// more than a day left, so the browser's own cache keeps serving them.
const SIGNED = 'studio:signed';
const WEEK = 7 * 24 * 3600;
let signed = (() => { try { return JSON.parse(localStorage.getItem(SIGNED)) || {}; } catch { return {}; } })();
async function sign(paths) {
  const now = Date.now();
  const need = [...new Set(paths.filter(Boolean))].filter((p) => !signed[p] || signed[p].until - now < 24 * 3600 * 1000);
  if (need.length) {
    const got = await cloud.sign(need, WEEK);
    const until = now + WEEK * 1000;
    for (const [p, url] of Object.entries(got)) signed[p] = { url, until };
    try { localStorage.setItem(SIGNED, JSON.stringify(signed)); } catch { /* full: kept in memory only */ }
  }
}
const urlOf = (p) => signed[p]?.url || '';

// ---------- who is signed in ----------

let me = prefs().me || null;
let meChecked = false;
async function refreshMe() {
  me = await cloud.me();
  meChecked = true;
  setPrefs({ me });
  return me;
}
async function who() {
  if (!me && !meChecked) await refreshMe();
  else if (!meChecked) refreshMe().then(changed, () => {});
  if (!me) return null;
  const want = prefs().project;
  const project = me.projects.find((p) => p.id === want) || me.projects[0] || null;
  return { ...me, project };
}
const here = async () => {
  const w = await who();
  if (!w || !w.project) throw new Error('Not signed in to a project.');
  return { project: w.project.id, by: w.project.name || w.email };
};

// ---------- the project's rows ----------

const listeners = [];
let changedTimer;
function changed() {
  clearTimeout(changedTimer);
  changedTimer = setTimeout(() => listeners.forEach((fn) => fn()), 150);
}

const synced = new Set();
async function ensureSynced(project) {
  await cache.open(project);
  // Board edits arrive many times a second while dragging; the board keeps its own state.
  cloud.watch(project, cache.tables, (table, payload) => cache.apply(project, table, payload) && table !== 'board_items' && changed());
  if (!cache.hasCopy(project)) {
    await cache.sync(project);
    synced.add(project);
  } else if (!synced.has(project)) {
    synced.add(project);
    cache.sync(project).then((n) => n && changed(), () => synced.delete(project));
  }
}

// What a write returns goes into the cache at once; Realtime brings the same row a moment later.
const keep = (project, table, row) => { if (row) cache.apply(project, table, { new: row }); return row; };

async function catalog() {
  const w = await who();
  if (!w) return { signedOut: true };
  if (!w.project) return { me: w, noProject: true };
  const id = w.project.id;
  await ensureSynced(id);
  const rows = cache.rows(id);
  await sign([...rows.files.map((f) => f.path), ...rows.proposal_rounds.flatMap((r) => r.media || [])]);
  const { kinds, models, assets, requests, proposals, docs } = cloud.shape(rows, urlOf);
  const c = decorate({ kinds, models, assets, requests, proposals });
  c.docs = docs;
  c.me = w;
  return c;
}

// ---------- files ----------

const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.avif': 'image/avif',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.aif': 'audio/aiff', '.aiff': 'audio/aiff', '.flac': 'audio/flac',
  '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.m4v': 'video/mp4',
  '.md': 'text/markdown', '.txt': 'text/plain', '.pdf': 'application/pdf', '.html': 'text/plain' };
const typeOf = (name, given) => MIME[extOf(name)] || given || 'application/octet-stream';
const baseName = (s) => String(s || '').split(/[\\/]/).pop();

// `name` stores the file under another name (a sound's layer prefix, say); its kind still
// comes from the file itself.
async function attach(id, file, note = '', name = '') {
  const slot = assetKind(file.name);
  if (!slot) throw new Error(`Not an image, sound, model or doc: ${file.name}`);
  const { project, by } = await here();
  const r = await cloud.attach(project, by, { model: id, slot, name: baseName(name) || file.name, bytes: file, contentType: typeOf(file.name, file.type), note });
  keep(project, 'files', r.file);
  return keep(project, 'requests', r.request);
}

// The browser's file picker; resolves with nothing if it is closed.
function chooseFiles() {
  return new Promise((resolve) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', multiple: true });
    input.addEventListener('change', () => resolve([...input.files]));
    input.addEventListener('cancel', () => resolve([]));
    input.click();
  });
}

// Opens a new tab at once (a browser only allows that straight after a click),
// then points it at the address once it is known.
function openTab(url) {
  if (url) return void window.open(url, '_blank', 'noopener');
  const tab = window.open('about:blank', '_blank');
  return (later) => {
    if (!tab) return;
    if (later) { tab.opener = null; tab.location.href = later; } else tab.close();
  };
}
async function openStored(file) {
  const go = openTab(urlOf(file));
  if (!go) return;
  try {
    await sign([file]);
    go(urlOf(file));
  } catch (err) {
    go(null);
    throw err;
  }
}

// ---------- boards ----------

const BOARD_MEDIA = {
  image: ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.avif'],
  video: ['.mp4', '.mov', '.webm', '.m4v'],
  audio: ['.mp3', '.wav', '.ogg', '.m4a', '.aif', '.aiff', '.flac'],
};
const mediaType = (name) => Object.keys(BOARD_MEDIA).find((k) => BOARD_MEDIA[k].includes(extOf(name))) || null;

async function boardRows() {
  const { project } = await here();
  await ensureSynced(project);
  return { project, rows: cache.rows(project) };
}
async function boardMedia(id, name, bytes, type) {
  const kind = mediaType(name);
  if (!kind) throw new Error(`Boards take images, video files and sounds, not ${name}`);
  const { project } = await here();
  const src = await cloud.boardUpload(project, id, name, bytes, typeOf(name, type));
  const p = `${project}/boards/${id}/${src}`;
  await sign([p]);
  return { src, type: kind, url: urlOf(p) };
}

// ---------- the code behind a model ----------

async function spans(id) {
  const w = await who();
  const lines = w && w.project && cloud.code(cache.rows(w.project.id), id);
  if (!lines) throw new Error('No lines published for this one yet.');
  return lines.map((s) => ({ ...s, snapshot: true }));
}
function sourceUrl(repo, file, line) {
  const base = REPOS[repo];
  if (!base || !file) return null;
  return `${base}/blob/main/${String(file).split('/').map(encodeURIComponent).join('/')}${line ? `#L${line}` : ''}`;
}

// ---------- window.studio ----------

window.studio = {
  web: true,
  catalog,
  signIn: async (email, password) => {
    await cloud.signIn(String(email), String(password));
    return refreshMe();
  },
  signOut: async () => {
    await cloud.signOut();
    me = null;
    meChecked = false;
    synced.clear();
    signed = {};
    localStorage.removeItem(SIGNED);
    setPrefs({ me: null });
    // A shared computer keeps nothing of the project once you sign out.
    await store.clear().catch(() => {});
    location.reload();
  },
  refresh: () => refreshMe(),
  pickProject: (id) => setPrefs({ project: String(id) }),
  attach: (id, file, note, name) => attach(id, file, note || '', name || ''),
  pick: async (id) => {
    const out = [];
    for (const f of await chooseFiles()) out.push(await attach(id, f));
    return out;
  },
  detach: async (id, name) => { const { project, by } = await here(); return cloud.detach(project, by, id, name); },
  note: async (id, text) => { const { project, by } = await here(); return keep(project, 'requests', await cloud.note(project, by, id, String(text))); },
  drop: async (rid) => { const { project, by } = await here(); return keep(project, 'requests', await cloud.resolve(project, by, Number(String(rid).replace(/\D/g, '')), { status: 'dropped' })); },
  // Every dropped or pasted File can be uploaded as it is.
  hasPath: () => true,
  boards: async () => {
    let { project, rows } = await boardRows();
    if (!rows.boards.length) {
      keep(project, 'boards', await cloud.boardCreate(project, 'Board'));
      rows = cache.rows(project);
    }
    return cloud.boardList(rows);
  },
  board: async (id) => {
    const { project, rows } = await boardRows();
    const b = cloud.boardGet(rows, id);
    const srcs = [...new Set(b.items.map((i) => i.src).filter(Boolean))];
    const at = (src) => `${project}/boards/${id}/${src}`;
    await sign(srcs.map(at));
    return { ...b, base: '', urls: Object.fromEntries(srcs.map((s) => [s, urlOf(at(s))])) };
  },
  newBoard: async (name) => { const { project } = await here(); return keep(project, 'boards', await cloud.boardCreate(project, String(name))); },
  saveBoard: async (id, b) => {
    const { project, rows } = await boardRows();
    const out = await cloud.boardSave(project, rows, id, b);
    if (out.board) keep(project, 'boards', out.board);
    for (const r of out.items) keep(project, 'board_items', r);
    for (const k of out.gone) cache.apply(project, 'tombstones', { new: { tbl: 'board_items', key: k } });
    return true;
  },
  boardFile: (id, file) => boardMedia(id, file.name, file, file.type),
  boardBytes: (id, name, bytes) => boardMedia(id, String(name), bytes),
  text: async (file) => new TextDecoder().decode(await cloud.download(file)).slice(0, 20000),
  link: (url) => /^https:\/\//.test(url) && window.open(url, '_blank', 'noopener'),
  open: (file) => openStored(file),
  reveal: (file) => openStored(file),
  spans,
  // The sim's balance reports, one per run CI made on main (oldest first).
  simRuns: async () => {
    const { project } = await here();
    const { data, error } = await cloud.db.from('sim_runs').select('commit, date, subject, run_url, folder, summary').eq('project', project).order('date');
    if (error) throw new Error(error.message);
    return data;
  },
  saveSpan: async () => { throw new Error('Studio shows the code; change it in the game repo.'); },
  source: (repo, file, line) => { const u = sourceUrl(repo, file, line); if (u) window.open(u, '_blank', 'noopener'); },
  sourceUrl,
  onChange: (fn) => listeners.push(fn),
};
