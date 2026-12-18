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
  const { kinds, models } = await cloud.models(me.project.id);
  const c = decorate({ kinds, models, libraryDir: cfg.libraryDir });
  c.me = me;
  const url = (rel) => ({ file: path.join(cfg.libraryDir, rel), name: path.basename(rel), url: pathToFileURL(path.join(cfg.libraryDir, rel)).href });
  for (const m of c.models) {
    for (const a of m.assets) a.url = pathToFileURL(a.file).href;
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
ipcMain.handle('asset:attach', (_e, id, file, note) => store.attach(cfg.libraryDir, id, file, { note, by: 'director' }));
ipcMain.handle('asset:pick', async (_e, id) => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'] });
  return r.canceled ? [] : r.filePaths.map((f) => store.attach(cfg.libraryDir, id, f, { by: 'director' }));
});
ipcMain.handle('asset:detach', (_e, id, name) => store.detach(cfg.libraryDir, id, name));
ipcMain.handle('note:add', (_e, id, text) => store.note(cfg.libraryDir, id, text, { by: 'director' }));
ipcMain.handle('request:drop', (_e, rid) => store.resolve(cfg.libraryDir, rid, { status: 'dropped', by: 'director' }));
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
ipcMain.handle('file:text', (_e, file) => fs.readFileSync(file, 'utf8').slice(0, 20000));
ipcMain.handle('link:open', (_e, url) => /^https:\/\//.test(url) && shell.openExternal(url));
ipcMain.handle('file:open', (_e, file) => shell.openPath(file));
ipcMain.handle('file:reveal', (_e, file) => shell.showItemInFolder(file));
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
