// The Electron shell: one window, the catalog, and a watch on the game repos so
// the app follows every git pull and every agent's change.

const { app, BrowserWindow, ipcMain, shell, dialog, nativeTheme } = require('electron');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { build, decorate, assetKind } = require('../src/catalog');
const { connect } = require('../src/cloud');
const store = require('../src/store');
const proposals = require('../src/proposals');
const boards = require('../src/boards');
const source = require('../src/source');
const { config } = require('../src/config');

const cfg = config();
let win;

const cloud = connect({ ...cfg, sessionFile: path.join(app.getPath('userData'), 'session.json') });
const prefsFile = path.join(app.getPath('userData'), 'prefs.json');
const prefs = () => { try { return JSON.parse(fs.readFileSync(prefsFile, 'utf8')); } catch { return {}; } };
const setPrefs = (p) => fs.writeFileSync(prefsFile, JSON.stringify({ ...prefs(), ...p }));

// The signed-in person, their projects and the one open now.
async function who() {
  const me = await cloud.me();
  if (!me) return null;
  const want = prefs().project;
  me.project = me.projects.find((p) => p.id === want) || me.projects[0] || null;
  if (me.project) cloud.watch(me.project.id, () => win && win.webContents.send('catalog:changed'));
  return me;
}

// Models come from Supabase; files, requests and proposals still come from the
// local library until they move up too.
async function catalog() {
  const me = await who();
  if (!me) return { signedOut: true };
  if (!me.project) return { me, noProject: true };
  const [{ kinds, models }, { assets, requests }] = await Promise.all([cloud.models(me.project.id), cloud.library(me.project.id)]);
  const c = decorate({ kinds, models, libraryDir: cfg.libraryDir, assets, requests });
  c.me = me;
  const url = (rel) => ({ file: path.join(cfg.libraryDir, rel), name: path.basename(rel), url: pathToFileURL(path.join(cfg.libraryDir, rel)).href });
  for (const m of c.models) {
    for (const p of m.proposals) for (const r of p.rounds) r.mediaInfo = r.media.map((f) => ({ ...url(f), kind: assetKind(f) }));
  }
  c.paths = cfg;
  return c;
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
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1d1d1c' : '#f6f5f2',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 16 },
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: false },
  });
  win.loadFile(path.join(__dirname, 'index.html'));
}

ipcMain.handle('catalog:get', () => catalog());
ipcMain.handle('auth:signIn', (_e, email, password) => cloud.signIn(String(email), String(password)));
ipcMain.handle('auth:signOut', () => cloud.signOut());
ipcMain.handle('project:pick', (_e, id) => setPrefs({ project: String(id) }));
// Files, notes and requests live in Supabase.
const here = async () => {
  const me = await who();
  if (!me || !me.project) throw new Error('Not signed in to a project.');
  return { project: me.project.id, by: me.project.name || me.email };
};
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.aif': 'audio/aiff', '.aiff': 'audio/aiff', '.flac': 'audio/flac',
  '.md': 'text/markdown', '.txt': 'text/plain', '.pdf': 'application/pdf', '.html': 'text/plain' };
async function attachFile(id, file, note = '') {
  const slot = assetKind(file);
  if (!slot) throw new Error(`Not an image, sound, model or doc: ${path.basename(file)}`);
  const { project, by } = await here();
  return cloud.attach(project, by, { model: id, slot, name: path.basename(file), bytes: fs.readFileSync(file), contentType: MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', note });
}
ipcMain.handle('asset:attach', (_e, id, file, note) => attachFile(id, file, note || ''));
ipcMain.handle('asset:pick', async (_e, id) => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'] });
  if (r.canceled) return [];
  const out = [];
  for (const f of r.filePaths) out.push(await attachFile(id, f));
  return out;
});
ipcMain.handle('asset:detach', async (_e, id, name) => { const { project, by } = await here(); return cloud.detach(project, by, id, name); });
ipcMain.handle('note:add', async (_e, id, text) => { const { project, by } = await here(); return cloud.note(project, by, id, String(text)); });
ipcMain.handle('request:drop', async (_e, rid) => { const { project, by } = await here(); return cloud.resolve(project, by, Number(String(rid).replace(/\D/g, '')), { status: 'dropped' }); });
ipcMain.handle('proposal:decide', (_e, id, status, note) => proposals.decide(cfg.libraryDir, id, status, note));
ipcMain.handle('boards:list', () => {
  if (!boards.list(cfg.libraryDir).length) boards.create(cfg.libraryDir, 'Board');
  return boards.list(cfg.libraryDir);
});
ipcMain.handle('board:get', (_e, id) => ({ ...boards.get(cfg.libraryDir, id), base: pathToFileURL(boards.dir(cfg.libraryDir, id) + path.sep).href }));
ipcMain.handle('board:create', (_e, name) => boards.create(cfg.libraryDir, name));
ipcMain.handle('board:save', (_e, id, b) => boards.save(cfg.libraryDir, id, b));
ipcMain.handle('board:file', (_e, id, file) => boards.addFile(cfg.libraryDir, id, file));
ipcMain.handle('board:bytes', (_e, id, name, bytes) => boards.addBytes(cfg.libraryDir, id, name, bytes));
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
    const me = await cloud.me();
    const project = me && (me.projects.find((p) => p.id === prefs().project) || me.projects[0]);
    if (!project) throw err;
    const { data } = await cloud.db.from('models').select('code').eq('project', project.id).eq('id', id).maybeSingle();
    if (!data) throw err;
    return data.code.map((s) => ({ ...s, snapshot: true }));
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
  allowEmbeds();
  createWindow();
  watch();
  app.on('activate', () => BrowserWindow.getAllWindows().length === 0 && createWindow());
});
app.on('window-all-closed', () => process.platform !== 'darwin' && app.quit());
