// A small Markdown reader for research docs. It builds DOM nodes and never sets
// innerHTML, so a doc can't run anything. It knows headings, paragraphs, lists,
// quotes, code, rules, simple tables and the inline marks the docs use
// (**bold**, *italic*, `code`, [links](https://..), <b>, <i>, <br>).

(function () {
  const el = (tag, cls, ...kids) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    for (const k of kids.flat()) if (k != null) e.append(k);
    return e;
  };

  const INLINE = /(`[^`]+`)|(\*\*[^*]+\*\*|__[^_]+__)|(\*[^*\s][^*]*\*|_[^_\s][^_]*_)|(\[[^\]]+\]\([^)\s]+\))|(<(b|strong|i|em|code)>([\s\S]*?)<\/\6>)|(<br\s*\/?>)|(https:\/\/[^\s)<]+)/;

  function link(text, url) {
    const a = el('a', null);
    a.href = '#';
    a.title = url;
    a.addEventListener('click', (e) => { e.preventDefault(); if (/^https:\/\//.test(url)) window.studio.link(url); });
    a.append(...inline(text));
    return a;
  }

  function inline(s) {
    const out = [];
    while (s) {
      const m = INLINE.exec(s);
      if (!m) { out.push(s); break; }
      if (m.index) out.push(s.slice(0, m.index));
      const t = m[0];
      if (m[1]) out.push(el('code', null, t.slice(1, -1)));
      else if (m[2]) out.push(el('strong', null, inline(t.slice(2, -2))));
      else if (m[3]) out.push(el('em', null, inline(t.slice(1, -1))));
      else if (m[4]) { const k = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(t); out.push(link(k[1], k[2])); }
      else if (m[5]) { const tag = { b: 'strong', strong: 'strong', i: 'em', em: 'em', code: 'code' }[m[6]]; out.push(el(tag, null, inline(m[7]))); }
      else if (m[8]) out.push(el('br'));
      else if (m[9]) out.push(link(t, t));
      s = s.slice(m.index + t.length);
    }
    return out;
  }

  const cells = (line) => line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

  function md(text) {
    const frag = document.createDocumentFragment();
    const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
    let i = 0;
    const para = [];
    const flush = () => { if (para.length) { frag.append(el('p', null, inline(para.join(' ')))); para.length = 0; } };
    while (i < lines.length) {
      const line = lines[i];
      let m;
      if (!line.trim()) { flush(); i++; continue; }
      if (/^```/.test(line)) {
        flush();
        const body = [];
        for (i++; i < lines.length && !/^```/.test(lines[i]); i++) body.push(lines[i]);
        i++;
        frag.append(el('pre', null, el('code', null, body.join('\n'))));
        continue;
      }
      if ((m = /^(#{1,6})\s+(.*)$/.exec(line))) {
        flush();
        frag.append(el(`h${Math.min(6, m[1].length + 1)}`, null, inline(m[2].replace(/\s#+$/, ''))));
        i++;
        continue;
      }
      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { flush(); frag.append(el('hr')); i++; continue; }
      if (/^>\s?/.test(line)) {
        flush();
        const body = [];
        for (; i < lines.length && /^>\s?/.test(lines[i]); i++) body.push(lines[i].replace(/^>\s?/, ''));
        frag.append(el('blockquote', null, md(body.join('\n'))));
        continue;
      }
      if (/^\s*\|/.test(line)) {
        flush();
        const rows = [];
        for (; i < lines.length && /^\s*\|/.test(lines[i]); i++) if (!/^\s*\|[\s:|-]+\|?\s*$/.test(lines[i])) rows.push(cells(lines[i]));
        const [head, ...rest] = rows;
        frag.append(el('table', null,
          el('thead', null, el('tr', null, head.map((c) => el('th', null, inline(c))))),
          el('tbody', null, rest.map((r) => el('tr', null, r.map((c) => el('td', null, inline(c))))))));
        continue;
      }
      if ((m = /^(\s*)([-*+]|\d+[.)])\s+/.exec(line))) {
        flush();
        const ordered = /\d/.test(m[2]);
        const list = el(ordered ? 'ol' : 'ul');
        let item = null;
        for (; i < lines.length; i++) {
          const l = lines[i];
          const k = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(l);
          if (k && /\d/.test(k[2]) === ordered && k[1].length < 2) { item = el('li', null, inline(k[3])); list.append(item); }
          else if (k && item) { item.append(el('div', 'sub', inline(k[3]))); }
          else if (l.trim() && /^\s{2,}/.test(l) && item) item.append(' ', ...inline(l.trim()));
          else break;
        }
        frag.append(list);
        continue;
      }
      para.push(line.trim());
      i++;
    }
    flush();
    return frag;
  }

  window.md = md;
})();
