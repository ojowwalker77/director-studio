#!/usr/bin/env node
// Builds Studio for the browser into dist/: the pages in app/, the Elyx icons
// in Studio/resources, and web/studio.js bundled with Supabase's client.
// Cloudflare Pages runs `npm run build` and serves dist/.

const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');
const { SUPABASE_URL } = require('../src/project');

const root = path.resolve(__dirname, '..');
const out = path.join(root, 'dist');

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

esbuild.buildSync({
  entryPoints: [path.join(root, 'web/studio.js')],
  outfile: path.join(out, 'studio.js'),
  bundle: true,
  minify: true,
  format: 'iife',
  platform: 'browser',
  target: ['safari16', 'chrome110', 'firefox115'],
  legalComments: 'none',
  logLevel: 'warning',
});

for (const f of fs.readdirSync(path.join(root, 'app'))) {
  if (!/\.(js|css)$/.test(f)) continue;
  fs.copyFileSync(path.join(root, 'app', f), path.join(out, f));
}
const ws = SUPABASE_URL.replace(/^https:/, 'wss:');
const html = fs.readFileSync(path.join(root, 'app/index.html'), 'utf8').replaceAll('%SUPABASE_WS%', ws).replaceAll('%SUPABASE%', SUPABASE_URL);
fs.writeFileSync(path.join(out, 'index.html'), html);
fs.cpSync(path.join(root, 'Studio/resources'), path.join(out, 'Studio/resources'), { recursive: true });

// Cloudflare: the pages never change under a name except index.html and the
// scripts, which must be fresh after each deploy.
fs.writeFileSync(path.join(out, '_headers'), `/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
/Studio/*
  Cache-Control: public, max-age=86400
`);

console.log(`Built ${path.relative(root, out)}/`);
