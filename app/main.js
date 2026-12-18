// The Electron shell: one window, the catalog, and a watch on the game repos so
// the app follows every git pull and every agent's change.

const { app, BrowserWindow, ipcMain, shell, dialog, nativeTheme, protocol, net } = require('electron');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { build, decorate, assetKind } = require('../src/catalog');
const { connect } = require('../src/cloud');
const { createCache } = require('../src/cache');
const boards = require('../src/boards');
const source = require('../src/source');
const { config } = require('../src/config');

const cfg = config();
let win;

const cloud = connect({ ...cfg, sessionFile: path.join(app.getPath('userData'), 'session.json') });
const prefsFile = path.join(app.getPath('userData'), 'prefs.json');
const prefs = () => { try { return JSON.parse(fs.readFileSync(prefsFile, 'utf8')); } catch { return {}; } };
const setPrefs = (p) => fs.writeFileSync(prefsFile, JSON.stringify({ ...prefs(), ...p }));

const cache = createCache({ db: cloud.db, dir: path.join(app.getPath('userData'), 'cache') });
const mediaDir = path.join(app.getPath('userData'), 'media');

let changedTimer;
const changed = () => {
  clearTimeout(changedTimer);
  changedTimer = setTimeout(() => win && win.webContents.send('catalog:changed'), 150);
};

// The signed-in person and their projects. Kept from the last run so Studio
// opens at once, then checked again in the background.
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

// Each project's rows come from the local cache. The first open fetches
// everything; after that only what changed since, plus live changes while
// Studio runs.
const synced = new Set();
async function ensureSynced(project) {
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

async function catalog() {
  const who_ = await who();
  if (!who_) return { signedOut: true };
  if (!who_.project) return { me: who_, noProject: true };
  const id = who_.project.id;
  await ensureSynced(id);
  const { kinds, models, assets, requests, proposals, docs } = cloud.shape(cache.rows(id));
  const c = decorate({ kinds, models, libraryDir: cfg.libraryDir, assets, requests, proposals });
  c.docs = docs;
  c.me = who_;
  c.paths = cfg;
  return c;
}

// studio-media://m/<path in the bucket>: a stored picture, clip or sound,
// downloaded once and then read from disk. Stored files never change in place.
protocol.registerSchemesAsPrivileged([{ scheme: 'studio-media', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true } }]);
function serveMedia() {
  protocol.handle('studio-media', async (req) => {
    const rel = new URL(req.url).pathname.split('/').filter(Boolean).map(decodeURIComponent).join('/');
    const out = path.join(mediaDir, rel);
    if (!out.startsWith(mediaDir + path.sep) || rel.includes('..')) return new Response('Bad path', { status: 400 });
    if (!fs.existsSync(out)) {
      try {
        const bytes = await cloud.download(rel);
        fs.mkdirSync(path.dirname(out), { recursive: true });
        fs.writeFileSync(`${out}.part`, bytes);
        fs.renameSync(`${out}.part`, out);
      } catch (err) {
        return new Response(String(err.message || err), { status: 404 });
      }
    }
    const res = await net.fetch(pathToFileURL(out).href, { headers: req.headers });
    const headers = new Headers(res.headers);
    headers.set('Access-Control-Allow-Origin', '*'); // so the page can fetch() media, not only show it
    return new Response(res.body, { status: res.status, headers });
  });
}

function watch() {
  let timer;
  const changed = () => {
    clearTimeout(timer);
    timer = setTimeout(() => win && win.webContents.send('catalog:changed'), 250);
  };
  const dirs = [
    path.join(cfg.cardGameDir, 'crates/fate-cards/data'),
    path.join(cfg.worldEngineDir, 'crates/we-world/src'),
    cfg.libraryDir,
  ];
  for (const d of dirs) {
    try {
      if (d === cfg.libraryDir) fs.mkdirSync(d, { recursive: true });
      fs.watch(d, { recursive: true }, changed);
    } catch {
      // A missing repo shows up as an error line in the app instead.
    }
  }
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 560,
    // Follows the system's light or dark mode; the page's colours do the same.
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1e1e1e' : '#ffffff',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 18, y: 20 },
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: false },
  });
  win.loadFile(path.join(__dirname, 'index.html'));
}

ipcMain.handle('catalog:get', () => catalog());
ipcMain.handle('auth:signIn', async (_e, email, password) => {
  await cloud.signIn(String(email), String(password));
  return refreshMe();
});
ipcMain.handle('auth:signOut', async () => {
  await cloud.signOut();
  me = null;
  meChecked = false;
  synced.clear();
  setPrefs({ me: null });
});
ipcMain.handle('auth:refresh', () => refreshMe());
ipcMain.handle('project:pick', (_e, id) => setPrefs({ project: String(id) }));
// Files, notes and requests live in Supabase.
const here = async () => {
  const w = await who();
  if (!w || !w.project) throw new Error('Not signed in to a project.');
  return { project: w.project.id, by: w.project.name || w.email };
};
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.aif': 'audio/aiff', '.aiff': 'audio/aiff', '.flac': 'audio/flac',
  '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.m4v': 'video/mp4',
  '.md': 'text/markdown', '.txt': 'text/plain', '.pdf': 'application/pdf', '.html': 'text/plain' };
// `name` stores the file under another name (a sound's layer prefix, say); its kind still
// comes from the file itself.
async function attachFile(id, file, note = '', name = '') {
  const slot = assetKind(file);
  if (!slot) throw new Error(`Not an image, sound, model or doc: ${path.basename(file)}`);
  const { project, by } = await here();
  const r = await cloud.attach(project, by, { model: id, slot, name: path.basename(String(name || '')) || path.basename(file), bytes: fs.readFileSync(file), contentType: MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', note });
  keep(project, 'files', r.file);
  return keep(project, 'requests', r.request);
}
ipcMain.handle('asset:attach', (_e, id, file, note, name) => attachFile(id, file, note || '', name || ''));
ipcMain.handle('asset:pick', async (_e, id) => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'] });
  if (r.canceled) return [];
  const out = [];
  for (const f of r.filePaths) out.push(await attachFile(id, f));
  return out;
});
ipcMain.handle('asset:detach', async (_e, id, name) => { const { project, by } = await here(); return cloud.detach(project, by, id, name); });
// What a write returns goes into the cache at once; Realtime brings the same row a moment later.
const keep = (project, table, row) => { if (row) cache.apply(project, table, { new: row }); return row; };
ipcMain.handle('note:add', async (_e, id, text) => { const { project, by } = await here(); return keep(project, 'requests', await cloud.note(project, by, id, String(text))); });
ipcMain.handle('request:drop', async (_e, rid) => { const { project, by } = await here(); return keep(project, 'requests', await cloud.resolve(project, by, Number(String(rid).replace(/\D/g, '')), { status: 'dropped' })); });
ipcMain.handle('proposal:decide', async (_e, id, status, note) => {
  const { project } = await here();
  return keep(project, 'proposals', await cloud.decide(project, Number(String(id).replace(/\D/g, '')), String(status), String(note || '')));
});
// Boards live in the shared project too; their media load through studio-media:.
async function boardRows() {
  const { project } = await here();
  await ensureSynced(project);
  return { project, rows: cache.rows(project) };
}
ipcMain.handle('boards:list', async () => {
  let { project, rows } = await boardRows();
  if (!rows.boards.length) {
    keep(project, 'boards', await cloud.boardCreate(project, 'Board'));
    rows = cache.rows(project);
  }
  return cloud.boardList(rows);
});
ipcMain.handle('board:get', async (_e, id) => {
  const { project, rows } = await boardRows();
  return { ...cloud.boardGet(rows, id), base: `studio-media://m/${project}/boards/${id}/` };
});
ipcMain.handle('board:create', async (_e, name) => {
  const { project } = await here();
  return keep(project, 'boards', await cloud.boardCreate(project, String(name)));
});
ipcMain.handle('board:save', async (_e, id, b) => {
  const { project, rows } = await boardRows();
  const out = await cloud.boardSave(project, rows, id, b);
  if (out.board) keep(project, 'boards', out.board);
  for (const r of out.items) keep(project, 'board_items', r);
  for (const k of out.gone) cache.apply(project, 'tombstones', { new: { tbl: 'board_items', key: k } });
  return true;
});
async function boardMedia(id, name, bytes) {
  const type = boards.mediaType(name);
  if (!type) throw new Error(`Boards take images, video files and sounds, not ${name}`);
  const { project } = await here();
  const src = await cloud.boardUpload(project, id, name, bytes, MIME[path.extname(name).toLowerCase()] || 'application/octet-stream');
  return { src, type };
}
ipcMain.handle('board:file', (_e, id, file) => boardMedia(id, path.basename(file), fs.readFileSync(file)));
ipcMain.handle('board:bytes', (_e, id, name, bytes) => boardMedia(id, String(name), Buffer.from(bytes)));
// A stored file is a bucket path (godbox/models/...); anything else is on disk.
const stored = (file) => !path.isAbsolute(file);
async function localCopy(file) {
  if (!stored(file)) return file;
  const dir = path.join(app.getPath('temp'), 'director-studio');
  const out = path.join(dir, file.replace(/\//g, '__'));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(out, await cloud.download(file));
  return out;
}
ipcMain.handle('file:text', async (_e, file) => (stored(file) ? (await cloud.download(file)).toString('utf8') : fs.readFileSync(file, 'utf8')).slice(0, 20000));
ipcMain.handle('link:open', (_e, url) => /^https:\/\//.test(url) && shell.openExternal(url));
ipcMain.handle('file:open', async (_e, file) => shell.openPath(await localCopy(file)));
ipcMain.handle('file:reveal', async (_e, file) => shell.showItemInFolder(await localCopy(file)));
// The file is always worked out here from the model, never taken from the page.
const sourceModel = (id) => {
  const m = build(cfg).models.find((x) => x.id === id);
  if (!m) throw new Error(`No model ${id}.`);
  return m;
};
// Lines from the game repo on this computer when it is here, else the
// published snapshot (read-only).
ipcMain.handle('source:spans', async (_e, id) => {
  try {
    return source.spans(sourceModel(id), cfg);
  } catch (err) {
    const w = await who();
    const lines = w && w.project && cloud.code(cache.rows(w.project.id), id);
    if (!lines) throw err;
    return lines.map((s) => ({ ...s, snapshot: true }));
  }
});
ipcMain.handle('source:save', (_e, id, start, end, text, newText) => {
  const m = sourceModel(id);
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start) throw new Error('Bad line range.');
  const { file } = source.sourceFile(m, cfg);
  return source.save({ file, rel: m.source.file, start, end, text: String(text) }, String(newText));
});
ipcMain.handle('source:open', (_e, repo, file) => shell.openPath(path.join(repo === 'card-game' ? cfg.cardGameDir : cfg.worldEngineDir, file)));

// Video players on boards: YouTube refuses to play inside a page that sends no
// referrer (this app's pages are local files), so give its requests one.
function allowEmbeds() {
  const { session } = require('electron');
  const urls = ['https://www.youtube-nocookie.com/*', 'https://www.youtube.com/*', 'https://player.vimeo.com/*'];
  session.defaultSession.webRequest.onBeforeSendHeaders({ urls }, (d, done) => {
    if (!d.requestHeaders.Referer) d.requestHeaders.Referer = 'https://director-studio.app/';
    done({ requestHeaders: d.requestHeaders });
  });
}

app.whenReady().then(() => {
  serveMedia();
  allowEmbeds();
  createWindow();
  watch();
  app.on('activate', () => BrowserWindow.getAllWindows().length === 0 && createWindow());
});
app.on('window-all-closed', () => process.platform !== 'darwin' && app.quit());
