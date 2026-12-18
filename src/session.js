// The CLI's saved sign-in: one small file, readable only by you.
// ~/Library/Application Support/director-studio/session.json on a Mac (the
// place the desktop app used, so a sign-in made there still works).

const fs = require('fs');
const os = require('os');
const path = require('path');

function sessionFile() {
  if (process.env.STUDIO_SESSION) return process.env.STUDIO_SESSION;
  const base = process.platform === 'darwin' ? path.join(os.homedir(), 'Library', 'Application Support')
    : process.platform === 'win32' ? process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
      : process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(base, 'director-studio', 'session.json');
}

function fileStorage(file) {
  const read = () => {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      return {};
    }
  };
  const write = (all) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(all), { mode: 0o600 });
  };
  return {
    getItem: (k) => read()[k] ?? null,
    setItem: (k, v) => write({ ...read(), [k]: v }),
    removeItem: (k) => {
      const all = read();
      delete all[k];
      write(all);
    },
  };
}

module.exports = { sessionFile, fileStorage };
