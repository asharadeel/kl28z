/* CodeEditor: a small code editor component with a folder tree, C syntax colouring and line numbers.
   One file, no dependencies, and it knows nothing about the emulator, so it can be reused elsewhere.

   Use:
     <div id="editor" style="height: 480px"></div>
     (load this file with a script tag)
     const ed = new CodeEditor(document.getElementById('editor'), {
       read:  async path => '...text of that file...',          // required to open files
       write: async (path, text) => { ... },                    // required to save (Ctrl+S)
       onChange: ed => {},                                      // optional: called when text, file or saved state changes
       emptyText: 'No file open', savedText: 'Saved',           // optional messages
     });
     ed.setFiles(['lab1/src/main.c', 'lab1/inc/led.h']);       // paths use "/" and become the folder tree
     await ed.open('lab1/src/main.c');

   Also: ed.save(), ed.close(), ed.dirty, ed.path, ed.value, ed.reloadIfClean(), ed.setStatus(text, 'ok' | 'err').
   Keys: Ctrl+S save, Tab / Shift+Tab indent, Enter keeps the indent, Ctrl+/ comments lines.
   Colours come from CSS variables on the host element: --ce-bg, --ce-panel, --ce-line, --ce-text, --ce-muted,
   --ce-accent, --ce-danger, and for the code --ce-kw, --ce-type, --ce-fn, --ce-str, --ce-num, --ce-com, --ce-pre. */
(function (root) {
'use strict';

const CSS = `
.ce { --ce-bg: #000; --ce-panel: #0c0e0c; --ce-line: #232823; --ce-text: #fff; --ce-muted: #8c968d; --ce-accent: #35d07f; --ce-danger: #ff5a4f;
  --ce-kw: #ff7a70; --ce-type: #35d07f; --ce-fn: #a8ecc6; --ce-str: #ffd08a; --ce-num: #ffb547; --ce-com: #7f8c82; --ce-pre: #ff9f97;
  display: grid; grid-template-columns: 230px minmax(0, 1fr); min-height: 240px; background: var(--ce-bg); color: var(--ce-text);
  font: 13px/1.5 Arial, Helvetica, sans-serif; outline: 1px solid var(--ce-line); }
.ce.ce-noside { grid-template-columns: minmax(0, 1fr); }
.ce.ce-noside .ce-side { display: none; }
.ce * { box-sizing: border-box; }
.ce-side { background: var(--ce-panel); border-right: 1px solid var(--ce-line); display: flex; flex-direction: column; min-height: 0; }
.ce-side-head { padding: 9px 12px; font-weight: bold; border-bottom: 1px solid var(--ce-line); }
.ce-tree { overflow: auto; flex: 1; padding: 6px 0; }
.ce-tree button { display: flex; align-items: center; gap: 6px; width: 100%; padding: 4px 10px; border: 0; background: none; color: var(--ce-text); font: inherit; font-weight: normal; text-align: left; cursor: pointer; white-space: nowrap; }
.ce-tree button:hover { background: var(--ce-line); color: var(--ce-text); }
.ce-tree .ce-dir { color: var(--ce-muted); }
.ce-tree .ce-dir i { display: inline-block; width: 10px; font-style: normal; font-size: 10px; }
.ce-tree .ce-file { padding-left: 26px; }
.ce-tree .ce-file.ce-on { background: var(--ce-accent); color: #000; font-weight: bold; }
.ce-tree .ce-file.ce-on.ce-dirty::after { content: "●"; margin-left: auto; font-size: 10px; }
.ce-none { padding: 10px 12px; color: var(--ce-muted); }
.ce-main { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
.ce-bar { display: flex; align-items: center; gap: 10px; padding: 6px 8px; border-bottom: 1px solid var(--ce-line); background: var(--ce-panel); min-height: 40px; }
.ce-bar button { border: 0; padding: 5px 12px; font: inherit; font-weight: bold; cursor: pointer; background: var(--ce-line); color: var(--ce-text); }
.ce-bar button:hover { background: var(--ce-text); color: #000; }
.ce-bar .ce-save { background: var(--ce-accent); color: #000; }
.ce-bar button:disabled { opacity: .35; cursor: default; background: var(--ce-line); color: var(--ce-text); }
.ce-path { font-family: Consolas, "DejaVu Sans Mono", monospace; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ce-path b { color: var(--ce-danger); margin-left: 6px; }
.ce-status { margin-left: auto; color: var(--ce-muted); white-space: nowrap; }
.ce-status.ce-ok { color: var(--ce-accent); } .ce-status.ce-err { color: var(--ce-danger); }
.ce-body { display: flex; flex: 1; min-height: 0; position: relative; }
.ce-gutter, .ce-code, .ce-input { margin: 0; font: 13px/1.5 Consolas, "DejaVu Sans Mono", monospace; tab-size: 4; white-space: pre; }
.ce-gutter { padding: 10px 10px 30px 12px; text-align: right; color: var(--ce-muted); user-select: none; overflow: hidden; border-right: 1px solid var(--ce-line); min-width: 46px; }
.ce-area { position: relative; flex: 1; min-width: 0; }
.ce-code, .ce-input { position: absolute; inset: 0; padding: 10px 12px; border: 0; width: 100%; height: 100%; }
.ce-code { overflow: hidden; pointer-events: none; color: var(--ce-text); padding-bottom: 30px; padding-right: 30px; }
.ce-input { resize: none; outline: none; background: transparent; color: transparent; caret-color: var(--ce-text); overflow: auto; }
.ce-input::selection { background: rgba(255, 255, 255, .22); }
.ce-empty { position: absolute; inset: 0; display: grid; place-items: center; padding: 24px; text-align: center; color: var(--ce-muted); background: var(--ce-bg); }
.ce-foot { display: flex; gap: 16px; padding: 4px 12px; border-top: 1px solid var(--ce-line); background: var(--ce-panel); color: var(--ce-muted); font-size: 12px; }
.ce-kw { color: var(--ce-kw); } .ce-type { color: var(--ce-type); } .ce-fn { color: var(--ce-fn); } .ce-str { color: var(--ce-str); }
.ce-num, .ce-const { color: var(--ce-num); } .ce-com { color: var(--ce-com); font-style: italic; } .ce-pre { color: var(--ce-pre); }
`;

const KEYWORDS = new Set(('auto break case const continue default do else enum extern for goto if inline register restrict return sizeof static ' +
  'struct switch typedef union volatile while _Bool _Static_assert NULL true false').split(' '));
const TYPES = new Set('void char short int long float double signed unsigned bool size_t ptrdiff_t'.split(' '));
const esc = s => s.replace(/[&<>]/g, c => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;'));

/* Turns C source into HTML with a span around each coloured token. */
function highlightC(src) {
  const re = /(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|(?![\s\S])))|("(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?|(?<=#[ \t]*include[ \t]*)<[^>\n]+>)|(^[ \t]*#[ \t]*[A-Za-z]+)|(\b(?:0[xX][0-9a-fA-F]+|0[bB][01]+|\d+\.?\d*(?:[eE][+-]?\d+)?)[uUlLfF]*)|([A-Za-z_]\w*)/gm;
  let out = '', last = 0, m;
  while ((m = re.exec(src))) {
    out += esc(src.slice(last, m.index));
    last = re.lastIndex;
    const t = m[0];
    let cls = '';
    if (m[1]) cls = 'com';
    else if (m[2]) cls = 'str';
    else if (m[3]) cls = 'pre';
    else if (m[4]) cls = 'num';
    else if (KEYWORDS.has(t)) cls = 'kw';
    else if (TYPES.has(t) || /_t$/.test(t)) cls = 'type';
    else if (/^[ \t]*\(/.test(src.slice(last, last + 6))) cls = 'fn';
    else if (/^[A-Z_][A-Z0-9_]+$/.test(t)) cls = 'const';
    out += cls ? '<span class="ce-' + cls + '">' + esc(t) + '</span>' : esc(t);
  }
  return out + esc(src.slice(last));
}
const LANGUAGES = { c: highlightC, h: highlightC, cpp: highlightC, hpp: highlightC, ino: highlightC };

class CodeEditor {
  constructor(host, options) {
    this.o = Object.assign({ read: null, write: null, onChange: null, emptyText: 'No file open', savedText: 'Saved', filesTitle: 'Files' }, options);
    if (!document.getElementById('ce-style')) {
      const st = document.createElement('style'); st.id = 'ce-style'; st.textContent = CSS; document.head.append(st);
    }
    this.host = host;
    host.classList.add('ce');
    host.innerHTML =
      '<div class="ce-side"><div class="ce-side-head"></div><div class="ce-tree"></div></div>' +
      '<div class="ce-main"><div class="ce-bar"><button class="ce-toggle" title="Show or hide the file list">Files</button><span class="ce-path"></span>' +
      '<span class="ce-status"></span><button class="ce-save" title="Ctrl+S" disabled>Save</button></div>' +
      '<div class="ce-body"><pre class="ce-gutter"></pre><div class="ce-area"><pre class="ce-code"></pre>' +
      '<textarea class="ce-input" spellcheck="false" wrap="off" autocapitalize="off" autocomplete="off"></textarea></div><div class="ce-empty"></div></div>' +
      '<div class="ce-foot"><span class="ce-pos"></span><span class="ce-lang"></span></div></div>';
    const q = c => host.querySelector('.' + c);
    this.tree = q('ce-tree'); this.ta = q('ce-input'); this.code = q('ce-code'); this.gutter = q('ce-gutter');
    this.pathEl = q('ce-path'); this.statusEl = q('ce-status'); this.saveBtn = q('ce-save'); this.empty = q('ce-empty');
    this.posEl = q('ce-pos'); this.langEl = q('ce-lang');
    q('ce-side-head').textContent = this.o.filesTitle;
    this.files = []; this.path = null; this.saved = ''; this.openDirs = new Set(); this.firstFiles = true;

    q('ce-toggle').addEventListener('click', () => host.classList.toggle('ce-noside'));
    this.saveBtn.addEventListener('click', () => this.save());
    this.ta.addEventListener('input', () => { this.setStatus(''); this.refresh(); });
    this.ta.addEventListener('scroll', () => this.syncScroll());
    this.ta.addEventListener('keydown', e => this.onKey(e));
    for (const ev of ['keyup', 'click', 'focus']) this.ta.addEventListener(ev, () => this.showPos());
    this.tree.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.dir !== undefined) { const d = b.dataset.dir; if (this.openDirs.has(d)) this.openDirs.delete(d); else this.openDirs.add(d); this.renderTree(); }
      else if (b.dataset.path !== undefined && b.dataset.path !== this.path) this.open(b.dataset.path);
    });
    this.renderTree(); this.refresh();
  }

  get dirty() { return this.path !== null && this.ta.value !== this.saved; }
  get value() { return this.ta.value; }
  set value(v) { this.ta.value = v; this.refresh(); }

  /* Give the editor the list of file paths to show in the tree. */
  setFiles(paths) {
    this.files = [...paths];
    if (this.firstFiles && this.files.length) {
      // start with the top level open, so the first click already shows something
      this.firstFiles = false;
      for (const p of this.files) { const i = p.indexOf('/'); if (i > 0) this.openDirs.add(p.slice(0, i)); }
    }
    this.renderTree();
  }

  async open(path) {
    if (!this.o.read) return false;
    if (this.dirty && !confirm('Discard the unsaved changes to ' + this.path + '?')) return false;
    let text;
    try { text = await this.o.read(path); }
    catch (e) { this.setStatus('Could not open: ' + e.message, 'err'); return false; }
    this.path = path; this.saved = text; this.ta.value = text;
    const parts = path.split('/');
    for (let i = 1; i < parts.length; i++) this.openDirs.add(parts.slice(0, i).join('/'));
    this.ta.scrollTop = 0; this.ta.scrollLeft = 0; this.ta.setSelectionRange(0, 0);
    this.setStatus(''); this.renderTree(); this.refresh();
    return true;
  }

  /* Close the open file. Asks first if there are unsaved changes; returns false if the user keeps them. */
  close() {
    if (this.dirty && !confirm('Discard the unsaved changes to ' + this.path + '?')) return false;
    this.path = null; this.saved = ''; this.ta.value = '';
    this.setStatus(''); this.renderTree(); this.refresh();
    return true;
  }

  async save() {
    if (!this.dirty || !this.o.write) return false;
    const text = this.ta.value;
    try { await this.o.write(this.path, text); }
    catch (e) { this.setStatus('Could not save: ' + e.message, 'err'); return false; }
    this.saved = text;
    this.setStatus(this.o.savedText, 'ok'); this.refresh();
    return true;
  }

  /* If the file changed on disk and there are no unsaved edits here, show the new text. */
  async reloadIfClean() {
    if (this.path === null || this.dirty || !this.o.read) return;
    try {
      const t = await this.o.read(this.path);
      if (t === this.saved || this.dirty) return;
      const top = this.ta.scrollTop, sel = this.ta.selectionStart;
      this.saved = t; this.ta.value = t; this.ta.setSelectionRange(sel, sel); this.ta.scrollTop = top;
      this.refresh();
    } catch (e) {}
  }

  setStatus(text, kind) { this.statusEl.textContent = text; this.statusEl.className = 'ce-status' + (kind ? ' ce-' + kind : ''); }

  /* ---------- drawing ---------- */
  refresh() {
    const has = this.path !== null, v = this.ta.value;
    this.empty.style.display = has ? 'none' : '';
    this.empty.textContent = this.o.emptyText;
    this.ta.disabled = !has;
    const ext = has ? (this.path.split('.').pop() || '').toLowerCase() : '';
    const hl = LANGUAGES[ext];
    this.code.innerHTML = (hl ? hl(v) : esc(v)) + '\n';
    let n = 1; for (let i = 0; i < v.length; i++) if (v.charCodeAt(i) === 10) n++;
    if (n !== this.lines) { this.lines = n; let g = ''; for (let i = 1; i <= n; i++) g += i + '\n'; this.gutter.textContent = g; }
    this.pathEl.textContent = has ? this.path : '';
    if (this.dirty) { const b = document.createElement('b'); b.textContent = '● unsaved'; this.pathEl.append(b); }
    this.saveBtn.disabled = !this.dirty;
    this.langEl.textContent = has ? (hl ? 'C' : 'Plain text') : '';
    const on = this.tree.querySelector('.ce-on'); if (on) on.classList.toggle('ce-dirty', this.dirty);
    this.syncScroll(); this.showPos();
    if (this.o.onChange) this.o.onChange(this);
  }
  syncScroll() { this.code.scrollTop = this.gutter.scrollTop = this.ta.scrollTop; this.code.scrollLeft = this.ta.scrollLeft; }
  showPos() {
    if (this.path === null) { this.posEl.textContent = ''; return; }
    const before = this.ta.value.slice(0, this.ta.selectionStart), line = before.split('\n').length;
    this.posEl.textContent = 'Line ' + line + ', column ' + (before.length - before.lastIndexOf('\n'));
  }
  renderTree() {
    const rootNode = { dirs: new Map(), files: [] };
    for (const p of this.files) {
      const parts = p.split('/'); let node = rootNode;
      for (let i = 0; i < parts.length - 1; i++) { if (!node.dirs.has(parts[i])) node.dirs.set(parts[i], { dirs: new Map(), files: [] }); node = node.dirs.get(parts[i]); }
      node.files.push({ name: parts[parts.length - 1], path: p });
    }
    const cmp = (a, b) => a.localeCompare(b, undefined, { numeric: true });
    this.tree.textContent = '';
    const draw = (node, prefix, depth) => {
      for (const name of [...node.dirs.keys()].sort(cmp)) {
        const full = prefix + name, open = this.openDirs.has(full);
        const b = document.createElement('button');
        b.className = 'ce-dir'; b.dataset.dir = full; b.style.paddingLeft = (10 + depth * 14) + 'px';
        const arrow = document.createElement('i'); arrow.textContent = open ? '▼' : '▶';
        b.append(arrow, name);
        this.tree.append(b);
        if (open) draw(node.dirs.get(name), full + '/', depth + 1);
      }
      for (const f of node.files.sort((a, b) => cmp(a.name, b.name))) {
        const b = document.createElement('button');
        b.className = 'ce-file' + (f.path === this.path ? ' ce-on' + (this.dirty ? ' ce-dirty' : '') : '');
        b.dataset.path = f.path; b.title = f.path; b.style.paddingLeft = (26 + depth * 14) + 'px'; b.textContent = f.name;
        this.tree.append(b);
      }
    };
    draw(rootNode, '', 0);
    if (!this.files.length) { const d = document.createElement('div'); d.className = 'ce-none'; d.textContent = 'No files'; this.tree.append(d); }
  }

  /* ---------- typing ---------- */
  insert(text) { document.execCommand('insertText', false, text); }
  /* Rewrite the lines that the selection touches, keeping undo working. */
  editLines(fn) {
    const ta = this.ta, v = ta.value;
    let a = ta.selectionStart, b = ta.selectionEnd;
    if (b > a && v[b - 1] === '\n') b--;
    const start = v.lastIndexOf('\n', a - 1) + 1;
    let end = v.indexOf('\n', b); if (end < 0) end = v.length;
    const out = fn(v.slice(start, end).split('\n')).join('\n');
    ta.setSelectionRange(start, end);
    this.insert(out);
    ta.setSelectionRange(start, start + out.length);
  }
  onKey(e) {
    const ta = this.ta, mod = e.ctrlKey || e.metaKey, key = e.key.toLowerCase();
    if (mod && key === 's') { e.preventDefault(); this.save(); }
    else if (mod && key === '/') {
      e.preventDefault();
      this.editLines(ls => {
        const all = ls.every(l => !l.trim() || /^\s*\/\//.test(l));
        return ls.map(l => !l.trim() ? l : all ? l.replace(/^(\s*)\/\/ ?/, '$1') : l.replace(/^(\s*)/, '$1// '));
      });
    } else if (e.key === 'Tab' && !mod && !e.altKey) {
      e.preventDefault();
      const multi = ta.value.slice(ta.selectionStart, ta.selectionEnd).includes('\n');
      if (e.shiftKey) this.editLines(ls => ls.map(l => l.replace(/^(\t| {1,4})/, '')));
      else if (multi) this.editLines(ls => ls.map(l => (l ? '\t' + l : l)));
      else this.insert('\t');
    } else if (e.key === 'Enter' && !mod && !e.altKey) {
      e.preventDefault();
      const before = ta.value.slice(0, ta.selectionStart), line = before.slice(before.lastIndexOf('\n') + 1);
      const indent = line.match(/^[ \t]*/)[0];
      this.insert('\n' + indent + (/\{\s*$/.test(line) ? '\t' : ''));
    }
  }
}
CodeEditor.highlightC = highlightC;

if (typeof module !== 'undefined' && module.exports) module.exports = CodeEditor;
else root.CodeEditor = CodeEditor;
})(typeof window !== 'undefined' ? window : globalThis);
