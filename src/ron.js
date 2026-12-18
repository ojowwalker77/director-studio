// A small reader for RON (Rusty Object Notation), enough for the game data files.
//
//   (a: 1, b: "x")      -> { a: 1, b: "x" }
//   Add(param: "p")     -> { $: "Add", param: "p" }
//   (1, 2)              -> [1, 2]
//   [a, b]              -> ["a", "b"]   (unit enum variants become strings)
//   Some(x) -> x, None -> null, true/false -> booleans

function tokenize(src) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') { const end = src.indexOf('*/', i + 2); i = end < 0 ? src.length : end + 2; continue; }
    if ('()[]{}:,'.includes(c)) { out.push({ t: c, at: i }); i++; continue; }
    if (c === '"') {
      let s = '';
      i++;
      while (i < src.length && src[i] !== '"') {
        if (src[i] === '\\') {
          const n = src[i + 1];
          s += n === 'n' ? '\n' : n === 't' ? '\t' : n;
          i += 2;
        } else s += src[i++];
      }
      i++;
      out.push({ t: 'str', v: s });
      continue;
    }
    const num = /^[-+]?(\d[\d_]*)(\.\d*)?([eE][-+]?\d+)?/.exec(src.slice(i, i + 40));
    if (num && /[-+\d]/.test(c)) {
      out.push({ t: 'num', v: Number(num[0].replace(/_/g, '')) });
      i += num[0].length;
      continue;
    }
    const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i, i + 200));
    if (id) { out.push({ t: 'id', v: id[0] }); i += id[0].length; continue; }
    throw new Error(`RON: unexpected "${c}" at ${i}`);
  }
  return out;
}

function parse(src) {
  const toks = tokenize(src);
  let p = 0;
  const peek = (o = 0) => toks[p + o] || { t: 'eof' };
  const eat = (t) => {
    const k = toks[p];
    if (!k || k.t !== t) throw new Error(`RON: expected "${t}", got "${k ? k.v ?? k.t : 'end'}"`);
    p++;
    return k;
  };

  // Inside "(": named fields or a tuple.
  function parens() {
    eat('(');
    if (peek().t === 'id' && peek(1).t === ':') {
      const obj = {};
      while (peek().t !== ')') {
        const key = eat('id').v;
        eat(':');
        obj[key] = value();
        if (peek().t === ',') p++;
      }
      eat(')');
      return obj;
    }
    const arr = [];
    while (peek().t !== ')') {
      arr.push(value());
      if (peek().t === ',') p++;
    }
    eat(')');
    return arr;
  }

  function value() {
    const k = peek();
    if (k.t === 'str' || k.t === 'num') { p++; return k.v; }
    if (k.t === '[') {
      p++;
      const arr = [];
      while (peek().t !== ']') { arr.push(value()); if (peek().t === ',') p++; }
      eat(']');
      return arr;
    }
    if (k.t === '{') {
      p++;
      const obj = {};
      while (peek().t !== '}') {
        const key = value();
        eat(':');
        obj[key] = value();
        if (peek().t === ',') p++;
      }
      eat('}');
      return obj;
    }
    if (k.t === '(') return parens();
    if (k.t === 'id') {
      p++;
      if (k.v === 'true') return true;
      if (k.v === 'false') return false;
      if (k.v === 'None') return null;
      if (peek().t === '(') {
        const inner = parens();
        if (k.v === 'Some') return inner[0];
        if (Array.isArray(inner)) return { $: k.v, values: inner };
        return { $: k.v, ...inner };
      }
      return k.v;
    }
    throw new Error(`RON: unexpected "${k.t}"`);
  }

  const v = value();
  if (p !== toks.length) throw new Error('RON: trailing input');
  return v;
}

module.exports = { parse };
