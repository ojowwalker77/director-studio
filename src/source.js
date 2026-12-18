// The lines of game source that define one model, and saving edits to them.
//
// spans(model, cfg) -> [{ file, repo, rel, start, end, text }]
//   start/end are 1-based, inclusive. Each span is a few lines the director can
//   edit in place: a rock's doc line and every `Rock::X => value` arm, a plant's
//   variant and its TRAITS row, a card's whole block in the RON file, ...
//
// save(span, newText) writes the lines back, refusing if the file changed
// since the span was read.

const fs = require('fs');
const path = require('path');

function lines(file) {
  return fs.readFileSync(file, 'utf8').split('\n');
}

// Lines matching `test`, each widened to its `///` doc lines above.
function grab(L, test) {
  const out = [];
  L.forEach((l, i) => {
    if (!test(l, i)) return;
    let s = i;
    while (s > 0 && L[s - 1].trim().startsWith('///')) s--;
    out.push([s, i]);
  });
  return out;
}

// From a line inside a ( ... ) or { ... } block, the whole block.
function block(L, at, open = '(', close = ')', col = L[at].length) {
  let s = at;
  let depth = 0;
  for (; s >= 0; s--) {
    for (let k = (s === at ? col : L[s].length) - 1; k >= 0; k--) {
      const c = L[s][k];
      if (c === close) depth++;
      else if (c === open) {
        if (depth === 0) {
          let e = s;
          let d = 0;
          for (; e < L.length; e++) {
            for (const ch of e === s ? L[e].slice(k) : L[e]) {
              if (ch === open) d++;
              else if (ch === close) d--;
            }
            if (d <= 0) break;
          }
          return [s, e];
        }
        depth--;
      }
    }
  }
  return [at, at];
}

// Merge ranges that touch or sit within `gap` lines of each other.
function merge(ranges, gap = 1) {
  const r = ranges.map(([a, b, label]) => [a, b, label]).sort((x, y) => x[0] - y[0]);
  const out = [];
  for (const x of r) {
    const last = out[out.length - 1];
    if (last && !last[2] && !x[2] && x[0] <= last[1] + gap + 1) last[1] = Math.max(last[1], x[1]);
    else out.push(x);
  }
  return out;
}

// The ( ... ) entry around the first match of `re`.
function find(L, re) {
  const at = L.findIndex((l) => re.test(l));
  return at < 0 ? [] : [block(L, at, '(', ')', L[at].search(re))];
}

const pascal = (k) => k.split(/[_\s]+/).map((w) => w[0].toUpperCase() + w.slice(1)).join('');

// The name of the fn a line sits in, for labelling a lone `X => value` arm.
function fnName(L, at) {
  for (let i = at; i >= 0; i--) {
    const f = /\bfn\s+(\w+)/.exec(L[i]);
    if (f) return f[1];
  }
  return '';
}

function ranges(m, L) {
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const q = (k) => new RegExp(`\\b${k}\\s*:\\s*"${esc(m.key)}"`);
  switch (m.kind) {
    case 'rock': {
      const v = pascal(m.key);
      const variant = grab(L, (l) => new RegExp(`^\\s*${v}\\s*,\\s*$`).test(l));
      return [...variant.slice(0, 1), ...grab(L, (l) => l.includes(`Rock::${v} =>`)).map(([, e]) => [e, e, fnName(L, e)])];
    }
    case 'plant':
    case 'animal': {
      const v = pascal(m.key);
      const variant = grab(L, (l) => new RegExp(`^\\s*${v}\\s*,\\s*$`).test(l)).slice(0, 1);
      const row = L.findIndex((l) => new RegExp(`name:\\s*"${esc(m.key)}"`).test(l));
      return [...variant, ...(row >= 0 ? [block(L, row, '{', '}')] : [])];
    }
    case 'weather': {
      const v = pascal(m.key);
      const at = L.findIndex((l) => new RegExp(`^\\s*${v}\\s*[,{]`).test(l));
      if (at < 0) return [];
      let s = at;
      while (s > 0 && L[s - 1].trim().startsWith('///')) s--;
      const e = L[at].includes('{') ? block(L, at, '{', '}')[1] : at;
      return [[s, e]];
    }
    case 'water': {
      if (m.key === 'snow') {
        const at = L.findIndex((l) => /pub snow:/.test(l));
        if (at < 0) return [];
        let st = at;
        while (st > 0 && L[st - 1].trim().startsWith('///')) st--;
        return [[st, at]];
      }
      const at = L.findIndex((l) => new RegExp(`pub const ${m.key.toUpperCase()}\\s*:`).test(l));
      if (at < 0) return [];
      let st = at;
      while (st > 0 && L[st - 1].trim().startsWith('///')) st--;
      return [[st, at]];
    }
    case 'sound': {
      // Its entry in data/sounds.json: the `{ ... }` around `"key": "<key>"` in "sounds".
      const from = L.findIndex((l) => /"sounds"\s*:/.test(l));
      const re = new RegExp(`"key"\\s*:\\s*"${esc(m.key)}"`);
      const at = L.findIndex((l, i) => i > from && re.test(l));
      return at < 0 ? [] : [block(L, at, '{', '}', L[at].search(re))];
    }
    case 'view': {
      // The scene script's opening ## comment.
      let e = 1;
      while (e < L.length && L[e].startsWith('##')) e++;
      return e > 1 ? [[1, e - 1]] : [];
    }
    case 'card': {
      return find(L, q('id'));
    }
    case 'tag': {
      return find(L, q('tag'));
    }
    default: {
      // World keys: one `(key: "...", ...)` entry, often over two lines.
      return find(L, q('key'));
    }
  }
}

function sourceFile(m, cfg) {
  const root = m.source.repo === 'card-game' ? cfg.cardGameDir : cfg.worldEngineDir;
  return { root, file: path.join(root, m.source.file) };
}

function spans(m, cfg) {
  const { file } = sourceFile(m, cfg);
  if (!fs.existsSync(file)) return [];
  const L = lines(file);
  return merge(ranges(m, L)).map(([s, e, label]) => ({
    file, repo: m.source.repo, rel: m.source.file, start: s + 1, end: e + 1, label: label || '', text: L.slice(s, e + 1).join('\n'),
  }));
}

function save(span, newText) {
  const L = lines(span.file);
  const now = L.slice(span.start - 1, span.end).join('\n');
  if (now !== span.text) throw new Error(`${span.rel} changed since you opened it. Reload and try again.`);
  const repl = newText.split('\n');
  L.splice(span.start - 1, span.end - span.start + 1, ...repl);
  fs.writeFileSync(span.file, L.join('\n'));
  return { ...span, end: span.start + repl.length - 1, text: newText };
}

module.exports = { spans, save, sourceFile };
