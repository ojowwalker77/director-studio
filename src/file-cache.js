// A project's cached rows kept as one JSON file per project in a folder, for Node.

const fs = require('fs');
const path = require('path');
const { createCache } = require('./cache');

// The copy as one JSON file per project in a folder (Node).
function fileCache({ db, dir }) {
  const file = (project) => path.join(dir, `${project}.json`);
  return createCache({
    db,
    persist: {
      read(project) {
        try {
          return JSON.parse(fs.readFileSync(file(project), 'utf8'));
        } catch {
          return null;
        }
      },
      write(project, copy) {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(`${file(project)}.tmp`, JSON.stringify(copy));
        fs.renameSync(`${file(project)}.tmp`, file(project));
      },
      remove(project) {
        try { fs.unlinkSync(file(project)); } catch { /* nothing saved */ }
      },
    },
  });
}

module.exports = { fileCache };
