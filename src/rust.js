// Reads simple facts out of Rust source without compiling it:
//   - an enum's variants and their `///` doc lines
//   - `pub fn x(self) -> T { match self { Enum::A => 1.0, ... } }` as a prop per variant
//   - `matches!(self, Enum::A | Enum::B)` as a true/false prop
//   - a `pub const NAME: [Struct; N] = [Struct { .. }, ..]` table, row i = variant i
// It is a reader for the shapes the world-engine uses, not a Rust parser.

function block(src, open) {
  // Text between the brace at `open` and its partner.
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return src.slice(open + 1, i);
  }
  return src.slice(open + 1);
}

function docBefore(src, at) {
  const lines = src.slice(0, at).split('\n');
  lines.pop();
  const doc = [];
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i].trim();
    if (l.startsWith('///')) doc.unshift(l.replace(/^\/\/\/\s?/, ''));
    else if (l.startsWith('#[') || l === '') { if (doc.length && l === '') break; }
    else break;
  }
  return doc.join(' ');
}

const snake = (s) => s.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();

function literal(s) {
  s = s.trim();
  if (/^-?\d[\d_]*(\.\d*)?(e-?\d+)?$/.test(s)) return Number(s.replace(/_/g, ''));
  if (s === 'true' || s === 'false') return s === 'true';
  const str = /^"(.*)"$/.exec(s);
  if (str) return str[1];
  const path = /^\w+::(\w+)$/.exec(s);
  if (path) return snake(path[1]);
  return s;
}

function readEnum(src, name) {
  const m = new RegExp(`pub enum ${name}\\s*\\{`).exec(src);
  if (!m) throw new Error(`enum ${name} not found`);
  const body = block(src, m.index + m[0].length - 1);
  const variants = [];
  let doc = [];
  let depth = 0;
  for (const raw of body.split('\n')) {
    const l = raw.trim();
    if (depth === 0) {
      if (l.startsWith('///')) { doc.push(l.replace(/^\/\/\/\s?/, '')); continue; }
      const v = /^([A-Z]\w*)\s*([,{(]|$)/.exec(l);
      if (v) {
        const fields = [];
        variants.push({ variant: v[1], key: snake(v[1]), doc: doc.join(' '), fields });
        doc = [];
      }
    } else if (depth === 1) {
      const f = /^(\w+)\s*:/.exec(l);
      if (f && variants.length) variants[variants.length - 1].fields.push(f[1]);
    }
    for (const c of l) { if (c === '{' || c === '(') depth++; else if (c === '}' || c === ')') depth--; }
  }
  return { name, doc: docBefore(src, m.index), variants };
}

// Props from `impl Name { pub fn prop(self) -> T { ... } }` blocks.
function readMethods(src, name, variants) {
  const props = {};
  const docs = {};
  const implRe = new RegExp(`impl ${name}\\s*\\{`, 'g');
  let im;
  while ((im = implRe.exec(src))) {
    const body = block(src, im.index + im[0].length - 1);
    const fnRe = /pub (?:const )?fn (\w+)\(self\)\s*->\s*[^{]+\{/g;
    let fm;
    while ((fm = fnRe.exec(body))) {
      const fnBody = block(body, fm.index + fm[0].length - 1);
      const values = {};
      const armRe = new RegExp(`((?:${name}::\\w+\\s*\\|?\\s*)+)=>\\s*([^,\\n]+),`, 'g');
      let am;
      while ((am = armRe.exec(fnBody))) {
        const val = literal(am[2]);
        for (const v of am[1].match(new RegExp(`${name}::(\\w+)`, 'g'))) values[v.split('::')[1]] = val;
      }
      const mt = new RegExp(`matches!\\(\\s*self\\s*,([^)]*)\\)`).exec(fnBody);
      if (mt && !Object.keys(values).length) {
        const yes = new Set((mt[1].match(new RegExp(`${name}::(\\w+)`, 'g')) || []).map((s) => s.split('::')[1]));
        for (const v of variants) values[v.variant] = yes.has(v.variant);
      }
      const cmp = /^\s*self\.(\w+)\(\)\s*(>=|<=|>|<|==)\s*(-?[\d.]+)\s*$/.exec(fnBody);
      if (cmp && props[cmp[1]] && !Object.keys(values).length) {
        const ops = { '>=': (a, b) => a >= b, '<=': (a, b) => a <= b, '>': (a, b) => a > b, '<': (a, b) => a < b, '==': (a, b) => a === b };
        for (const [v, x] of Object.entries(props[cmp[1]])) values[v] = ops[cmp[2]](x, Number(cmp[3]));
      }
      if (Object.keys(values).length) {
        props[fm[1]] = values;
        docs[fm[1]] = docBefore(body, fm.index);
      }
    }
  }
  return { props, docs };
}

// Rows of `pub const NAME: [Type; N] = [ Type { a: 1, .. }, .. ];`
function readTable(src, constName) {
  const m = new RegExp(`pub const ${constName}\\s*:\\s*\\[(\\w+);[^\\]]*\\]\\s*=\\s*\\[`).exec(src);
  if (!m) throw new Error(`table ${constName} not found`);
  const type = m[1];
  const rows = [];
  const rowRe = new RegExp(`${type}\\s*\\{`, 'g');
  rowRe.lastIndex = m.index + m[0].length;
  let rm;
  const end = src.indexOf('];', rowRe.lastIndex);
  while ((rm = rowRe.exec(src)) && rm.index < end) {
    const body = block(src, rm.index + rm[0].length - 1);
    const row = {};
    for (const line of body.split('\n')) {
      const f = /^\s*(\w+)\s*:\s*(.+?),?\s*$/.exec(line);
      if (f) row[f[1]] = literal(f[2]);
    }
    rows.push(row);
  }
  return rows;
}

module.exports = { readEnum, readMethods, readTable, snake };

// `/// doc` lines above each field of `pub struct Name { .. }`.
function readFieldDocs(src, name) {
  const m = new RegExp(`pub struct ${name}\\s*\\{`).exec(src);
  if (!m) return {};
  const docs = {};
  let doc = [];
  for (const raw of block(src, m.index + m[0].length - 1).split('\n')) {
    const l = raw.trim();
    if (l.startsWith('///')) { doc.push(l.replace(/^\/\/\/\s?/, '')); continue; }
    const f = /^pub (\w+)\s*:/.exec(l);
    if (f) { docs[f[1]] = doc.join(' '); doc = []; }
  }
  return docs;
}

module.exports.readFieldDocs = readFieldDocs;

// `pub mod name { /// doc \n pub const A: u8 = ..; }`: each const with its doc lines, in order.
function readConsts(src, mod) {
  const m = new RegExp(`pub mod ${mod}\\s*\\{`).exec(src);
  if (!m) throw new Error(`mod ${mod} not found`);
  const body = block(src, m.index + m[0].length - 1);
  const out = [];
  let doc = [];
  for (const raw of body.split('\n')) {
    const l = raw.trim();
    if (l.startsWith('///')) { doc.push(l.replace(/^\/\/\/\s?/, '')); continue; }
    const c = /^pub const ([A-Z][A-Z0-9_]*)\s*:/.exec(l);
    if (c) out.push({ name: c[1], key: c[1].toLowerCase(), doc: doc.join(' ') });
    doc = [];
  }
  return out;
}
module.exports.readConsts = readConsts;
