// The source lines behind one model: folded away by default, and when opened,
// the lines published with the models, with syntax colours, read-only. The
// file's path opens it on GitHub, where it is changed through a PR.

const KW = new Set(['pub', 'fn', 'self', 'Self', 'match', 'enum', 'struct', 'impl', 'let', 'mut', 'const', 'static',
  'true', 'false', 'Some', 'None', 'return', 'if', 'else', 'use', 'crate', 'as', 'for', 'in', 'where', 'mod', 'type']);

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Rust and RON are close enough for one small tokenizer: comments, strings,
// numbers, keywords, Type::Paths and `field:` names.
function highlight(src) {
  const re = /(\/\/[^\n]*)|("(?:[^"\\\n]|\\.)*"?)|(\b\d[\d_]*(?:\.\d+)?(?:e[+-]?\d+)?\b)|(\b[A-Za-z_]\w*\b)(\s*:(?!:))?|([^\w"/]+|\/)/g;
  let out = '';
  let m;
  while ((m = re.exec(src))) {
    const [all, com, str, num, word, colon, rest] = m;
    if (com) out += `<span class="c">${esc(com)}</span>`;
    else if (str) out += `<span class="s">${esc(str)}</span>`;
    else if (num) out += `<span class="n">${esc(num)}</span>`;
    else if (word) {
      const cls = KW.has(word) ? 'k' : colon ? 'f' : /^[A-Z]/.test(word) ? 't' : '';
      out += (cls ? `<span class="${cls}">${esc(word)}</span>` : esc(word)) + (colon ? esc(colon) : '');
    } else out += esc(rest || all);
  }
  // A trailing newline needs a character after it or the last line collapses.
  return out + '\n';
}

// Leading whitespace common to every non-blank line, so a deep arm reads flush left.
function indentOf(text) {
  const ls = text.split('\n').filter((l) => l.trim());
  return ls.length ? Math.min(...ls.map((l) => l.match(/^ */)[0].length)) : 0;
}

// `${model}:${rel}:${start}` -> { text, from }: an unsaved edit and the lines it
// was made against, kept across re-renders. Saving checks against `from`, so an
// edit made before someone else changed the file is refused, not merged blindly.
const drafts = new Map();
let open = false;

function codeSection(m) {
  const body = h('div', { class: 'code-body' });
  const file = h('span', { class: 'path', title: 'Open the file on GitHub', onclick: (e) => { e.stopPropagation(); window.studio.source(m.source.repo, m.source.file); } },
    `${m.source.repo}/${m.source.file}`);
  const toggle = h('button', { class: 'code-row' + (open ? ' on' : ''), 'aria-expanded': String(open) },
    icon('chevron-right', 'chev'), icon('code', 'glyph'), h('span', { class: 't' }, 'Code'), file);
  const fill = async () => {
    if (!open) return body.replaceChildren();
    let spans = [];
    try { spans = await window.studio.spans(m.id); } catch (err) { return body.replaceChildren(h('p', { class: 'code-msg' }, clean(err))); }
    if (!spans.length) return body.replaceChildren(h('p', { class: 'code-msg' }, 'No lines in the source define this one on their own.'));
    // Lone labelled lines (a rock's `fn talus` arm, ...) sit together as rows of one box.
    const out = [];
    for (const s of spans) {
      const ed = editor(m, s);
      if (s.label && s.start === s.end) {
        const last = out[out.length - 1];
        if (last && last.classList.contains('rows')) last.append(ed);
        else out.push(h('div', { class: 'rows' }, ed));
      } else out.push(ed);
    }
    body.replaceChildren(...out);
  };
  toggle.addEventListener('click', () => {
    open = !open;
    toggle.classList.toggle('on', open);
    toggle.setAttribute('aria-expanded', String(open));
    fill();
  });
  fill();
  return h('section', { class: 'code' }, toggle, body);
}

const clean = (err) => String(err.message || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

function editor(m, span) {
  const key = `${m.id}:${span.rel}:${span.start}`;
  const cut = indentOf(span.text);
  const strip = (t) => t.split('\n').map((l) => l.slice(Math.min(cut, l.match(/^ */)[0].length))).join('\n');
  const pad = (t) => t.split('\n').map((l) => (l.trim() ? ' '.repeat(cut) + l : l)).join('\n');
  const base = strip(span.text);

  const pre = h('pre', { class: 'hl', 'aria-hidden': 'true' });
  // Without the game repo on this computer the lines come from the published
  // snapshot and can be read, not edited.
  const ta = h('textarea', { class: 'src-edit', spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', wrap: 'off', readonly: !!span.snapshot });
  const save = h('button', { class: 'btn primary small' }, 'Save');
  const revert = h('button', { class: 'btn small' }, 'Revert');
  const msg = h('span', { class: 'code-msg' });
  const bar = h('div', { class: 'code-bar' }, msg, revert, save);
  const lines = span.start === span.end ? `line ${span.start}` : `lines ${span.start}–${span.end}`;
  const el = h('div', { class: 'snip' },
    h('div', { class: 'snip-head' }, span.label && h('b', {}, span.label), h('span', {}, lines)),
    h('div', { class: 'edit' }, pre, ta),
    bar);

  const sync = () => {
    pre.innerHTML = highlight(ta.value);
    const dirty = ta.value !== base;
    el.classList.toggle('dirty', dirty);
    if (dirty) drafts.set(key, { text: ta.value, from }); else drafts.delete(key);
  };
  const kept = drafts.get(key);
  const from = kept ? kept.from : span.text;
  ta.value = kept ? kept.text : base;
  requestAnimationFrame(sync);
  ta.addEventListener('input', () => { msg.textContent = ''; el.classList.remove('err', 'saved'); sync(); });
  ta.addEventListener('scroll', () => { pre.scrollLeft = ta.scrollLeft; });
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Tab' && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      document.execCommand('insertText', false, '    ');
    } else if (e.key === 's' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      if (el.classList.contains('dirty')) save.click();
    } else if (e.key === 'Escape' && el.classList.contains('dirty')) {
      revert.click();
    }
  });
  revert.addEventListener('click', () => { drafts.delete(key); ta.value = base; msg.textContent = ''; el.classList.remove('err'); sync(); });
  save.addEventListener('click', async () => {
    save.disabled = true;
    try {
      await window.studio.saveSpan(m.id, span.start, span.end, from, pad(ta.value));
      drafts.delete(key);
      el.classList.remove('dirty');
      msg.textContent = 'Saved';
      el.classList.add('saved');
      // The file watch reloads the catalog, which redraws this section.
    } catch (err) {
      msg.textContent = clean(err);
      el.classList.add('err');
    } finally {
      save.disabled = false;
    }
  });
  return el;
}
